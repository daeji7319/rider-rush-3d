// 절차적 Web Audio — 엔진음, 빗소리, 효과음 (외부 오디오 파일 없음)
const ENGINE = {
  pixie: { type: 'triangle', base: 190, range: 1.7, cutoff: 1500, gain: 0.05, q: 1.2 },
  ebike: { type: 'sine', base: 330, range: 2.0, cutoff: 2400, gain: 0.06, q: 0.9 },
  cub: { type: 'sawtooth', base: 62, range: 2.5, cutoff: 540, gain: 0.085, q: 0.9, lfo: 11, lfoDepth: 0.22 },
  pcx: { type: 'sawtooth', base: 54, range: 2.7, cutoff: 460, gain: 0.08, q: 0.8 },
  nmax: { type: 'sawtooth', base: 50, range: 2.9, cutoff: 430, gain: 0.085, q: 0.8 },
  sport: { type: 'sawtooth', base: 86, range: 3.7, cutoff: 1600, gain: 0.095, q: 1.0 },
};

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.vehicle = 'pixie';
    this.eng = null;
    this.rainGain = null;
    this.rainTarget = 0;
    this.enabled = false;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch (e) {
      this.ctx = null;
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(ctx.destination);

    // 2초짜리 노이즈 버퍼 (빗소리·충돌음용)
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    // 빗소리
    const rain = ctx.createBufferSource();
    rain.buffer = this.noiseBuf;
    rain.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1500;
    bp.Q.value = 0.45;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 500;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    rain.connect(bp).connect(hp).connect(this.rainGain).connect(this.master);
    rain.start();

    this.enabled = true;
    this._buildEngine(this.vehicle);
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setMuted(m) {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.04);
  }

  setRain(level) {
    this.rainTarget = level;
    if (this.rainGain && this.ctx) this.rainGain.gain.setTargetAtTime(level * 0.16, this.ctx.currentTime, 0.4);
  }

  _buildEngine(id) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    if (this.eng) {
      try {
        this.eng.osc.stop();
        if (this.eng.osc2) this.eng.osc2.stop();
        if (this.eng.lfo) this.eng.lfo.stop();
      } catch (e) {}
      this.eng = null;
    }
    const cfg = ENGINE[id] || ENGINE.pcx;
    const osc = ctx.createOscillator();
    osc.type = cfg.type;
    osc.frequency.value = cfg.base;
    const osc2 = ctx.createOscillator();
    osc2.type = cfg.type === 'sawtooth' ? 'square' : cfg.type;
    osc2.frequency.value = cfg.base * 1.005;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = cfg.cutoff * 0.7;
    f.Q.value = cfg.q;
    const g = ctx.createGain();
    g.gain.value = 0;
    const g2 = ctx.createGain();
    g2.gain.value = 0.35;
    osc.connect(f);
    osc2.connect(g2).connect(f);
    f.connect(g).connect(this.master);
    osc.start();
    osc2.start();
    let lfo = null;
    let lfoGain = null;
    if (cfg.lfo) {
      lfo = ctx.createOscillator();
      lfo.type = 'square';
      lfo.frequency.value = cfg.lfo;
      lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.02;
      lfo.connect(lfoGain).connect(g.gain);
      lfo.start();
    }
    this.eng = { cfg, osc, osc2, f, g, lfo, lfoGain };
  }

  setVehicle(id) {
    if (this.vehicle === id && this.eng) return;
    this.vehicle = id;
    if (this.ctx) this._buildEngine(id);
  }

  // ratio: 0..1 속도 비율, throttle: 0..1
  updateEngine(ratio, throttle, active) {
    if (!this.eng || !this.ctx) return;
    const cfg = this.eng.cfg;
    const t = this.ctx.currentTime;
    const target = active ? cfg.base * (0.72 + cfg.range * Math.max(0, Math.min(1.15, ratio))) : cfg.base * 0.6;
    this.eng.osc.frequency.setTargetAtTime(target, t, 0.06);
    this.eng.osc2.frequency.setTargetAtTime(target * 1.007 + 1.2, t, 0.06);
    this.eng.f.frequency.setTargetAtTime(cfg.cutoff * (0.55 + 0.75 * Math.min(1, ratio)) * (0.6 + 0.4 * throttle), t, 0.08);
    const vol = active ? cfg.gain * (0.32 + 0.68 * throttle) * (0.7 + 0.5 * Math.min(1, ratio)) : 0;
    this.eng.g.gain.setTargetAtTime(vol, t, 0.07);
  }

  // ── 효과음 헬퍼 ────────────────────────────────────────────────
  _tone(freq, dur, type = 'sine', vol = 0.2, when = 0, slideTo = null) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + when;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master);
    o.start(t0);
    o.stop(t0 + dur + 0.03);
  }

  _noise(dur, freq, vol = 0.3, when = 0, type = 'lowpass') {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + when;
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(f).connect(g).connect(this.master);
    s.start(t0, Math.random());
    s.stop(t0 + dur + 0.02);
  }

  click() {
    this._tone(1100, 0.05, 'square', 0.06);
  }
  chime() {
    // 배차 알림 (두 번 울림)
    for (const w of [0, 0.42]) {
      this._tone(988, 0.16, 'triangle', 0.22, w);
      this._tone(1319, 0.24, 'triangle', 0.22, w + 0.13);
      this._tone(988, 0.16, 'sine', 0.1, w);
    }
  }
  accept() {
    this._tone(620, 0.09, 'triangle', 0.2, 0);
    this._tone(930, 0.14, 'triangle', 0.2, 0.08);
  }
  decline() {
    this._tone(420, 0.12, 'triangle', 0.16, 0, 300);
  }
  pickup() {
    this._tone(523, 0.1, 'triangle', 0.2, 0);
    this._tone(784, 0.16, 'triangle', 0.2, 0.09);
  }
  complete() {
    [523, 659, 784, 1047].forEach((f, i) => this._tone(f, 0.22, 'triangle', 0.2, i * 0.085));
    this._tone(1568, 0.3, 'sine', 0.1, 0.34);
  }
  coin() {
    this._tone(1568, 0.08, 'sine', 0.16);
    this._tone(2093, 0.16, 'sine', 0.14, 0.06);
  }
  violation() {
    this._tone(230, 0.16, 'square', 0.14, 0);
    this._tone(180, 0.22, 'square', 0.14, 0.18);
  }
  crash() {
    this._noise(0.35, 700, 0.5);
    this._tone(120, 0.3, 'sine', 0.4, 0, 45);
    this._noise(0.12, 3200, 0.2, 0.02, 'highpass');
  }
  bump() {
    this._noise(0.12, 240, 0.22);
    this._tone(90, 0.12, 'sine', 0.18, 0, 55);
  }
  horn() {
    this._tone(440, 0.3, 'square', 0.11);
    this._tone(554, 0.3, 'square', 0.1);
    this._tone(466, 0.3, 'sawtooth', 0.05);
  }
  charge() {
    this._tone(880, 0.12, 'sine', 0.14, 0, 1320);
  }
}

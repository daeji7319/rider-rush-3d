import THREE from './three.js';
import { makeCanvas, canvasTexture, mulberry32 } from './util.js';
import { SIGN_TEXTS, VERTICAL_SIGNS } from './config.js';

const KFONT = `'Pretendard Variable','Pretendard','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif`;

// ── 빛 번짐 (가로등·네온·신호등 글로우) ────────────────────────────
export function makeGlowTex(size = 128) {
  const { c, g } = makeCanvas(size, size);
  const r = size / 2;
  const grd = g.createRadialGradient(r, r, 0, r, r, r);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.18, 'rgba(255,255,255,0.85)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.32)');
  grd.addColorStop(0.75, 'rgba(255,255,255,0.08)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  return canvasTexture(c, { wrap: true });
}

// ── 젖은 노면 반사 스트립 (위쪽 밝음 → 아래 투명) ─────────────────
export function makeStreakTex(w = 64, h = 256) {
  const { c, g } = makeCanvas(w, h);
  let grd = g.createLinearGradient(0, 0, 0, h);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.12, 'rgba(255,255,255,0.78)');
  grd.addColorStop(0.4, 'rgba(255,255,255,0.36)');
  grd.addColorStop(0.75, 'rgba(255,255,255,0.1)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'destination-in';
  grd = g.createLinearGradient(0, 0, w, 0);
  grd.addColorStop(0, 'rgba(0,0,0,0)');
  grd.addColorStop(0.32, 'rgba(0,0,0,0.85)');
  grd.addColorStop(0.5, 'rgba(0,0,0,1)');
  grd.addColorStop(0.68, 'rgba(0,0,0,0.85)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, w, h);
  return canvasTexture(c, { wrap: true });
}

// ── 아스팔트: 색 + 거칠기 맵 ───────────────────────────────────────
export function makeAsphaltTextures() {
  const N = 256;
  const rnd = mulberry32(1337);
  const { c, g } = makeCanvas(N, N);
  g.fillStyle = '#cfcfcf';
  g.fillRect(0, 0, N, N);
  const img = g.getImageData(0, 0, N, N);
  const d = img.data;
  // 부드러운 얼룩 + 자갈 입자
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      const n =
        Math.sin(x * 0.045 + Math.sin(y * 0.03) * 2.1) * 6 +
        Math.sin(y * 0.07 + Math.cos(x * 0.05) * 1.9) * 5 +
        (rnd() - 0.5) * 26;
      let v = 196 + n;
      if (rnd() < 0.045) v += 34 * rnd();
      if (rnd() < 0.03) v -= 30 * rnd();
      v = Math.max(120, Math.min(255, v));
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v + 2;
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const map = canvasTexture(c, { wrap: true, aniso: 8 });

  // 거칠기 맵 (밝을수록 거침) — 젖은 부분 얼룩
  const { c: c2, g: g2 } = makeCanvas(N, N);
  g2.fillStyle = '#b0b0b0';
  g2.fillRect(0, 0, N, N);
  const img2 = g2.getImageData(0, 0, N, N);
  const d2 = img2.data;
  const rnd2 = mulberry32(4242);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      const puddle = Math.sin(x * 0.028 + 1.3) * Math.cos(y * 0.034 + 0.4) + Math.sin((x + y) * 0.02) * 0.6;
      let v = 200 + puddle * 70 + (rnd2() - 0.5) * 30;
      v = Math.max(25, Math.min(255, v));
      d2[i] = d2[i + 1] = d2[i + 2] = v;
      d2[i + 3] = 255;
    }
  }
  g2.putImageData(img2, 0, 0);
  const rough = canvasTexture(c2, { wrap: true, linear: true, aniso: 4 });
  return { map, rough };
}

// ── 인도 블록 포장 ─────────────────────────────────────────────────
export function makeSidewalkTex() {
  const N = 128;
  const { c, g } = makeCanvas(N, N);
  const rnd = mulberry32(77);
  g.fillStyle = '#d8d6d0';
  g.fillRect(0, 0, N, N);
  const t = N / 4;
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      const v = 200 + Math.floor(rnd() * 34);
      g.fillStyle = `rgb(${v},${v - 2},${v - 6})`;
      g.fillRect(i * t + 1.5, j * t + 1.5, t - 3, t - 3);
    }
  }
  g.strokeStyle = 'rgba(90,90,86,0.55)';
  g.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    g.beginPath();
    g.moveTo(i * t, 0);
    g.lineTo(i * t, N);
    g.moveTo(0, i * t);
    g.lineTo(N, i * t);
    g.stroke();
  }
  return canvasTexture(c, { wrap: true, aniso: 8 });
}

// ── 간판 아틀라스 (4열 × 16행, 512×128 셀) ────────────────────────
export function makeSignAtlas() {
  const CELL_W = 512;
  const CELL_H = 128;
  const COLS = 4;
  const ROWS = 16;
  const { c, g } = makeCanvas(CELL_W * COLS, CELL_H * ROWS);
  const styles = [
    { bg: '#0c0d12', fg: '#ffffff' },
    { bg: '#f4f4ef', fg: '#131313' },
    { bg: '#1c4fd8', fg: '#ffffff' },
    { bg: '#dc222c', fg: '#ffffff' },
    { bg: '#0e9a4c', fg: '#ffffff' },
    { bg: '#ffd400', fg: '#161616' },
    { bg: '#ff7a00', fg: '#1b0d00' },
    { bg: '#ff3d8b', fg: '#ffffff' },
    { bg: '#6b2bd9', fg: '#ffffff' },
    { bg: '#00b8c8', fg: '#04222a' },
    { bg: '#f6f3ea', fg: '#d81f26' },
    { bg: '#101623', fg: '#ffd400' },
  ];
  const cells = [];
  for (let i = 0; i < SIGN_TEXTS.length; i++) {
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    const x = col * CELL_W;
    const y = row * CELL_H;
    const text = SIGN_TEXTS[i];
    const st = styles[(i * 7 + Math.floor(i / 3)) % styles.length];
    g.fillStyle = st.bg;
    g.fillRect(x, y, CELL_W, CELL_H);
    // 테두리
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.lineWidth = 6;
    g.strokeRect(x + 6, y + 6, CELL_W - 12, CELL_H - 12);
    // 글자 (폭에 맞게 자동 축소)
    let size = 88;
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    do {
      g.font = `900 ${size}px ${KFONT}`;
      if (g.measureText(text).width <= CELL_W - 52) break;
      size -= 4;
    } while (size > 30);
    g.fillStyle = st.fg;
    g.fillText(text, x + CELL_W / 2, y + CELL_H / 2 + 4);
    cells.push({
      u0: col / COLS,
      v1: 1 - row / ROWS,
      u1: (col + 1) / COLS,
      v0: 1 - (row + 1) / ROWS,
      bg: st.bg,
      fg: st.fg,
      text,
    });
  }
  const tex = canvasTexture(c, { aniso: 8 });
  return { tex, cells };
}

// ── 세로 간판 아틀라스 (2열 × 4행, 256×256 셀) ────────────────────
export function makeVerticalAtlas() {
  const CELL = 256;
  const COLS = 2;
  const ROWS = 4;
  const { c, g } = makeCanvas(CELL * COLS, CELL * ROWS);
  const neon = ['#ff3355', '#35d6ff', '#ffd400', '#56ff9a', '#ff7ad9', '#ff8a1f', '#b388ff', '#ffffff'];
  const cells = [];
  for (let i = 0; i < VERTICAL_SIGNS.length; i++) {
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    const x = col * CELL;
    const y = row * CELL;
    const text = VERTICAL_SIGNS[i];
    g.fillStyle = '#0a0a10';
    g.fillRect(x, y, CELL, CELL);
    g.strokeStyle = neon[i % neon.length];
    g.lineWidth = 8;
    g.strokeRect(x + 10, y + 10, CELL - 20, CELL - 20);
    const chars = [...text].filter((ch) => ch !== ' ');
    const step = (CELL - 48) / chars.length;
    const size = Math.min(step * 0.92, 92);
    g.font = `900 ${size}px ${KFONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = neon[i % neon.length];
    chars.forEach((ch, k) => {
      g.fillText(ch, x + CELL / 2, y + 24 + step * (k + 0.5));
    });
    cells.push({
      u0: col / COLS,
      v1: 1 - row / ROWS,
      u1: (col + 1) / COLS,
      v0: 1 - (row + 1) / ROWS,
      text,
    });
  }
  const tex = canvasTexture(c, { aniso: 8 });
  return { tex, cells };
}

// ── 상점 유리 진열창 아틀라스 (4×4, 256×128) ─────────────────────
export function makeStorefrontAtlas() {
  const CW = 256;
  const CH = 128;
  const COLS = 4;
  const ROWS = 4;
  const { c, g } = makeCanvas(CW * COLS, CH * ROWS);
  const rnd = mulberry32(9090);
  const tints = [
    ['#ffe2a6', '#c9782a'],
    ['#f2f7ff', '#7c9cc4'],
    ['#ffe9d6', '#c95a4a'],
    ['#e9fff4', '#3f9c7a'],
    ['#fff4c2', '#b88a1e'],
    ['#ffe0ef', '#b04a8a'],
    ['#e2f1ff', '#4a6fb0'],
    ['#fff0d0', '#a86a30'],
  ];
  for (let i = 0; i < 16; i++) {
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    const x = col * CW;
    const y = row * CH;
    const [top, bot] = tints[i % tints.length];
    const grd = g.createLinearGradient(x, y, x, y + CH);
    grd.addColorStop(0, top);
    grd.addColorStop(1, bot);
    g.fillStyle = grd;
    g.fillRect(x, y, CW, CH);
    // 매장 내부 선반·카운터 실루엣
    g.fillStyle = 'rgba(30,20,12,0.42)';
    for (let k = 0; k < 3; k++) {
      g.fillRect(x + 16, y + 34 + k * 28, CW - 32, 6);
    }
    for (let k = 0; k < 10; k++) {
      const bx = x + 20 + Math.floor(rnd() * (CW - 60));
      const bh = 12 + rnd() * 18;
      g.fillRect(bx, y + 34 + Math.floor(rnd() * 2) * 28 - bh, 10 + rnd() * 16, bh);
    }
    // 유리창 프레임 (세로 기둥 3개 + 문)
    g.fillStyle = 'rgba(12,14,20,0.88)';
    for (const px of [0, 62, 194, CW - 8]) g.fillRect(x + px, y, 8, CH);
    g.fillRect(x + 124, y, 8, CH);
    g.fillRect(x, y, CW, 6);
    g.fillRect(x, y + CH - 8, CW, 8);
  }
  const tex = canvasTexture(c, { aniso: 4 });
  const cells = [];
  for (let i = 0; i < 16; i++) {
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    cells.push({
      u0: col / COLS,
      v1: 1 - row / ROWS,
      u1: (col + 1) / COLS,
      v0: 1 - (row + 1) / ROWS,
    });
  }
  return { tex, cells };
}

// ── 건물 외벽 스타일 6종 (타일: 창 4 × 층 4) ─────────────────────
export function makeFacadeStyles() {
  const N = 256;
  const styles = [];
  const defs = [
    { name: 'office', glass: 0.86, colW: 4, rowH: 4, wall: 168, frame: 34, glassTop: 150, glassBot: 92, litRate: 0.52, warm: 0.5 },
    { name: 'concrete', glass: 0.62, colW: 4, rowH: 4, wall: 210, frame: 40, glassTop: 118, glassBot: 70, litRate: 0.42, warm: 0.65 },
    { name: 'brick', glass: 0.5, colW: 4, rowH: 4, wall: 176, frame: 30, glassTop: 104, glassBot: 66, litRate: 0.4, warm: 0.8 },
    { name: 'dark', glass: 0.8, colW: 4, rowH: 4, wall: 104, frame: 22, glassTop: 110, glassBot: 58, litRate: 0.4, warm: 0.4 },
    { name: 'white', glass: 0.66, colW: 4, rowH: 4, wall: 236, frame: 36, glassTop: 132, glassBot: 84, litRate: 0.54, warm: 0.55 },
    { name: 'teal', glass: 0.9, colW: 4, rowH: 4, wall: 140, frame: 26, glassTop: 156, glassBot: 96, litRate: 0.48, warm: 0.35 },
  ];
  defs.forEach((def, si) => {
    const rnd = mulberry32(500 + si * 37);
    const { c, g } = makeCanvas(N, N);
    const { c: ce, g: ge } = makeCanvas(N, N);
    g.fillStyle = `rgb(${def.wall},${def.wall},${def.wall + 4})`;
    g.fillRect(0, 0, N, N);
    ge.fillStyle = '#000000';
    ge.fillRect(0, 0, N, N);
    const cw = N / def.colW;
    const ch = N / def.rowH;
    if (def.name === 'brick') {
      g.strokeStyle = 'rgba(0,0,0,0.16)';
      g.lineWidth = 1;
      for (let y = 0; y < N; y += 8) {
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(N, y);
        g.stroke();
      }
    }
    for (let r = 0; r < def.rowH; r++) {
      for (let cI = 0; cI < def.colW; cI++) {
        const x0 = cI * cw;
        const y0 = r * ch;
        const m = Math.round((cw * (1 - def.glass)) / 2);
        const mTop = Math.round((ch * (1 - def.glass)) / 2) + 2;
        const wx = x0 + m;
        const wy = y0 + mTop;
        const ww = cw - m * 2;
        const wh = ch - mTop - Math.round((ch * (1 - def.glass)) / 2 + 3);
        // 창틀
        g.fillStyle = `rgb(${def.frame},${def.frame},${def.frame + 4})`;
        g.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
        // 유리
        const gr = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
        gr.addColorStop(0, `rgb(${def.glassTop},${def.glassTop + 6},${def.glassTop + 16})`);
        gr.addColorStop(0.55, `rgb(${def.glassBot + 14},${def.glassBot + 18},${def.glassBot + 30})`);
        gr.addColorStop(1, `rgb(${def.glassBot},${def.glassBot + 6},${def.glassBot + 18})`);
        g.fillStyle = gr;
        g.fillRect(wx, wy, ww, wh);
        // 반사 하이라이트
        g.fillStyle = 'rgba(255,255,255,0.14)';
        g.beginPath();
        g.moveTo(wx, wy + wh * 0.55);
        g.lineTo(wx + ww * 0.65, wy);
        g.lineTo(wx + ww * 0.9, wy);
        g.lineTo(wx, wy + wh * 0.95);
        g.closePath();
        g.fill();
        // 창틀 십자
        if (def.name === 'concrete' || def.name === 'white') {
          g.fillStyle = `rgb(${def.frame},${def.frame},${def.frame + 4})`;
          g.fillRect(wx + ww / 2 - 1.5, wy, 3, wh);
        }
        // 불 켜진 창
        const lit = rnd() < def.litRate;
        if (lit) {
          const warm = rnd() < def.warm;
          const b = 0.55 + rnd() * 0.45;
          const col = warm
            ? [255, Math.round(205 + rnd() * 30), Math.round(120 + rnd() * 60)]
            : [Math.round(170 + rnd() * 50), Math.round(210 + rnd() * 30), 255];
          ge.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${b})`;
          ge.fillRect(wx, wy, ww, wh);
          // 불 켜진 방 내부 가구 실루엣
          ge.fillStyle = 'rgba(0,0,0,0.38)';
          ge.fillRect(wx, wy + wh * (0.55 + rnd() * 0.25), ww, wh * 0.5);
          // 창틀 가림
          ge.fillStyle = '#000000';
          ge.fillRect(wx + ww / 2 - 1.5, wy, 3, wh);
          ge.fillRect(wx, wy, ww, 2);
        }
      }
    }
    styles.push({
      name: def.name,
      map: canvasTexture(c, { wrap: true, aniso: 4 }),
      emis: canvasTexture(ce, { wrap: true, linear: false, aniso: 4 }),
    });
  });
  return styles;
}

// ── 차량·라이더 바닥 그림자 ────────────────────────────────────────
export function makeBlobTex(size = 128) {
  const { c, g } = makeCanvas(size, size);
  const r = size / 2;
  const grd = g.createRadialGradient(r, r, 0, r, r, r);
  grd.addColorStop(0, 'rgba(0,0,0,0.62)');
  grd.addColorStop(0.5, 'rgba(0,0,0,0.4)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  return canvasTexture(c, { wrap: true });
}

// ── 프리셋별 환경 반사맵 (등장방형 캔버스) ────────────────────────
export function makeEnvEquirect(preset) {
  const W = 256;
  const H = 128;
  const { c, g } = makeCanvas(W, H);
  const grd = g.createLinearGradient(0, 0, 0, H);
  const toCss = (hex) => '#' + hex.toString(16).padStart(6, '0');
  grd.addColorStop(0, toCss(preset.envTop));
  grd.addColorStop(0.46, toCss(preset.envHorizon));
  grd.addColorStop(0.54, toCss(preset.envGround));
  grd.addColorStop(1, toCss(preset.envGround));
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  if (preset.wet > 0.05 || preset.id === 'night') {
    // 수평선 근처 도시 불빛 뭉치
    const rnd = mulberry32(31 + preset.id.length * 7);
    for (let i = 0; i < 26; i++) {
      const x = rnd() * W;
      const y = H * (0.42 + rnd() * 0.12);
      const col = preset.envLights[Math.floor(rnd() * preset.envLights.length)];
      const rg = g.createRadialGradient(x, y, 0, x, y, 10 + rnd() * 16);
      rg.addColorStop(0, col);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = 0.55;
      g.fillStyle = rg;
      g.fillRect(x - 30, y - 26, 60, 52);
    }
    g.globalAlpha = 1;
  }
  const tex = canvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  return tex;
}

// ── 실제 POI 이름 간판 아틀라스 (8열, 256×64 셀) ──────────────────
export function makePoiSignAtlas(names) {
  const CELL_W = 256;
  const CELL_H = 64;
  const COLS = 8;
  const ROWS = Math.max(1, Math.ceil(names.length / COLS));
  const { c, g } = makeCanvas(CELL_W * COLS, CELL_H * ROWS);
  const styles = [
    { bg: '#0c0d12', fg: '#ffffff' },
    { bg: '#f4f4ef', fg: '#131313' },
    { bg: '#1c4fd8', fg: '#ffffff' },
    { bg: '#dc222c', fg: '#ffffff' },
    { bg: '#0e9a4c', fg: '#ffffff' },
    { bg: '#ffd400', fg: '#161616' },
    { bg: '#ff7a00', fg: '#1b0d00' },
    { bg: '#ff3d8b', fg: '#ffffff' },
    { bg: '#6b2bd9', fg: '#ffffff' },
    { bg: '#00b8c8', fg: '#04222a' },
    { bg: '#f6f3ea', fg: '#d81f26' },
    { bg: '#101623', fg: '#ffd400' },
  ];
  g.fillStyle = '#101418';
  g.fillRect(0, 0, CELL_W * COLS, CELL_H * ROWS);
  const cells = [];
  names.forEach((text, i) => {
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    const x = col * CELL_W;
    const y = row * CELL_H;
    const st = styles[(i * 5 + Math.floor(i / 3)) % styles.length];
    g.fillStyle = st.bg;
    g.fillRect(x, y, CELL_W, CELL_H);
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.lineWidth = 3;
    g.strokeRect(x + 3, y + 3, CELL_W - 6, CELL_H - 6);
    let size = 42;
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    do {
      g.font = `900 ${size}px ${KFONT}`;
      if (g.measureText(text).width <= CELL_W - 22) break;
      size -= 2;
    } while (size > 15);
    g.fillStyle = st.fg;
    g.fillText(text, x + CELL_W / 2, y + CELL_H / 2 + 2);
    cells.push({
      u0: col / COLS,
      v1: 1 - row / ROWS,
      u1: (col + 1) / COLS,
      v0: 1 - (row + 1) / ROWS,
      bg: st.bg,
      fg: st.fg,
      text,
    });
  });
  const tex = canvasTexture(c, { aniso: 8 });
  return { tex, cells };
}

// ── 잔잔한 수면 물결 텍스처 (타일) ────────────────────────────────
export function makeWaterTex(size = 256) {
  const { c, g } = makeCanvas(size, size);
  const rnd = mulberry32(2468);
  g.fillStyle = '#b9c6da';
  g.fillRect(0, 0, size, size);
  const img = g.getImageData(0, 0, size, size);
  const d = img.data;
  const TAU = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const w1 = Math.sin(TAU * (v * 6 + Math.sin(TAU * u * 2) * 0.16));
      const w2 = Math.sin(TAU * (v * 14 + Math.sin(TAU * u * 3 + 1.3) * 0.1));
      const w3 = Math.sin(TAU * (u * 5 + v * 2));
      const v0 = 168 + w1 * 30 + w2 * 14 + w3 * 10 + (rnd() - 0.5) * 14;
      const i = (y * size + x) * 4;
      d[i] = Math.max(0, Math.min(255, v0 * 0.7));
      d[i + 1] = Math.max(0, Math.min(255, v0 * 0.86));
      d[i + 2] = Math.max(0, Math.min(255, v0 * 1.04));
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return canvasTexture(c, { wrap: true, aniso: 4 });
}

export { KFONT };

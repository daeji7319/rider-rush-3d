import THREE from './three.js';
import { makeCanvas, canvasTexture, mulberry32 } from './util.js';
import { SIGN_TEXTS, VERTICAL_SIGNS } from './config.js';

const KFONT = `'Pretendard Variable','Pretendard','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif`;

// ── 타일형 값 노이즈 (구름·바닥 얼룩용) ────────────────────────────
function tileValueNoise(size, cells, rnd) {
  const g = new Float32Array(cells * cells);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    const sy = ty * ty * (3 - 2 * ty);
    const ya = ((y0 % cells) + cells) % cells;
    const yb = (ya + 1) % cells;
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const sx = tx * tx * (3 - 2 * tx);
      const xa = ((x0 % cells) + cells) % cells;
      const xb = (xa + 1) % cells;
      const a = g[ya * cells + xa];
      const b = g[ya * cells + xb];
      const c = g[yb * cells + xa];
      const d = g[yb * cells + xb];
      out[y * size + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
    }
  }
  return out;
}

function fbmField(size, seed, baseCells = 3, octaves = 5) {
  const rnd = mulberry32(seed);
  const out = new Float32Array(size * size);
  let amp = 1, tot = 0;
  for (let o = 0; o < octaves; o++) {
    const cells = baseCells << o;
    const n = tileValueNoise(size, cells, rnd);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    tot += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}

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

// ── 구름 타일 텍스처 (스카이 셰이더용 fbm) ────────────────────────
export function makeCloudTex(size = 512) {
  const f = fbmField(size, 771, 3, 5);
  const { c, g } = makeCanvas(size, size);
  const img = g.createImageData(size, size);
  const d = img.data;
  for (let i = 0; i < size * size; i++) {
    // 구름 알갱이: 낮은 값은 비워 두고 뭉게뭉게 솟은 형태로
    let v = (f[i] - 0.36) * 2.9;
    v = Math.max(0, Math.min(1, v));
    v = v * v * (3 - 2 * v);
    const b = Math.round(v * 255);
    d[i * 4] = b;
    d[i * 4 + 1] = b;
    d[i * 4 + 2] = b;
    d[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const tex = canvasTexture(c, { wrap: true, linear: true, aniso: 1 });
  return tex;
}

// ── 아스팔트: 색 + 거칠기 맵 (고해상도 · 균열/패치/타이어 자국) ────
export function makeAsphaltTextures() {
  const N = 512;
  const rnd = mulberry32(1337);
  const { c, g } = makeCanvas(N, N);
  g.fillStyle = '#b8b8b8';
  g.fillRect(0, 0, N, N);
  // 저주파 얼룩 (포장 이음·오염)
  const blot = fbmField(N, 9001, 4, 4);
  // 타이어 자국 (세로 띠) — 타일이 도로 진행 방향으로 이어지도록
  const img = g.getImageData(0, 0, N, N);
  const d = img.data;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      const bi = y * N + x;
      const grain = (rnd() - 0.5) * 30;
      const blotch = (blot[bi] - 0.5) * 46;
      // 자갈 입자 하이라이트/구멍
      let v = 168 + blotch + grain;
      if (rnd() < 0.05) v += 40 * rnd();
      if (rnd() < 0.04) v -= 38 * rnd();
      v = Math.max(80, Math.min(250, v));
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = Math.min(255, v + 3);
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);

  // 아스팔트 보수 패치 (사각형 덧씌우기)
  for (let k = 0; k < 4; k++) {
    const px = Math.floor(rnd() * (N - 130)) + 10;
    const py = Math.floor(rnd() * (N - 90)) + 10;
    const pw = 70 + Math.floor(rnd() * 110);
    const ph = 46 + Math.floor(rnd() * 70);
    g.fillStyle = rnd() < 0.5 ? 'rgba(48,50,56,0.20)' : 'rgba(225,225,230,0.12)';
    g.fillRect(px, py, pw, ph);
    g.strokeStyle = 'rgba(28,30,34,0.42)';
    g.lineWidth = 2;
    g.strokeRect(px + 1, py + 1, pw - 2, ph - 2);
  }
  // 균열 (구불구불한 가는 선)
  g.lineCap = 'round';
  for (let k = 0; k < 12; k++) {
    let x = 30 + rnd() * (N - 60);
    let y = 30 + rnd() * (N - 60);
    let ang = rnd() * Math.PI * 2;
    g.strokeStyle = `rgba(24,26,30,${0.34 + rnd() * 0.3})`;
    g.lineWidth = 0.9 + rnd() * 1.3;
    g.beginPath();
    g.moveTo(x, y);
    const steps = 8 + Math.floor(rnd() * 14);
    for (let s = 0; s < steps; s++) {
      ang += (rnd() - 0.5) * 1.1;
      x += Math.cos(ang) * (4 + rnd() * 7);
      y += Math.sin(ang) * (4 + rnd() * 7);
      x = Math.max(4, Math.min(N - 4, x));
      y = Math.max(4, Math.min(N - 4, y));
      g.lineTo(x, y);
    }
    g.stroke();
  }
  // 탄 흰 줄 (포장 이음) 두어 개
  for (let k = 0; k < 2; k++) {
    g.strokeStyle = 'rgba(22,24,28,0.32)';
    g.lineWidth = 2.5;
    const yy = 60 + rnd() * (N - 120);
    g.beginPath();
    g.moveTo(0, yy);
    g.bezierCurveTo(N * 0.3, yy + (rnd() - 0.5) * 26, N * 0.7, yy + (rnd() - 0.5) * 26, N, yy);
    g.stroke();
  }
  const map = canvasTexture(c, { wrap: true, aniso: 8 });

  // 거칠기 맵 (밝을수록 거침) — 젖은 부분 얼룩 + 타이어 닳은 자리
  const { c: c2, g: g2 } = makeCanvas(N, N);
  const wetField = fbmField(N, 4242, 3, 3);
  const img2 = g2.createImageData(N, N);
  const d2 = img2.data;
  const rnd2 = mulberry32(555);
  for (let i = 0; i < N * N; i++) {
    let v = 205 + (wetField[i] - 0.5) * 190 + (rnd2() - 0.5) * 22;
    v = Math.max(28, Math.min(255, v));
    d2[i * 4] = v;
    d2[i * 4 + 1] = v;
    d2[i * 4 + 2] = v;
    d2[i * 4 + 3] = 255;
  }
  g2.putImageData(img2, 0, 0);
  const rough = canvasTexture(c2, { wrap: true, linear: true, aniso: 4 });
  return { map, rough };
}

// ── 인도 블록 포장 (보도블록 + 베벨 + 얼룩) ───────────────────────
export function makeSidewalkTex() {
  const N = 256;
  const { c, g } = makeCanvas(N, N);
  const rnd = mulberry32(77);
  g.fillStyle = '#9c9a94';
  g.fillRect(0, 0, N, N);
  const t = N / 4;
  // 블록 4×4 (줄마다 반 블록 엇갈림)
  for (let j = 0; j < 4; j++) {
    const off = j % 2 === 0 ? 0 : t / 2;
    for (let i = -1; i < 5; i++) {
      const x = i * t + off;
      const v = 196 + Math.floor(rnd() * 30);
      const warm = rnd() < 0.14 ? 10 : 0; // 간혹 붉은 보도블록
      g.fillStyle = `rgb(${v + 6 + warm * 3},${v + 2 - warm},${v - 6 - warm})`;
      g.fillRect(x + 2, j * t + 2, t - 4, t - 4);
      // 베벨: 위/왼 밝게, 아래/오른 어둡게
      g.fillStyle = 'rgba(255,255,255,0.26)';
      g.fillRect(x + 2, j * t + 2, t - 4, 2.5);
      g.fillRect(x + 2, j * t + 2, 2.5, t - 4);
      g.fillStyle = 'rgba(30,30,34,0.24)';
      g.fillRect(x + 2, j * t + t - 4.5, t - 4, 2.5);
      g.fillRect(x + t - 4.5, j * t + 2, 2.5, t - 4);
    }
  }
  // 흙·오염 얼룩
  const dirt = fbmField(N, 6161, 3, 3);
  const img = g.getImageData(0, 0, N, N);
  const d = img.data;
  for (let i = 0; i < N * N; i++) {
    const k = 1 - (dirt[i] - 0.5) * 0.24;
    d[i * 4] = Math.min(255, d[i * 4] * k);
    d[i * 4 + 1] = Math.min(255, d[i * 4 + 1] * k);
    d[i * 4 + 2] = Math.min(255, d[i * 4 + 2] * k * 0.985);
  }
  g.putImageData(img, 0, 0);
  g.strokeStyle = 'rgba(70,70,68,0.55)';
  g.lineWidth = 2;
  for (let j = 0; j <= 4; j++) {
    g.beginPath();
    g.moveTo(0, j * t);
    g.lineTo(N, j * t);
    g.stroke();
  }
  return canvasTexture(c, { wrap: true, aniso: 8 });
}

// ── 도시 대지(공터·콘크리트·흙) 바탕 타일 ─────────────────────────
export function makeLotTex() {
  const N = 512;
  const rnd = mulberry32(313);
  const f1 = fbmField(N, 111, 3, 4);
  const f2 = fbmField(N, 222, 8, 3);
  const { c, g } = makeCanvas(N, N);
  const img = g.createImageData(N, N);
  const d = img.data;
  for (let i = 0; i < N * N; i++) {
    const n = (f1[i] - 0.5) * 2; // -1..1 큰 얼룩
    const f = (f2[i] - 0.5) * 2;
    const speck = (rnd() - 0.5) * 26;
    // 콘크리트 회색 ↔ 흙/먼지 갈색
    const dirt = Math.max(0, -n * 1.2);
    let r = 128 + n * 26 + f * 14 + speck + dirt * 26;
    let gg = 126 + n * 24 + f * 13 + speck + dirt * 12;
    let b = 122 + n * 22 + f * 12 + speck - dirt * 6;
    d[i * 4] = Math.max(0, Math.min(255, r));
    d[i * 4 + 1] = Math.max(0, Math.min(255, gg));
    d[i * 4 + 2] = Math.max(0, Math.min(255, b));
    d[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  // 콘크리트 이음줄 (가끔)
  g.strokeStyle = 'rgba(40,40,42,0.24)';
  g.lineWidth = 2;
  for (const p of [128, 300, 430]) {
    g.beginPath();
    g.moveTo(p, 0);
    g.lineTo(p, N);
    g.stroke();
    g.beginPath();
    g.moveTo(0, p);
    g.lineTo(N, p);
    g.stroke();
  }
  return canvasTexture(c, { wrap: true, aniso: 8 });
}

// ── 간판 아틀라스 (4열 × 16행, 512×128 셀) ────────────────────────
export function makeSignAtlas() {
  const CELL_W = 256;
  const CELL_H = 64;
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
    // 위쪽 하이라이트 → 아래 그라데이션 (간판 재질감)
    const sh = g.createLinearGradient(x, y, x, y + CELL_H);
    sh.addColorStop(0, 'rgba(255,255,255,0.16)');
    sh.addColorStop(0.45, 'rgba(255,255,255,0)');
    sh.addColorStop(1, 'rgba(0,0,0,0.2)');
    g.fillStyle = sh;
    g.fillRect(x, y, CELL_W, CELL_H);
    // 테두리
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.lineWidth = 3;
    g.strokeRect(x + 3, y + 3, CELL_W - 6, CELL_H - 6);
    // 글자 (폭에 맞게 자동 축소)
    let size = 46;
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    do {
      g.font = `900 ${size}px ${KFONT}`;
      if (g.measureText(text).width <= CELL_W - 26) break;
      size -= 2;
    } while (size > 16);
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

// ── 상점 유리 진열창 아틀라스 (4×4, 384×256 셀) — 실내 디테일 ────
export function makeStorefrontAtlas() {
  const CW = 384;
  const CH = 256;
  const COLS = 4;
  const ROWS = 4;
  const { c, g } = makeCanvas(CW * COLS, CH * ROWS);
  const rnd = mulberry32(9090);

  const shelfRow = (x, y, w, h, palette, rows) => {
    for (let r = 0; r < rows; r++) {
      const sy = y + (h / rows) * r;
      // 선반 판
      g.fillStyle = 'rgba(28,20,14,0.62)';
      g.fillRect(x, sy + h / rows - 5, w, 5);
      // 물건들 (색색 가지런한 상품)
      const sw = 11 + rnd() * 16;
      for (let px = x + 4; px < x + w - sw; ) {
        const bw = sw * (0.6 + rnd() * 0.6);
        const bh = (h / rows) * (0.3 + rnd() * 0.35);
        g.fillStyle = palette[Math.floor(rnd() * palette.length)];
        g.globalAlpha = 0.72 + rnd() * 0.25;
        g.fillRect(px, sy + h / rows - 5 - bh, bw, bh);
        g.globalAlpha = 1;
        g.fillStyle = 'rgba(255,255,255,0.22)';
        g.fillRect(px, sy + h / rows - 5 - bh, bw * 0.35, bh * 0.5);
        px += bw + 2 + rnd() * 5;
      }
    }
  };
  const fridge = (x, y, w, h) => {
    // 유리문 냉장고: 밝은 냉기 + 음료 줄
    const grd = g.createLinearGradient(x, y, x, y + h);
    grd.addColorStop(0, '#e8f7ff');
    grd.addColorStop(1, '#b9dcf0');
    g.fillStyle = grd;
    g.fillRect(x, y, w, h);
    for (let k = 0; k < 4; k++) {
      g.fillStyle = 'rgba(40,60,80,0.45)';
      g.fillRect(x, y + (h / 4) * k + 2, w, 3);
      for (let bx = x + 3; bx < x + w - 5; bx += 9) {
        g.fillStyle = ['#d43', '#2a8', '#e90', '#38c', '#e3e', '#f65'][Math.floor(rnd() * 6)];
        g.globalAlpha = 0.85;
        g.fillRect(bx, y + (h / 4) * k + 8, 6, h / 4 - 12);
        g.globalAlpha = 1;
      }
    }
    g.strokeStyle = 'rgba(20,26,34,0.85)';
    g.lineWidth = 4;
    g.strokeRect(x, y, w, h);
    g.beginPath();
    g.moveTo(x + w / 2, y);
    g.lineTo(x + w / 2, y + h);
    g.stroke();
  };
  const lamps = (x, y, w, n, color) => {
    for (let k = 0; k < n; k++) {
      const lx = x + (w / n) * (k + 0.5);
      g.strokeStyle = 'rgba(20,16,12,0.6)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(lx, y);
      g.lineTo(lx, y + 22);
      g.stroke();
      const rg = g.createRadialGradient(lx, y + 32, 0, lx, y + 32, 30);
      rg.addColorStop(0, color);
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg;
      g.fillRect(lx - 32, y + 2, 64, 62);
    }
  };

  const cellTypes = [
    'mart', 'mart', 'cafe', 'food',
    'mart', 'cafe', 'food', 'food',
    'cafe', 'bakery', 'resto', 'mart',
    'food', 'bakery', 'cafe', 'retail',
  ];
  const productCols = ['#d93a3a', '#2e8bd6', '#f0b429', '#2eab62', '#e86ab8', '#8a5cf0', '#f57c22', '#e8e8e8', '#32c8c8'];

  for (let i = 0; i < 16; i++) {
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    const x0 = col * CW;
    const y0 = row * CH;
    const type = cellTypes[i];

    // 기본 실내 배경 (따뜻하거나 차가운 조명)
    const bg = {
      mart: ['#f4fbff', '#c9dcea'],
      cafe: ['#ffe9c2', '#c78a4a'],
      food: ['#ffe0b0', '#b2622c'],
      bakery: ['#fff0c8', '#c99542'],
      resto: ['#ffd9a8', '#9c4f2a'],
      retail: ['#f2f6ff', '#b7c6dc'],
    }[type];
    const grd = g.createLinearGradient(x0, y0, x0, y0 + CH);
    grd.addColorStop(0, bg[0]);
    grd.addColorStop(1, bg[1]);
    g.fillStyle = grd;
    g.fillRect(x0, y0, CW, CH);

    // 안쪽 벽·천장 음영
    g.fillStyle = 'rgba(0,0,0,0.16)';
    g.fillRect(x0, y0, CW, 26);
    g.fillStyle = 'rgba(255,255,255,0.2)';
    g.fillRect(x0, y0 + 26, CW, 5);

    if (type === 'mart') {
      // 왼쪽 벽면 선반 + 오른쪽 냉장고
      shelfRow(x0 + 14, y0 + 54, CW * 0.52, 120, productCols, 4);
      fridge(x0 + CW * 0.58, y0 + 40, CW * 0.36, 160);
      // 카운터
      g.fillStyle = 'rgba(40,48,60,0.72)';
      g.fillRect(x0 + 30, y0 + 190, CW * 0.42, 44);
      g.fillStyle = 'rgba(255,255,255,0.32)';
      g.fillRect(x0 + 30, y0 + 190, CW * 0.42, 5);
      lamps(x0 + 30, y0 + 26, CW - 60, 3, 'rgba(255,255,255,0.92)');
    } else if (type === 'cafe') {
      // 우드 슬랫 벽 + 카운터 + 펜던트 + 메뉴보드
      for (let k = 0; k < 22; k++) {
        g.fillStyle = k % 2 ? 'rgba(92,58,30,0.28)' : 'rgba(255,214,150,0.22)';
        g.fillRect(x0 + 8 + k * 9, y0 + 44, 5, 128);
      }
      g.fillStyle = 'rgba(36,24,16,0.82)';
      g.fillRect(x0 + CW * 0.58, y0 + 44, CW * 0.36, 54);
      g.fillStyle = 'rgba(255,236,190,0.85)';
      for (let k = 0; k < 4; k++) g.fillRect(x0 + CW * 0.58 + 8, y0 + 54 + k * 11, CW * 0.36 - 16 - rnd() * 30, 4);
      g.fillStyle = 'rgba(64,42,26,0.88)';
      g.fillRect(x0 + 24, y0 + 176, CW * 0.56, 52);
      g.fillStyle = 'rgba(255,222,170,0.55)';
      g.fillRect(x0 + 24, y0 + 176, CW * 0.56, 5);
      // 에스프레소 머신
      g.fillStyle = 'rgba(190,196,204,0.9)';
      g.fillRect(x0 + 46, y0 + 142, 46, 36);
      g.fillStyle = 'rgba(40,40,44,0.9)';
      g.fillRect(x0 + 54, y0 + 152, 12, 8);
      g.fillRect(x0 + 72, y0 + 152, 12, 8);
      lamps(x0 + 50, y0 + 26, CW - 100, 3, 'rgba(255,214,140,0.95)');
    } else if (type === 'food' || type === 'resto') {
      // 식당: 테이블 실루엣 + 주방 패스 불빛 + 현수등
      g.fillStyle = 'rgba(255,238,200,0.55)';
      g.fillRect(x0 + CW * 0.12, y0 + 50, CW * 0.76, 46);
      g.fillStyle = 'rgba(60,30,14,0.55)';
      for (let k = 0; k < 4; k++) {
        g.fillRect(x0 + 26 + k * 88, y0 + 140, 62, 10);
        g.fillRect(x0 + 40 + k * 88, y0 + 150, 6, 46);
        g.fillRect(x0 + 84 + k * 88, y0 + 150, 6, 46);
      }
      g.fillStyle = 'rgba(120,40,20,0.65)';
      g.fillRect(x0 + CW * 0.6, y0 + 96, CW * 0.32, 38);
      lamps(x0 + 20, y0 + 26, CW - 40, 4, 'rgba(255,196,120,0.95)');
      // 김 모락 실루엣
      g.strokeStyle = 'rgba(255,255,255,0.28)';
      g.lineWidth = 3;
      for (let k = 0; k < 3; k++) {
        g.beginPath();
        g.moveTo(x0 + 288 + k * 14, y0 + 94);
        g.quadraticCurveTo(x0 + 298 + k * 14, y0 + 76, x0 + 288 + k * 14, y0 + 60);
        g.stroke();
      }
    } else if (type === 'bakery') {
      // 빵 진열 케이스 + 따뜻한 노란 조명
      g.fillStyle = 'rgba(255,246,214,0.9)';
      g.fillRect(x0 + 22, y0 + 120, CW - 44, 92);
      g.fillStyle = 'rgba(110,70,30,0.5)';
      g.fillRect(x0 + 22, y0 + 162, CW - 44, 5);
      g.fillRect(x0 + 22, y0 + 120, CW - 44, 4);
      for (let k = 0; k < 26; k++) {
        const bx = x0 + 32 + rnd() * (CW - 96);
        const by = y0 + 128 + Math.floor(rnd() * 2) * 42;
        g.fillStyle = ['#c98a3c', '#b06b2a', '#e0b056', '#a85c24'][Math.floor(rnd() * 4)];
        g.beginPath();
        g.ellipse(bx, by + 16, 12 + rnd() * 6, 7 + rnd() * 3, 0, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = 'rgba(80,50,26,0.8)';
      g.fillRect(x0 + 22, y0 + 44, CW - 44, 42);
      g.fillStyle = 'rgba(255,232,170,0.9)';
      g.font = `800 24px ${KFONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('BAKERY', x0 + CW / 2, y0 + 66);
      lamps(x0 + 40, y0 + 26, CW - 80, 3, 'rgba(255,226,160,0.95)');
    } else {
      // 잡화·약국 등 밝은 매장
      shelfRow(x0 + 16, y0 + 60, CW - 32, 112, productCols, 4);
      g.fillStyle = 'rgba(255,255,255,0.5)';
      g.fillRect(x0 + 24, y0 + 190, CW * 0.6, 36);
      lamps(x0 + 40, y0 + 26, CW - 80, 2, 'rgba(255,255,255,0.95)');
    }

    // 유리 반사 하이라이트 (대각선)
    const ref = g.createLinearGradient(x0, y0, x0 + CW * 0.8, y0 + CH);
    ref.addColorStop(0, 'rgba(255,255,255,0.26)');
    ref.addColorStop(0.22, 'rgba(255,255,255,0.04)');
    ref.addColorStop(0.5, 'rgba(255,255,255,0)');
    ref.addColorStop(0.72, 'rgba(255,255,255,0.12)');
    ref.addColorStop(1, 'rgba(255,255,255,0.02)');
    g.fillStyle = ref;
    g.fillRect(x0, y0, CW, CH);
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.beginPath();
    g.moveTo(x0 + 30, y0 + CH);
    g.lineTo(x0 + 150, y0);
    g.lineTo(x0 + 190, y0);
    g.lineTo(x0 + 70, y0 + CH);
    g.closePath();
    g.fill();

    // 창틀 (세로 기둥 3 + 상·하 프레임)
    g.fillStyle = 'rgba(14,16,22,0.92)';
    for (const px of [0, 128, 256, CW - 8]) g.fillRect(x0 + px, y0, 8, CH);
    g.fillRect(x0, y0, CW, 8);
    g.fillRect(x0, y0 + CH - 9, CW, 9);
    // 아래 유리 턱 (반사)
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.fillRect(x0 + 8, y0 + CH - 22, CW - 16, 4);
    // 좌우 가장자리 어둠 (박스 깊이감)
    const edge = g.createLinearGradient(x0, 0, x0 + CW, 0);
    edge.addColorStop(0, 'rgba(0,0,0,0.34)');
    edge.addColorStop(0.09, 'rgba(0,0,0,0)');
    edge.addColorStop(0.91, 'rgba(0,0,0,0)');
    edge.addColorStop(1, 'rgba(0,0,0,0.34)');
    g.fillStyle = edge;
    g.fillRect(x0, y0, CW, CH);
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

// ── 건물 외벽 스타일 8종 (타일: 창 4 × 층 4) ──────────────────────
export function makeFacadeStyles() {
  const N = 256;
  const styles = [];
  const defs = [
    { name: 'office', glassy: true, glass: 0.84, colW: 4, rowH: 4, wall: [118, 134, 154], frame: 36, glassTop: 138, glassBot: 82, litRate: 0.52, warm: 0.42, tint: [150, 178, 210] },
    { name: 'concrete', glassy: false, glass: 0.6, colW: 4, rowH: 4, wall: [198, 194, 186], frame: 52, glassTop: 116, glassBot: 66, litRate: 0.42, warm: 0.65, tint: [206, 202, 194], ac: 0.22, seam: true },
    { name: 'brick', glassy: false, glass: 0.48, colW: 4, rowH: 4, wall: [162, 88, 66], frame: 40, glassTop: 104, glassBot: 60, litRate: 0.4, warm: 0.8, tint: [178, 104, 78], brick: true, ac: 0.16 },
    { name: 'dark', glassy: true, glass: 0.8, colW: 4, rowH: 4, wall: [86, 94, 108], frame: 22, glassTop: 112, glassBot: 56, litRate: 0.4, warm: 0.4, tint: [96, 106, 122] },
    { name: 'white', glassy: false, glass: 0.62, colW: 4, rowH: 4, wall: [232, 230, 224], frame: 46, glassTop: 130, glassBot: 80, litRate: 0.52, warm: 0.55, tint: [236, 234, 228], ac: 0.14 },
    { name: 'teal', glassy: true, glass: 0.86, colW: 4, rowH: 4, wall: [104, 130, 140], frame: 28, glassTop: 152, glassBot: 90, litRate: 0.48, warm: 0.32, tint: [118, 156, 168] },
    { name: 'apt', glassy: false, glass: 0.58, colW: 4, rowH: 4, wall: [208, 196, 176], frame: 228, glassTop: 122, glassBot: 74, litRate: 0.46, warm: 0.74, tint: [214, 202, 182], rail: true, ac: 0.12 },
    { name: 'curtain', glassy: true, glass: 0.88, colW: 4, rowH: 4, wall: [86, 110, 140], frame: 26, glassTop: 144, glassBot: 84, litRate: 0.44, warm: 0.3, tint: [104, 138, 176] },
  ];
  defs.forEach((def, si) => {
    const rnd = mulberry32(500 + si * 37);
    const { c, g } = makeCanvas(N, N);
    const { c: ce, g: ge } = makeCanvas(N, N);
    // 벽 기본색
    g.fillStyle = `rgb(${def.wall[0]},${def.wall[1]},${def.wall[2]})`;
    g.fillRect(0, 0, N, N);
    ge.fillStyle = '#000000';
    ge.fillRect(0, 0, N, N);
    // 벽 얼룩·노화
    if (!def.brick) {
      for (let k = 0; k < 60; k++) {
        g.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,255,255'},${0.02 + rnd() * 0.04})`;
        g.fillRect(rnd() * N, rnd() * N, 10 + rnd() * 40, 6 + rnd() * 26);
      }
    }
    // 벽돌 줄눈 + 벽돌 한 장씩 색 변화
    if (def.brick) {
      const bh = 8, bw = 22;
      for (let row = 0; row * bh < N; row++) {
        const off = row % 2 ? bw / 2 : 0;
        for (let col = -1; col * bw < N; col++) {
          const bx = col * bw + off;
          const v = (rnd() - 0.5) * 26;
          g.fillStyle = `rgba(${def.wall[0] + v},${def.wall[1] + v * 0.7},${def.wall[2] + v * 0.5},0.85)`;
          g.fillRect(bx + 1, row * bh + 1, bw - 2, bh - 2);
        }
        g.fillStyle = 'rgba(214,208,198,0.5)';
        g.fillRect(0, row * bh, N, 1.4);
      }
      for (let col = 0; col < N; col += bw) {
        g.fillStyle = 'rgba(214,208,198,0.32)';
        g.fillRect(col, 0, 1.1, N);
      }
    }
    // 콘크리트 이음줄
    if (def.seam) {
      g.strokeStyle = 'rgba(0,0,0,0.14)';
      g.lineWidth = 1.4;
      for (let k = 0; k <= 4; k++) {
        g.beginPath();
        g.moveTo(0, k * (N / 4));
        g.lineTo(N, k * (N / 4));
        g.stroke();
      }
      for (let k = 0; k <= 4; k++) {
        g.beginPath();
        g.moveTo(k * (N / 4), 0);
        g.lineTo(k * (N / 4), N);
        g.stroke();
      }
    }
    const cw = N / def.colW;
    const ch = N / def.rowH;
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
        // 창틀 (양각 느낌)
        g.fillStyle = `rgb(${def.frame},${def.frame},${def.frame + 4})`;
        g.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
        g.fillStyle = 'rgba(0,0,0,0.28)';
        g.fillRect(wx - 4, wy + wh + 3, ww + 8, 2);
        // 유리
        const gr = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
        gr.addColorStop(0, `rgb(${def.glassTop},${def.glassTop + 6},${def.glassTop + 16})`);
        gr.addColorStop(0.55, `rgb(${def.glassBot + 14},${def.glassBot + 18},${def.glassBot + 30})`);
        gr.addColorStop(1, `rgb(${def.glassBot},${def.glassBot + 6},${def.glassBot + 18})`);
        g.fillStyle = gr;
        g.fillRect(wx, wy, ww, wh);
        // 반사 하이라이트
        g.fillStyle = 'rgba(255,255,255,0.15)';
        g.beginPath();
        g.moveTo(wx, wy + wh * 0.55);
        g.lineTo(wx + ww * 0.65, wy);
        g.lineTo(wx + ww * 0.9, wy);
        g.lineTo(wx, wy + wh * 0.95);
        g.closePath();
        g.fill();
        // 창틀 십자 / 발코니 난간
        if (def.name === 'concrete' || def.name === 'white') {
          g.fillStyle = `rgb(${def.frame},${def.frame},${def.frame + 4})`;
          g.fillRect(wx + ww / 2 - 1.5, wy, 3, wh);
        }
        if (def.rail) {
          g.fillStyle = 'rgba(52,56,64,0.85)';
          g.fillRect(wx, wy + wh * 0.62, ww, 2.5);
          g.fillRect(wx, wy + wh * 0.8, ww, 2.5);
          for (let k = 0; k <= 6; k++) g.fillRect(wx + (ww / 6) * k - 1, wy + wh * 0.62, 2, wh * 0.38);
        }
        if (def.name === 'curtain' || def.name === 'office') {
          // 커튼월 멀리언
          g.fillStyle = `rgba(${def.frame},${def.frame},${def.frame + 6},0.9)`;
          g.fillRect(wx + ww / 2 - 1, wy, 2, wh);
          g.fillRect(wx, wy + wh / 2 - 1, ww, 2);
        }
        // 창밖 에어컨 실외기 (한국 아파트·상가 디테일)
        if (def.ac && rnd() < def.ac) {
          const ax = wx + ww * (0.15 + rnd() * 0.45);
          const ay = wy + wh + 5;
          g.fillStyle = '#d9dce0';
          g.fillRect(ax, ay, 20, 13);
          g.fillStyle = 'rgba(40,44,50,0.85)';
          g.fillRect(ax + 2, ay + 2, 11, 9);
          g.fillRect(ax + 15, ay + 3, 3, 7);
          g.fillStyle = 'rgba(0,0,0,0.25)';
          g.fillRect(ax, ay + 13, 20, 2);
        }
        // 불 켜진 창
        const lit = rnd() < def.litRate;
        if (lit) {
          const warm = rnd() < def.warm;
          const b = 0.5 + rnd() * 0.45;
          const col = warm
            ? [255, Math.round(205 + rnd() * 30), Math.round(120 + rnd() * 60)]
            : [Math.round(170 + rnd() * 50), Math.round(210 + rnd() * 30), 255];
          ge.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${b})`;
          ge.fillRect(wx, wy, ww, wh);
          // 불 켜진 방 내부 가구 실루엣
          ge.fillStyle = 'rgba(0,0,0,0.38)';
          ge.fillRect(wx, wy + wh * (0.55 + rnd() * 0.25), ww, wh * 0.5);
          // 커튼/블라인드 실루엣
          ge.fillStyle = 'rgba(0,0,0,0.2)';
          ge.fillRect(wx, wy, ww, wh * (0.12 + rnd() * 0.2));
          // 창틀 가림
          ge.fillStyle = '#000000';
          ge.fillRect(wx + ww / 2 - 1.5, wy, 3, wh);
          ge.fillRect(wx, wy, ww, 2);
        }
      }
    }
    styles.push({
      name: def.name,
      glassy: def.glassy,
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
  const W = 512;
  const H = 256;
  const { c, g } = makeCanvas(W, H);
  const toCss = (hex) => '#' + hex.toString(16).padStart(6, '0');
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, toCss(preset.envTop));
  grd.addColorStop(0.42, toCss(preset.envHorizon));
  grd.addColorStop(0.56, toCss(preset.envGround));
  grd.addColorStop(1, toCss(preset.envGround));
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  // 구름 띠 (반사에 구름이 살짝 비치게)
  const rnd = mulberry32(31 + preset.id.length * 7);
  const cloudA = (preset.cloudAmt ?? 0) * 0.55;
  if (cloudA > 0.02) {
    for (let i = 0; i < 26; i++) {
      const x = rnd() * W;
      const y = H * (0.08 + rnd() * 0.28);
      const rx = 26 + rnd() * 46;
      const ry = 7 + rnd() * 12;
      const rg = g.createRadialGradient(x, y, 0, x, y, rx);
      rg.addColorStop(0, toCss(preset.cloudLit ?? 0xffffff));
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = cloudA * (0.35 + rnd() * 0.5);
      g.save();
      g.translate(x, y);
      g.scale(1, ry / rx);
      g.translate(-x, -y);
      g.fillStyle = rg;
      g.fillRect(x - rx, y - rx, rx * 2, rx * 2);
      g.restore();
      g.globalAlpha = 1;
    }
  }
  // 해/달 반사점
  if (preset.discOpacity > 0.05) {
    const sx = W * (0.5 + (preset.sunDir ? preset.sunDir[0] : 0.3) * 0.2);
    const sy = H * 0.24;
    const rg = g.createRadialGradient(sx, sy, 0, sx, sy, 44);
    rg.addColorStop(0, toCss(preset.discColor));
    rg.addColorStop(0.3, toCss(preset.discColor) + '88');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg;
    g.fillRect(sx - 50, sy - 50, 100, 100);
  }
  if (preset.wet > 0.05 || preset.id === 'night') {
    // 수평선 근처 도시 불빛 뭉치
    for (let i = 0; i < 30; i++) {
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
    // 간판 재질감: 위 하이라이트, 아래 그늘
    const sh = g.createLinearGradient(x, y, x, y + CELL_H);
    sh.addColorStop(0, 'rgba(255,255,255,0.18)');
    sh.addColorStop(0.45, 'rgba(255,255,255,0)');
    sh.addColorStop(1, 'rgba(0,0,0,0.22)');
    g.fillStyle = sh;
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

// ── 노면 디테일 아틀라스 (2×2: 맨홀 · 30 · 50 · 직진 화살표) ─────
export function makeRoadMarkAtlas() {
  const CELL = 256;
  const { c, g } = makeCanvas(CELL * 2, CELL * 2);
  const cells = [];
  // 0: 맨홀 뚜껑
  {
    const x = 0, y = 0;
    const cx = x + 128, cy = y + 128;
    const rg = g.createRadialGradient(cx, cy, 10, cx, cy, 120);
    rg.addColorStop(0, 'rgba(58,58,62,0.96)');
    rg.addColorStop(0.78, 'rgba(44,44,48,0.96)');
    rg.addColorStop(0.86, 'rgba(22,22,24,0.9)');
    rg.addColorStop(0.93, 'rgba(92,90,86,0.55)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg;
    g.beginPath();
    g.arc(cx, cy, 124, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(20,20,22,0.85)';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(cx, cy, 92, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 3;
    g.beginPath();
    g.arc(cx, cy, 58, 0, Math.PI * 2);
    g.stroke();
    // 격자 무늬
    g.lineWidth = 4;
    for (let k = -3; k <= 3; k++) {
      const o = k * 26;
      const h = Math.sqrt(Math.max(0, 92 * 92 - o * o));
      g.beginPath();
      g.moveTo(cx + o, cy - h);
      g.lineTo(cx + o, cy + h);
      g.moveTo(cx - h, cy + o);
      g.lineTo(cx + h, cy + o);
      g.stroke();
    }
    // 중앙 맨홀 자국
    g.fillStyle = 'rgba(112,112,118,0.8)';
    g.beginPath();
    g.arc(cx, cy, 16, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(180,180,186,0.35)';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(cx - 8, cy - 8, 100, Math.PI * 0.9, Math.PI * 1.45);
    g.stroke();
    cells.push({ u0: 0, v1: 1, u1: 0.5, v0: 0.5 });
  }
  // 1: 30, 2: 50, 3: 직진 화살표
  const drawText = (txt, cx, cy, size) => {
    g.save();
    g.translate(cx, cy);
    // 도로 표시는 진행 방향(위 → 아래로 읽기)을 위해 세로로 긴 숫자
    g.scale(0.72, 1.55);
    g.font = `900 ${size}px ${KFONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(255,255,255,0.94)';
    g.fillText(txt, 0, 0);
    g.restore();
  };
  drawText('30', 256 + 128, 128, 150);
  drawText('50', 128, 256 + 128, 150);
  {
    // 직진 화살표 (위쪽이 진행 방향)
    const cx = 256 + 128, cy = 256 + 128;
    g.fillStyle = 'rgba(255,255,255,0.94)';
    g.beginPath();
    g.moveTo(cx, cy - 110);
    g.lineTo(cx + 62, cy - 20);
    g.lineTo(cx + 24, cy - 20);
    g.lineTo(cx + 24, cy + 108);
    g.lineTo(cx - 24, cy + 108);
    g.lineTo(cx - 24, cy - 20);
    g.lineTo(cx - 62, cy - 20);
    g.closePath();
    g.fill();
  }
  cells.push({ u0: 0.5, v1: 1, u1: 1, v0: 0.5 });
  cells.push({ u0: 0, v1: 0.5, u1: 0.5, v0: 0 });
  cells.push({ u0: 0.5, v1: 0.5, u1: 1, v0: 0 });
  const tex = canvasTexture(c, { aniso: 4 });
  return { tex, cells };
}

// ── 부드러운 원형 링 (픽업 존 펄스) ────────────────────────────────
export function makeRingTex(size = 128) {
  const { c, g } = makeCanvas(size, size);
  const r = size / 2;
  const grd = g.createRadialGradient(r, r, 0, r, r, r);
  grd.addColorStop(0.0, 'rgba(255,255,255,0)');
  grd.addColorStop(0.58, 'rgba(255,255,255,0)');
  grd.addColorStop(0.72, 'rgba(255,255,255,0.95)');
  grd.addColorStop(0.82, 'rgba(255,255,255,0.75)');
  grd.addColorStop(0.93, 'rgba(255,255,255,0.1)');
  grd.addColorStop(1.0, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  return canvasTexture(c, { wrap: true });
}

// ── 마커 핀 (물방울 모양 위치 표시) ────────────────────────────────
export function makePinTex(w = 128, h = 192) {
  const { c, g } = makeCanvas(w, h);
  const cx = w / 2, cy = 74, r = 54;
  const drawPin = (fill, offX = 0, offY = 0) => {
    g.fillStyle = fill;
    g.beginPath();
    g.arc(cx + offX, cy + offY, r, Math.PI * 0.86, Math.PI * 0.14, false);
    g.lineTo(cx + offX, h - 12 + offY);
    g.closePath();
    g.fill();
  };
  // 부드러운 그림자
  g.filter = 'blur(4px)';
  drawPin('rgba(0,0,0,0.35)', 0, 5);
  g.filter = 'none';
  // 본체 (위 밝게 → 아래 살짝 그늘)
  const grd = g.createLinearGradient(0, 10, 0, h - 10);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.55, 'rgba(236,236,236,1)');
  grd.addColorStop(1, 'rgba(196,196,196,1)');
  drawPin(grd);
  // 안쪽 구멍
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  g.arc(cx, cy, 22, 0, Math.PI * 2);
  g.fill();
  g.globalCompositeOperation = 'source-over';
  // 안쪽 링
  g.strokeStyle = 'rgba(255,255,255,0.96)';
  g.lineWidth = 7;
  g.beginPath();
  g.arc(cx, cy, 29, 0, Math.PI * 2);
  g.stroke();
  return canvasTexture(c, { wrap: false });
}

// ── 버스 정류장 광고판 아틀라스 (2×2) ─────────────────────────────
export function makeBusAdAtlas() {
  const CELL = 256;
  const { c, g } = makeCanvas(CELL * 2, CELL * 2);
  const defs = [
    { bg: ['#1c4fd8', '#0e2a7a'], fg: '#ffffff', a: '진주혁신도시', b: '가을 문화축제', tag: '10.24 – 11.02' },
    { bg: ['#f6efe2', '#d9c9a8'], fg: '#2a2018', a: '지역사랑', b: '상품권 가맹점', tag: '최대 10% 할인' },
    { bg: ['#0f8a5f', '#064e38'], fg: '#ffffff', a: '진주 버스', b: '노선 안내', tag: '시내·마을버스' },
    { bg: ['#e85a2a', '#8a2a10'], fg: '#ffffff', a: '청년 일자리', b: '채용 박람회', tag: '11월 12일' },
  ];
  defs.forEach((d, i) => {
    const x = (i % 2) * CELL, y = Math.floor(i / 2) * CELL;
    const grd = g.createLinearGradient(x, y, x, y + CELL);
    grd.addColorStop(0, d.bg[0]);
    grd.addColorStop(1, d.bg[1]);
    g.fillStyle = grd;
    g.fillRect(x, y, CELL, CELL);
    // 장식 원
    g.fillStyle = 'rgba(255,255,255,0.1)';
    g.beginPath();
    g.arc(x + 198, y + 52, 64, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = d.fg;
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.font = `800 22px ${KFONT}`;
    g.fillText(d.a, x + 18, y + 26);
    g.font = `900 40px ${KFONT}`;
    g.fillText(d.b, x + 18, y + 62);
    g.font = `700 20px ${KFONT}`;
    g.fillText(d.tag, x + 18, y + 186);
    g.strokeStyle = 'rgba(255,255,255,0.36)';
    g.lineWidth = 4;
    g.strokeRect(x + 8, y + 8, CELL - 16, CELL - 16);
  });
  const tex = canvasTexture(c, { aniso: 4 });
  return { tex, cells: [{ u0: 0, v1: 1, u1: 0.5, v0: 0.5 }, { u0: 0.5, v1: 1, u1: 1, v0: 0.5 }, { u0: 0, v1: 0.5, u1: 0.5, v0: 0 }, { u0: 0.5, v1: 0.5, u1: 1, v0: 0 }] };
}

// ── 나무 보호판 (철제 그레이팅) 텍스처 ────────────────────────────
export function makeGrateTex() {
  const N = 64;
  const { c, g } = makeCanvas(N, N);
  g.fillStyle = '#3a3c40';
  g.fillRect(0, 0, N, N);
  g.strokeStyle = '#1d1f22';
  g.lineWidth = 4;
  g.strokeRect(2, 2, N - 4, N - 4);
  g.fillStyle = '#15171a';
  for (let k = 0; k < 4; k++) g.fillRect(10 + k * 12, 10, 5, N - 20);
  g.fillStyle = 'rgba(255,255,255,0.08)';
  g.fillRect(0, 0, N, 3);
  return canvasTexture(c, { wrap: true });
}

export { KFONT };

import THREE from './three.js';
import { makeCanvas, canvasTexture, mulberry32 } from './util.js';

const KFONT = `'Pretendard Variable','Pretendard','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif`;
// 발광(emissive) 맵은 절반 해상도로 다운샘플해 텍스처 메모리 절약 (발광은 저주파)
function halfCanvas(src, w, h) {
  const { c, g } = makeCanvas(w, h);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, w, h);
  return c;
}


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
      // 상단 메뉴 보드 (무문자 — 빵/음료 실루엣만)
      g.fillStyle = 'rgba(80,50,26,0.8)';
      g.fillRect(x0 + 22, y0 + 44, CW - 44, 42);
      g.fillStyle = 'rgba(255,232,170,0.75)';
      for (let k = 0; k < 5; k++) {
        g.beginPath();
        g.ellipse(x0 + 58 + k * 62, y0 + 65, 14, 7, 0, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = 'rgba(255,232,170,0.45)';
      g.fillRect(x0 + 30, y0 + 78, CW - 60, 3);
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

// ── 건물 외벽 스타일 9종 (512px 타일: 창 4 × 층 4) ────────────────
// 0 office    공공기관·오피스 유리 커튼월
// 1 concrete  화강암·라임스톤 판넬
// 2 brick     적벽돌·테라코타 저층/주택
// 3 dark      징크·다크 메탈 패널 (신축 상가)
// 4 white     아이보리 메탈·스톤 패널 (백화점·상가)
// 5 teal      청록빛 유리 오피스
// 6 apt       아파트 베란다(새시·난간·에어컨 실외기)
// 7 curtain   실버·블루 커튼월 + 수평 루버 (LH 등 혁신도시 공공기관)
// 8 school    학교 적벽돌 + 흰 층간 띠 + 수평 창호 (진양고)
export function makeFacadeStyles() {
  const N = 512, COLS = 4, ROWS = 4;
  const CW = N / COLS, CH = N / ROWS;
  const styles = [];
  const C = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const rgb = (r, g, b) => `rgb(${C(r)},${C(g)},${C(b)})`;
  const defs = [
    { name: 'office', glassy: true },
    { name: 'concrete', glassy: false },
    { name: 'brick', glassy: false },
    { name: 'dark', glassy: true },
    { name: 'white', glassy: false },
    { name: 'teal', glassy: true },
    { name: 'apt', glassy: false },
    { name: 'curtain', glassy: true },
    { name: 'school', glassy: false },
    { name: 'gobrick', glassy: false },
    { name: 'stucco', glassy: false },
  ];
  defs.forEach((def, si) => {
    const rnd = mulberry32(1400 + si * 53);
    const { c, g } = makeCanvas(N, N);
    const { c: ce, g: ge } = makeCanvas(N, N);
    ge.fillStyle = '#000000';
    ge.fillRect(0, 0, N, N);
    g.fillStyle = '#8a8a8a';
    g.fillRect(0, 0, N, N);
    // 창틀 리세스(깊이감): 상단 안쪽 그림자 + 좌측 음영 + 하단 sill 하이라이트
    const recess = (gx, gy, gw, gh) => {
      const sh = g.createLinearGradient(gx, gy, gx, gy + 9);
      sh.addColorStop(0, 'rgba(0,0,0,0.36)');
      sh.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = sh;
      g.fillRect(gx, gy, gw, 9);
      g.fillStyle = 'rgba(0,0,0,0.2)';
      g.fillRect(gx, gy, 2.5, gh);
      g.fillStyle = 'rgba(255,255,255,0.32)';
      g.fillRect(gx - 1, gy + gh + 1, gw + 2, 2);
      g.fillStyle = 'rgba(0,0,0,0.16)';
      g.fillRect(gx - 1, gy + gh + 3, gw + 2, 2);
    };

    if (def.name === 'office' || def.name === 'teal' || def.name === 'curtain') {
      const pal = {
        office: { wall: [124, 142, 164], frame: [178, 192, 208], sp: [98, 114, 134], gt: [178, 208, 238], gb: [56, 84, 122], lit: 0.44, warm: 0.32, louver: false },
        teal: { wall: [102, 140, 144], frame: [196, 212, 212], sp: [86, 124, 128], gt: [166, 218, 214], gb: [44, 92, 100], lit: 0.42, warm: 0.28, louver: false },
        curtain: { wall: [112, 136, 166], frame: [214, 224, 236], sp: [94, 116, 142], gt: [190, 214, 240], gb: [60, 94, 136], lit: 0.36, warm: 0.26, louver: true },
      }[def.name];
      g.fillStyle = rgb(...pal.wall);
      g.fillRect(0, 0, N, N);
      for (let r = 0; r < ROWS; r++) {
        for (let ci = 0; ci < COLS; ci++) {
          const x0 = ci * CW, y0 = r * CH;
          const spH = 20;
          const gx = x0 + 7, gw = CW - 14, gy = y0 + 5, gh = CH - spH - 9;
          const gg = g.createLinearGradient(gx, gy, gx + gw, gy + gh);
          gg.addColorStop(0, rgb(...pal.gt));
          gg.addColorStop(0.55, rgb((pal.gt[0] + pal.gb[0]) / 2, (pal.gt[1] + pal.gb[1]) / 2, (pal.gt[2] + pal.gb[2]) / 2));
          gg.addColorStop(1, rgb(...pal.gb));
          g.fillStyle = gg;
          g.fillRect(gx, gy, gw, gh);
          recess(gx, gy, gw, gh);
          g.save();
          g.beginPath();
          g.rect(gx, gy, gw, gh);
          g.clip();
          g.fillStyle = 'rgba(255,255,255,0.17)';
          g.beginPath();
          g.moveTo(gx - 10, gy + gh * 0.8);
          g.lineTo(gx + gw * 0.75, gy - 5);
          g.lineTo(gx + gw * 1.05, gy - 5);
          g.lineTo(gx + gw * 0.25, gy + gh * 1.05);
          g.closePath();
          g.fill();
          g.fillStyle = 'rgba(255,255,255,0.07)';
          g.beginPath();
          g.moveTo(gx + gw * 0.55, gy + gh);
          g.lineTo(gx + gw * 1.1, gy + gh * 0.1);
          g.lineTo(gx + gw * 1.1, gy + gh * 0.4);
          g.lineTo(gx + gw * 0.7, gy + gh);
          g.closePath();
          g.fill();
          if (pal.louver) {
            g.fillStyle = 'rgba(234,242,252,0.5)';
            for (let ly = gy + 6; ly < gy + gh; ly += 11) g.fillRect(gx, ly, gw, 2.2);
          }
          if (rnd() < 0.32) {
            const bh = gh * (0.2 + rnd() * 0.45);
            g.fillStyle = 'rgba(226,232,240,0.58)';
            g.fillRect(gx, gy, gw, bh);
            g.fillStyle = 'rgba(120,132,148,0.35)';
            for (let ly = gy + 3; ly < gy + bh; ly += 5) g.fillRect(gx, ly, gw, 1.2);
          }
          const lit = rnd() < pal.lit;
          if (lit) {
            const warm = rnd() < pal.warm;
            const col = warm ? [255, 208 + rnd() * 30, 128 + rnd() * 50] : [196 + rnd() * 40, 224 + rnd() * 24, 255];
            const a = 0.5 + rnd() * 0.45;
            ge.fillStyle = `rgba(${C(col[0])},${C(col[1])},${C(col[2])},${a.toFixed(2)})`;
            ge.fillRect(gx, gy, gw, gh);
            ge.fillStyle = 'rgba(0,0,0,0.34)';
            ge.fillRect(gx, gy + gh * (0.58 + rnd() * 0.2), gw, gh * 0.45);
            if (rnd() < 0.6) ge.fillRect(gx + gw * (0.1 + rnd() * 0.5), gy, gw * (0.15 + rnd() * 0.2), gh);
            g.fillStyle = warm ? 'rgba(255,214,150,0.28)' : 'rgba(200,226,255,0.24)';
            g.fillRect(gx, gy, gw, gh);
          }
          g.restore();
          g.fillStyle = rgb(...pal.sp);
          g.fillRect(x0, y0 + CH - spH - 2, CW, spH);
          g.fillStyle = 'rgba(255,255,255,0.18)';
          g.fillRect(x0, y0 + CH - spH - 2, CW, 2.5);
          g.fillStyle = 'rgba(0,0,0,0.32)';
          g.fillRect(x0, y0 + CH - 4, CW, 4);
          g.fillStyle = rgb(...pal.frame);
          g.fillRect(x0, y0, 6, CH);
          g.fillRect(x0 + CW - 6, y0, 6, CH);
          g.fillRect(x0, y0, CW, 4);
          g.fillRect(x0 + CW / 2 - 1.5, y0 + 4, 3, CH - spH - 4);
          g.fillStyle = 'rgba(255,255,255,0.28)';
          g.fillRect(x0 + 1, y0, 2, CH);
          g.fillStyle = 'rgba(0,0,0,0.3)';
          g.fillRect(x0 + CW - 2, y0, 2, CH);
          ge.fillStyle = '#000000';
          ge.fillRect(x0, y0, 6, CH);
          ge.fillRect(x0 + CW - 6, y0, 6, CH);
          ge.fillRect(x0, y0, CW, 4);
          ge.fillRect(x0 + CW / 2 - 2, y0 + 4, 4, CH - spH - 4);
          ge.fillRect(x0, y0 + CH - spH - 2, CW, spH + 2);
        }
      }
    } else if (def.name === 'apt') {
      const wall = [232, 224, 208];
      g.fillStyle = rgb(...wall);
      g.fillRect(0, 0, N, N);
      for (let k = 0; k < 500; k++) {
        g.fillStyle = `rgba(${rnd() < 0.5 ? '255,255,255' : '90,80,70'},${(0.02 + rnd() * 0.03).toFixed(3)})`;
        g.fillRect(rnd() * N, rnd() * N, 6 + rnd() * 18, 4 + rnd() * 10);
      }
      for (let r = 0; r < ROWS; r++) {
        for (let ci = 0; ci < COLS; ci++) {
          const x0 = ci * CW, y0 = r * CH;
          g.fillStyle = 'rgba(120,110,96,0.35)';
          g.fillRect(x0, y0, 3, CH);
          g.fillStyle = 'rgba(255,255,255,0.4)';
          g.fillRect(x0 + 3, y0, 2, CH);
          const isSmall = rnd() < 0.22;
          const gx = x0 + (isSmall ? 22 : 12), gw = CW - (isSmall ? 44 : 24);
          const gy = y0 + 16, gh = Math.round(CH * (isSmall ? 0.42 : 0.6));
          g.fillStyle = '#e9e8e4';
          g.fillRect(gx - 4, gy - 4, gw + 8, gh + 8);
          g.fillStyle = '#8e949c';
          g.fillRect(gx - 4, gy + gh + 3, gw + 8, 3);
          const gg = g.createLinearGradient(gx, gy, gx + gw, gy + gh);
          const skyMix = rnd() * 0.35;
          gg.addColorStop(0, rgb(150 + skyMix * 40, 180 + skyMix * 30, 212 + skyMix * 20));
          gg.addColorStop(0.55, rgb(104, 130, 160));
          gg.addColorStop(1, rgb(58, 78, 104));
          g.fillStyle = gg;
          g.fillRect(gx, gy, gw, gh);
          recess(gx, gy, gw, gh);
          g.fillStyle = '#ecebe6';
          g.fillRect(gx, gy, 4, gh);
          g.fillRect(gx + gw - 4, gy, 4, gh);
          g.fillRect(gx + gw / 2 - 3, gy, 6, gh);
          g.fillRect(gx, gy, gw, 4);
          g.fillStyle = 'rgba(255,255,255,0.18)';
          g.beginPath();
          g.moveTo(gx + 4, gy + gh * 0.75);
          g.lineTo(gx + gw * 0.55, gy + 4);
          g.lineTo(gx + gw * 0.78, gy + 4);
          g.lineTo(gx + 4, gy + gh * 0.95);
          g.closePath();
          g.fill();
          if (!isSmall && rnd() < 0.55) {
            const cw1 = gw * (0.18 + rnd() * 0.22);
            g.fillStyle = rnd() < 0.5 ? 'rgba(244,238,224,0.82)' : 'rgba(196,206,220,0.7)';
            g.fillRect(gx + 4, gy + 4, cw1, gh - 4);
            g.fillRect(gx + gw - 4 - cw1 * (0.7 + rnd() * 0.3), gy + 4, cw1 * 0.8, gh - 4);
            g.fillStyle = 'rgba(120,110,96,0.25)';
            for (let cx = gx + 8; cx < gx + cw1; cx += 7) g.fillRect(cx, gy + 4, 1.5, gh - 4);
          }
          if (isSmall && rnd() < 0.4) {
            g.fillStyle = 'rgba(236,236,232,0.75)';
            g.fillRect(gx + 4, gy + 4, gw - 8, gh * 0.45);
          }
          const lit = rnd() < 0.4;
          if (lit) {
            const warm = rnd() < 0.82;
            const col = warm ? [255, 208 + rnd() * 28, 136 + rnd() * 40] : [196, 222, 250];
            const a = 0.45 + rnd() * 0.42;
            ge.fillStyle = `rgba(${C(col[0])},${C(col[1])},${C(col[2])},${a.toFixed(2)})`;
            ge.fillRect(gx + 4, gy + 4, gw - 8, gh - 4);
            ge.fillStyle = 'rgba(0,0,0,0.35)';
            ge.fillRect(gx + 4, gy + gh * (0.62 + rnd() * 0.14), gw - 8, gh * 0.4);
            if (rnd() < 0.5) ge.fillRect(gx + gw * 0.58, gy + 4, gw * 0.2, gh * 0.6);
            g.fillStyle = warm ? 'rgba(255,214,152,0.28)' : 'rgba(196,224,255,0.22)';
            g.fillRect(gx + 4, gy + 4, gw - 8, gh - 4);
          }
          ge.fillStyle = '#000000';
          ge.fillRect(gx - 4, gy - 4, gw + 8, 4);
          ge.fillRect(gx - 4, gy - 4, 4, gh + 8);
          ge.fillRect(gx + gw, gy - 4, 4, gh + 8);
          ge.fillRect(gx + gw / 2 - 3, gy, 6, gh);
          ge.fillRect(gx, gy, gw, 4);
          const ry0 = isSmall ? gy + gh + 8 : y0 + CH - 30;
          g.fillStyle = 'rgba(210,214,220,0.5)';
          g.fillRect(x0 + 8, ry0, CW - 16, 16);
          g.fillStyle = 'rgba(240,240,236,0.7)';
          g.fillRect(x0 + 8, ry0, CW - 16, 3);
          g.fillStyle = 'rgba(96,104,116,0.75)';
          for (let k = 0; k <= 6; k++) g.fillRect(x0 + 8 + ((CW - 16) / 6) * k, ry0, 2, 16);
          g.fillStyle = 'rgba(96,86,72,0.22)';
          g.fillRect(x0, y0 + CH - 10, CW, 10);
          g.fillStyle = 'rgba(255,255,255,0.28)';
          g.fillRect(x0, y0 + CH - 10, CW, 2);
          if (rnd() < 0.34) {
            const ax = x0 + CW - 42 - rnd() * 14, ay = y0 + CH - 20 - rnd() * 4;
            g.fillStyle = 'rgba(0,0,0,0.25)';
            g.fillRect(ax, ay + 15, 28, 3);
            g.fillStyle = '#d9dcdf';
            g.fillRect(ax, ay, 28, 15);
            g.fillStyle = '#8f959e';
            g.fillRect(ax + 3, ay + 3, 10, 9);
            g.beginPath();
            g.arc(ax + 8, ay + 7.5, 3.6, 0, 6.3);
            g.fillStyle = '#4c525c';
            g.fill();
            g.fillStyle = '#b9bec6';
            g.fillRect(ax + 16, ay + 3, 9, 9);
          }
        }
      }
    } else if (def.name === 'school') {
      g.fillStyle = rgb(170, 96, 68);
      g.fillRect(0, 0, N, N);
      const bh = 8, bw = 22;
      for (let row = 0; row * bh < N; row++) {
        const off = row % 2 ? bw / 2 : 0;
        for (let col = -1; col * bw < N; col++) {
          const v = (rnd() - 0.5) * 26;
          g.fillStyle = `rgba(${C(180 + v)},${C(102 + v * 0.6)},${C(72 + v * 0.45)},0.9)`;
          g.fillRect(col * bw + off + 1, row * bh + 1, bw - 2, bh - 2);
        }
        g.fillStyle = 'rgba(228,214,198,0.55)';
        g.fillRect(0, row * bh, N, 1.2);
      }
      for (let r = 0; r < ROWS; r++) {
        for (let ci = 0; ci < COLS; ci++) {
          const x0 = ci * CW, y0 = r * CH;
          const gx = x0 + 8, gw = CW - 16, gy = y0 + 22, gh = Math.round(CH * 0.52);
          g.fillStyle = '#f0efe9';
          g.fillRect(gx - 5, gy - 5, gw + 10, gh + 10);
          g.fillStyle = '#d5d3cc';
          g.fillRect(gx - 6, gy + gh + 4, gw + 12, 4);
          const gg = g.createLinearGradient(gx, gy, gx + gw, gy + gh);
          gg.addColorStop(0, rgb(168, 196, 222));
          gg.addColorStop(0.6, rgb(108, 138, 168));
          gg.addColorStop(1, rgb(66, 90, 118));
          g.fillStyle = gg;
          g.fillRect(gx, gy, gw, gh);
          recess(gx, gy, gw, gh);
          g.fillStyle = 'rgba(255,255,255,0.16)';
          g.beginPath();
          g.moveTo(gx, gy + gh * 0.8);
          g.lineTo(gx + gw * 0.6, gy);
          g.lineTo(gx + gw * 0.84, gy);
          g.lineTo(gx, gy + gh);
          g.closePath();
          g.fill();
          g.fillStyle = '#f2f1ec';
          g.fillRect(gx + gw / 3 - 2, gy, 4, gh);
          g.fillRect(gx + (gw * 2) / 3 - 2, gy, 4, gh);
          g.fillRect(gx, gy + gh * 0.42, gw, 3);
          if (rnd() < 0.5) {
            g.fillStyle = rnd() < 0.5 ? 'rgba(244,240,230,0.7)' : 'rgba(206,216,228,0.55)';
            g.fillRect(gx + 2, gy + 2, gw * (0.14 + rnd() * 0.2), gh - 4);
          }
          if (rnd() < 0.3) {
            g.fillStyle = 'rgba(232,232,226,0.6)';
            g.fillRect(gx + 2, gy + 2, gw - 4, gh * (0.2 + rnd() * 0.3));
          }
          const lit = rnd() < 0.26;
          if (lit) {
            ge.fillStyle = `rgba(255,226,178,${(0.45 + rnd() * 0.3).toFixed(2)})`;
            ge.fillRect(gx, gy, gw, gh);
            ge.fillStyle = 'rgba(0,0,0,0.3)';
            ge.fillRect(gx, gy + gh * 0.68, gw, gh * 0.32);
            ge.fillStyle = '#000000';
            ge.fillRect(gx + gw / 3 - 2, gy, 4, gh);
            ge.fillRect(gx + (gw * 2) / 3 - 2, gy, 4, gh);
            ge.fillRect(gx, gy + gh * 0.42, gw, 3);
            g.fillStyle = 'rgba(255,226,170,0.22)';
            g.fillRect(gx, gy, gw, gh);
          }
          ge.fillStyle = '#000000';
          ge.fillRect(gx - 6, gy - 6, gw + 12, 6);
          ge.fillRect(gx - 6, gy - 6, 6, gh + 12);
          ge.fillRect(gx + gw, gy - 6, 6, gh + 12);
          g.fillStyle = '#efede6';
          g.fillRect(x0, y0 + CH - 13, CW, 13);
          g.fillStyle = 'rgba(0,0,0,0.16)';
          g.fillRect(x0, y0 + CH - 15, CW, 2);
          g.fillStyle = 'rgba(255,255,255,0.5)';
          g.fillRect(x0, y0 + CH - 13, CW, 2);
          ge.fillStyle = '#000000';
          ge.fillRect(x0, y0 + CH - 15, CW, 15);
          g.fillStyle = '#f1f0ea';
          g.fillRect(gx - 4, gy - 4, 4, gh + 8);
          g.fillRect(gx + gw, gy - 4, 4, gh + 8);
        }
      }
    } else if (def.name === 'brick') {
      g.fillStyle = rgb(156, 86, 62);
      g.fillRect(0, 0, N, N);
      const bh = 8, bw = 20;
      for (let row = 0; row * bh < N; row++) {
        const off = row % 2 ? bw / 2 : 0;
        for (let col = -1; col * bw < N; col++) {
          const v = (rnd() - 0.5) * 26;
          g.fillStyle = `rgba(${C(162 + v)},${C(90 + v * 0.6)},${C(64 + v * 0.45)},0.9)`;
          g.fillRect(col * bw + off + 1, row * bh + 1, bw - 2, bh - 2);
        }
        g.fillStyle = 'rgba(216,206,192,0.48)';
        g.fillRect(0, row * bh, N, 1.2);
      }
      for (let r = 0; r < ROWS; r++) {
        for (let ci = 0; ci < COLS; ci++) {
          const x0 = ci * CW, y0 = r * CH;
          const gx = x0 + 22, gw = CW - 44, gy = y0 + 26, gh = Math.round(CH * 0.48);
          g.fillStyle = '#ecebe6';
          g.fillRect(gx - 4, gy - 4, gw + 8, gh + 8);
          g.fillStyle = '#d9d5cc';
          g.fillRect(gx - 5, gy + gh + 3, gw + 10, 3.5);
          const gg = g.createLinearGradient(gx, gy, gx + gw, gy + gh);
          gg.addColorStop(0, rgb(166, 192, 218));
          gg.addColorStop(0.6, rgb(102, 130, 160));
          gg.addColorStop(1, rgb(64, 86, 112));
          g.fillStyle = gg;
          g.fillRect(gx, gy, gw, gh);
          recess(gx, gy, gw, gh);
          g.fillStyle = 'rgba(255,255,255,0.16)';
          g.beginPath();
          g.moveTo(gx, gy + gh * 0.8);
          g.lineTo(gx + gw * 0.6, gy);
          g.lineTo(gx + gw * 0.85, gy);
          g.lineTo(gx, gy + gh);
          g.closePath();
          g.fill();
          g.fillStyle = '#efece5';
          g.fillRect(gx + gw / 2 - 1.5, gy, 3, gh);
          g.fillRect(gx, gy + gh * 0.45, gw, 2.5);
          if (rnd() < 0.45) {
            g.fillStyle = rnd() < 0.5 ? 'rgba(244,240,230,0.7)' : 'rgba(206,216,228,0.5)';
            g.fillRect(gx + 2, gy + 2, gw * (0.16 + rnd() * 0.25), gh - 4);
          }
          const lit = rnd() < 0.34;
          if (lit) {
            const warm = rnd() < 0.75;
            const col = warm ? [255, 210, 144] : [198, 222, 248];
            ge.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${(0.42 + rnd() * 0.42).toFixed(2)})`;
            ge.fillRect(gx, gy, gw, gh);
            ge.fillStyle = 'rgba(0,0,0,0.34)';
            ge.fillRect(gx, gy + gh * (0.58 + rnd() * 0.2), gw, gh * 0.42);
            ge.fillStyle = '#000000';
            ge.fillRect(gx + gw / 2 - 2, gy, 4, gh);
            ge.fillRect(gx, gy + gh * 0.45, gw, 3);
            g.fillStyle = warm ? 'rgba(255,212,150,0.2)' : 'rgba(200,224,255,0.16)';
            g.fillRect(gx, gy, gw, gh);
          }
          ge.fillStyle = '#000000';
          ge.fillRect(gx - 5, gy - 5, gw + 10, 5);
          ge.fillRect(gx - 5, gy - 5, 5, gh + 10);
          ge.fillRect(gx + gw, gy - 5, 5, gh + 10);
          if (rnd() < 0.16) {
            const ax = x0 + 14 + rnd() * (CW - 68), ay = y0 + CH - 24;
            g.fillStyle = '#d9dce0';
            g.fillRect(ax, ay, 24, 14);
            g.fillStyle = '#474d56';
            g.fillRect(ax + 3, ay + 3, 10, 8);
            g.fillStyle = 'rgba(0,0,0,0.22)';
            g.fillRect(ax, ay + 14, 24, 2);
          }
          g.fillStyle = 'rgba(0,0,0,0.16)';
          g.fillRect(x0, y0 + CH - 3, CW, 3);
        }
      }
    } else if (def.name === 'concrete') {
      const base = [204, 199, 189];
      g.fillStyle = rgb(...base);
      g.fillRect(0, 0, N, N);
      for (let k = 0; k < 6000; k++) {
        const v = (rnd() - 0.5) * 34;
        g.fillStyle = `rgba(${C(base[0] + v)},${C(base[1] + v)},${C(base[2] + v)},0.5)`;
        g.fillRect(rnd() * N, rnd() * N, 1 + rnd() * 2, 1 + rnd() * 2);
      }
      g.fillStyle = 'rgba(70,68,64,0.26)';
      for (let k = 0; k <= ROWS; k++) g.fillRect(0, k * CH - 1, N, 2);
      for (let k = 0; k <= COLS; k++) g.fillRect(k * CW - 1, 0, 2, N);
      for (let r = 0; r < ROWS; r++) {
        for (let ci = 0; ci < COLS; ci++) {
          const x0 = ci * CW, y0 = r * CH;
          const gx = x0 + 24, gw = CW - 48, gy = y0 + 26, gh = Math.round(CH * 0.48);
          g.fillStyle = '#444a54';
          g.fillRect(gx - 4, gy - 4, gw + 8, gh + 8);
          g.fillStyle = 'rgba(0,0,0,0.26)';
          g.fillRect(gx - 4, gy + gh + 4, gw + 8, 2.5);
          const gg = g.createLinearGradient(gx, gy, gx + gw, gy + gh);
          gg.addColorStop(0, rgb(168, 196, 222));
          gg.addColorStop(0.6, rgb(102, 130, 158));
          gg.addColorStop(1, rgb(68, 90, 116));
          g.fillStyle = gg;
          g.fillRect(gx, gy, gw, gh);
          recess(gx, gy, gw, gh);
          g.fillStyle = 'rgba(255,255,255,0.14)';
          g.beginPath();
          g.moveTo(gx, gy + gh * 0.8);
          g.lineTo(gx + gw * 0.6, gy);
          g.lineTo(gx + gw * 0.85, gy);
          g.lineTo(gx, gy + gh);
          g.closePath();
          g.fill();
          g.fillStyle = '#4a505a';
          g.fillRect(gx + gw / 2 - 1.5, gy, 3, gh);
          g.fillRect(gx, gy + gh * 0.45, gw, 2.5);
          if (rnd() < 0.4) {
            g.fillStyle = 'rgba(236,232,222,0.6)';
            g.fillRect(gx + 1, gy + 1, gw * (0.25 + rnd() * 0.4), gh - 2);
          }
          const lit = rnd() < 0.42;
          if (lit) {
            const warm = rnd() < 0.62;
            const col = warm ? [255, 212, 146] : [204, 226, 250];
            ge.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${(0.45 + rnd() * 0.45).toFixed(2)})`;
            ge.fillRect(gx, gy, gw, gh);
            ge.fillStyle = 'rgba(0,0,0,0.34)';
            ge.fillRect(gx, gy + gh * (0.55 + rnd() * 0.22), gw, gh * 0.45);
            ge.fillStyle = '#000000';
            ge.fillRect(gx + gw / 2 - 2, gy, 4, gh);
            ge.fillRect(gx, gy + gh * 0.45, gw, 3);
            g.fillStyle = warm ? 'rgba(255,212,150,0.22)' : 'rgba(200,224,255,0.18)';
            g.fillRect(gx, gy, gw, gh);
          }
          ge.fillStyle = '#000000';
          ge.fillRect(gx - 5, gy - 5, gw + 10, 5);
          ge.fillRect(gx - 5, gy - 5, 5, gh + 10);
          ge.fillRect(gx + gw, gy - 5, 5, gh + 10);
          if (rnd() < 0.24) {
            const ax = x0 + 14 + rnd() * (CW - 72), ay = y0 + CH - 24;
            g.fillStyle = '#d9dce0';
            g.fillRect(ax, ay, 26, 15);
            g.fillStyle = '#474d56';
            g.fillRect(ax + 3, ay + 3, 11, 9);
            g.fillStyle = 'rgba(0,0,0,0.22)';
            g.fillRect(ax, ay + 15, 26, 2);
          }
        }
      }
    } else if (def.name === 'white') {
      const base = [236, 231, 220];
      g.fillStyle = rgb(...base);
      g.fillRect(0, 0, N, N);
      for (let x = 0; x < N; x += 8) {
        g.fillStyle = (x / 8) % 2 ? 'rgba(255,255,255,0.18)' : 'rgba(120,110,96,0.08)';
        g.fillRect(x, 0, 4, N);
      }
      g.fillStyle = 'rgba(120,116,108,0.24)';
      for (let k = 0; k <= ROWS; k++) g.fillRect(0, k * CH - 1, N, 2);
      for (let k = 0; k <= COLS; k++) g.fillRect(k * CW - 1, 0, 2, N);
      for (let r = 0; r < ROWS; r++) {
        for (let ci = 0; ci < COLS; ci++) {
          const x0 = ci * CW, y0 = r * CH;
          const gx = x0 + 30, gw = CW - 60, gy = y0 + 28, gh = Math.round(CH * 0.48);
          g.fillStyle = '#3c424c';
          g.fillRect(gx - 4, gy - 4, gw + 8, gh + 8);
          g.fillStyle = 'rgba(0,0,0,0.22)';
          g.fillRect(gx - 4, gy + gh + 4, gw + 8, 2.5);
          const gg = g.createLinearGradient(gx, gy, gx + gw, gy + gh);
          gg.addColorStop(0, rgb(174, 200, 226));
          gg.addColorStop(0.6, rgb(108, 136, 164));
          gg.addColorStop(1, rgb(70, 92, 118));
          g.fillStyle = gg;
          g.fillRect(gx, gy, gw, gh);
          recess(gx, gy, gw, gh);
          g.fillStyle = 'rgba(255,255,255,0.16)';
          g.beginPath();
          g.moveTo(gx, gy + gh * 0.8);
          g.lineTo(gx + gw * 0.6, gy);
          g.lineTo(gx + gw * 0.85, gy);
          g.lineTo(gx, gy + gh);
          g.closePath();
          g.fill();
          g.fillStyle = '#404650';
          g.fillRect(gx + gw / 2 - 1.5, gy, 3, gh);
          g.fillRect(gx, gy + gh * 0.45, gw, 2.5);
          if (rnd() < 0.42) {
            g.fillStyle = 'rgba(236,232,222,0.66)';
            g.fillRect(gx + 1, gy + 1, gw * (0.2 + rnd() * 0.4), gh - 2);
          }
          const lit = rnd() < 0.4;
          if (lit) {
            const warm = rnd() < 0.62;
            const col = warm ? [255, 214, 150] : [204, 226, 250];
            ge.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${(0.45 + rnd() * 0.45).toFixed(2)})`;
            ge.fillRect(gx, gy, gw, gh);
            ge.fillStyle = 'rgba(0,0,0,0.34)';
            ge.fillRect(gx, gy + gh * (0.58 + rnd() * 0.2), gw, gh * 0.42);
            ge.fillStyle = '#000000';
            ge.fillRect(gx + gw / 2 - 2, gy, 4, gh);
            ge.fillRect(gx, gy + gh * 0.45, gw, 3);
            g.fillStyle = warm ? 'rgba(255,212,150,0.2)' : 'rgba(200,224,255,0.16)';
            g.fillRect(gx, gy, gw, gh);
          }
          ge.fillStyle = '#000000';
          ge.fillRect(gx - 5, gy - 5, gw + 10, 5);
          ge.fillRect(gx - 5, gy - 5, 5, gh + 10);
          ge.fillRect(gx + gw, gy - 5, 5, gh + 10);
        }
      }
    } else if (def.name === 'dark') {
      const base = [76, 84, 98];
      g.fillStyle = rgb(...base);
      g.fillRect(0, 0, N, N);
      for (let x = 0; x < N; x += 14) {
        g.fillStyle = 'rgba(255,255,255,0.07)';
        g.fillRect(x, 0, 2, N);
        g.fillStyle = 'rgba(0,0,0,0.24)';
        g.fillRect(x + 2, 0, 2, N);
      }
      for (let k = 0; k <= ROWS; k++) {
        g.fillStyle = 'rgba(0,0,0,0.3)';
        g.fillRect(0, k * CH - 2, N, 4);
      }
      for (let r = 0; r < ROWS; r++) {
        for (let ci = 0; ci < COLS; ci++) {
          const x0 = ci * CW, y0 = r * CH;
          const gx = x0 + 10, gw = CW - 20, gy = y0 + 30, gh = Math.round(CH * 0.48);
          g.fillStyle = '#1c2028';
          g.fillRect(gx - 4, gy - 4, gw + 8, gh + 8);
          g.fillStyle = '#2a2f3a';
          g.fillRect(gx - 4, gy + gh + 4, gw + 8, 4);
          const gg = g.createLinearGradient(gx, gy, gx + gw, gy + gh);
          gg.addColorStop(0, rgb(92, 126, 160));
          gg.addColorStop(0.55, rgb(48, 72, 102));
          gg.addColorStop(1, rgb(26, 42, 64));
          g.fillStyle = gg;
          g.fillRect(gx, gy, gw, gh);
          recess(gx, gy, gw, gh);
          g.fillStyle = 'rgba(255,255,255,0.14)';
          g.beginPath();
          g.moveTo(gx, gy + gh * 0.82);
          g.lineTo(gx + gw * 0.58, gy);
          g.lineTo(gx + gw * 0.84, gy);
          g.lineTo(gx, gy + gh);
          g.closePath();
          g.fill();
          g.fillStyle = '#20242c';
          g.fillRect(gx + gw / 2 - 2, gy, 4, gh);
          g.fillRect(gx, gy, gw, 3);
          if (rnd() < 0.3) {
            g.fillStyle = 'rgba(220,228,238,0.5)';
            g.fillRect(gx + 2, gy + 2, gw * (0.15 + rnd() * 0.35), gh - 4);
          }
          const lit = rnd() < 0.38;
          if (lit) {
            const warm = rnd() < 0.34;
            const col = warm ? [255, 212, 150] : [186, 220, 252];
            ge.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${(0.4 + rnd() * 0.42).toFixed(2)})`;
            ge.fillRect(gx, gy, gw, gh);
            ge.fillStyle = 'rgba(0,0,0,0.36)';
            ge.fillRect(gx, gy + gh * (0.56 + rnd() * 0.22), gw, gh * 0.44);
            ge.fillStyle = '#000000';
            ge.fillRect(gx + gw / 2 - 2, gy, 4, gh);
            ge.fillRect(gx, gy, gw, 3);
            g.fillStyle = warm ? 'rgba(255,212,150,0.2)' : 'rgba(190,222,255,0.18)';
            g.fillRect(gx, gy, gw, gh);
          }
          ge.fillStyle = '#000000';
          ge.fillRect(gx - 5, gy - 5, gw + 10, 5);
          ge.fillRect(gx - 5, gy - 5, 5, gh + 10);
          ge.fillRect(gx + gw, gy - 5, 5, gh + 10);
        }
      }
    } else if (def.name === 'gobrick') {
      // 고벽돌(짙은 커피·차콜 브라운 벽돌) + 짙은 창틀 — 근린상가·다세대
      const base = [104, 76, 62];
      g.fillStyle = rgb(...base);
      g.fillRect(0, 0, N, N);
      const bh = 8, bw = 21;
      for (let row = 0; row * bh < N; row++) {
        const off = row % 2 ? bw / 2 : 0;
        for (let col = -1; col * bw < N; col++) {
          const v = (rnd() - 0.5) * 30;
          const shade = rnd() < 0.12 ? -26 : 0;
          g.fillStyle = `rgba(${C(112 + v + shade)},${C(82 + v * 0.7 + shade)},${C(66 + v * 0.55 + shade)},0.92)`;
          g.fillRect(col * bw + off + 1, row * bh + 1, bw - 2, bh - 2);
        }
        g.fillStyle = 'rgba(196,184,170,0.35)';
        g.fillRect(0, row * bh, N, 1.1);
      }
      for (let r = 0; r < ROWS; r++) {
        for (let ci = 0; ci < COLS; ci++) {
          const x0 = ci * CW, y0 = r * CH;
          const gx = x0 + 24, gw = CW - 48, gy = y0 + 24, gh = Math.round(CH * 0.5);
          g.fillStyle = '#2a2622';
          g.fillRect(gx - 4, gy - 4, gw + 8, gh + 8);
          g.fillStyle = 'rgba(0,0,0,0.3)';
          g.fillRect(gx - 4, gy + gh + 4, gw + 8, 3);
          const gg = g.createLinearGradient(gx, gy, gx + gw, gy + gh);
          gg.addColorStop(0, rgb(162, 188, 214));
          gg.addColorStop(0.6, rgb(94, 120, 148));
          gg.addColorStop(1, rgb(52, 72, 96));
          g.fillStyle = gg;
          g.fillRect(gx, gy, gw, gh);
          recess(gx, gy, gw, gh);
          g.fillStyle = 'rgba(255,255,255,0.14)';
          g.beginPath();
          g.moveTo(gx, gy + gh * 0.82); g.lineTo(gx + gw * 0.58, gy); g.lineTo(gx + gw * 0.84, gy); g.lineTo(gx, gy + gh); g.closePath(); g.fill();
          g.fillStyle = '#2c2926';
          g.fillRect(gx + gw / 2 - 1.5, gy, 3, gh);
          g.fillRect(gx, gy + gh * 0.44, gw, 2.5);
          if (rnd() < 0.45) {
            g.fillStyle = rnd() < 0.5 ? 'rgba(238,232,220,0.65)' : 'rgba(198,210,224,0.5)';
            g.fillRect(gx + 2, gy + 2, gw * (0.16 + rnd() * 0.32), gh - 4);
          }
          const lit = rnd() < 0.36;
          if (lit) {
            const warm = rnd() < 0.8;
            const col = warm ? [255, 208, 142] : [196, 222, 248];
            ge.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${(0.42 + rnd() * 0.4).toFixed(2)})`;
            ge.fillRect(gx, gy, gw, gh);
            ge.fillStyle = 'rgba(0,0,0,0.34)';
            ge.fillRect(gx, gy + gh * (0.58 + rnd() * 0.2), gw, gh * 0.42);
            ge.fillStyle = '#000000';
            ge.fillRect(gx + gw / 2 - 2, gy, 4, gh);
            ge.fillRect(gx, gy + gh * 0.44, gw, 3);
            g.fillStyle = warm ? 'rgba(255,208,144,0.2)' : 'rgba(196,222,250,0.16)';
            g.fillRect(gx, gy, gw, gh);
          }
          ge.fillStyle = '#000000';
          ge.fillRect(gx - 5, gy - 5, gw + 10, 5);
          ge.fillRect(gx - 5, gy - 5, 5, gh + 10);
          ge.fillRect(gx + gw, gy - 5, 5, gh + 10);
          if (rnd() < 0.14) {
            const ax = x0 + 16 + rnd() * (CW - 66), ay = y0 + CH - 26;
            g.fillStyle = '#cfd2d6';
            g.fillRect(ax, ay, 24, 14);
            g.fillStyle = '#40454e';
            g.fillRect(ax + 3, ay + 3, 10, 8);
            g.fillStyle = 'rgba(0,0,0,0.22)';
            g.fillRect(ax, ay + 14, 24, 2);
          }
        }
      }
    } else if (def.name === 'stucco') {
      // 아이보리·웜그레이 스타코(미장) 저층 상가·주택 — 얕은 수평 실줄눈
      const base = [226, 218, 202];
      g.fillStyle = rgb(...base);
      g.fillRect(0, 0, N, N);
      for (let k = 0; k < 3200; k++) {
        const v = (rnd() - 0.5) * 22;
        g.fillStyle = `rgba(${C(base[0] + v)},${C(base[1] + v)},${C(base[2] + v)},0.4)`;
        g.fillRect(rnd() * N, rnd() * N, 2 + rnd() * 5, 2 + rnd() * 5);
      }
      for (let r = 0; r <= ROWS; r++) {
        g.fillStyle = 'rgba(96,88,74,0.22)';
        g.fillRect(0, r * CH - 1, N, 2.4);
        g.fillStyle = 'rgba(255,255,255,0.3)';
        g.fillRect(0, r * CH + 1.4, N, 1.2);
      }
      for (let r = 0; r < ROWS; r++) {
        for (let ci = 0; ci < COLS; ci++) {
          const x0 = ci * CW, y0 = r * CH;
          const gx = x0 + 32, gw = CW - 64, gy = y0 + 28, gh = Math.round(CH * 0.46);
          g.fillStyle = '#5a554c';
          g.fillRect(gx - 5, gy - 5, gw + 10, gh + 10);
          g.fillStyle = 'rgba(255,255,255,0.5)';
          g.fillRect(gx - 5, gy + gh + 5, gw + 10, 2);
          const gg = g.createLinearGradient(gx, gy, gx + gw, gy + gh);
          gg.addColorStop(0, rgb(170, 196, 220));
          gg.addColorStop(0.6, rgb(104, 132, 160));
          gg.addColorStop(1, rgb(64, 86, 112));
          g.fillStyle = gg;
          g.fillRect(gx, gy, gw, gh);
          recess(gx, gy, gw, gh);
          g.fillStyle = 'rgba(255,255,255,0.14)';
          g.beginPath();
          g.moveTo(gx, gy + gh * 0.8); g.lineTo(gx + gw * 0.58, gy); g.lineTo(gx + gw * 0.84, gy); g.lineTo(gx, gy + gh); g.closePath(); g.fill();
          g.fillStyle = '#d9d3c6';
          g.fillRect(gx + gw / 2 - 1.5, gy, 3, gh);
          g.fillRect(gx, gy + gh * 0.45, gw, 2.5);
          if (rnd() < 0.4) {
            g.fillStyle = rnd() < 0.5 ? 'rgba(242,236,224,0.6)' : 'rgba(206,216,228,0.5)';
            g.fillRect(gx + 2, gy + 2, gw * (0.2 + rnd() * 0.35), gh - 4);
          }
          const lit = rnd() < 0.4;
          if (lit) {
            const warm = rnd() < 0.75;
            const col = warm ? [255, 212, 146] : [200, 224, 250];
            ge.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${(0.42 + rnd() * 0.42).toFixed(2)})`;
            ge.fillRect(gx, gy, gw, gh);
            ge.fillStyle = 'rgba(0,0,0,0.34)';
            ge.fillRect(gx, gy + gh * (0.58 + rnd() * 0.2), gw, gh * 0.42);
            ge.fillStyle = '#000000';
            ge.fillRect(gx + gw / 2 - 2, gy, 4, gh);
            ge.fillRect(gx, gy + gh * 0.45, gw, 3);
            g.fillStyle = warm ? 'rgba(255,210,148,0.2)' : 'rgba(200,224,255,0.16)';
            g.fillRect(gx, gy, gw, gh);
          }
          ge.fillStyle = '#000000';
          ge.fillRect(gx - 5, gy - 5, gw + 10, 5);
          ge.fillRect(gx - 5, gy - 5, 5, gh + 10);
          ge.fillRect(gx + gw, gy - 5, 5, gh + 10);
          if (rnd() < 0.2) {
            g.fillStyle = 'rgba(110,104,94,0.35)';
            g.fillRect(x0 + CW - 52, y0 + CH - 24, 26, 4);
          }
        }
      }
    }

    // 웨더링(빗물 자국·먼지 얼룩) — 비노출 유리 외장에도 옅게
    if (!def.glassy) {
      for (let k = 0; k < 80; k++) {
        const wx = rnd() * (N - 12), wy = rnd() * (N - 20);
        const wl = 2 + rnd() * 7, wh = 14 + rnd() * 54;
        g.fillStyle = rnd() < 0.55 ? 'rgba(36,34,30,0.06)' : 'rgba(255,252,244,0.05)';
        g.fillRect(wx, wy, wl, Math.min(wh, N - wy));
      }
    }

    styles.push({
      name: def.name,
      glassy: def.glassy,
      map: canvasTexture(c, { wrap: true, aniso: 8 }),
      emis: canvasTexture(halfCanvas(ce, N / 2, N / 2), { wrap: true, aniso: 4 }),
    });
  });
  return styles;
}

// ── 1층 기단부(상가 진열창·로비·현관) 아틀라스 4×6 — 무문자·무브랜드 ────
// 셀 256×160 = 가로 5.6m × 높이 4.2m (상단 34px 건축 파사드 띠, 유리 36..152px)
// 0 stoneShopWarm · 1 graniteMart · 2 darkCafe · 3 brickResto · 4 bakeryWarm · 5 retailBoutique
// 6 clinicClean · 7 shutterClosed · 8 shutterHalf · 9 lobbyOffice · 10 lobbyPublic · 11 lobbyBank
// 12 aptBase · 13 aptLobby · 14 schoolBase · 15 parkingGate · 16 plainGranite · 17 houseBase
// 18 awningCafe · 19 darkBar · 20 glassDoorEntry · 21 convBright · 22 laundromat · 23 plainConcrete
export const GROUND_CELLS = 24;
export function makeGroundAtlas() {
  const CW = 256, CH = 160, COLS = 4, ROWS = 6;
  const { c, g } = makeCanvas(CW * COLS, CH * ROWS);
  const { c: ce, g: ge } = makeCanvas(CW * COLS, CH * ROWS);
  ge.fillStyle = '#000000';
  ge.fillRect(0, 0, CW * COLS, CH * ROWS);
  const rnd = mulberry32(9917);
  const C = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const rgb = (r, g2, b) => `rgb(${C(r)},${C(g2)},${C(b)})`;
  const cells = [];

  // 셀 공통: 기둥(좌우 20px)·상단 건축 띠(34px, 무문자)·하단 걸레받이(8px)
  const frame = (x0, y0, col, colDark, kind, fasciaMul = 1) => {
    g.fillStyle = rgb(...col);
    g.fillRect(x0, y0, CW, CH);
    // 상단 파사드 띠 (간판이 아닌 외장 패널/석재 띠 — 글자·로고 없음)
    const fg = g.createLinearGradient(x0, y0, x0, y0 + 34);
    fg.addColorStop(0, rgb(col[0] * 1.06 * fasciaMul, col[1] * 1.06 * fasciaMul, col[2] * 1.06 * fasciaMul));
    fg.addColorStop(1, rgb(col[0] * 0.82 * fasciaMul, col[1] * 0.82 * fasciaMul, col[2] * 0.82 * fasciaMul));
    g.fillStyle = fg;
    g.fillRect(x0, y0, CW, 34);
    // 패널 이음선 (얇은 금속/석재 줄눈)
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.fillRect(x0, y0 + 2, CW, 1.5);
    g.fillStyle = 'rgba(0,0,0,0.3)';
    g.fillRect(x0, y0 + 34, CW, 3);
    g.fillStyle = 'rgba(0,0,0,0.16)';
    for (let xx = x0 + 20; xx < x0 + CW - 20; xx += 59) g.fillRect(xx, y0, 2, 34);
    if (kind === 'stone') {
      g.fillStyle = 'rgba(0,0,0,0.2)';
      for (let yy = y0 + 22; yy < y0 + CH; yy += 26) g.fillRect(x0, yy, 20, 2), g.fillRect(x0 + CW - 20, yy, 20, 2);
      g.fillRect(x0, y0 + 17, CW, 2);
      for (let k = 0; k < 260; k++) {
        const v = (rnd() - 0.5) * 30;
        g.fillStyle = `rgba(${C(col[0] + v)},${C(col[1] + v)},${C(col[2] + v)},0.35)`;
        g.fillRect(x0 + rnd() * CW, y0 + rnd() * CH, 2 + rnd() * 3, 2 + rnd() * 3);
      }
    } else if (kind === 'granite') {
      for (let k = 0; k < 460; k++) {
        const v = (rnd() - 0.5) * 40;
        g.fillStyle = `rgba(${C(col[0] + v)},${C(col[1] + v)},${C(col[2] + v)},0.5)`;
        g.fillRect(x0 + rnd() * CW, y0 + rnd() * CH, 1 + rnd() * 3, 1 + rnd() * 3);
      }
      g.fillStyle = 'rgba(0,0,0,0.18)';
      for (let yy = y0 + 34; yy < y0 + CH; yy += 38) g.fillRect(x0, yy, 20, 2), g.fillRect(x0 + CW - 20, yy, 20, 2);
    } else if (kind === 'brick') {
      g.fillStyle = 'rgba(0,0,0,0.16)';
      for (let yy = y0 + 34; yy < y0 + CH; yy += 9) g.fillRect(x0, yy, 20, 1.4), g.fillRect(x0 + CW - 20, yy, 20, 1.4);
      for (let k = 0; k < 90; k++) {
        const v = (rnd() - 0.5) * 26;
        g.fillStyle = `rgba(${C(col[0] + v)},${C(col[1] + v * 0.6)},${C(col[2] + v * 0.45)},0.55)`;
        g.fillRect(x0 + (rnd() < 0.5 ? 0 : CW - 20), y0 + 36 + rnd() * (CH - 44), 20, 7);
      }
    } else if (kind === 'metal') {
      g.fillStyle = 'rgba(255,255,255,0.08)';
      for (let xx = x0 + 4; xx < x0 + 22; xx += 6) g.fillRect(xx, y0 + 34, 2, CH - 34);
      for (let xx = x0 + CW - 20; xx < x0 + CW; xx += 6) g.fillRect(xx, y0 + 34, 2, CH - 34);
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.fillRect(x0 + 18, y0, 3, CH);
      g.fillRect(x0 + CW - 21, y0, 3, CH);
    }
    // 기둥 좌우 어둠 경계 + 웨더링 얼룩
    g.fillStyle = 'rgba(0,0,0,0.24)';
    g.fillRect(x0, y0 + 34, 3, CH - 34);
    g.fillRect(x0 + CW - 3, y0 + 34, 3, CH - 34);
    g.fillStyle = 'rgba(30,28,24,0.1)';
    for (let k = 0; k < 5; k++) g.fillRect(x0 + (rnd() < 0.5 ? 4 + rnd() * 8 : CW - 16 + rnd() * 8), y0 + 34, 2 + rnd() * 3, 30 + rnd() * 70);
    // 하단 걸레받이
    g.fillStyle = rgb(colDark[0], colDark[1], colDark[2]);
    g.fillRect(x0, y0 + CH - 8, CW, 8);
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.fillRect(x0, y0 + CH - 8, CW, 2);
    // 창 유리 하단 그림자
    g.fillStyle = 'rgba(0,0,0,0.3)';
    g.fillRect(x0 + 20, y0 + 34, CW - 40, 3);
  };

  const glass = (x0, y0, x, y, w, h, top, bot) => {
    const gg = g.createLinearGradient(x0 + x, y0 + y, x0 + x + w, y0 + y + h);
    gg.addColorStop(0, rgb(...top));
    gg.addColorStop(1, rgb(...bot));
    g.fillStyle = gg;
    g.fillRect(x0 + x, y0 + y, w, h);
  };

  const shelves = (x0, y0, x, y, w, h, rows, pal, geCol) => {
    for (let r = 0; r < rows; r++) {
      const sy = y0 + y + (h / rows) * r;
      g.fillStyle = 'rgba(30,22,16,0.55)';
      g.fillRect(x0 + x, sy + h / rows - 4, w, 4);
      for (let px = x0 + x + 4; px < x0 + x + w - 8; ) {
        const bw = 6 + rnd() * 11;
        const bh = (h / rows) * (0.35 + rnd() * 0.4);
        g.fillStyle = pal[Math.floor(rnd() * pal.length)];
        g.globalAlpha = 0.78 + rnd() * 0.2;
        g.fillRect(px, sy + h / rows - 4 - bh, bw, bh);
        g.globalAlpha = 1;
        g.fillStyle = 'rgba(255,255,255,0.2)';
        g.fillRect(px, sy + h / rows - 4 - bh, bw * 0.35, bh * 0.5);
        px += bw + 2 + rnd() * 4;
      }
    }
    if (geCol) {
      ge.fillStyle = geCol;
      ge.fillRect(x0 + x, y0 + y, w, h);
      ge.fillStyle = 'rgba(0,0,0,0.32)';
      for (let r = 0; r < rows; r++) ge.fillRect(x0 + x, y0 + y + (h / rows) * r + h / rows - 8, w, 8);
      for (let k = 0; k < 10; k++) ge.fillRect(x0 + x + rnd() * w, y0 + y + rnd() * h, 6 + rnd() * 14, 10 + rnd() * 16);
    }
  };

  const fridge = (x0, y0, x, y, w, h) => {
    const gr = g.createLinearGradient(x0 + x, y0 + y, x0 + x, y0 + y + h);
    gr.addColorStop(0, '#eaf8ff');
    gr.addColorStop(1, '#b4d8ee');
    g.fillStyle = gr;
    g.fillRect(x0 + x, y0 + y, w, h);
    for (let k = 0; k < 4; k++) {
      g.fillStyle = 'rgba(40,60,80,0.45)';
      g.fillRect(x0 + x, y0 + y + (h / 4) * k + 2, w, 2.5);
      for (let bx = x0 + x + 3; bx < x0 + x + w - 5; bx += 8) {
        g.fillStyle = ['#d43', '#2a8', '#e90', '#38c', '#e3e', '#f65'][Math.floor(rnd() * 6)];
        g.fillRect(bx, y0 + y + (h / 4) * k + 7, 5, h / 4 - 11);
      }
    }
    g.strokeStyle = 'rgba(20,26,34,0.85)';
    g.lineWidth = 3;
    g.strokeRect(x0 + x, y0 + y, w, h);
    g.beginPath();
    g.moveTo(x0 + x + w / 2, y0 + y);
    g.lineTo(x0 + x + w / 2, y0 + y + h);
    g.stroke();
    ge.fillStyle = 'rgba(206,238,255,0.92)';
    ge.fillRect(x0 + x + 2, y0 + y + 2, w - 4, h - 4);
    ge.fillStyle = 'rgba(0,0,0,0.3)';
    for (let k = 0; k < 4; k++) ge.fillRect(x0 + x, y0 + y + (h / 4) * k + 2, w, 2.5);
    ge.fillRect(x0 + x + w / 2 - 2, y0 + y, 4, h);
  };

  const door = (x0, y0, dx, dw, frameCol, warm = true) => {
    const gy = 42, gh = CH - 50;
    g.fillStyle = frameCol;
    g.fillRect(x0 + dx - 4, y0 + gy - 4, dw + 8, gh + 8);
    const gr = g.createLinearGradient(x0 + dx, y0 + gy, x0 + dx, y0 + gy + gh);
    gr.addColorStop(0, warm ? 'rgba(255,236,200,0.86)' : 'rgba(214,234,252,0.86)');
    gr.addColorStop(1, warm ? 'rgba(170,116,62,0.78)' : 'rgba(110,136,166,0.78)');
    g.fillStyle = gr;
    g.fillRect(x0 + dx, y0 + gy, dw, gh);
    g.fillStyle = frameCol;
    g.fillRect(x0 + dx + dw / 2 - 2, y0 + gy, 4, gh);
    g.fillStyle = 'rgba(255,255,255,0.28)';
    g.fillRect(x0 + dx + 4, y0 + gy + 8, dw * 0.3, gh * 0.5);
    g.fillStyle = '#cfd4da';
    g.fillRect(x0 + dx + dw / 2 - 12, y0 + gy + gh * 0.48, 3, 22);
    g.fillRect(x0 + dx + dw / 2 + 9, y0 + gy + gh * 0.48, 3, 22);
    ge.fillStyle = warm ? 'rgba(255,214,150,0.62)' : 'rgba(206,230,255,0.58)';
    ge.fillRect(x0 + dx + 2, y0 + gy + 2, dw - 4, gh - 4);
    ge.fillStyle = '#000000';
    ge.fillRect(x0 + dx + dw / 2 - 3, y0 + gy, 6, gh);
    ge.fillRect(x0 + dx - 4, y0 + gy - 4, dw + 8, 5);
    ge.fillRect(x0 + dx - 4, y0 + gy - 4, 5, gh + 8);
    ge.fillRect(x0 + dx + dw, y0 + gy - 4, 5, gh + 8);
  };

  const reflect = (x0, y0, x, y, w, h) => {
    g.save();
    g.beginPath();
    g.rect(x0 + x, y0 + y, w, h);
    g.clip();
    g.fillStyle = 'rgba(255,255,255,0.15)';
    g.beginPath();
    g.moveTo(x0 + x - 10, y0 + y + h * 0.85);
    g.lineTo(x0 + x + w * 0.58, y0 + y);
    g.lineTo(x0 + x + w * 0.78, y0 + y);
    g.lineTo(x0 + x, y0 + y + h);
    g.closePath();
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.07)';
    g.beginPath();
    g.moveTo(x0 + x + w * 0.62, y0 + y + h);
    g.lineTo(x0 + x + w, y0 + y + h * 0.35);
    g.lineTo(x0 + x + w, y0 + y + h * 0.62);
    g.lineTo(x0 + x + w * 0.8, y0 + y + h);
    g.closePath();
    g.fill();
    g.restore();
  };

  const mullions = (x0, y0, n, col = 'rgba(16,18,24,0.92)', top = 36, bot = CH - 8) => {
    for (let k = 0; k <= n; k++) {
      const px = 20 + ((CW - 40) / n) * k;
      g.fillStyle = col;
      g.fillRect(x0 + px - 3, y0 + top, 6, bot - top);
      ge.fillStyle = '#000000';
      ge.fillRect(x0 + px - 3, y0 + top, 6, bot - top);
    }
    g.fillStyle = col;
    g.fillRect(x0 + 20, y0 + top, CW - 40, 5);
    g.fillRect(x0 + 20, y0 + bot - 5, CW - 40, 5);
    ge.fillStyle = '#000000';
    ge.fillRect(x0 + 20, y0 + top, CW - 40, 5);
    ge.fillRect(x0 + 20, y0 + bot - 5, CW - 40, 5);
  };

  const lamps = (x0, y0, n, col, yTop = 38) => {
    for (let k = 0; k < n; k++) {
      const lx = x0 + 40 + ((CW - 80) / Math.max(1, n - 1)) * k;
      g.strokeStyle = 'rgba(18,14,10,0.65)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(lx, y0 + yTop);
      g.lineTo(lx, y0 + yTop + 16);
      g.stroke();
      const rg = g.createRadialGradient(lx, y0 + yTop + 26, 0, lx, y0 + yTop + 26, 26);
      rg.addColorStop(0, col);
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg;
      g.fillRect(lx - 26, y0 + yTop, 52, 52);
    }
  };

  const blinds = (x0, y0, x, y, w, h, col = 'rgba(232,228,218,0.72)', step = 5) => {
    g.fillStyle = col;
    for (let yy = y0 + y; yy < y0 + y + h; yy += step) g.fillRect(x0 + x, yy, w, step * 0.55);
    g.fillStyle = 'rgba(0,0,0,0.14)';
    g.fillRect(x0 + x, y0 + y + h - 3, w, 3);
  };

  const shutter = (x0, y0, x, y, w, h, colA, colB) => {
    const sg = g.createLinearGradient(x0 + x, y0 + y, x0 + x, y0 + y + h);
    sg.addColorStop(0, colA);
    sg.addColorStop(1, colB);
    g.fillStyle = sg;
    g.fillRect(x0 + x, y0 + y, w, h);
    for (let yy = y0 + y + 4; yy < y0 + y + h; yy += 6) {
      g.fillStyle = 'rgba(0,0,0,0.2)';
      g.fillRect(x0 + x, yy, w, 2);
      g.fillStyle = 'rgba(255,255,255,0.13)';
      g.fillRect(x0 + x, yy + 2, w, 1.4);
    }
    g.fillStyle = 'rgba(0,0,0,0.32)';
    g.fillRect(x0 + x, y0 + y, w, 3);
    g.fillRect(x0 + x, y0 + y + h - 4, w, 4);
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.fillRect(x0 + x + 3, y0 + y + 3, 3, h - 6);
  };

  const productCols = ['#c9483f', '#3d7fb8', '#d4a136', '#3f9663', '#c86c9b', '#7a66b0', '#d07a3d', '#d9d6cf', '#4aa6a6'];

  // 0 stoneShopWarm — 적벽돌/테라코타 기둥 + 따뜻한 조명의 무브랜드 상가 진열창
  {
    const x0 = 0, y0 = 0;
    frame(x0, y0, [164, 104, 72], [104, 66, 44], 'stone', 0.92);
    glass(x0, y0, 20, 36, 216, 116, [255, 232, 192], [150, 96, 52]);
    shelves(x0, y0, 26, 52, 112, 60, 3, productCols, 'rgba(255,220,170,0.82)');
    g.fillStyle = 'rgba(70,42,24,0.82)';
    g.fillRect(x0 + 28, y0 + 124, 108, 22);
    g.fillStyle = 'rgba(255,238,204,0.55)';
    g.fillRect(x0 + 28, y0 + 124, 108, 3);
    door(x0, y0, 160, 58, '#2a2019', true);
    mullions(x0, y0, 3, 'rgba(40,30,22,0.9)');
    reflect(x0, y0, 20, 36, 216, 116);
    lamps(x0, y0, 3, 'rgba(255,246,214,0.9)', 38);
  }
  // 1 graniteMart — 밝은 화강암 프레임 + 차가운 흰 조명의 편의점형 진열창
  {
    const x0 = 256, y0 = 0;
    frame(x0, y0, [192, 188, 180], [122, 118, 112], 'granite', 0.9);
    glass(x0, y0, 20, 36, 216, 116, [240, 249, 255], [150, 176, 200]);
    fridge(x0, y0, 26, 46, 62, 82);
    shelves(x0, y0, 94, 50, 106, 68, 3, productCols, 'rgba(228,244,255,0.86)');
    door(x0, y0, 158, 62, '#272c34', false);
    g.fillStyle = 'rgba(44,52,64,0.7)';
    g.fillRect(x0 + 26, y0 + 130, 110, 16);
    mullions(x0, y0, 3, 'rgba(28,32,40,0.92)');
    reflect(x0, y0, 20, 36, 216, 116);
  }
  // 2 darkCafe — 다크 메탈 카페 (펜던트 조명·우드 슬랫·에스프레소 머신, 무문자 메뉴보드)
  {
    const x0 = 512, y0 = 0;
    frame(x0, y0, [56, 58, 64], [28, 30, 34], 'metal', 0.85);
    glass(x0, y0, 20, 36, 216, 116, [255, 226, 172], [116, 70, 36]);
    for (let k = 0; k < 24; k++) {
      g.fillStyle = k % 2 ? 'rgba(86,52,26,0.32)' : 'rgba(255,216,152,0.22)';
      g.fillRect(x0 + 24 + k * 8, y0 + 44, 4, 100);
    }
    g.fillStyle = 'rgba(36,24,16,0.86)';
    g.fillRect(x0 + 142, y0 + 42, 84, 40);
    g.fillStyle = 'rgba(255,238,192,0.55)';
    for (let k = 0; k < 3; k++) g.fillRect(x0 + 148, y0 + 50 + k * 10, 66 - rnd() * 26, 3);
    g.fillStyle = 'rgba(70,44,26,0.9)';
    g.fillRect(x0 + 126, y0 + 112, 100, 40);
    g.fillStyle = 'rgba(255,224,172,0.55)';
    g.fillRect(x0 + 126, y0 + 112, 100, 4);
    g.fillStyle = 'rgba(190,196,204,0.92)';
    g.fillRect(x0 + 150, y0 + 86, 34, 26);
    g.fillStyle = '#2a2c30';
    g.fillRect(x0 + 156, y0 + 94, 8, 6);
    g.fillRect(x0 + 170, y0 + 94, 8, 6);
    door(x0, y0, 36, 56, '#1b1c20', true);
    mullions(x0, y0, 3, 'rgba(18,20,24,0.94)');
    reflect(x0, y0, 20, 36, 216, 116);
    lamps(x0, y0, 3, 'rgba(255,214,140,0.95)', 38);
    ge.fillStyle = 'rgba(255,206,140,0.72)';
    ge.fillRect(x0 + 142, y0 + 42, 84, 40);
    ge.fillStyle = 'rgba(0,0,0,0.35)';
    ge.fillRect(x0 + 126, y0 + 112, 100, 40);
  }
  // 3 brickResto — 적벽돌 기둥 + 따뜻한 식당 (테이블 실루엣·현수등)
  {
    const x0 = 768, y0 = 0;
    frame(x0, y0, [130, 62, 50], [82, 38, 30], 'brick', 0.9);
    glass(x0, y0, 20, 36, 216, 116, [255, 220, 168], [150, 74, 40]);
    g.fillStyle = 'rgba(255,238,204,0.42)';
    g.fillRect(x0 + 34, y0 + 44, 116, 24);
    g.fillStyle = 'rgba(60,30,14,0.6)';
    for (let k = 0; k < 3; k++) {
      g.fillRect(x0 + 40 + k * 44, y0 + 96, 30, 7);
      g.fillRect(x0 + 46 + k * 44, y0 + 103, 4, 26);
      g.fillRect(x0 + 62 + k * 44, y0 + 103, 4, 26);
    }
    g.fillStyle = 'rgba(120,40,20,0.6)';
    g.fillRect(x0 + 152, y0 + 80, 60, 32);
    g.fillStyle = 'rgba(255,214,150,0.42)';
    g.fillRect(x0 + 156, y0 + 84, 52, 14);
    door(x0, y0, 164, 58, '#2a1a14', true);
    mullions(x0, y0, 3, 'rgba(40,24,16,0.92)');
    reflect(x0, y0, 20, 36, 216, 116);
    lamps(x0, y0, 4, 'rgba(255,200,128,0.92)', 38);
  }
  // 4 bakeryWarm — 아이보리 석재 + 빵 진열 케이스 (무문자)
  {
    const x0 = 0, y0 = 160;
    frame(x0, y0, [214, 204, 186], [140, 130, 112], 'stone', 0.96);
    glass(x0, y0, 20, 36, 216, 116, [255, 244, 214], [176, 130, 72]);
    g.fillStyle = 'rgba(255,246,214,0.86)';
    g.fillRect(x0 + 22, y0 + 104, 132, 48);
    g.fillStyle = 'rgba(110,70,30,0.5)';
    g.fillRect(x0 + 22, y0 + 128, 132, 3);
    g.fillRect(x0 + 22, y0 + 104, 132, 3);
    for (let k = 0; k < 18; k++) {
      const bx = x0 + 32 + rnd() * 100;
      const by = y0 + 110 + Math.floor(rnd() * 2) * 20;
      g.fillStyle = ['#c98a3c', '#b06b2a', '#e0b056', '#a85c24'][Math.floor(rnd() * 4)];
      g.beginPath();
      g.ellipse(bx, by + 8, 8 + rnd() * 4, 4 + rnd() * 2, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = 'rgba(70,48,28,0.78)';
    g.fillRect(x0 + 164, y0 + 52, 56, 92);
    g.fillStyle = 'rgba(255,236,190,0.5)';
    for (let k = 0; k < 3; k++) g.fillRect(x0 + 168, y0 + 54 + k * 32, 48, 3);
    door(x0, y0, 168, 52, '#2e2118', true);
    mullions(x0, y0, 3, 'rgba(42,32,22,0.9)');
    reflect(x0, y0, 20, 36, 216, 116);
    lamps(x0, y0, 3, 'rgba(255,226,160,0.92)', 38);
  }
  // 5 retailBoutique — 짙은 메탈 프레임 + 의류 매장 (행거·마네킹 실루엣)
  {
    const x0 = 256, y0 = 160;
    frame(x0, y0, [48, 50, 56], [24, 26, 30], 'metal', 0.82);
    glass(x0, y0, 20, 36, 216, 116, [255, 244, 226], [122, 108, 96]);
    // 의류 행거
    for (let k = 0; k < 3; k++) {
      const rx = x0 + 28 + k * 66;
      g.fillStyle = 'rgba(40,34,30,0.85)';
      g.fillRect(x0 === rx ? rx : rx, y0 + 60, 54, 3);
      for (let j = 0; j < 6; j++) {
        g.fillStyle = ['#8d4a3d', '#3d5a7a', '#c9b487', '#5c6b58', '#2f3238', '#a87752'][Math.floor(rnd() * 6)];
        g.fillRect(rx + 4 + j * 8, y0 + 64, 6, 22 + rnd() * 14);
      }
      g.fillStyle = 'rgba(60,50,44,0.75)';
      g.fillRect(rx, y0 + 112, 54, 28);
    }
    g.fillStyle = 'rgba(235,228,214,0.85)';
    g.beginPath();
    g.ellipse(x0 + 182, y0 + 82, 6, 7, 0, 0, 6.3);
    g.fill();
    g.fillStyle = 'rgba(60,64,72,0.88)';
    g.fillRect(x0 + 170, y0 + 90, 24, 52);
    door(x0, y0, 158, 60, '#1c1e22', false);
    mullions(x0, y0, 3, 'rgba(18,20,24,0.94)');
    reflect(x0, y0, 20, 36, 216, 116);
    // 트랙 조명
    g.strokeStyle = 'rgba(20,20,24,0.8)';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(x0 + 26, y0 + 44);
    g.lineTo(x0 + 230, y0 + 44);
    g.stroke();
    for (let k = 0; k < 4; k++) {
      g.fillStyle = 'rgba(255,244,222,0.92)';
      g.fillRect(x0 + 44 + k * 46, y0 + 44, 10, 4);
    }
  }
  // 6 clinicClean — 밝은 석재 + 반투명 유리·블라인드의 의원/사무소 입구 (무문자·십자 없음)
  {
    const x0 = 512, y0 = 160;
    frame(x0, y0, [214, 214, 210], [136, 138, 136], 'granite', 0.96);
    glass(x0, y0, 20, 36, 216, 116, [244, 250, 255], [176, 200, 216]);
    blinds(x0, y0, 24, 40, 128, 50, 'rgba(232,232,226,0.78)', 5);
    g.fillStyle = 'rgba(230,236,240,0.88)';
    g.fillRect(x0 + 158, y0 + 96, 62, 22);
    g.fillStyle = 'rgba(52,66,80,0.68)';
    g.fillRect(x0 + 158, y0 + 96, 62, 4);
    g.fillStyle = 'rgba(190,204,214,0.6)';
    g.fillRect(x0 + 32, y0 + 112, 78, 28);
    door(x0, y0, 158, 58, '#2c343c', false);
    mullions(x0, y0, 3, 'rgba(30,34,40,0.9)');
    reflect(x0, y0, 20, 36, 216, 116);
  }
  // 7 shutterClosed — 닫힌 롤셔터 (임대 중/휴무 상가)
  {
    const x0 = 768, y0 = 160;
    frame(x0, y0, [128, 122, 112], [76, 72, 66], 'concrete', 0.92);
    shutter(x0, y0, 20, 36, 216, 108, '#b9b5aa', '#8f8b82');
    // 안내문 붙이기 자리(무문자 종이 한 장) + 자물쇠
    g.fillStyle = 'rgba(244,242,236,0.78)';
    g.fillRect(x0 + 152, y0 + 66, 34, 24);
    g.fillStyle = 'rgba(40,40,44,0.75)';
    g.fillRect(x0 + 118, y0 + 128, 14, 10);
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.fillRect(x0 + 20, y0 + 144, 216, 8);
  }
  // 8 shutterHalf — 반쯤 내린 셔터 + 어두운 실내
  {
    const x0 = 0, y0 = 320;
    frame(x0, y0, [150, 140, 124], [92, 86, 76], 'stone', 0.94);
    glass(x0, y0, 20, 36, 216, 116, [62, 66, 76], [20, 22, 28]);
    g.fillStyle = 'rgba(112,104,92,0.55)';
    g.fillRect(x0 + 50, y0 + 108, 120, 34);
    shutter(x0, y0, 20, 36, 216, 54, '#c0bcb2', '#9a968c');
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(x0 + 20, y0 + 88, 216, 4);
    door(x0, y0, 152, 56, '#26241f', false);
    mullions(x0, y0, 3, 'rgba(36,32,26,0.92)');
    ge.fillStyle = 'rgba(255,206,140,0.25)';
    ge.fillRect(x0 + 56, y0 + 112, 108, 30);
  }
  // 9 lobbyOffice — 오피스 로비 (이중 높이 유리 + 리셉션 + 회전문)
  {
    const x0 = 256, y0 = 320;
    frame(x0, y0, [150, 156, 164], [94, 100, 108], 'granite', 0.9);
    glass(x0, y0, 20, 36, 216, 116, [150, 184, 216], [42, 66, 96]);
    g.fillStyle = 'rgba(228,216,196,0.72)';
    g.fillRect(x0 + 40, y0 + 118, 116, 26);
    g.fillStyle = 'rgba(255,244,216,0.72)';
    g.fillRect(x0 + 40, y0 + 118, 116, 4);
    g.fillStyle = 'rgba(255,236,196,0.5)';
    g.fillRect(x0 + 26, y0 + 64, 204, 24);
    g.fillStyle = '#2c343e';
    g.fillRect(x0 + 94, y0 + 40, 70, 112);
    g.fillStyle = 'rgba(255,228,180,0.78)';
    g.fillRect(x0 + 100, y0 + 48, 58, 98);
    g.fillStyle = '#2c343e';
    g.fillRect(x0 + 127, y0 + 48, 4, 98);
    g.fillRect(x0 + 100, y0 + 88, 58, 3);
    mullions(x0, y0, 4, 'rgba(34,40,48,0.92)');
    reflect(x0, y0, 20, 36, 216, 116);
    ge.fillStyle = 'rgba(255,222,170,0.74)';
    ge.fillRect(x0 + 100, y0 + 48, 58, 98);
    ge.fillRect(x0 + 26, y0 + 64, 204, 24);
    ge.fillStyle = 'rgba(0,0,0,0.4)';
    ge.fillRect(x0 + 40, y0 + 118, 116, 26);
    ge.fillStyle = '#000000';
    ge.fillRect(x0 + 127, y0 + 48, 4, 98);
  }
  // 10 lobbyPublic — 공공기관 로비 (석재 피어 + 탄높은 유리 + 안내데스크·벤치)
  {
    const x0 = 512, y0 = 320;
    frame(x0, y0, [154, 150, 142], [98, 96, 90], 'stone', 0.92);
    glass(x0, y0, 20, 36, 216, 116, [172, 200, 224], [58, 84, 112]);
    g.fillStyle = 'rgba(238,232,218,0.82)';
    g.fillRect(x0 + 30, y0 + 112, 120, 24);
    g.fillStyle = 'rgba(255,246,220,0.66)';
    g.fillRect(x0 + 30, y0 + 112, 120, 4);
    g.fillStyle = 'rgba(70,80,94,0.78)';
    g.fillRect(x0 + 30, y0 + 136, 120, 14);
    g.fillStyle = 'rgba(144,116,84,0.8)';
    g.fillRect(x0 + 168, y0 + 118, 44, 10);
    g.fillRect(x0 + 172, y0 + 128, 4, 22);
    g.fillRect(x0 + 204, y0 + 128, 4, 22);
    door(x0, y0, 160, 56, '#2a3038', false);
    mullions(x0, y0, 4, 'rgba(30,36,44,0.94)');
    reflect(x0, y0, 20, 36, 216, 116);
    ge.fillStyle = 'rgba(200,228,250,0.45)';
    ge.fillRect(x0 + 30, y0 + 64, 196, 26);
  }
  // 11 lobbyBank — 금융 로비 (따뜻한 석재 + 프로스트 유리 + 카운터)
  {
    const x0 = 768, y0 = 320;
    frame(x0, y0, [168, 158, 140], [106, 98, 84], 'stone', 0.94);
    glass(x0, y0, 20, 36, 216, 116, [156, 198, 214], [40, 76, 96]);
    g.fillStyle = 'rgba(60,84,106,0.82)';
    g.fillRect(x0 + 34, y0 + 102, 130, 44);
    g.fillStyle = 'rgba(255,255,255,0.42)';
    g.fillRect(x0 + 34, y0 + 102, 130, 4);
    g.fillStyle = 'rgba(90,180,210,0.42)';
    g.fillRect(x0 + 44, y0 + 118, 110, 10);
    g.fillStyle = 'rgba(255,244,214,0.44)';
    g.fillRect(x0 + 34, y0 + 50, 170, 24);
    blinds(x0, y0, 176, 42, 56, 56, 'rgba(236,232,222,0.6)', 5);
    door(x0, y0, 152, 60, '#2a3038', false);
    mullions(x0, y0, 4, 'rgba(32,36,42,0.92)');
    reflect(x0, y0, 20, 36, 216, 116);
    ge.fillStyle = 'rgba(180,230,248,0.55)';
    ge.fillRect(x0 + 34, y0 + 50, 170, 24);
    ge.fillRect(x0 + 44, y0 + 118, 110, 10);
  }
  // 12 aptBase — 아파트 단지 저층 기단 (어두운 석재 + 작은 창 + 우편함)
  {
    const x0 = 0, y0 = 480;
    frame(x0, y0, [96, 94, 92], [56, 55, 54], 'stone', 0.9);
    g.fillStyle = 'rgba(0,0,0,0.2)';
    for (let yy = y0 + 46; yy < y0 + CH; yy += 30) g.fillRect(x0, yy, CW, 2);
    for (const [sx, sy] of [[44, 54], [166, 54]]) {
      g.fillStyle = '#2c3036';
      g.fillRect(x0 + sx - 3, y0 + sy - 3, 48, 60);
      const gg = g.createLinearGradient(x0 + sx, y0 + sy, x0 + sx + 42, y0 + sy + 54);
      gg.addColorStop(0, rgb(92, 118, 144));
      gg.addColorStop(1, rgb(34, 48, 66));
      g.fillStyle = gg;
      g.fillRect(x0 + sx, y0 + sy, 42, 54);
      g.fillStyle = '#3a4048';
      g.fillRect(x0 + sx + 19, y0 + sy, 4, 54);
      ge.fillStyle = 'rgba(255,214,152,0.42)';
      ge.fillRect(x0 + sx + 2, y0 + sy + 26, 38, 26);
      ge.fillStyle = '#000000';
      ge.fillRect(x0 + sx + 19, y0 + sy, 4, 54);
    }
    g.fillStyle = '#c2c6ca';
    g.fillRect(x0 + 118, y0 + 80, 20, 30);
    g.fillStyle = '#3c424a';
    g.fillRect(x0 + 122, y0 + 86, 12, 6);
    g.fillRect(x0 + 122, y0 + 96, 12, 6);
  }
  // 13 aptLobby — 아파트 현관 로비 (밝은 유리문 + 캐노피 라이트)
  {
    const x0 = 256, y0 = 480;
    frame(x0, y0, [96, 94, 92], [56, 55, 54], 'stone', 0.9);
    glass(x0, y0, 20, 36, 216, 116, [246, 232, 204], [142, 104, 64]);
    g.fillStyle = 'rgba(52,40,28,0.72)';
    g.fillRect(x0 + 34, y0 + 122, 190, 30);
    g.fillStyle = 'rgba(255,236,196,0.6)';
    g.fillRect(x0 + 50, y0 + 44, 156, 14);
    door(x0, y0, 86, 86, '#22262c', true);
    g.fillStyle = 'rgba(255,244,214,0.92)';
    g.fillRect(x0 + 62, y0 + 36, 134, 5);
    reflect(x0, y0, 20, 36, 216, 116);
  }
  // 14 schoolBase — 학교 1층 (적벽돌 + 흰 창틀 + 콘크리트 기단)
  {
    const x0 = 512, y0 = 480;
    frame(x0, y0, [172, 98, 70], [120, 72, 52], 'brick', 1.0);
    g.fillStyle = '#efede6';
    g.fillRect(x0, y0 + 32, CW, 8);
    glass(x0, y0, 20, 36, 216, 116, [190, 212, 232], [92, 118, 144]);
    const gx = x0 + 28, gy = y0 + 48, gw = 122, gh = 82;
    g.fillStyle = '#f2f1ec';
    g.fillRect(gx - 5, gy - 5, gw + 10, gh + 10);
    const gg = g.createLinearGradient(gx, gy, gx + gw, gy + gh);
    gg.addColorStop(0, rgb(176, 202, 226));
    gg.addColorStop(1, rgb(72, 96, 124));
    g.fillStyle = gg;
    g.fillRect(gx, gy, gw, gh);
    g.fillStyle = '#f2f1ec';
    g.fillRect(gx + gw / 2 - 2, gy, 4, gh);
    g.fillRect(gx, gy + gh * 0.45, gw, 3);
    g.fillStyle = 'rgba(244,240,230,0.7)';
    g.fillRect(gx + 2, gy + 2, gw * 0.2, gh - 4);
    door(x0, y0, 168, 58, '#3a2c24', true);
    g.fillStyle = '#b4b0a6';
    g.fillRect(x0 + 20, y0 + 140, 216, 12);
    ge.fillStyle = 'rgba(255,228,180,0.5)';
    ge.fillRect(gx, gy, gw, gh);
    ge.fillStyle = 'rgba(0,0,0,0.3)';
    ge.fillRect(gx, gy + gh * 0.68, gw, gh * 0.32);
    ge.fillStyle = '#000000';
    ge.fillRect(gx + gw / 2 - 2, gy, 4, gh);
    ge.fillRect(gx, gy + gh * 0.45, gw, 3);
    reflect(x0, y0, 20, 36, 216, 116);
  }
  // 15 parkingGate — 지하주차장 램프·셔터
  {
    const x0 = 768, y0 = 480;
    frame(x0, y0, [112, 114, 118], [64, 66, 70], 'granite', 0.9);
    g.fillStyle = '#1c1e22';
    g.fillRect(x0 + 20, y0 + 42, 216, 110);
    g.fillStyle = 'rgba(70,74,80,0.9)';
    for (let yy = y0 + 50; yy < y0 + 150; yy += 12) g.fillRect(x0 + 24, yy, 208, 5);
    g.fillStyle = '#e08a1e';
    g.fillRect(x0 + 20, y0 + 36, 216, 8);
    g.fillStyle = '#1c1e22';
    for (let xx = x0 + 24; xx < x0 + 232; xx += 22) {
      g.beginPath();
      g.moveTo(xx, y0 + 44);
      g.lineTo(xx + 10, y0 + 36);
      g.lineTo(xx + 20, y0 + 36);
      g.lineTo(xx + 10, y0 + 44);
      g.closePath();
      g.fill();
    }
    g.fillStyle = '#e8c41c';
    g.fillRect(x0 + 40, y0 + 46, 176, 6);
  }
  // 16 plainGranite — 화강암 기단(슬릿창) — 측면·후면용
  {
    const x0 = 0, y0 = 640;
    frame(x0, y0, [160, 156, 148], [102, 98, 92], 'granite', 0.9);
    g.fillStyle = 'rgba(40,44,50,0.9)';
    for (let k = 0; k < 3; k++) g.fillRect(x0 + 42 + k * 64, y0 + 62, 36, 72);
    for (let k = 0; k < 3; k++) {
      const gg = g.createLinearGradient(x0 + 42 + k * 64, y0 + 62, x0 + 78 + k * 64, y0 + 134);
      gg.addColorStop(0, rgb(88, 112, 138));
      gg.addColorStop(1, rgb(36, 50, 68));
      g.fillStyle = gg;
      g.fillRect(x0 + 44 + k * 64, y0 + 64, 32, 68);
    }
    ge.fillStyle = 'rgba(255,214,150,0.3)';
    ge.fillRect(x0 + 44 + 64, y0 + 100, 32, 32);
  }
  // 17 houseBase — 주택 기단 (작은 창 + 현관문 + 작은 차양)
  {
    const x0 = 256, y0 = 640;
    frame(x0, y0, [204, 194, 176], [136, 126, 110], 'stone', 0.96);
    g.fillStyle = '#3c4048';
    g.fillRect(x0 + 46, y0 + 62, 76, 62);
    const gg = g.createLinearGradient(x0 + 46, y0 + 62, x0 + 122, y0 + 124);
    gg.addColorStop(0, rgb(150, 178, 206));
    gg.addColorStop(1, rgb(58, 78, 102));
    g.fillStyle = gg;
    g.fillRect(x0 + 50, y0 + 66, 68, 54);
    g.fillStyle = '#e8e6e0';
    g.fillRect(x0 + 82, y0 + 66, 4, 54);
    g.fillStyle = '#4a3a2c';
    g.fillRect(x0 + 158, y0 + 58, 62, 94);
    g.fillStyle = 'rgba(180,150,110,0.7)';
    g.fillRect(x0 + 164, y0 + 66, 50, 34);
    g.fillStyle = '#c8b890';
    g.fillRect(x0 + 206, y0 + 104, 5, 14);
    g.fillStyle = '#d9d4c8';
    g.fillRect(x0 + 150, y0 + 50, 78, 7);
    ge.fillStyle = 'rgba(255,214,150,0.5)';
    ge.fillRect(x0 + 162, y0 + 64, 54, 36);
    ge.fillRect(x0 + 50, y0 + 66, 68, 54);
    ge.fillStyle = 'rgba(0,0,0,0.35)';
    ge.fillRect(x0 + 82, y0 + 66, 4, 54);
  }
  // 18 awningCafe — 무지 패브릭 어닝이 있는 카페형 상가 (줄무늬 어닝은 건축 요소, 글자 없음)
  {
    const x0 = 512, y0 = 640;
    frame(x0, y0, [188, 180, 164], [120, 114, 102], 'stone', 0.96);
    glass(x0, y0, 20, 54, 216, 98, [255, 236, 200], [128, 84, 48]);
    g.fillStyle = 'rgba(60,40,24,0.78)';
    g.fillRect(x0 + 34, y0 + 110, 110, 28);
    g.fillStyle = 'rgba(255,232,186,0.5)';
    g.fillRect(x0 + 34, y0 + 110, 110, 4);
    door(x0, y0, 160, 58, '#2a221b', true);
    // 어닝 (남색/크림 줄무늬, 파도형 하단)
    for (let k = 0; k < 12; k++) {
      const ax = x0 + 20 + k * 18;
      g.fillStyle = k % 2 ? '#e9e2d2' : '#31445e';
      g.fillRect(ax, y0 + 36, 18, 20);
      g.beginPath();
      g.arc(ax + 9, y0 + 56, 9, 0, Math.PI);
      g.fill();
    }
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.fillRect(x0 + 20, y0 + 64, 216, 3);
    mullions(x0, y0, 3, 'rgba(34,28,22,0.9)', 58, CH - 8);
    reflect(x0, y0, 20, 54, 216, 98);
    lamps(x0, y0, 3, 'rgba(255,220,160,0.9)', 58);
  }
  // 19 darkBar — 짙은 유리의 식당·바 (따뜻한 실루엣 + 펜던트)
  {
    const x0 = 768, y0 = 640;
    frame(x0, y0, [42, 44, 50], [20, 22, 26], 'metal', 0.82);
    glass(x0, y0, 20, 36, 216, 116, [120, 76, 44], [24, 18, 16]);
    g.fillStyle = 'rgba(255,206,140,0.42)';
    g.fillRect(x0 + 34, y0 + 44, 180, 18);
    g.fillStyle = 'rgba(30,18,12,0.75)';
    for (let k = 0; k < 3; k++) g.fillRect(x0 + 40 + k * 62, y0 + 104, 44, 8);
    for (let k = 0; k < 3; k++) g.fillRect(x0 + 60 + k * 62, y0 + 112, 5, 30);
    door(x0, y0, 154, 60, '#16181c', true);
    mullions(x0, y0, 3, 'rgba(14,16,20,0.95)');
    reflect(x0, y0, 20, 36, 216, 116);
    lamps(x0, y0, 3, 'rgba(255,200,124,0.92)', 38);
    ge.fillStyle = 'rgba(255,196,124,0.42)';
    ge.fillRect(x0 + 34, y0 + 44, 180, 18);
  }
  // 20 glassDoorEntry — 사무동·상가 측면 유리 출입구 (스테인리스 프레임, 은은한 로비등)
  {
    const x0 = 0, y0 = 800;
    frame(x0, y0, [146, 142, 134], [90, 88, 82], 'granite', 0.9);
    glass(x0, y0, 20, 36, 216, 116, [118, 140, 168], [36, 48, 66]);
    g.fillStyle = 'rgba(212,216,220,0.85)';
    g.fillRect(x0 + 84, y0 + 44, 88, 108);
    g.fillStyle = 'rgba(232,238,244,0.9)';
    g.fillRect(x0 + 88, y0 + 48, 80, 100);
    g.fillStyle = 'rgba(130,160,190,0.55)';
    g.fillRect(x0 + 88, y0 + 48, 80, 100);
    g.fillStyle = '#c9ced4';
    g.fillRect(x0 + 126, y0 + 48, 4, 100);
    g.fillStyle = 'rgba(60,66,74,0.85)';
    g.fillRect(x0 + 118, y0 + 96, 4, 26);
    g.fillRect(x0 + 134, y0 + 96, 4, 26);
    g.fillStyle = 'rgba(60,66,74,0.8)';
    g.fillRect(x0 + 190, y0 + 92, 20, 28);
    g.fillStyle = 'rgba(220,226,232,0.7)';
    g.fillRect(x0 + 194, y0 + 96, 12, 6);
    ge.fillStyle = 'rgba(210,230,250,0.4)';
    ge.fillRect(x0 + 88, y0 + 48, 80, 100);
  }
  // 21 convBright — 무브랜드 생활편의점 (밝은 냉장고 벽 + 진열대, 브랜드 색 띠 없음)
  {
    const x0 = 256, y0 = 800;
    frame(x0, y0, [188, 190, 194], [116, 118, 122], 'metal', 0.9);
    glass(x0, y0, 20, 36, 216, 116, [244, 252, 255], [166, 204, 216]);
    fridge(x0, y0, 26, 44, 104, 88);
    shelves(x0, y0, 136, 46, 76, 70, 3, productCols, 'rgba(230,248,255,0.9)');
    door(x0, y0, 156, 62, '#232830', false);
    mullions(x0, y0, 3, 'rgba(26,30,36,0.92)');
    reflect(x0, y0, 20, 36, 216, 116);
  }
  // 22 laundromat — 셀프빨래방 (세탁기 원형 도어 줄)
  {
    const x0 = 512, y0 = 800;
    frame(x0, y0, [190, 196, 200], [116, 122, 128], 'metal', 0.92);
    glass(x0, y0, 20, 36, 216, 116, [238, 248, 252], [160, 186, 200]);
    for (let r = 0; r < 2; r++) {
      for (let k = 0; k < 5; k++) {
        const wx = x0 + 34 + k * 38, wy = y0 + 50 + r * 50;
        g.fillStyle = 'rgba(228,232,236,0.95)';
        g.fillRect(wx, wy, 32, 40);
        g.fillStyle = 'rgba(36,44,54,0.88)';
        g.beginPath();
        g.arc(wx + 16, wy + 22, 11, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = 'rgba(140,180,206,0.85)';
        g.beginPath();
        g.arc(wx + 16, wy + 22, 7, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = 'rgba(255,255,255,0.5)';
        g.fillRect(wx + 4, wy + 4, 10, 3);
      }
    }
    g.fillStyle = 'rgba(232,238,242,0.8)';
    g.fillRect(x0 + 54, y0 + 130, 148, 14);
    mullions(x0, y0, 3, 'rgba(30,36,42,0.92)');
    reflect(x0, y0, 20, 36, 216, 116);
    ge.fillStyle = 'rgba(214,240,252,0.42)';
    ge.fillRect(x0 + 24, y0 + 40, 208, 100);
  }
  // 23 plainConcrete — 웜그레이 콘크리트 기단 (루버 환기구 + 작은 고창) — 후면·부속용
  {
    const x0 = 768, y0 = 800;
    frame(x0, y0, [158, 154, 146], [100, 98, 92], 'concrete', 0.9);
    for (let k = 0; k < 2; k++) {
      g.fillStyle = 'rgba(50,54,60,0.85)';
      g.fillRect(x0 + 40 + k * 96, y0 + 74, 70, 40);
      g.fillStyle = 'rgba(120,124,130,0.9)';
      for (let yy = y0 + 80 + k * 0; yy < y0 + 112; yy += 8) g.fillRect(x0 + 44 + k * 96, yy, 62, 3);
    }
    g.fillStyle = 'rgba(44,50,58,0.9)';
    g.fillRect(x0 + 168, y0 + 50, 52, 22);
    g.fillStyle = 'rgba(100,124,148,0.7)';
    g.fillRect(x0 + 171, y0 + 53, 46, 16);
    g.fillStyle = 'rgba(70,74,80,0.8)';
    g.fillRect(x0 + 170, y0 + 96, 48, 54);
    g.fillStyle = 'rgba(40,42,46,0.85)';
    for (let xx = x0 + 174; xx < x0 + 214; xx += 7) g.fillRect(xx, y0 + 100, 3, 46);
    ge.fillStyle = 'rgba(255,214,150,0.25)';
    ge.fillRect(x0 + 171, y0 + 53, 46, 16);
  }

  for (let i = 0; i < GROUND_CELLS; i++) {
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    cells.push({
      u0: col / COLS,
      v1: 1 - row / ROWS,
      u1: (col + 1) / COLS,
      v0: 1 - (row + 1) / ROWS,
    });
  }
  return {
    tex: canvasTexture(c, { aniso: 8 }),
    emis: canvasTexture(halfCanvas(ce, (CW * COLS) / 2, (CH * ROWS) / 2), { aniso: 4 }),
    cells,
  };
}

// ── 롯데몰 진주점 랜드마크 파사드 아틀라스 (4×2, 256px 셀) ─────────
// 0 아이보리 수직 리브 패널 · 1 실버 메탈 패널 · 2 다크 글라스 타워
// 3 오렌지 루버 · 4 몰 1층 유리 · 5 LOTTE MALL 루프 사인 · 6 옥상 데크 · 7 메인 유리 입구
export function makeLandmarkAtlas() {
  const CW = 256, CH = 256, COLS = 4, ROWS = 2;
  const { c, g } = makeCanvas(CW * COLS, CH * ROWS);
  const { c: ce, g: ge } = makeCanvas(CW * COLS, CH * ROWS);
  ge.fillStyle = '#000000';
  ge.fillRect(0, 0, CW * COLS, CH * ROWS);
  const rnd = mulberry32(4242);
  const C = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const rgb = (r, g2, b) => `rgb(${C(r)},${C(g2)},${C(b)})`;
  const cellXY = (i) => [(i % COLS) * CW, Math.floor(i / COLS) * CH];

  // 0 아이보리 수직 리브 패널
  {
    const [x0, y0] = cellXY(0);
    const gr = g.createLinearGradient(x0, y0, x0, y0 + CH);
    gr.addColorStop(0, rgb(244, 239, 226));
    gr.addColorStop(1, rgb(226, 219, 203));
    g.fillStyle = gr;
    g.fillRect(x0, y0, CW, CH);
    for (let x = 0; x < CW; x += 6) {
      g.fillStyle = 'rgba(255,255,255,0.34)';
      g.fillRect(x0 + x, y0, 2.5, CH);
      g.fillStyle = 'rgba(120,110,92,0.16)';
      g.fillRect(x0 + x + 3.5, y0, 2, CH);
    }
    g.fillStyle = 'rgba(110,104,94,0.28)';
    for (let y = 0; y < CH; y += 64) g.fillRect(x0, y0 + y, CW, 2.5);
    g.fillStyle = 'rgba(255,255,255,0.42)';
    for (let y = 0; y < CH; y += 64) g.fillRect(x0, y0 + y + 2, CW, 2);
  }
  // 1 실버 블루 메탈 패널
  {
    const [x0, y0] = cellXY(1);
    const gr = g.createLinearGradient(x0, y0, x0 + CW, y0 + CH);
    gr.addColorStop(0, rgb(202, 212, 224));
    gr.addColorStop(0.5, rgb(172, 186, 202));
    gr.addColorStop(1, rgb(142, 158, 176));
    g.fillStyle = gr;
    g.fillRect(x0, y0, CW, CH);
    g.fillStyle = 'rgba(255,255,255,0.22)';
    g.beginPath();
    g.moveTo(x0 + 40, y0 + CH);
    g.lineTo(x0 + 170, y0);
    g.lineTo(x0 + 226, y0);
    g.lineTo(x0 + 96, y0 + CH);
    g.closePath();
    g.fill();
    g.fillStyle = 'rgba(50,62,78,0.34)';
    for (let y = 0; y < CH; y += 48) g.fillRect(x0, y0 + y, CW, 2.5);
    for (let x = 0; x < CW; x += 64) g.fillRect(x0 + x, y0, 2.5, CH);
    g.fillStyle = 'rgba(255,255,255,0.36)';
    for (let y = 0; y < CH; y += 48) g.fillRect(x0, y0 + y + 2.5, CW, 1.5);
  }
  // 2 다크 글라스 타워 커튼월
  {
    const [x0, y0] = cellXY(2);
    const gr = g.createLinearGradient(x0, y0, x0, y0 + CH);
    gr.addColorStop(0, rgb(54, 82, 116));
    gr.addColorStop(0.55, rgb(32, 52, 80));
    gr.addColorStop(1, rgb(20, 32, 50));
    g.fillStyle = gr;
    g.fillRect(x0, y0, CW, CH);
    for (let r = 0; r < 8; r++) {
      for (let ci = 0; ci < 6; ci++) {
        const px = x0 + ci * 42.7, py = y0 + r * 32;
        if (rnd() < 0.2) {
          const warm = rnd() < 0.4;
          const col = warm ? [255, 214, 150] : [190, 222, 252];
          const a = 0.35 + rnd() * 0.4;
          g.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${a.toFixed(2)})`;
          g.fillRect(px + 3, py + 3, 37, 26);
          ge.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${(a + 0.2).toFixed(2)})`;
          ge.fillRect(px + 3, py + 3, 37, 26);
        }
      }
    }
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.beginPath();
    g.moveTo(x0 + 20, y0 + CH);
    g.lineTo(x0 + 130, y0);
    g.lineTo(x0 + 180, y0);
    g.lineTo(x0 + 70, y0 + CH);
    g.closePath();
    g.fill();
    g.fillStyle = 'rgb(168,180,194)';
    for (let x = 0; x <= CW; x += 42.7) g.fillRect(x0 + x - 2, y0, 4, CH);
    for (let y = 0; y <= CH; y += 32) g.fillRect(x0, y0 + y - 2, CW, 4);
    ge.fillStyle = '#000000';
    for (let x = 0; x <= CW; x += 42.7) ge.fillRect(x0 + x - 2, y0, 4, CH);
    for (let y = 0; y <= CH; y += 32) ge.fillRect(x0, y0 + y - 2, CW, 4);
  }
  // 3 오렌지 루버 패널
  {
    const [x0, y0] = cellXY(3);
    g.fillStyle = rgb(190, 102, 58);
    g.fillRect(x0, y0, CW, CH);
    for (let x = 0; x < CW; x += 7) {
      g.fillStyle = 'rgba(255,196,150,0.28)';
      g.fillRect(x0 + x, y0, 2.5, CH);
      g.fillStyle = 'rgba(70,30,12,0.42)';
      g.fillRect(x0 + x + 3.5, y0, 3, CH);
    }
    g.fillStyle = 'rgba(60,28,14,0.4)';
    for (let y = 0; y < CH; y += 86) g.fillRect(x0, y0 + y, CW, 4);
  }
  // 4 몰 1층 유리 (쇼핑몰 진열창 + 상단 은색 캐노피)
  {
    const [x0, y0] = cellXY(4);
    const gr = g.createLinearGradient(x0, y0, x0, y0 + CH);
    gr.addColorStop(0, rgb(250, 240, 218));
    gr.addColorStop(1, rgb(122, 104, 82));
    g.fillStyle = gr;
    g.fillRect(x0, y0, CW, CH);
    // 실내 매장 진열
    for (let k = 0; k < 5; k++) {
      g.fillStyle = ['rgba(214,110,96,0.55)', 'rgba(96,138,180,0.5)', 'rgba(230,190,96,0.55)', 'rgba(120,168,128,0.5)', 'rgba(180,140,200,0.45)'][k];
      g.fillRect(x0 + 20 + k * 46, y0 + 76, 34, 96);
      g.fillStyle = 'rgba(255,255,255,0.5)';
      g.fillRect(x0 + 24 + k * 46, y0 + 84, 26, 5);
      g.fillRect(x0 + 24 + k * 46, y0 + 104, 22, 5);
    }
    ge.fillStyle = 'rgba(255,226,178,0.82)';
    ge.fillRect(x0, y0 + 36, CW, 188);
    ge.fillStyle = 'rgba(0,0,0,0.34)';
    for (let k = 0; k < 5; k++) ge.fillRect(x0 + 20 + k * 46, y0 + 76, 34, 96);
    // 상단 캐노피
    g.fillStyle = rgb(206, 212, 220);
    g.fillRect(x0, y0, CW, 34);
    g.fillStyle = 'rgba(255,255,255,0.42)';
    g.fillRect(x0, y0, CW, 4);
    g.fillStyle = 'rgba(0,0,0,0.34)';
    g.fillRect(x0, y0 + 34, CW, 6);
    // 유리 하이라이트·프레임
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.beginPath();
    g.moveTo(x0 + 20, y0 + 220);
    g.lineTo(x0 + 150, y0 + 40);
    g.lineTo(x0 + 196, y0 + 40);
    g.lineTo(x0 + 66, y0 + 220);
    g.closePath();
    g.fill();
    g.fillStyle = 'rgb(44,48,56)';
    for (let x = 0; x <= CW; x += 64) g.fillRect(x0 + x - 3, y0 + 38, 6, CH - 38);
    g.fillRect(x0, y0 + CH - 8, CW, 8);
    ge.fillStyle = '#000000';
    for (let x = 0; x <= CW; x += 64) ge.fillRect(x0 + x - 3, y0 + 34, 6, CH - 34);
    ge.fillRect(x0, y0, CW, 38);
  }
  // 5 LOTTE MALL 루프 사인
  {
    const [x0, y0] = cellXY(5);
    g.fillStyle = '#17191f';
    g.fillRect(x0, y0, CW, CH);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fillRect(x0 + 8, y0 + 8, CW - 16, CH - 16);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `900 58px ${KFONT}`;
    g.fillStyle = '#ff2c36';
    g.fillText('LOTTE', x0 + CW / 2 - 4, y0 + 92);
    g.font = `900 52px ${KFONT}`;
    g.fillText('MALL', x0 + CW / 2 + 8, y0 + 156);
    g.font = `700 26px ${KFONT}`;
    g.fillStyle = '#f2f2f2';
    g.fillText('진주점', x0 + CW / 2, y0 + 214);
    ge.fillStyle = '#000000';
    ge.fillRect(x0, y0, CW, CH);
    ge.textAlign = 'center';
    ge.textBaseline = 'middle';
    ge.font = `900 58px ${KFONT}`;
    ge.fillStyle = '#ff3a44';
    ge.fillText('LOTTE', x0 + CW / 2 - 4, y0 + 92);
    ge.font = `900 52px ${KFONT}`;
    ge.fillText('MALL', x0 + CW / 2 + 8, y0 + 156);
    ge.font = `700 26px ${KFONT}`;
    ge.fillStyle = '#dcdcdc';
    ge.fillText('진주점', x0 + CW / 2, y0 + 214);
  }
  // 6 옥상 데크 패널
  {
    const [x0, y0] = cellXY(6);
    g.fillStyle = rgb(170, 172, 174);
    g.fillRect(x0, y0, CW, CH);
    g.fillStyle = 'rgba(60,60,64,0.24)';
    for (let y = 0; y < CH; y += 48) g.fillRect(x0, y0 + y, CW, 3);
    for (let x = 0; x < CW; x += 64) g.fillRect(x0 + x, y0, 3, CH);
    g.fillStyle = 'rgba(255,255,255,0.22)';
    for (let y = 0; y < CH; y += 48) g.fillRect(x0, y0 + y + 3, CW, 2);
  }
  // 7 메인 유리 입구 (이중 높이)
  {
    const [x0, y0] = cellXY(7);
    const gr = g.createLinearGradient(x0, y0, x0, y0 + CH);
    gr.addColorStop(0, rgb(252, 236, 200));
    gr.addColorStop(0.55, rgb(214, 164, 102));
    gr.addColorStop(1, rgb(122, 78, 42));
    g.fillStyle = gr;
    g.fillRect(x0, y0, CW, CH);
    // 내부 조명·매장
    g.fillStyle = 'rgba(255,244,214,0.6)';
    g.fillRect(x0 + 14, y0 + 46, CW - 28, 26);
    for (let k = 0; k < 4; k++) {
      const lx = x0 + 44 + k * 56;
      const rg = g.createRadialGradient(lx, y0 + 70, 0, lx, y0 + 70, 34);
      rg.addColorStop(0, 'rgba(255,248,222,0.98)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg;
      g.fillRect(lx - 34, y0 + 36, 68, 68);
    }
    // 은색 프레임 + 회전문
    g.fillStyle = rgb(212, 216, 222);
    g.fillRect(x0, y0, CW, 12);
    g.fillRect(x0, y0, 12, CH);
    g.fillRect(x0 + CW - 12, y0, 12, CH);
    g.fillStyle = rgb(56, 60, 68);
    g.fillRect(x0 + 86, y0 + 42, 84, CH - 42);
    for (let k = 0; k < 4; k++) {
      g.fillStyle = 'rgba(255,232,190,0.86)';
      g.fillRect(x0 + 90 + (k % 2) * 40, y0 + 48 + Math.floor(k / 2) * 104, 36, 98);
    }
    g.fillStyle = rgb(56, 60, 68);
    g.fillRect(x0 + 126, y0 + 42, 4, CH - 42);
    g.fillRect(x0 + 86, y0 + 144, 84, 4);
    reflectCell(x0, y0);
    ge.fillStyle = 'rgba(255,232,186,0.86)';
    ge.fillRect(x0 + 12, y0 + 12, CW - 24, CH - 12);
    ge.fillStyle = 'rgba(0,0,0,0.4)';
    ge.fillRect(x0 + 86, y0 + 42, 84, CH - 42);
    ge.fillStyle = 'rgba(255,226,170,0.9)';
    ge.fillRect(x0 + 90, y0 + 48, 76, CH - 54);
    ge.fillStyle = '#000000';
    ge.fillRect(x0 + 126, y0 + 42, 4, CH - 42);
    ge.fillRect(x0 + 86, y0 + 144, 84, 4);
    ge.fillRect(x0, y0, 12, CH);
    ge.fillRect(x0 + CW - 12, y0, 12, CH);
    ge.fillRect(x0, y0, CW, 12);
  }
  function reflectCell(x0, y0) {
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.beginPath();
    g.moveTo(x0 + 20, y0 + CH);
    g.lineTo(x0 + 150, y0 + 20);
    g.lineTo(x0 + 190, y0 + 20);
    g.lineTo(x0 + 60, y0 + CH);
    g.closePath();
    g.fill();
  }

  const cells = [];
  for (let i = 0; i < 8; i++) {
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    cells.push({ u0: col / COLS, v1: 1 - row / ROWS, u1: (col + 1) / COLS, v0: 1 - (row + 1) / ROWS });
  }
  return {
    tex: canvasTexture(c, { aniso: 8 }),
    emis: canvasTexture(halfCanvas(ce, (CW * COLS) / 2, (CH * ROWS) / 2), { aniso: 4 }),
    cells,
  };
}

// ── 아파트 동 번호 아틀라스 ("101", "607" …) ──────────────────────
export function makeDongAtlas(numbers) {
  const CW = 96, CH = 48, COLS = 8;
  const ROWS = Math.max(1, Math.ceil(numbers.length / COLS));
  const { c, g } = makeCanvas(CW * COLS, CH * ROWS);
  g.clearRect(0, 0, CW * COLS, CH * ROWS);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const cells = [];
  numbers.forEach((text, i) => {
    const col = i % COLS, row = Math.floor(i / COLS);
    const x = col * CW, y = row * CH;
    let size = 38;
    do {
      g.font = `900 ${size}px ${KFONT}`;
      if (g.measureText(text).width <= CW - 14) break;
      size -= 2;
    } while (size > 16);
    g.lineWidth = 5;
    g.strokeStyle = 'rgba(36,40,48,0.9)';
    g.strokeText(text, x + CW / 2, y + CH / 2 + 2);
    g.fillStyle = '#fbfaf6';
    g.fillText(text, x + CW / 2, y + CH / 2 + 2);
    cells.push({ u0: col / COLS, v1: 1 - row / ROWS, u1: (col + 1) / COLS, v0: 1 - (row + 1) / ROWS, text });
  });
  return { tex: canvasTexture(c, { aniso: 4 }), cells };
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

// ── 버스 정류장 광고 라이트박스 아틀라스 (2×2) — 무문자 추상 그래픽 ────
// 실제 광고 문구·행사·날짜를 지어내지 않는다. 색면·선·원 같은 추상 패널만 그린다.
export function makeBusAdAtlas() {
  const CELL = 256;
  const { c, g } = makeCanvas(CELL * 2, CELL * 2);
  const defs = [
    { bg: ['#274b78', '#122540'], a: '#e8d9b8', b: '#c97a4e' },
    { bg: ['#e6e0d2', '#c9c0ac'], a: '#3f5a6e', b: '#b8563c' },
    { bg: ['#2f6b5a', '#16382e'], a: '#e8e0c4', b: '#d9a441' },
    { bg: ['#6a4a3a', '#33221a'], a: '#e8d6bc', b: '#8fa6b8' },
  ];
  defs.forEach((d, i) => {
    const x = (i % 2) * CELL, y = Math.floor(i / 2) * CELL;
    const grd = g.createLinearGradient(x, y, x, y + CELL);
    grd.addColorStop(0, d.bg[0]);
    grd.addColorStop(1, d.bg[1]);
    g.fillStyle = grd;
    g.fillRect(x, y, CELL, CELL);
    // 큰 기하 도형 (포스터 느낌의 추상 구성)
    g.fillStyle = d.a;
    g.globalAlpha = 0.85;
    g.beginPath();
    g.arc(x + 176, y + 84, 52, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 1;
    g.fillStyle = d.b;
    g.beginPath();
    g.moveTo(x + 24, y + 226);
    g.lineTo(x + 96, y + 120);
    g.lineTo(x + 158, y + 226);
    g.closePath();
    g.fill();
    g.fillStyle = d.a;
    g.globalAlpha = 0.6;
    for (let k = 0; k < 4; k++) g.fillRect(x + 24, y + 28 + k * 14, 70 - k * 12, 5);
    g.globalAlpha = 1;
    g.strokeStyle = 'rgba(255,255,255,0.3)';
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

// ── 롯데몰 진주점 루프 사인 (가로형 워드마크) ─────────────────────
export function makeLotteSignTex() {
  const W = 512, H = 128;
  const { c, g } = makeCanvas(W, H);
  g.fillStyle = '#14161c';
  g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(255,255,255,0.06)';
  g.fillRect(6, 6, W - 12, H - 12);
  g.strokeStyle = 'rgba(255,255,255,0.18)';
  g.lineWidth = 3;
  g.strokeRect(5, 5, W - 10, H - 10);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `900 66px ${KFONT}`;
  g.fillStyle = '#ff2c38';
  g.fillText('LOTTE MALL', W / 2, 50);
  g.font = `800 24px ${KFONT}`;
  g.fillStyle = '#f2f2f2';
  g.fillText('진주점', W / 2, 101);
  return canvasTexture(c, { aniso: 4 });
}

export { KFONT };

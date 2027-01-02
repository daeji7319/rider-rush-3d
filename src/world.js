import THREE from './three.js';
import { PRESETS } from './config.js';
import { mulberry32, clamp, mergeGeos, paint, QuadBatch } from './util.js';
import {
  makeGlowTex,
  makeStreakTex,
  makeAsphaltTextures,
  makeSidewalkTex,
  makeLotTex,
  makeCloudTex,
  makeStorefrontAtlas,
  makeFacadeStyles,
  makeGroundAtlas,
  makeLandmarkAtlas,
  makeDongAtlas,
  makeLotteSignTex,
  makeEnvEquirect,
  makePoiSignAtlas,
  makeWaterTex,
  makeRoadMarkAtlas,
  makeRingTex,
  makePinTex,
  makeBusAdAtlas,
  makeGrateTex,
} from './textures.js';
import { landmarkKindOf, LM_HEIGHT, buildLandmarkExtras } from './landmarks.js';
import {
  polyInset,
  makeEdges,
  addWallQuad,
  addFlatRect,
  addFlatRectUV,
  addPrism,
  addCorniceEdge,
  addCorniceRing,
} from './buildings.js';

// ── 전역 공유 에셋(텍스처·재질) — 청크가 늘고 줄어도 GPU 메모리를 중복 생성하지 않는다 ──
const _SHARED_ASSETS = new Map();
let _pmrem = null;
const _ENV_CACHE = {};
function sharedAsset(key, make) {
  let v = _SHARED_ASSETS.get(key);
  if (v === undefined) {
    v = make();
    if (v && v.isMaterial) v.userData.__shared = true;
    _SHARED_ASSETS.set(key, v);
  }
  return v;
}
export function isSharedMaterial(m) {
  return !!(m && m.userData && m.userData.__shared);
}

// ── 범용 지오메트리 배치(비인덱스 삼각형) ─────────────────────────
class GeoBatch {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.col = [];
  }
  tri(p1, p2, p3, n1, n2, n3, u1, u2, u3, c) {
    this.pos.push(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2]);
    this.nor.push(n1[0], n1[1], n1[2], n2[0], n2[1], n2[2], n3[0], n3[1], n3[2]);
    this.uv.push(u1[0], u1[1], u2[0], u2[1], u3[0], u3[1]);
    this.col.push(c.r, c.g, c.b, c.r, c.g, c.b, c.r, c.g, c.b);
  }
  quad(p00, p10, p11, p01, n00, n10, n11, n01, uv00, uv10, uv11, uv01, c) {
    this.tri(p00, p10, p11, n00, n10, n11, uv00, uv10, uv11, c);
    this.tri(p00, p11, p01, n00, n11, n01, uv00, uv11, uv01, c);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    g.computeBoundingSphere();
    return g;
  }
  get empty() {
    return this.pos.length === 0;
  }
}

// 벽면 사각형(간판·진열창) 배치
class SurfBatch {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.col = [];
  }
  addWall(center, out, w, h, cell, color = 0xffffff, alphaMul = 1) {
    const tx = out.z;
    const tz = -out.x;
    const bl = [center.x - (tx * w) / 2, center.y - h / 2, center.z - (tz * w) / 2];
    const br = [center.x + (tx * w) / 2, center.y - h / 2, center.z + (tz * w) / 2];
    const tr = [br[0], center.y + h / 2, br[2]];
    const tl = [bl[0], center.y + h / 2, bl[2]];
    const cc = new THREE.Color(color);
    const push = (p, u, v) => {
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(out.x, 0, out.z);
      this.uv.push(u, v);
      this.col.push(cc.r * alphaMul, cc.g * alphaMul, cc.b * alphaMul);
    };
    push(bl, cell.u0, cell.v0);
    push(br, cell.u1, cell.v0);
    push(tr, cell.u1, cell.v1);
    push(bl, cell.u0, cell.v0);
    push(tr, cell.u1, cell.v1);
    push(tl, cell.u0, cell.v1);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    g.computeBoundingSphere();
    return g;
  }
}

// 건물 스타일별 외벽 틴트 (한국 도시 팔레트)
const STYLE_TINTS = [
  [0xffffff, 0xf4f8fc, 0xe6eef6, 0xf8fbfe], // 0 office 글램커튼월
  [0xffffff, 0xf7f3ea, 0xece6da, 0xe0dcd2, 0xf4f0e6], // 1 concrete 화강암
  [0xffffff, 0xfff3e8, 0xf8e6d6, 0xeee0d2], // 2 brick 적벽돌
  [0xffffff, 0xeef2f7, 0xdde4ec, 0xe9edf2], // 3 dark 징크
  [0xffffff, 0xfffaf0, 0xf6f2e8, 0xfbf8f2], // 4 white 아이보리
  [0xffffff, 0xeaf5f3, 0xdfefec], // 5 teal
  [0xffffff, 0xfaf6ee, 0xf1ede4, 0xf6f1e6], // 6 apt
  [0xffffff, 0xf0f5fb, 0xe2eaf4], // 7 curtain
  [0xffffff, 0xfff8f0, 0xfff2e6], // 8 school
  [0xffffff, 0xf4ece4, 0xe8dcd0, 0xdcd0c4, 0xeee4da], // 9 gobrick 고벽돌
  [0xffffff, 0xfaf4e8, 0xf2eadc, 0xeae2d2, 0xf6f0e4], // 10 stucco 아이보리 스타코
];
const TREE_COLS = [0xffc21f, 0xf2a81a, 0xe8b422, 0xa8c43a, 0xf08a1c, 0xffd23a, 0xd9aa22, 0x8fae42, 0x7da33c];
const MAJOR_CLS = { secondary: 5, secondary_link: 4, tertiary: 4, tertiary_link: 3 };
const SIDEWALK_W = { secondary: 3.4, secondary_link: 2.8, tertiary: 3.0, tertiary_link: 2.4, unclassified: 2.2, residential: 1.9, living_street: 1.7 };
const CURB_H = 0.14;
const TILE = 1000; // 가시 거리 컬링용 공간 타일 크기(m)

function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1];
    const xj = poly[j][0], zj = poly[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function polyArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

function centroidOf(poly) {
  let cx = 0, cz = 0;
  for (const p of poly) {
    cx += p[0];
    cz += p[1];
  }
  return [cx / poly.length, cz / poly.length];
}

// 폴리라인 법선 방향 평행 이동 (연석·인도 띠용)
function offsetPolyline(pts, off) {
  const n = pts.length;
  const nrm = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0], dz = b[1] - a[1];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    nrm.push([dz, -dx]);
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    let nx = nrm[i][0], nz = nrm[i][1];
    if (i > 0 && i < n - 1) {
      const ax = nrm[i - 1][0] + nrm[i][0], az = nrm[i - 1][1] + nrm[i][1];
      const al = Math.hypot(ax, az);
      if (al > 1e-3) {
        const cosHalf = (ax * nrm[i][0] + az * nrm[i][1]) / al;
        const miter = 1 / Math.max(0.62, Math.abs(cosHalf));
        nx = (ax / al) * miter; nz = (az / al) * miter;
      }
    }
    out.push([pts[i][0] + nx * off, pts[i][1] + nz * off]);
  }
  return out;
}

// pts 폴리라인을 따라 width 폭의 평면 띠를 GeoBatch에 추가
function addRibbon(batch, pts, width, y, color, opts = {}) {
  const half = width / 2;
  const uvScale = opts.uvScale || 10;
  const n = pts.length;
  if (n < 2) return;
  const L = new Array(n), R = new Array(n);
  for (let i = 0; i < n; i++) {
    let nPrev = null, nNext = null;
    if (i > 0) {
      const dx = pts[i][0] - pts[i - 1][0], dz = pts[i][1] - pts[i - 1][1];
      const l = Math.hypot(dx, dz) || 1;
      nPrev = [dz / l, -dx / l];
    }
    if (i < n - 1) {
      const dx = pts[i + 1][0] - pts[i][0], dz = pts[i + 1][1] - pts[i][1];
      const l = Math.hypot(dx, dz) || 1;
      nNext = [dz / l, -dx / l];
    }
    let nx = 0, nz = 0;
    if (nPrev && nNext) {
      let ax = nPrev[0] + nNext[0], az = nPrev[1] + nNext[1];
      const al = Math.hypot(ax, az);
      if (al < 1e-4) {
        nx = nNext[0]; nz = nNext[1];
      } else {
        ax /= al; az /= al;
        const cosHalf = ax * nNext[0] + az * nNext[1];
        const miter = 1 / Math.max(0.55, Math.abs(cosHalf));
        nx = ax * miter; nz = az * miter;
      }
    } else if (nPrev) {
      nx = nPrev[0]; nz = nPrev[1];
    } else {
      nx = nNext[0]; nz = nNext[1];
    }
    L[i] = [pts[i][0] + nx * half, pts[i][1] + nz * half];
    R[i] = [pts[i][0] - nx * half, pts[i][1] - nz * half];
  }
  const nUp = [0, 1, 0];
  const c = color instanceof THREE.Color ? color : new THREE.Color(color);
  for (let i = 0; i < n - 1; i++) {
    const l0 = L[i], r0 = R[i], l1 = L[i + 1], r1 = R[i + 1];
    const p00 = [l0[0], y, l0[1]], p10 = [r0[0], y, r0[1]], p11 = [r1[0], y, r1[1]], p01 = [l1[0], y, l1[1]];
    const u00 = [p00[0] / uvScale, -p00[2] / uvScale];
    const u10 = [p10[0] / uvScale, -p10[2] / uvScale];
    const u11 = [p11[0] / uvScale, -p11[2] / uvScale];
    const u01 = [p01[0] / uvScale, -p01[2] / uvScale];
    batch.quad(p00, p10, p11, p01, nUp, nUp, nUp, nUp, u00, u10, u11, u01, c);
  }
}

// 수직 띠(교량 난간 / 연석면 / 인도 옆면)
function addVerticalStrip(batch, pts, y0, y1, nx, nz, colTop, colBot, facingSign = 1) {
  const n = pts.length;
  if (n < 2) return;
  for (let i = 0; i < n - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l = Math.hypot(dx, dz) || 1;
    const fn = [(dz / l) * facingSign, 0, (-dx / l) * facingSign];
    const p00 = [a[0], y0, a[1]], p10 = [b[0], y0, b[1]], p11 = [b[0], y1, b[1]], p01 = [a[0], y1, a[1]];
    batch.quad(p00, p10, p11, p01, fn, fn, fn, fn, [0, 0], [1, 0], [1, 1], [0, 1], colBot);
    batch.quad(p00, p10, p11, p01, fn, fn, fn, fn, [0, 0], [1, 0], [1, 1], [0, 1], colTop);
  }
}

// 수직 띠(교량 난간) — 양쪽 면
function addRailRibbon(batch, pts, offset, y0, y1, color) {
  const n = pts.length;
  if (n < 2) return;
  const c = color instanceof THREE.Color ? color : new THREE.Color(color);
  const side = [];
  for (let i = 0; i < n; i++) {
    let nx = 0, nz = 0;
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l = Math.hypot(dx, dz) || 1;
    nx = dz / l; nz = -dx / l;
    side.push([pts[i][0] + nx * offset, pts[i][1] + nz * offset]);
  }
  for (let i = 0; i < n - 1; i++) {
    const a = side[i], b = side[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l = Math.hypot(dx, dz) || 1;
    const fn = [dz / l, 0, -dx / l];
    const fn2 = [-dz / l, 0, dx / l];
    const p00 = [a[0], y0, a[1]], p10 = [b[0], y0, b[1]], p11 = [b[0], y1, b[1]], p01 = [a[0], y1, a[1]];
    const uv = (p) => [0, p[1]];
    batch.quad(p00, p10, p11, p01, fn, fn, fn, fn, uv(p00), uv(p10), uv(p11), uv(p01), c);
    batch.quad(p00, p10, p11, p01, fn2, fn2, fn2, fn2, uv(p00), uv(p10), uv(p11), uv(p01), c);
  }
}

// ── 차선 페인트 헬퍼 (폴리라인 [x,z] 기준) ──────────────────────
function polyLenCum(poly) {
  const cum = [0];
  for (let i = 1; i < poly.length; i++) cum.push(cum[i - 1] + Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]));
  return cum;
}
// 폴리라인 누적길이 [s0, s1] 구간 잘라내기 (양끝 보간)
function polySlice(poly, cum, s0, s1) {
  const L = cum[cum.length - 1];
  s0 = clamp(s0, 0, L);
  s1 = clamp(s1, 0, L);
  if (s1 - s0 < 0.05) return [];
  const at = (s) => {
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (cum[m] <= s) lo = m;
      else hi = m;
    }
    const t = (s - cum[lo]) / Math.max(1e-6, cum[hi] - cum[lo]);
    return [poly[lo][0] + (poly[hi][0] - poly[lo][0]) * t, poly[lo][1] + (poly[hi][1] - poly[lo][1]) * t];
  };
  const out = [at(s0)];
  for (let i = 1; i < poly.length - 1; i++) if (cum[i] > s0 + 0.03 && cum[i] < s1 - 0.03) out.push(poly[i]);
  out.push(at(s1));
  return out;
}
// 폴리라인을 따라 일정 폭의 띠를 QuadBatch에 추가 (윗면 법선 +Y)
function paintRibbon(batch, poly, width, y, mul = 1) {
  const n = poly.length;
  if (n < 2) return;
  const half = width / 2;
  const left = offsetPolyline(poly, half); // offsetPolyline: + = 진행 방향 왼쪽
  const right = offsetPolyline(poly, -half);
  for (let i = 0; i < n - 1; i++) {
    const r0 = right[i], l0 = left[i], l1 = left[i + 1], r1 = right[i + 1];
    // addCorners 는 (p00,p11,p10) 순으로 삼각형을 만들어 윗면이 앞면이 되도록 (오른쪽→왼쪽) 순서로 넘김
    batch.addCorners([r0[0], y, r0[1]], [l0[0], y, l0[1]], [l1[0], y, l1[1]], [r1[0], y, r1[1]], 0xffffff, mul);
  }
}
// 실선: 중심선에서 lat 만큼 오른쪽(+)/왼쪽(-)으로 띄워 그림
function paintSolid(batch, poly, lat, width, y, mul = 1) {
  paintRibbon(batch, lat ? offsetPolyline(poly, -lat) : poly, width, y, mul);
}
// 파선(점선): 폴리라인 누적길이를 따라 dash/gap 반복
function paintDashed(batch, poly, cum, lat, width, dash, gap, y, mul = 1, phase = 0) {
  const L = cum[cum.length - 1];
  for (let s = phase; s < L - 0.4; s += dash + gap) {
    const e = Math.min(L, s + dash);
    const sub = polySlice(poly, cum, s, e);
    if (sub.length < 2) continue;
    paintRibbon(batch, lat ? offsetPolyline(sub, -lat) : sub, width, y, mul);
  }
}
// 폴리라인 위 s 지점의 위치·진행 방향(아틀라스 쿼드 회전용)과 우측 법선
function polySampleAt(poly, cum, s) {
  s = clamp(s, 0, cum[cum.length - 1]);
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (cum[m] <= s) lo = m;
    else hi = m;
  }
  const a = poly[lo], b = poly[hi];
  const t = (s - cum[lo]) / Math.max(1e-6, cum[hi] - cum[lo]);
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const l = Math.hypot(dx, dz) || 1;
  return { x: a[0] + dx * t, z: a[1] + dz * t, h: Math.atan2(dx, dz), rx: -dz / l, rz: dx / l };
}

function shapeGeoFromPoly(poly, y, uvScale = 14) {
  const shape = new THREE.Shape();
  shape.moveTo(poly[0][0], -poly[0][1]);
  for (let i = 1; i < poly.length; i++) shape.lineTo(poly[i][0], -poly[i][1]);
  shape.closePath();
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / uvScale, p.getZ(i) / uvScale);
  return g;
}

// buildWorldGen: 월드 건설을 제너레이터로 수행해 next() 호출 사이에 제어권을 돌려준다.
//  · 청크 스트리머는 프레임 예산(4~6ms)만큼만 next()를 반복해 메인 스레드 프레임 히치를 없앤다.
//  · buildWorld(...)는 끝까지 한 번에 실행하는 동기 래퍼(코어 월드·기존 호출부 호환).
export function* buildWorldGen(scene, renderer, map, nav, opts = {}) {
  const IS_CHUNK = opts.mode === 'chunk';
  const bag = opts.assets || null;
  const GD = (key, make) => sharedAsset(key, make);
  const GA = (key, make) => {
    if (!bag) return sharedAsset(key, make);
    let v = bag.get(key);
    if (v === undefined) {
      v = make();
      bag.set(key, v);
    }
    return v;
  };
  const group = new THREE.Group();
  group.name = IS_CHUNK ? 'chunk:' + (opts.chunkKey || '') : 'city';
  scene.add(group);
  if (opts.onGroup) opts.onGroup(group);
  yield; // ── 슬라이스 1: 빈 그룹 등록
  const rnd = mulberry32(20261227);
  const dummy = new THREE.Object3D();
  const edges = nav.edges;
  const ghostEdge = (i) => (i >= 0 ? edges[i] : (nav.ghostEdges ? nav.ghostEdges[-i - 1] : null));
  const rect = map.meta.rect; // [xMin, xMax, zMin, zMax]
  let __y = 0, __y2 = 0; // 제너레이터 분할용 재사용 카운터

  // ── 공간 타일(가시 거리 컬링 단위) ────────────────────────────
  //  · 무거운 정적 지오메트리(지붕·대지·식재·녹지·상점·가로수·가로등·가로시설)를 1km 타일로 나눠 담고
  //    안개에 완전히 묻히는 거리 너머의 타일은 통째로 숨긴다(그리기 호출·삼각형 대폭 절감).
  const tileMap = new Map();
  function tileAt(x, z) {
    const tx = Math.floor(x / TILE), tz = Math.floor(z / TILE);
    const key = tx + '_' + tz;
    let tl = tileMap.get(key);
    if (!tl) {
      tl = { key, rect: [tx * TILE, (tx + 1) * TILE, tz * TILE, (tz + 1) * TILE], objs: [], on: true };
      tileMap.set(key, tl);
    }
    return tl;
  }
  function groupByTile(items, xf, zf) {
    const m = new Map();
    for (const it of items) {
      const tl = tileAt(xf(it), zf(it));
      let g = m.get(tl.key);
      if (!g) m.set(tl.key, (g = { tile: tl, list: [] }));
      g.list.push(it);
    }
    return m;
  }
  function addTileObjs(tile, ...objs) {
    for (const o of objs) {
      group.add(o);
      tile.objs.push(o);
    }
  }
  const isBaseRegion = !map.meta.id || map.meta.id === 'hub' || map.meta.id === 'hubchunk'; // 충무공동·혁신도시 전용 랜드마크/진양고 좌표 규칙은 기본 권역에서만
  let skyGroup = null, skyMat = null, stars = null, discMat = null, disc = null, hemi = null, sun = null, hillMat = null, groundMat = null;

  const glowTex = GD('tex.glow', () => makeGlowTex());
  const streakTex = GD('tex.streak', () => makeStreakTex());
  const ringTex = GD('tex.ring', () => makeRingTex());
  const pinTex = GD('tex.pin', () => makePinTex());

  if (!IS_CHUNK) {
  // ── 하늘 그룹 (그라데이션 + 구름 + 태양 광채) ─────────────────────
  skyGroup = new THREE.Group();
  scene.add(skyGroup);
  const cloudTex = GD('tex.cloud', () => makeCloudTex());
  skyMat = new THREE.ShaderMaterial({
    uniforms: {
      top: { value: new THREE.Color(0x03060f) },
      mid: { value: new THREE.Color(0x0c1530) },
      bot: { value: new THREE.Color(0x1a2647) },
      glow: { value: new THREE.Color(0x5463b8) },
      glowAmt: { value: 0.5 },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      sunAmt: { value: 0.3 },
      cloudLit: { value: new THREE.Color(0x4e5f8e) },
      cloudShade: { value: new THREE.Color(0x131c36) },
      cloudAmt: { value: 0.6 },
      cloudCover: { value: 0.45 },
      cloudOff: { value: 0 },
      cloudTex: { value: cloudTex },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: `
      varying vec3 vDir;
      uniform vec3 top; uniform vec3 mid; uniform vec3 bot; uniform vec3 glow;
      uniform vec3 sunDir; uniform vec3 cloudLit; uniform vec3 cloudShade;
      uniform float glowAmt; uniform float sunAmt; uniform float cloudAmt; uniform float cloudCover; uniform float cloudOff;
      uniform sampler2D cloudTex;
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -0.08, 1.0);
        vec3 c = mix(mid, top, smoothstep(0.02, 0.72, h));
        c = mix(c, bot, exp(-max(h, 0.0) * 7.5));
        c = mix(bot, c, smoothstep(-0.08, 0.015, d.y));
        float sd = max(dot(d, sunDir), 0.0);
        c += glow * (glowAmt * exp(-abs(h - 0.01) * 9.0) * 0.6 + sunAmt * (pow(sd, 5.0) * 0.22 + pow(sd, 40.0) * 0.5 + pow(sd, 300.0) * 0.8));
        if (d.y > 0.004) {
          vec2 uv = d.xz / (d.y + 0.17);
          uv = uv * 0.105 + vec2(cloudOff * 0.05, cloudOff * 0.018);
          float n1 = texture2D(cloudTex, uv).r;
          float n2 = texture2D(cloudTex, uv * 2.03 + vec2(0.37 + cloudOff * 0.03, 0.11)).r;
          float cl = n1 * 0.7 + n2 * 0.3;
          float cov = smoothstep(1.0 - cloudCover, 1.0 - cloudCover + 0.3, cl);
          float fade = smoothstep(0.004, 0.14, d.y);
          vec3 cc = mix(cloudShade, cloudLit, smoothstep(0.25, 0.8, cl));
          cc += glow * sunAmt * pow(sd, 3.0) * 0.4;
          c = mix(c, cc, cov * cloudAmt * fade);
        }
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 28, 14), skyMat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  skyGroup.add(sky);

  // 별
  stars = (() => {
    const n = 320;
    const arr = new Float32Array(n * 3);
    const r = mulberry32(555);
    for (let i = 0; i < n; i++) {
      const th = r() * Math.PI * 2;
      const ph = Math.acos(0.08 + r() * 0.92);
      const R = 840;
      arr[i * 3] = R * Math.sin(ph) * Math.cos(th);
      arr[i * 3 + 1] = R * Math.cos(ph) * 0.9 + 20;
      arr[i * 3 + 2] = R * Math.sin(ph) * Math.sin(th);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const m = new THREE.PointsMaterial({
      color: 0xdfe8ff,
      size: 1.8,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const p = new THREE.Points(g, m);
    p.frustumCulled = false;
    skyGroup.add(p);
    return p;
  })();

  // 해/달 디스크
  discMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0xa9bcff,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
    fog: false,
    blending: THREE.AdditiveBlending,
  });
  disc = new THREE.Sprite(discMat);
  disc.scale.set(90, 90, 1);
  skyGroup.add(disc);

  // ── 조명 ────────────────────────────────────────────────────────
  hemi = new THREE.HemisphereLight(0x51679f, 0x14151f, 0.68);
  scene.add(hemi);
  sun = new THREE.DirectionalLight(0xa7b8ff, 0.42);
  sun.castShadow = false;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -70;
  sun.shadow.camera.right = 70;
  sun.shadow.camera.top = 70;
  sun.shadow.camera.bottom = -70;
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 300;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.05;
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);
  scene.add(sun.target);
  scene.fog = new THREE.FogExp2(0x0b1224, 0.0039);

  // ── 원경 산등성이 (진주 분지) — 지도 외곽을 감싸는 둥근 사각 고리 ──
  hillMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true, side: THREE.DoubleSide, toneMapped: false });
  {
    const hb = new GeoBatch();
    const cx = (rect[0] + rect[1]) / 2, cz = (rect[2] + rect[3]) / 2;
    const hw = (rect[1] - rect[0]) / 2, hd = (rect[3] - rect[2]) / 2;
    const layers = [
      { margin: 720, amp: 170, seed: 4211, br: 0.92 },
      { margin: 460, amp: 82, seed: 9187, br: 0.74 },
    ];
    for (const L of layers) {
      const segs = 220;
      const r = mulberry32(L.seed);
      const ph = [r() * 6.28, r() * 6.28, r() * 6.28, r() * 6.28];
      const A = hw + L.margin, B = hd + L.margin;
      const pts = [];
      for (let i = 0; i <= segs; i++) {
        const th = (i / segs) * Math.PI * 2;
        const c = Math.cos(th), sn = Math.sin(th);
        // 초타원(둥근 사각형) 고리
        const sx = Math.sign(c) * Math.pow(Math.abs(c), 0.5);
        const sz = Math.sign(sn) * Math.pow(Math.abs(sn), 0.5);
        const y = L.amp * (0.46 + 0.24 * Math.sin(th * 3 + ph[0]) + 0.15 * Math.sin(th * 7 + ph[1]) + 0.1 * Math.sin(th * 13 + ph[2]) + 0.05 * Math.sin(th * 23 + ph[3]));
        pts.push([cx + A * sx, Math.max(6, y), cz + B * sz]);
      }
      const cTop = new THREE.Color(L.br, L.br, L.br);
      const cBot = new THREE.Color(L.br * 0.6, L.br * 0.64, L.br * 0.72);
      for (let i = 0; i < segs; i++) {
        const p0 = pts[i], p1 = pts[i + 1];
        const b0 = [p0[0], -4, p0[2]], b1 = [p1[0], -4, p1[2]];
        const m0 = [p0[0], p0[1] * 0.5, p0[2]], m1 = [p1[0], p1[1] * 0.5, p1[2]];
        const n0 = [cx - p0[0], 0, cz - p0[2]], n1 = [cx - p1[0], 0, cz - p1[2]];
        // 아래 띠(안개 낀 산기슭) · 위 띠(능선) — 겹치지 않게 분리
        hb.quad(b0, b1, m1, m0, n0, n1, n1, n0, [0, 0], [1, 0], [1, 1], [0, 1], cBot);
        hb.quad(m0, m1, p1, p0, n0, n1, n1, n0, [0, 0], [1, 0], [1, 1], [0, 1], cTop);
      }
    }
    const hm = new THREE.Mesh(hb.build(), hillMat);
    hm.renderOrder = -5;
    hm.frustumCulled = false;
    group.add(hm);
  }

  // ── 지면 (도시 대지 — 공터·콘크리트·흙) ──────────────────────────
  const lotTex = GD('tex.lot', () => makeLotTex());
  lotTex.repeat.set(240 * (Math.max(rect[1] - rect[0], rect[3] - rect[2]) + 1200) / 3000, 240 * (Math.max(rect[1] - rect[0], rect[3] - rect[2]) + 1200) / 3000);
  groundMat = new THREE.MeshStandardMaterial({
    map: lotTex,
    color: 0x4c5364,
    roughness: 0.95,
    metalness: 0.0,
  });
  const groundSize = Math.max(rect[1] - rect[0], rect[3] - rect[2]) + 1200;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(groundSize, groundSize), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((rect[0] + rect[1]) / 2, 0, (rect[2] + rect[3]) / 2);
  ground.receiveShadow = true;
  group.add(ground);
  } // ── !IS_CHUNK 환경(하늘·조명·산등성이·지면) 끝 ──

  // ── 녹지 (공원·녹지대) ──────────────────────────────────────────
  let greenMat = null;
  let greenBatch = null;
  {
    const batch = new GeoBatch();
    const nUp = [0, 1, 0];
    for (let gi = 0; gi < map.green.length; gi++) {
      if ((gi & 7) === 7) yield;
      const g = map.green[gi];
      const poly = g.poly;
      if (poly.length < 3) continue;
      const c = new THREE.Color(g.kind === 'park' || g.kind === 'garden' ? 0x3c6b45 : g.kind === 'school' ? 0x445454 : g.kind === 'pitch' ? 0x4a6a4a : 0x3f6545);
      c.offsetHSL(0, 0, ((gi % 5) - 2) * 0.012);
      const contour = poly.map((p) => new THREE.Vector2(p[0], p[1]));
      let tris;
      try {
        tris = THREE.ShapeUtils.triangulateShape(contour, []);
      } catch (e) {
        tris = [];
      }
      const y = 0.018 + (gi % 7) * 0.0012;
      for (const t of tris) {
        const a = poly[t[0]], b = poly[t[1]], d = poly[t[2]];
        batch.tri([a[0], y, a[1]], [b[0], y, b[1]], [d[0], y, d[1]], nUp, nUp, nUp, [0, 0], [1, 0], [1, 1], c);
      }
    }
    // 녹지는 지붕·대지·식재와 함께 'solid' 정적 메시로 병합한다 (finishSolid)
    if (!batch.empty) greenBatch = batch;
  }

  // ── 물 (영천강·연못·갈전천) ─────────────────────────────────────
  const waterTex = GD('tex.water', () => makeWaterTex());
  waterTex.repeat.set(1, 1);
  const waterMat = GD('mat.water', () => new THREE.MeshStandardMaterial({
    map: waterTex,
    color: 0x12233f,
    roughness: 0.08,
    metalness: 0.55,
    envMapIntensity: 1.8,
    side: THREE.DoubleSide,
  }));
  {
    const geos = [];
    for (let i = 0; i < map.water.length; i++) {
      if ((i & 3) === 3) yield;
      const w = map.water[i];
      if (w.poly.length < 3) continue;
      const g = shapeGeoFromPoly(w.poly, 0.012 + i * 0.0006, 16);
      geos.push(paint(g, 0xffffff));
    }
    const wb = new GeoBatch();
    for (const wl of map.waterways) {
      if (wl.kind === 'river') continue; // 영천강은 폴리곤으로 그려짐
      addRibbon(wb, wl.pts, wl.w || 7, 0.04, 0xffffff, { uvScale: 12 });
    }
    if (!wb.empty) geos.push(wb.build());
    if (geos.length) {
      const wgeo = geos.length === 1 ? geos[0] : mergeGeos(geos);
      const wmesh = new THREE.Mesh(wgeo, waterMat);
      wmesh.name = 'water';
      wmesh.renderOrder = 1;
      group.add(wmesh);
    }
  }

  yield;
  // ── 도로 노면 (실제 OSM 도로 폴리라인 → 리본) ───────────────────
  const asphalt = GD('tex.asphalt', () => makeAsphaltTextures());
  const roadMat = GD('mat.road', () => new THREE.MeshStandardMaterial({
    map: asphalt.map,
    roughnessMap: asphalt.rough,
    color: 0x262d3e,
    roughness: 0.2,
    metalness: 0.6,
    envMapIntensity: 1.4,
    vertexColors: true,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }));
  {
    const batch = new GeoBatch();
    const clsTone = { secondary: 1.0, secondary_link: 0.98, tertiary: 0.95, tertiary_link: 0.95, unclassified: 0.9, residential: 0.88, living_street: 0.85 };
    let __ri = 0;
    for (const e of edges) {
      if ((__ri++ & 15) === 15) yield;
      const tone = clsTone[e.cls] ?? 0.9;
      const c = new THREE.Color(tone, tone, tone);
      addRibbon(batch, e.pts, e.w, 0.045, c, { uvScale: 8 });
    }
    const roadMesh = new THREE.Mesh(batch.build(), roadMat);
    roadMesh.name = 'road';
    roadMesh.receiveShadow = true;
    roadMesh.renderOrder = 2;
    group.add(roadMesh);
  }

  // 교량 난간
  {
    const rb = new GeoBatch();
    const c = new THREE.Color(0x9aa3b2);
    let __rai = 0;
    for (const e of edges) {
      if ((__rai++ & 31) === 31) yield;
      if (!e.bridge) continue;
      addRailRibbon(rb, e.pts, e.w / 2 + 0.25, 0.05, 1.05, c);
      addRailRibbon(rb, e.pts, -(e.w / 2 + 0.25), 0.05, 1.05, c);
    }
    if (!rb.empty) {
      const railMat = GD('mat.rail', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide }));
      const railMesh = new THREE.Mesh(rb.build(), railMat);
      railMesh.name = 'rail';
      railMesh.renderOrder = 2;
      group.add(railMesh);
    }
  }

  // ── 인도 + 연석 (도로 양쪽 보도블록 띠 + 커브 턱) ────────────────
  const sidewalkTex = GD('tex.sidewalk', () => makeSidewalkTex());
  const sidewalkMat = GD('mat.sidewalk', () => new THREE.MeshStandardMaterial({ map: sidewalkTex, color: 0xb7b5ae, roughness: 0.9, metalness: 0.02, vertexColors: true }));
  const curbMat = GD('mat.curb', () => new THREE.MeshStandardMaterial({ color: 0xb7b5ae, roughness: 0.82, metalness: 0.02, vertexColors: true, side: THREE.DoubleSide }));
  {
    const swBatch = new GeoBatch();
    const cbBatch = new GeoBatch();
    const cWhite = new THREE.Color(1, 1, 1);
    const cFace = new THREE.Color(0.66, 0.66, 0.65);
    const cTop = new THREE.Color(1.0, 1.0, 0.98);
    const cSkirt = new THREE.Color(0.4, 0.39, 0.37);
    // 노드 교차로에서 인도 띠가 다른 도로를 가로지르지 않도록 잘라내는 거리
    const endTrim = (e, atStart) => {
      const node = atStart ? e.a : e.b;
      const list = nav.adj[node];
      if (!list || list.length < 2) return 0;
      const pts = e.pts;
      let dx, dz;
      if (atStart) {
        dx = pts[1][0] - pts[0][0]; dz = pts[1][1] - pts[0][1];
      } else {
        const n = pts.length;
        dx = pts[n - 2][0] - pts[n - 1][0]; dz = pts[n - 2][1] - pts[n - 1][1];
      }
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl; dz /= dl;
      let trim = 0;
      for (const a of list) {
        if (a.e === e.i) continue;
        const e2 = ghostEdge(a.e);
        if (!e2) continue;
        const ddx = a.dir === 1 ? e2.pts[1][0] - e2.pts[0][0] : e2.pts[e2.pts.length - 2][0] - e2.pts[e2.pts.length - 1][0];
        const ddz = a.dir === 1 ? e2.pts[1][1] - e2.pts[0][1] : e2.pts[e2.pts.length - 2][1] - e2.pts[e2.pts.length - 1][1];
        const dl2 = Math.hypot(ddx, ddz) || 1;
        const cosA = Math.abs((dx * ddx + dz * ddz) / dl2);
        const sinA = Math.sqrt(Math.max(0.08, 1 - cosA * cosA));
        const t = (e2.w / 2 + 0.55) / sinA;
        if (t > trim) trim = t;
      }
      return Math.min(trim, e.len * 0.46);
    };
    let __swi = 0;
    for (const e of edges) {
      if ((__swi++ & 15) === 15) yield;
      if (e.bridge) continue;
      const sw = SIDEWALK_W[e.cls] ?? 1.8;
      const t0 = endTrim(e, true);
      const t1 = endTrim(e, false);
      const d0 = t0, d1 = e.len - t1;
      if (d1 - d0 < 1.6) continue;
      const poly = nav.edgePolyBetween(e, d0, d1);
      if (poly.length < 2) continue;
      for (const sgn of [-1, 1]) {
        // 보도블록 상판
        const center = offsetPolyline(poly, sgn * (e.w / 2 + sw / 2));
        addRibbon(swBatch, center, sw, CURB_H, cWhite, { uvScale: 2.4 });
        // 연석 윗면 (도로 경계의 밝은 화강암 띠)
        const curbIn = offsetPolyline(poly, sgn * (e.w / 2 + 0.01));
        const curbOut = offsetPolyline(poly, sgn * (e.w / 2 + 0.2));
        for (let k = 0; k < curbIn.length - 1; k++) {
          const a0 = curbIn[k], a1 = curbIn[k + 1], b0 = curbOut[k], b1 = curbOut[k + 1];
          const y = CURB_H + 0.012;
          cbBatch.quad([a0[0], y, a0[1]], [a1[0], y, a1[1]], [b1[0], y, b1[1]], [b0[0], y, b0[1]], [0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 0], [1, 0], [1, 1], [0, 1], cTop);
        }
        // 연석 수직면 (도로 쪽으로 툭 솟은 턱)
        const l = curbIn.length;
        for (let k = 0; k < l - 1; k++) {
          const a = curbIn[k], b = curbIn[k + 1];
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const ll = Math.hypot(dx, dz) || 1;
          // 도로 쪽(안쪽) 법선
          const nx = (dz / ll) * -sgn, nz = (-dx / ll) * -sgn;
          const p00 = [a[0], 0.03, a[1]], p10 = [b[0], 0.03, b[1]], p11 = [b[0], CURB_H + 0.012, b[1]], p01 = [a[0], CURB_H + 0.012, a[1]];
          cbBatch.quad(p00, p10, p11, p01, [nx, 0, nz], [nx, 0, nz], [nx, 0, nz], [nx, 0, nz], [0, 0], [1, 0], [1, 1], [0, 1], cFace);
        }
        // 인도 바깥쪽 옆면 (대지와 단차)
        const outer = offsetPolyline(poly, sgn * (e.w / 2 + sw));
        addVerticalStrip(cbBatch, outer, 0.005, CURB_H, 0, 0, cSkirt, cSkirt, sgn > 0 ? -1 : 1);
      }
    }
    if (!swBatch.empty) {
      const m = new THREE.Mesh(swBatch.build(), sidewalkMat);
      m.name = 'sidewalk';
      m.receiveShadow = true;
      m.renderOrder = 2;
      group.add(m);
    }
    if (!cbBatch.empty) {
      const m = new THREE.Mesh(cbBatch.build(), curbMat);
      m.name = 'curb';
      m.receiveShadow = true;
      m.renderOrder = 2;
      group.add(m);
    }
  }

  yield;
  // ── 도로 표시선 (차선·중앙선·정지선·횡단보도·노면 디테일) ─────────────
  const whiteBatch = new QuadBatch();
  const yellowBatch = new QuadBatch();
  const detailBatch = new QuadBatch();
  const roadMarkAtlas = GD('tex.roadMarkAtlas', () => makeRoadMarkAtlas());
  const LINE_Y = 0.068; // 차선 페인트
  const DETAIL_Y = 0.077; // 화살표·속도 숫자 (차선 위에 읽히도록)
  const MAN_Y = 0.058; // 맨홀 뚜껑 (차선 아래)

  // nav.edges 에 부착된 차선 규격(e.lane)·진짜 일방통행 여부(e.oneWay) 사용
  const isOneWay = (e) => !!e.oneWay;
  const specOf = (e) => e.lane;
  const signalByNode = new Map(nav.signals.map((s) => [s.n, s]));

  // 교차로·정지선 앞에서 차선이 끊겨야 하는 거리 (구간 양 끝)
  const edgeTrim = (e, atStart) => {
    const node = atStart ? e.a : e.b;
    const sig = signalByNode.get(node);
    if (sig) return Math.min(e.len * 0.45, sig.r + 1.55); // 정지선 바깥 + 여유
    const list = nav.adj[node];
    if (!list || list.length <= 2) return 0; // 막다른 길·같은 도로의 굽이·경계 끝 → 트림 없음
    const pts = e.pts;
    let dx, dz;
    if (atStart) {
      dx = pts[1][0] - pts[0][0]; dz = pts[1][1] - pts[0][1];
    } else {
      const n = pts.length;
      dx = pts[n - 2][0] - pts[n - 1][0]; dz = pts[n - 2][1] - pts[n - 1][1];
    }
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl; dz /= dl;
    let trim = 0;
    for (const a of list) {
      if (a.e === e.i) continue;
      const e2 = ghostEdge(a.e);
      if (!e2) continue;
      const p2 = e2.pts;
      let ex, ez;
      if (a.dir === 1) {
        ex = p2[1][0] - p2[0][0]; ez = p2[1][1] - p2[0][1];
      } else {
        const n2 = p2.length;
        ex = p2[n2 - 2][0] - p2[n2 - 1][0]; ez = p2[n2 - 2][1] - p2[n2 - 1][1];
      }
      const l2 = Math.hypot(ex, ez) || 1;
      const cosA = Math.abs((dx * ex + dz * ez) / l2);
      const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
      if (sinA < 0.3) continue; // 일직선으로 이어지는 같은 도로 → 끊지 않음
      const t = (e2.w / 2 + 0.55) / sinA; // 건너가는 도로의 차로 폭만큼 물러남
      if (t > trim) trim = t;
    }
    return Math.min(trim, e.len * 0.46);
  };
  const trimA = edges.map((e) => edgeTrim(e, true));
  const trimB = edges.map((e) => edgeTrim(e, false));
  const arrowStations = edges.map(() => []);

  // ① 차선 페인트 — 도로 폭/등급별 체계
  {
  let __li = 0;
  for (const e of edges) {
    if ((__li++ & 15) === 15) yield;
    const spec = specOf(e);
    const d0 = trimA[e.i], d1 = e.len - trimB[e.i];
    if (d1 - d0 < 1.8) continue;
    const poly = nav.edgePolyBetween(e, d0, d1);
    if (poly.length < 2) continue;
    const cum = polyLenCum(poly);
    const L = cum[cum.length - 1];
    // 양쪽 가장자리 백색 실선
    paintSolid(whiteBatch, poly, spec.edgeOff, spec.edgeW, LINE_Y, spec.edgeMul);
    paintSolid(whiteBatch, poly, -spec.edgeOff, spec.edgeW, LINE_Y, spec.edgeMul);
    // 중앙선
    if (spec.center === 'double') {
      paintSolid(yellowBatch, poly, spec.centerOff, spec.centerW, LINE_Y, 1);
      paintSolid(yellowBatch, poly, -spec.centerOff, spec.centerW, LINE_Y, 1);
    } else if (spec.center === 'single') {
      paintSolid(yellowBatch, poly, 0, spec.centerW, LINE_Y, 1);
    } else if (spec.center === 'thinDash' && L >= 5) {
      paintDashed(yellowBatch, poly, cum, 0, spec.centerW, spec.centerDash, spec.centerGap, LINE_Y, spec.centerMul);
    }
    // 차선 구분 백색 파선
    if (L >= 4) {
      for (const dv of spec.dividers) paintDashed(whiteBatch, poly, cum, dv.off, dv.w, dv.dash, dv.gap, LINE_Y, dv.mul);
    }
  }
  }
  yield;

  // ② 신호등 교차로 정지선·횡단보도·진입 화살표
  const cellA = roadMarkAtlas.cells[3];
  __y = 0;
  for (const sig of nav.signals) {
    if ((__y++ & 7) === 7) yield;
    const seenDir = [];
    for (const a of nav.adj[sig.n]) {
      if (a.e < 0) continue; // 이 청크가 그리지 않는 이웃 청크 도로
      const e = edges[a.e];
      const spec = specOf(e);
      const ow = isOneWay(e);
      if (ow && a.dir === 1) continue; // 일방통행 도로의 출구 쪽엔 진입 정지선이 없음
      // 이 교차로로 들어오는 진행 방향
      const out = nav.edgePolyBetween(e, a.dir === 1 ? 0 : e.len, a.dir === 1 ? Math.min(6, e.len) : Math.max(0, e.len - 6));
      let dx = out[out.length - 1][0] - out[0][0], dz = out[out.length - 1][1] - out[0][1];
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl; dz /= dl;
      // 들어오는 방향은 노드 쪽으로 가는 방향
      const tx = -dx, tz = -dz;
      if (seenDir.some((v) => Math.abs(Math.atan2(Math.sin(v - Math.atan2(tx, tz)), Math.cos(v - Math.atan2(tx, tz)))) < 0.5)) continue;
      seenDir.push(Math.atan2(tx, tz));
      const h = Math.atan2(tx, tz);
      const rx = -tz, rz = tx; // 진행 방향 오른쪽
      const stopD = sig.r + 1.1;
      const sx = sig.x - tx * stopD, sz = sig.z - tz * stopD;
      // 정지선: 진입 방향 차로 전체(왕복 4차로면 2차로 폭, 일방통행이면 전 폭)
      whiteBatch.add(sx + rx * spec.stopOff, sz + rz * spec.stopOff, spec.stopW, 0.5, LINE_Y, h, 0xffffff, [0, 0, 1, 1], 0.95);
      // 횡단보도 (진행 방향과 나란한 줄무늬)
      const cwD = sig.r - 1.8;
      const cx0 = sig.x - tx * cwD, cz0 = sig.z - tz * cwD;
      const nStripe = Math.max(4, Math.floor((e.w - 0.8) / 1.15));
      for (let k = 0; k < nStripe; k++) {
        const off = -e.w / 2 + 0.9 + ((e.w - 1.8) * k) / Math.max(1, nStripe - 1);
        whiteBatch.add(cx0 + rx * off, cz0 + rz * off, 0.55, 2.9, LINE_Y, h, 0xffffff, [0, 0, 1, 1], 0.95);
      }
      // 진입 차로 직진 화살표 — 각 차로 한가운데
      const ad = stopD + 15;
      const farTrim = a.dir === 1 ? trimB[e.i] : trimA[e.i];
      if (e.len - farTrim >= ad + 2.6) {
        for (const lc of spec.arrowLanes) {
          const ax0 = sig.x - tx * ad + rx * lc, az0 = sig.z - tz * ad + rz * lc;
          detailBatch.add(ax0, az0, spec.arrowW, spec.arrowL, DETAIL_Y, h, 0xffffff, [cellA.u0, cellA.v0, cellA.u1, cellA.v1]);
        }
        arrowStations[e.i].push(a.dir === 1 ? ad : e.len - ad);
      }
    }
  }
  // ③ 맨홀 뚜껑 · 속도 표시(30/50) — 차선 한가운데 정렬, 교차로·화살표 자리 회피
  {
    const r2 = mulberry32(5150);
    const cellMan = roadMarkAtlas.cells[0];
    const cell30 = roadMarkAtlas.cells[1];
    const cell50 = roadMarkAtlas.cells[2];
    __y = 0;
    for (const e of edges) {
      if ((__y++ & 15) === 15) yield;
      if (e.len < 26) continue;
      const spec = specOf(e);
      const ow = isOneWay(e);
      const isMinor = e.cls === 'residential' || e.cls === 'unclassified' || e.cls === 'living_street';
      const isAlley = spec.kind === 'alley';
      const d0 = trimA[e.i], d1 = e.len - trimB[e.i];
      if (d1 - d0 < 14) continue;
      const poly = nav.edgePolyBetween(e, d0, d1);
      if (poly.length < 2) continue;
      const cum = polyLenCum(poly);
      const total = cum[cum.length - 1];
      const nearArrow = (sAbs) => arrowStations[e.i].some((st) => Math.abs(sAbs - st) < 4.6);
      // 맨홀
      let nextM = 14 + r2() * 22;
      let stepM = 36 + r2() * 30;
      while (nextM < total - 2) {
        if (!nearArrow(d0 + nextM)) {
          const p = polySampleAt(poly, cum, nextM);
          const latMax = Math.max(0.5, spec.edgeOff - 0.45);
          const lat = (r2() < 0.5 ? -1 : 1) * (0.55 + r2() * (latMax - 0.55));
          detailBatch.add(p.x + p.rx * lat, p.z + p.rz * lat, 0.92, 0.92, MAN_Y, r2() * 3.1, 0xffffff, [cellMan.u0, cellMan.v0, cellMan.u1, cellMan.v1]);
        }
        nextM += stepM;
        stepM = 38 + r2() * 34;
      }
      // 속도 표시 — 진행 방향 가장 바깥 차로 한가운데 (+ 왕복 넓은 도로는 반대 방향 차로에도)
      //  QuadBatch 의 로컬 +x 는 진행 방향에서 바라본 왼쪽이라, 글자가 좌우 반전되지 않도록 U 를 뒤집는다
      const cell = isMinor ? cell30 : cell50;
      const uvTxt = [cell.u1, cell.v0, cell.u0, cell.v1];
      const tw = isAlley ? 1.05 : 1.35, tl = isAlley ? 2.2 : 2.7;
      const step = isAlley ? 88 : 100;
      let nextS = 22 + r2() * 26;
      while (nextS < total - 4) {
        if (!nearArrow(d0 + nextS)) {
          const p = polySampleAt(poly, cum, nextS);
          detailBatch.add(p.x + p.rx * spec.laneCenter, p.z + p.rz * spec.laneCenter, tw, tl, DETAIL_Y, p.h, 0xffffff, uvTxt);
          if (!ow && !isAlley) {
            // 반대 방향 차로 (진행 방향이 반대라 180° 회전)
            detailBatch.add(p.x - p.rx * spec.laneCenter, p.z - p.rz * spec.laneCenter, tw, tl, DETAIL_Y, p.h + Math.PI, 0xffffff, uvTxt);
          }
        }
        nextS += step + r2() * 38;
      }
    }
  }
  const markOpts = {
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    fog: true,
  };
  const markWhiteMat = GD('mat.markWhite', () => new THREE.MeshBasicMaterial({ ...markOpts, color: 0x9aa6c2 }));
  const markYellowMat = GD('mat.markYellow', () => new THREE.MeshBasicMaterial({ ...markOpts, color: 0xb98a1c }));
  const roadDetailMat = GD('mat.roadDetail', () => new THREE.MeshBasicMaterial({ ...markOpts, map: roadMarkAtlas.tex, transparent: true, depthWrite: false, color: 0xf2f4f8, toneMapped: false }));
  if (whiteBatch.count) {
    const m = new THREE.Mesh(whiteBatch.build(), markWhiteMat);
    m.name = 'marksWhite';
    m.renderOrder = 3;
    group.add(m);
  }
  if (yellowBatch.count) {
    const m = new THREE.Mesh(yellowBatch.build(), markYellowMat);
    m.name = 'marksYellow';
    m.renderOrder = 3;
    group.add(m);
  }
  if (detailBatch.count) {
    const m = new THREE.Mesh(detailBatch.build(), roadDetailMat);
    m.name = 'roadDetail';
    m.renderOrder = 3;
    group.add(m);
  }

  // ── 도로 여유 공간 인덱스 (건물 기단·대지 정비용) ─────────────
  const SW_OF = (e) => SIDEWALK_W[e.cls] ?? 1.8;
  const RCELL = 32;
  const roadGrid = new Map();
  __y = 0;
  for (const e of edges) {
    if ((__y++ & 31) === 31) yield;
    const clr = e.w / 2 + SW_OF(e);
    const pad = clr + 34;
    for (let k = 0; k < e.pts.length - 1; k++) {
      const a = e.pts[k], b = e.pts[k + 1];
      const gx0 = Math.floor((Math.min(a[0], b[0]) - pad - rect[0]) / RCELL);
      const gx1 = Math.floor((Math.max(a[0], b[0]) + pad - rect[0]) / RCELL);
      const gz0 = Math.floor((Math.min(a[1], b[1]) - pad - rect[2]) / RCELL);
      const gz1 = Math.floor((Math.max(a[1], b[1]) + pad - rect[2]) / RCELL);
      for (let gz = gz0; gz <= gz1; gz++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          const key = gx + ',' + gz;
          let l = roadGrid.get(key);
          if (!l) roadGrid.set(key, (l = []));
          l.push(a[0], a[1], b[0], b[1], clr);
        }
      }
    }
  }
  function roadClear(x, z) {
    const gx = Math.floor((x - rect[0]) / RCELL), gz = Math.floor((z - rect[2]) / RCELL);
    const l = roadGrid.get(gx + ',' + gz);
    if (!l) return 999;
    let best = 999;
    for (let i = 0; i < l.length; i += 5) {
      const ax = l[i], az = l[i + 1], bx = l[i + 2], bz = l[i + 3], clr = l[i + 4];
      const ex = bx - ax, ez = bz - az;
      const L2 = ex * ex + ez * ez || 1;
      let t = ((x - ax) * ex + (z - az) * ez) / L2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x - (ax + ex * t), z - (az + ez * t)) - clr;
      if (d < best) best = d;
    }
    return best;
  }

  // ── 아틀라스 ────────────────────────────────────────────────────
  const storeAtlas = GD('tex.storeAtlas', () => makeStorefrontAtlas());
  const facadeStyles = GD('tex.facadeStyles', () => makeFacadeStyles());
  const groundAtlas = GD('tex.groundAtlas', () => makeGroundAtlas());
  const landmarkAtlas = GD('tex.landmarkAtlas', () => makeLandmarkAtlas());
  const busAdAtlas = GD('tex.busAdAtlas', () => makeBusAdAtlas());
  const grateTex = GD('tex.grate', () => makeGrateTex());
  const aptNumberNames = opts.dongNumbers ? opts.dongNumbers.slice() : [
    ...new Set(
      map.buildings
        .filter((b) => b.kind === 'apartments' && /^\d+$/.test(b.name || ''))
        .map((b) => b.name)
    ),
  ].slice(0, 220);
  const dongAtlas = GA('dongAtlas', () => makeDongAtlas(aptNumberNames));
  const dongCell = new Map();
  aptNumberNames.forEach((nm, i) => { if (dongAtlas.cells[i]) dongCell.set(nm, dongAtlas.cells[i]); });

  // 간판 아틀라스: OSM에서 검증된 실제 상호·건물명(map.signs) + 픽업 상점 + 랜드마크만.
  // 지어낸 상호(헤어살롱·PC방 같은 공용 간판 텍스트)는 일절 넣지 않는다.
  const signEntries = Array.isArray(map.signs) ? map.signs : [];
  const signNames = opts.signNames ? opts.signNames.slice() : [];
  const signNameIdx = new Map();
  const regSignName = (nm) => {
    if (!nm || signNameIdx.has(nm)) return;
    signNameIdx.set(nm, signNames.length);
    signNames.push(nm);
  };
  signNames.forEach((nm, i) => signNameIdx.set(nm, i));
  if (!opts.signNames) {
    map.shops.forEach((s) => regSignName(s.name));
    signEntries.forEach((s) => regSignName(s.name));
  }
  regSignName('진양고등학교');
  regSignName('롯데몰 진주점');
  const poiAtlas = GA('poiAtlas', () => makePoiSignAtlas(signNames));
  const signCellByName = (nm) => poiAtlas.cells[signNameIdx.get(nm)];
  const shopCell = new Map();
  map.shops.forEach((s) => {
    const i = signNameIdx.get(s.name);
    if (i !== undefined) shopCell.set(s.id, i);
  });
  const lmJinyangCell = signCellByName('진양고등학교');
  const lmLotteCell = signCellByName('롯데몰 진주점');

  const roofMat = GD('mat.roof', () => new THREE.MeshStandardMaterial({ color: 0x2b2f38, roughness: 0.92, metalness: 0.05, vertexColors: true, side: THREE.DoubleSide }));
  const roofDetailMat = GD('mat.roofDetail', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.08, side: THREE.DoubleSide, envMapIntensity: 0.7 }));
  const groundFacadeMat = GD('mat.groundFacade', () => new THREE.MeshStandardMaterial({
    map: groundAtlas.tex,
    emissiveMap: groundAtlas.emis,
    emissive: 0xffffff,
    emissiveIntensity: 1,
    vertexColors: true,
    roughness: 0.68,
    metalness: 0.06,
    envMapIntensity: 0.95,
    side: THREE.DoubleSide,
  }));
  const landmarkMat = GD('mat.landmark', () => new THREE.MeshStandardMaterial({
    map: landmarkAtlas.tex,
    emissiveMap: landmarkAtlas.emis,
    emissive: 0xffffff,
    emissiveIntensity: 1,
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.22,
    envMapIntensity: 1.3,
    side: THREE.DoubleSide,
  }));
  const dongMat = GA('dongMat', () => new THREE.MeshBasicMaterial({ map: dongAtlas.tex, vertexColors: true, transparent: true, alphaTest: 0.08, fog: true }));
  const lotteSignMat = GD('mat.lotteSign', () => new THREE.MeshBasicMaterial({ map: makeLotteSignTex(), vertexColors: true, fog: true }));
  const facadeMats = [];
  const wallBatches = facadeStyles.map(() => new GeoBatch());
  const roofBatch = new GeoBatch();
  const roofDetailBatch = new GeoBatch();
  const groundBatch = new GeoBatch();
  const landmarkBatch = new GeoBatch();
  const dongBatch = new SurfBatch();
  const lotteSignBatch = new SurfBatch();
  const lotBatch = new GeoBatch();
  const plantBatch = new GeoBatch();
  const signBatch = new SurfBatch();
  const storeBatch = new SurfBatch();
  const bladeBatch = new SurfBatch();
  const busAdBatch = new SurfBatch();
  const streakBatch = new QuadBatch();
  const poolBatch = new QuadBatch();
  const grateBatch = new QuadBatch();
  const lotTrees = [];
  const lotBenches = [];

  const STYLE_TRIM = [
    [0xdde4ec, 0xf2f5f9, 0xb9c2ce],
    [0xe4ded2, 0xf4f0e8, 0xb9b3a6],
    [0xe9e2d6, 0xfaf6ec, 0xb9b0a0],
    [0x596270, 0x8892a2, 0x3a414c],
    [0xece7db, 0xfaf7ef, 0xc2bcae],
    [0xd2e0e0, 0xecf4f4, 0xa8bcbc],
    [0xe6dfd2, 0xf4efe4, 0xb4ab9a],
    [0xdfe6ee, 0xf3f7fb, 0xb7c1cd],
    [0xefede6, 0xfbf9f3, 0xc2bfb4],
    [0xd8cfc4, 0xefe8dc, 0x9c9086],
    [0xe8e1d2, 0xf8f3e8, 0xb9b0a0],
  ];
  const JINYANG = [577.7, 230.1];

  const UPV = [0, 1, 0];
  // 옥상 소품 상자 (건물 좌표계: 중심 cx,cz, 로컬 축 ux,uz / wx,wz, 폭 a, 깊이 b, 높이 h)
  function roofBox(cx, cz, ux, uz, a, b, y0, h, colTop, colSide, yBase) {
    const wx = -uz, wz = ux;
    const P = (su, sw, y) => [cx + (ux * su * a) / 2 + (wx * sw * b) / 2, y, cz + (uz * su * a) / 2 + (wz * sw * b) / 2];
    const cT = new THREE.Color(colTop), cS = new THREE.Color(colSide);
    const yb = yBase ?? 0;
    const A = P(-1, -1, yb), B = P(1, -1, yb), C = P(1, 1, yb), D = P(-1, 1, yb);
    const A2 = P(-1, -1, yb + h), B2 = P(1, -1, yb + h), C2 = P(1, 1, yb + h), D2 = P(-1, 1, yb + h);
    const nF = [wx, 0, wz], nB = [-wx, 0, -wz], nR = [ux, 0, uz], nL = [-ux, 0, -uz];
    roofDetailBatch.quad(A, B, B2, A2, nB, nB, nB, nB, [0, 0], [1, 0], [1, 1], [0, 1], cS);
    roofDetailBatch.quad(C, D, D2, C2, nF, nF, nF, nF, [0, 0], [1, 0], [1, 1], [0, 1], cS);
    roofDetailBatch.quad(B, C, C2, B2, nR, nR, nR, nR, [0, 0], [1, 0], [1, 1], [0, 1], cS);
    roofDetailBatch.quad(D, A, A2, D2, nL, nL, nL, nL, [0, 0], [1, 0], [1, 1], [0, 1], cS);
    roofDetailBatch.quad(A2, B2, C2, D2, UPV, UPV, UPV, UPV, [0, 0], [1, 0], [1, 1], [0, 1], cT);
  }
  // 옥상 원통 (물탱크)
  function roofCylinder(cx, cz, r, y0, h, col, segs = 10) {
    const c = new THREE.Color(col);
    const cTop = c.clone().multiplyScalar(1.12);
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      const p0 = [cx + Math.cos(a0) * r, y0, cz + Math.sin(a0) * r];
      const p1 = [cx + Math.cos(a1) * r, y0, cz + Math.sin(a1) * r];
      const q0 = [p0[0], y0 + h, p0[2]], q1 = [p1[0], y0 + h, p1[2]];
      const n0 = [Math.cos(a0), 0, Math.sin(a0)], n1 = [Math.cos(a1), 0, Math.sin(a1)];
      roofDetailBatch.quad(p0, p1, q1, q0, n0, n1, n1, n0, [0, 0], [1, 0], [1, 1], [0, 1], c);
      roofDetailBatch.tri([cx, y0 + h, cz], q0, q1, UPV, UPV, UPV, [0.5, 0.5], [0, 0], [1, 0], cTop);
    }
  }

  yield;
  // 건물 정보(충돌·간판용)
  const colliders = [];
  const built = [];
  const builtById = new Map();
  const builtByOsmId = new Map();
  const AO_H = 1.15;
  const _col = new THREE.Color();
  const WHITE = new THREE.Color(0xffffff);
  const SHOP_GROUND = [0, 0, 1, 2, 3, 4, 5, 6, 7];
  const OFFICE_GROUND = [8, 9, 8, 1];

  __y = 0;
  for (let bi = 0; bi < map.buildings.length; bi++) {
    yield; // 건물 1동마다 제어권 반환
    const b = map.buildings[bi];
    const poly = b.poly;
    const n = poly.length;
    if (n < 3) continue;
    const made = makeEdges(poly);
    const bEdges = made.edges;
    if (!bEdges.length) continue;
    const sgn = made.sgn;
    const area = made.area;
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (const pt of poly) {
      if (pt[0] < minX) minX = pt[0];
      if (pt[0] > maxX) maxX = pt[0];
      if (pt[1] < minZ) minZ = pt[1];
      if (pt[1] > maxZ) maxZ = pt[1];
    }
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    const name = b.name || '';
    const kind = b.kind || 'yes';
    const isLotte = name.includes('롯데몰');
    const isJinyang = isBaseRegion && kind === 'school' && Math.hypot(cx - JINYANG[0], cz - JINYANG[1]) < 34;
    const lmKind = landmarkKindOf(b);
    const H = isLotte ? Math.max(30, b.h) : (lmKind && LM_HEIGHT[lmKind] ? LM_HEIGHT[lmKind] : b.h);
    const isApt = kind === 'apartments' || kind === 'dormitory' || (kind === 'yes' && H >= 26 && /^\d+$/.test(name));
    const isSchool = kind === 'school' || kind === 'kindergarten' || kind === 'university';
    const isPublic = kind === 'public';
    const isSmallUtil = kind === 'industrial' || kind === 'warehouse' || kind === 'garage' || kind === 'garages' || kind === 'shed' || kind === 'greenhouse';
    const isHouse = kind === 'house' || kind === 'detached' || kind === 'terrace' || kind === 'residential';
    const isShopLike = !isLotte && !isApt && !isSchool && !isPublic && !isSmallUtil && !isHouse && H >= 4.2 && area >= 26;
    const isInfill = !!b.infill; // 절차적 인필 건물: 옥상 디테일을 간소화해 모바일 삼각형 예산 절약

    let styleIdx;
    if (isJinyang || isSchool) styleIdx = 8;
    else if (isLotte) styleIdx = 4;
    else if (name.includes('한국토지주택공사 본관')) styleIdx = 7;
    else if (isApt) styleIdx = 6;
    else if (isPublic) styleIdx = rnd() < 0.55 ? 7 : rnd() < 0.5 ? 0 : 5;
    else if (isShopLike) {
      if (H >= 26 || area >= 650) styleIdx = [0, 7, 4, 5][Math.floor(rnd() * 4)];
      else if (H < 10) styleIdx = [4, 3, 1, 9, 10, 2, 5, 9, 10, 4][Math.floor(rnd() * 10)];
      else styleIdx = [4, 3, 1, 0, 5, 9, 10, 4, 3][Math.floor(rnd() * 9)];
    } else if (isHouse) styleIdx = [2, 10, 4, 9, 10][Math.floor(rnd() * 5)];
    else if (isSmallUtil) styleIdx = rnd() < 0.5 ? 1 : 10;
    else styleIdx = [4, 0, 3, 1, 7, 2, 9, 10][Math.floor(rnd() * 8)];

    const batch = wallBatches[styleIdx];
    const tintPal = STYLE_TINTS[styleIdx] || STYLE_TINTS[0];
    const tint = new THREE.Color(tintPal[Math.floor(rnd() * tintPal.length)]);
    const trimPal = STYLE_TRIM[styleIdx];
    const trimSide = new THREE.Color(trimPal[0]);
    const trimTop = new THREE.Color(trimPal[1]);
    const trimDark = new THREE.Color(trimPal[2]);

    const floors = Math.max(1, Math.round(H / 3.3));
    const vFull = floors / 4;
    // 같은 외벽 텍스처가 건물마다 같은 창 위치에서 반복되지 않도록 창 1칸(3.2m)·층 1칸(1/4 타일) 단위로 시프트
    const uShift = Math.floor(rnd() * 4) * 3.2;
    const vShift = Math.floor(rnd() * 4) * 0.25;
    const vAt = (y) => (y / H) * vFull + vShift;
    const aoH = Math.min(AO_H, H * 0.45);
    const tintAO = tint.clone().multiplyScalar(0.5);
    const emitWalls = (edges2, y0, y1, uOff) => {
      for (const ed of edges2) {
        const L = ed.L;
        const u0 = (ed.cum + uOff + uShift) / 12.8, u1 = (ed.cum + uOff + uShift + L) / 12.8;
        const nn = [ed.nx, 0, ed.nz];
        if (y0 < aoH) {
          const ya = Math.min(aoH, y1);
          batch.quad([ed.p[0], y0, ed.p[1]], [ed.q[0], y0, ed.q[1]], [ed.q[0], ya, ed.q[1]], [ed.p[0], ya, ed.p[1]], nn, nn, nn, nn, [u0, vAt(y0)], [u1, vAt(y0)], [u1, vAt(ya)], [u0, vAt(ya)], tintAO);
          if (ya < y1) batch.quad([ed.p[0], ya, ed.p[1]], [ed.q[0], ya, ed.q[1]], [ed.q[0], y1, ed.q[1]], [ed.p[0], y1, ed.p[1]], nn, nn, nn, nn, [u0, vAt(ya)], [u1, vAt(ya)], [u1, vAt(y1)], [u0, vAt(y1)], tint);
        } else {
          batch.quad([ed.p[0], y0, ed.p[1]], [ed.q[0], y0, ed.q[1]], [ed.q[0], y1, ed.q[1]], [ed.p[0], y1, ed.p[1]], nn, nn, nn, nn, [u0, vAt(y0)], [u1, vAt(y0)], [u1, vAt(y1)], [u0, vAt(y1)], tint);
        }
      }
    };

    // 포디움 + 셋백 타워
    let towerPoly = poly, towerEdges = bEdges, Hp = 0, podiumPerim = 0;
    const canSetback = !isLotte && !isJinyang && !isApt && !isSchool && !lmKind && area >= 420 && H >= 12;
    if (canSetback) {
      const d = 1.3 + rnd() * 0.8;
      const hp = clamp(Math.round((isPublic ? 9.6 : 7.6) / 3.3) * 3.3, 3.3, H - 3.3);
      const ins = polyInset(poly, d);
      if (ins && hp >= 3.3) {
        towerPoly = ins;
        towerEdges = makeEdges(ins).edges;
        Hp = hp;
        for (const ed of bEdges) podiumPerim += ed.L;
        podiumPerim = Math.round(podiumPerim / 12.8) * 12.8;
      }
    }
    if (!isLotte && lmKind !== 'church') {
      if (Hp > 0) {
        emitWalls(bEdges, 0, Hp, 0);
        emitWalls(towerEdges, Hp, H, podiumPerim);
      } else {
        emitWalls(bEdges, 0, H, 0);
      }
    }

    // 지붕 (진주화평교회는 높이가 다른 날개별 맞춤 지붕을 landmarks.js에서 직접 만든다)
    const roofCol = new THREE.Color(0x4a4f5c).lerp(tint, 0.28);
    if (lmKind !== 'church') {
      try {
        const contour = towerPoly.map((p) => new THREE.Vector2(p[0], p[1]));
        const tris = THREE.ShapeUtils.triangulateShape(contour, []);
        for (const t of tris) {
          const a = towerPoly[t[0]], bb = towerPoly[t[1]], c = towerPoly[t[2]];
          roofBatch.tri([a[0], H, a[1]], [bb[0], H, bb[1]], [c[0], H, c[1]], UPV, UPV, UPV, [a[0] / 8, -a[1] / 8], [bb[0] / 8, -bb[1] / 8], [c[0] / 8, -c[1] / 8], roofCol);
        }
      } catch (e) {}
    }

    const edgeInfo = bEdges.map((ed) => ({
      ed,
      facing: roadClear((ed.p[0] + ed.q[0]) / 2 + ed.nx * 2.2, (ed.p[1] + ed.q[1]) / 2 + ed.nz * 2.2) < 9.5,
    }));

    // ── 포디움 옥상 띠·코니스 ──
    if (Hp > 0) {
      for (const ed of bEdges) {
        const inX = -ed.nx, inZ = -ed.nz;
        const depth = 2.2;
        const pA = [ed.p[0], Hp + 0.03, ed.p[1]], pB = [ed.q[0], Hp + 0.03, ed.q[1]];
        const pC = [ed.q[0] + inX * depth, Hp + 0.03, ed.q[1] + inZ * depth], pD = [ed.p[0] + inX * depth, Hp + 0.03, ed.p[1] + inZ * depth];
        roofDetailBatch.quad(pA, pB, pC, pD, UPV, UPV, UPV, UPV, [0, 0], [1, 0], [1, 1], [0, 1], trimTop);
      }
      addCorniceRing(roofDetailBatch, bEdges, Hp - 0.3, Hp + 0.06, 0.24, trimSide, trimTop, trimDark);
    }

    // ── 수평 코니스·상단 캡 ──
    if (!isLotte && !lmKind) {
      if (H >= 4) addCorniceRing(roofDetailBatch, towerEdges, H - 0.34, H, 0.2, trimSide, trimTop, trimDark);
      if (H >= 6.4) {
        if (isApt) addCorniceRing(roofDetailBatch, bEdges, 4.12, 4.4, 0.22, new THREE.Color(0x6c6c6c), new THREE.Color(0x8a8a88), new THREE.Color(0x3e3e40));
        else if (isShopLike || isPublic || isSchool) addCorniceRing(roofDetailBatch, bEdges, 4.2, 4.52, 0.3, trimSide, trimTop, trimDark);
      }
      if (isShopLike && H >= 9.6) addCorniceRing(roofDetailBatch, bEdges, 7.9, 8.18, 0.24, trimSide, trimTop, trimDark);
      if (isPublic && H >= 13 && Hp === 0) addCorniceRing(roofDetailBatch, bEdges, 8.9, 9.3, 0.3, trimSide, trimTop, trimDark);
    }

    // ── 1층 기단부 (OSM 건물·인필 공통: 무문자 상가 진열창·로비·현관·셔터) ──
    // 셀: 0 stoneShopWarm 1 graniteMart 2 darkCafe 3 brickResto 4 bakeryWarm 5 retailBoutique
    //     6 clinicClean 7 shutterClosed 8 shutterHalf 9 lobbyOffice 10 lobbyPublic 11 lobbyBank
    //     12 aptBase 13 aptLobby 14 schoolBase 15 parkingGate 16 plainGranite 17 houseBase
    //     18 awningCafe 19 darkBar 20 glassDoorEntry 21 convBright 22 laundromat 23 plainConcrete
    let groundDone = false;
    const awnCols = [0x23324a, 0x3d2a22, 0x2c2f36, 0x4a2622, 0x2f3d4d, 0x3a3340];
    const awnCol = new THREE.Color(awnCols[Math.floor(rnd() * awnCols.length)]).multiplyScalar(0.42);
    const awnSide = awnCol.clone().multiplyScalar(0.66);
    const shopThemes = [
      [0, 3, 18, 4, 2, 19, 1, 18],      // 식당·카페형
      [2, 18, 19, 4, 0, 5, 2, 21],      // 카페·베이커리형
      [1, 21, 22, 6, 5, 1, 8, 7],       // 생활서비스형
      [0, 1, 2, 3, 5, 18, 19, 21],      // 종합 상가형
    ];
    const shopTheme = shopThemes[Math.floor(rnd() * shopThemes.length)];
    const officeTheme = [9, 10, 11, 20];
    let lastCi = -1;
    if (!isLotte && !lmKind && H >= 3.0 && !isSmallUtil && area >= 24) {
      const gTop = Math.min(isApt ? 4.4 : 4.2, H - 0.05);
      if (gTop > 2.4) {
        groundDone = true;
        let shopCur = Math.floor(rnd() * shopTheme.length);
        for (const info of edgeInfo) {
          const ed = info.ed;
          if (ed.L < 1.1) continue;
          const facing = info.facing;
          const nb = Math.max(1, Math.round(ed.L / 5.6));
          for (let k = 0; k < nb; k++) {
            const t0 = k / nb, t1 = (k + 1) / nb;
            const p = [ed.p[0] + (ed.q[0] - ed.p[0]) * t0, ed.p[1] + (ed.q[1] - ed.p[1]) * t0];
            const q = [ed.p[0] + (ed.q[0] - ed.p[0]) * t1, ed.p[1] + (ed.q[1] - ed.p[1]) * t1];
            let ci = 16, colMul = 1;
            if (isApt) {
              ci = facing && k === Math.floor(nb / 2) && ed.L >= 5 ? 13 : (k % 2 === 0 ? 12 : 16);
              colMul = facing ? 1.0 : 0.86;
            } else if (isPublic) {
              ci = facing ? officeTheme[Math.floor(rnd() * officeTheme.length)] : (rnd() < 0.55 ? 16 : 23);
              colMul = facing ? 1.0 : 0.9;
            } else if (isSchool) {
              ci = 14;
              colMul = 1.0;
            } else if (isShopLike) {
              if (facing) {
                ci = shopTheme[shopCur % shopTheme.length];
                shopCur++;
                // 인필 상가 일부는 측면·이면 구간에 닫힌 셔터(현실적인 공실·휴무)
                if (isInfill && rnd() < 0.16) ci = rnd() < 0.55 ? 7 : 8;
                else if (rnd() < 0.06) ci = 8;
                colMul = 1.0;
              } else {
                ci = rnd() < 0.08 ? 15 : (rnd() < 0.55 ? 16 : 23); // 후면·측면은 무문자 석재/콘크리트(+간혹 주차장 램프)
                colMul = 0.82;
              }
            } else if (isHouse) {
              ci = facing ? 17 : (rnd() < 0.5 ? 16 : 23);
              colMul = facing ? 1.0 : 0.9;
            } else {
              ci = rnd() < 0.5 ? 16 : 23;
              colMul = 0.92;
            }
            const ALT_CELL = { 12: 16, 16: 23, 23: 12, 7: 8, 8: 7 };
            if (ci === lastCi && ALT_CELL[ci] !== undefined) ci = ALT_CELL[ci];
            lastCi = ci;
            const cell = groundAtlas.cells[ci];
            _col.setScalar(colMul);
            addWallQuad(groundBatch, p, q, ed.nx, ed.nz, 0.0, gTop, 0.055, [cell.u0, cell.v0, cell.u1, cell.v1], _col);
          }
        }
        // ── 무지 천막 어닝(상가) · 공공기관 입구 캐노피 (3D 디테일) ──
        if (isShopLike && H >= 4.2 && H <= 30) {
          for (const info of edgeInfo) {
            if (!info.facing) continue;
            const ed = info.ed;
            if (ed.L < 6.0) continue;
            if (rnd() > 0.36) continue;
            const w = Math.min(ed.L * 0.52, 8.0);
            const yIn = 3.12, proj = 0.82, drop = 0.28, val = 0.18;
            const t0 = Math.max(0.03, (ed.L - w) / (2 * ed.L)), t1 = Math.min(0.97, (ed.L + w) / (2 * ed.L));
            const P = (t, off, y) => [ed.p[0] + (ed.q[0] - ed.p[0]) * t + ed.nx * off, y, ed.p[1] + (ed.q[1] - ed.p[1]) * t + ed.nz * off];
            const yOut = yIn - drop;
            const a = P(t0, 0.04, yIn), b = P(t1, 0.04, yIn), c = P(t1, proj, yOut), d = P(t0, proj, yOut);
            const up = [0, 1, 0], nOut = [ed.nx, 0, ed.nz];
            roofDetailBatch.quad(a, b, c, d, up, up, up, up, [0, 0], [1, 0], [1, 1], [0, 1], awnCol);
            const e = P(t0, proj, yOut - val), f = P(t1, proj, yOut - val);
            roofDetailBatch.quad(e, f, c, d, nOut, nOut, nOut, nOut, [0, 0], [1, 0], [1, 1], [0, 1], awnSide);
          }
        }
        if (isPublic && H >= 8) {
          const facP = edgeInfo.filter((x) => x.facing && x.ed.L >= 8).sort((a, b) => b.ed.L - a.ed.L);
          if (facP.length) {
            const ed = facP[0].ed;
            const L = ed.L;
            const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
            const w = Math.min(8.0, L * 0.36), depth = 1.9, yc = 3.7;
            const mx = ed.p[0] + (ed.q[0] - ed.p[0]) * 0.5, mz = ed.p[1] + (ed.q[1] - ed.p[1]) * 0.5;
            const cx2 = mx + ed.nx * (depth * 0.5 + 0.05), cz2 = mz + ed.nz * (depth * 0.5 + 0.05);
            addPrism(roofDetailBatch, cx2, cz2, tx, tz, ed.nx, ed.nz, w, depth, yc, yc + 0.22, trimDark, trimTop, trimSide, trimDark);
            const px = mx + ed.nx * (depth - 0.3), pz = mz + ed.nz * (depth - 0.3);
            for (const sd of [-0.42, 0.42]) {
              addPrism(roofDetailBatch, px + tx * sd * w, pz + tz * sd * w, tx, tz, ed.nx, ed.nz, 0.16, 0.16, 0.12, yc, trimDark, trimSide, trimDark, trimDark);
            }
          }
        }
      }
    }

    // ── 입체 파사드: 코너 기둥·커튼월 핀·아파트 포인트 띠·동 번호 ──
    if (!isLotte && !lmKind) {
      const wantPiers = (isShopLike || isPublic) && H >= 6.6 && bEdges.length <= 14 && (!isInfill || (H <= 21 && rnd() < 0.5));
      if (wantPiers) {
        for (let i = 0; i < bEdges.length; i++) {
          const e1 = bEdges[i], e2 = bEdges[(i + 1) % bEdges.length];
          let nx = e1.nx + e2.nx, nz = e1.nz + e2.nz;
          const nl = Math.hypot(nx, nz);
          if (nl < 0.35) continue;
          nx /= nl; nz /= nl;
          const tx = -nz, tz = nx;
          const cxp = e1.q[0] + nx * 0.06, czp = e1.q[1] + nz * 0.06;
          addPrism(roofDetailBatch, cxp, czp, tx, tz, nx, nz, 0.62, 0.5, 4.5, H - 0.3, trimSide, trimTop, trimSide);
        }
      }
      if (!isInfill && (styleIdx === 0 || styleIdx === 5 || styleIdx === 7) && H >= 10 && !isApt) {
        for (const info of edgeInfo) {
          const ed = info.ed;
          if (!info.facing || ed.L < 7) continue;
          const cnt = Math.max(1, Math.round(ed.L / 6.4));
          const tx = (ed.q[0] - ed.p[0]) / ed.L, tz = (ed.q[1] - ed.p[1]) / ed.L;
          for (let k = 1; k < cnt; k++) {
            const t = k / cnt;
            const px = ed.p[0] + (ed.q[0] - ed.p[0]) * t + ed.nx * 0.08;
            const pz = ed.p[1] + (ed.q[1] - ed.p[1]) * t + ed.nz * 0.08;
            addPrism(roofDetailBatch, px, pz, tx, tz, ed.nx, ed.nz, 0.3, 0.34, 0.05, H - 0.2, trimSide, trimTop, trimSide);
          }
        }
      }
      if (isApt) {
        for (let i = 0; i < bEdges.length; i++) {
          const ed = bEdges[i];
          if (ed.L < 6) continue;
          const tx = (ed.q[0] - ed.p[0]) / ed.L, tz = (ed.q[1] - ed.p[1]) / ed.L;
          for (const t of [0.035, 0.965]) {
            const px = ed.p[0] + (ed.q[0] - ed.p[0]) * t + ed.nx * 0.08;
            const pz = ed.p[1] + (ed.q[1] - ed.p[1]) * t + ed.nz * 0.08;
            addPrism(roofDetailBatch, px, pz, tx, tz, ed.nx, ed.nz, 0.5, 0.2, 0.1, H - 0.4, tint.clone().multiplyScalar(0.9), tint, tint);
          }
        }
        const fac = edgeInfo.filter((x) => x.facing && x.ed.L >= 10).sort((a, b2) => b2.ed.L - a.ed.L);
        const pe = fac.length ? fac[0].ed : bEdges.slice().sort((a, b2) => b2.L - a.L)[0];
        if (pe && H >= 16) {
          const accentCols = [0xd98a2b, 0xc99a3a, 0xc4743e, 0x8f9ba8];
          const ac = new THREE.Color(accentCols[Math.floor(rnd() * accentCols.length)]);
          const tx = (pe.q[0] - pe.p[0]) / pe.L, tz = (pe.q[1] - pe.p[1]) / pe.L;
          for (const sd of [0.16, 0.84]) {
            const t = pe.L > 26 ? sd : sd < 0.5 ? 0.12 : 0.88;
            const px = pe.p[0] + (pe.q[0] - pe.p[0]) * t + pe.nx * 0.075;
            const pz = pe.p[1] + (pe.q[1] - pe.p[1]) * t + pe.nz * 0.075;
            addPrism(roofDetailBatch, px, pz, tx, tz, pe.nx, pe.nz, 2.1, 0.14, 4.6, H - 1.2, ac, ac, ac);
          }
          if (/^\d+$/.test(name) && dongCell.has(name) && H >= 18) {
            const cell = dongCell.get(name);
            const t = pe.L > 26 ? 0.84 : 0.88;
            const px = pe.p[0] + (pe.q[0] - pe.p[0]) * t + pe.nx * 0.165;
            const pz = pe.p[1] + (pe.q[1] - pe.p[1]) * t + pe.nz * 0.165;
            dongBatch.addWall({ x: px, y: H - 4.6, z: pz }, { x: pe.nx, z: pe.nz }, 3.3, 1.65, cell, 0xffffff);
          }
        }
      }
    }

    // ── 옥상 디테일: 난간(패러펫) · 물탱크 · 실외기 · 계단실 · 펜트하우스 ──
    if (H >= 3 && bEdges.length && !lmKind) {
      const pH = 0.46, pT = 0.2;
      const cPar = tint.clone().multiplyScalar(0.98);
      const cParIn = tint.clone().multiplyScalar(0.8);
      const cCap = tint.clone().multiplyScalar(1.12);
      for (const ed of towerEdges) {
        if (ed.L < 1.2) continue;
        const ox = ed.nx, oz = ed.nz;
        const ax = ed.p[0], az = ed.p[1], bx = ed.q[0], bz = ed.q[1];
        const ix = -ox * pT, iz = -oz * pT;
        const y0 = H, y1 = H + pH;
        const nOut = [ox, 0, oz], nIn = [-ox, 0, -oz];
        roofDetailBatch.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], nOut, nOut, nOut, nOut, [0, 0], [1, 0], [1, 1], [0, 1], cPar);
        if (!isInfill) roofDetailBatch.quad([ax + ix, y0, az + iz], [bx + ix, y0, bz + iz], [bx + ix, y1, bz + iz], [ax + ix, y1, az + iz], nIn, nIn, nIn, nIn, [0, 0], [1, 0], [1, 1], [0, 1], cParIn);
        roofDetailBatch.quad([ax, y1, az], [bx, y1, bz], [bx + ix, y1, bz + iz], [ax + ix, y1, az + iz], UPV, UPV, UPV, UPV, [0, 0], [1, 0], [1, 1], [0, 1], cCap);
      }
      const insideRoof = (x, z) => {
        if (!pointInPoly(x, z, towerPoly)) return false;
        for (const ed of towerEdges) {
          const ddx = ed.q[0] - ed.p[0], ddz = ed.q[1] - ed.p[1];
          const L2 = ddx * ddx + ddz * ddz || 1;
          let t = ((x - ed.p[0]) * ddx + (z - ed.p[1]) * ddz) / L2;
          t = clamp(t, 0, 1);
          if (Math.hypot(x - (ed.p[0] + ddx * t), z - (ed.p[1] + ddz * t)) < 0.45) return false;
        }
        return true;
      };
      let tcx = 0, tcz = 0;
      for (const pt of towerPoly) { tcx += pt[0]; tcz += pt[1]; }
      tcx /= towerPoly.length; tcz /= towerPoly.length;
      let rMinX = 1e9, rMaxX = -1e9, rMinZ = 1e9, rMaxZ = -1e9;
      for (const pt of towerPoly) { rMinX = Math.min(rMinX, pt[0]); rMaxX = Math.max(rMaxX, pt[0]); rMinZ = Math.min(rMinZ, pt[1]); rMaxZ = Math.max(rMaxZ, pt[1]); }
      const tryPlace = (fn) => {
        for (let k = 0; k < 6; k++) {
          const px = tcx + (rnd() - 0.5) * (rMaxX - rMinX) * 0.62;
          const pz = tcz + (rnd() - 0.5) * (rMaxZ - rMinZ) * 0.62;
          if (insideRoof(px, pz)) { fn(px, pz); return true; }
        }
        return false;
      };
      if (!isInfill && area > 70 && H >= 6) {
        if (rnd() < 0.42) {
          tryPlace((px, pz) => {
            roofBox(px, pz, 1, 0, 2.5, 2.3, 0, 2.35, tint.clone().multiplyScalar(0.92), tint.clone().multiplyScalar(0.84), H);
          });
        }
        if (rnd() < 0.34) {
          tryPlace((px, pz) => {
            const col = rnd() < 0.45 ? 0xd9c25a : 0x9fa8b2;
            for (const [lx, lz] of [[-0.55, -0.55], [0.55, -0.55], [0.55, 0.55], [-0.55, 0.55]]) {
              roofBox(px + lx, pz + lz, 1, 0, 0.14, 0.14, 0, 0.7, new THREE.Color(0x50545c), new THREE.Color(0x3c4048), H);
            }
            roofCylinder(px, pz, 0.86, H + 0.7, 1.55, col, 10);
          });
        }
      }
      if (isInfill && area >= 44 && H >= 6) {
        // 인필 건물 옥상: 계단실·엘리베이터 벽체 + 실외기 박스 (가벼운 1~2개)
        if (rnd() < 0.58) {
          tryPlace((px, pz) => {
            roofBox(px, pz, 1, 0, 2.2, 1.9, 0, 2.1, tint.clone().multiplyScalar(0.9), tint.clone().multiplyScalar(0.8), H);
          });
        }
        if (rnd() < 0.55) {
          tryPlace((px, pz) => {
            roofBox(px, pz, 1, 0, 0.95, 0.46, 0, 0.64, new THREE.Color(0xd8dbdf), new THREE.Color(0xb9bec6), H);
          });
        }
      }
      if (!isInfill && area > 380 && H >= 12) {
        // 기계실 펜트하우스 + 엘리베이터탑
        tryPlace((px, pz) => {
          roofBox(px, pz, 1, 0, Math.min(10, (rMaxX - rMinX) * 0.28), Math.min(7, (rMaxZ - rMinZ) * 0.24), 0, 2.9, tint.clone().multiplyScalar(0.9), tint.clone().multiplyScalar(0.78), H);
        });
        if (H >= 22) {
          tryPlace((px, pz) => {
            roofBox(px, pz, 1, 0, 2.1, 2.1, 0, 4.4, tint.clone().multiplyScalar(0.94), tint.clone().multiplyScalar(0.82), H);
          });
        }
      }
      if (!isInfill && rnd() < 0.68) {
        const nAc = 1 + Math.floor(rnd() * 2.4);
        for (let k = 0; k < nAc; k++) {
          tryPlace((px, pz) => {
            roofBox(px, pz, 1, 0, 0.88, 0.42, 0, 0.62, new THREE.Color(0xd8dbdf), new THREE.Color(0xb9bec6), H);
            roofBox(px, pz - 0.22, 1, 0, 0.66, 0.03, 0.1, 0.42, new THREE.Color(0x2a2e35), new THREE.Color(0x2a2e35), H);
          });
        }
      }
      if (!isInfill && rnd() < 0.5) {
        tryPlace((px, pz) => {
          roofBox(px, pz, 1, 0, 0.12, 0.12, 0, 0.75 + rnd() * 0.5, new THREE.Color(0x8f949c), new THREE.Color(0x70757c), H);
        });
      }
      if (!isInfill && H >= 15 && rnd() < 0.3) {
        tryPlace((px, pz) => {
          roofBox(px, pz, 1, 0, 0.05, 0.05, 0, 2.6, new THREE.Color(0x9aa0a8), new THREE.Color(0x7d838c), H);
          roofBox(px, pz, 1, 0, 0.9, 0.05, 0.6, 0.04, new THREE.Color(0x9aa0a8), new THREE.Color(0x7d838c), H + 1.9);
        });
      }
    }

    const info = {
      bi, id: b.id, kind, name, poly, edges: bEdges, edgeInfo, cx, cz, minX, maxX, minZ, maxZ, area, H,
      styleIdx, isLotte, isJinyang, lmKind, isApt, isSchool, isPublic, isShopLike, isHouse,
      tint, trimSide, trimTop, trimDark, groundDone,
    };
    colliders.push({
      id: bi, poly, edges: bEdges,
      bbox: [minX, maxX, minZ, maxZ],
      cx, cz, rad: Math.hypot(maxX - minX, maxZ - minZ) / 2,
      h: H,
    });
    built.push(info);
    builtById.set(bi, info);
    builtByOsmId.set(b.id, info);
  }
  yield;
  const buildingColliders = colliders.slice();

  // ── 랜드마크 ① 롯데몰 진주점: 대형 백화점 매스 맞춤 파사드 ──────────
  function buildLotteMall(info) {
    const H = info.H, baseH = 6.6;
    const cells = landmarkAtlas.cells;
    const lerpPt = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    const cellUv = (c) => [c.u0, c.v0, c.u1, c.v1];
    const silver = new THREE.Color(0xdfe4ea), ivory = new THREE.Color(0xf1ebdd), darkM = new THREE.Color(0x8c95a2);
    const red = new THREE.Color(0xe23b3b);
    for (const ed of info.edges) {
      const L = ed.L;
      const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
      // 1층 몰 유리 (전면)
      const nb0 = Math.max(1, Math.round(L / 8.2));
      for (let k = 0; k < nb0; k++) {
        const p = lerpPt(ed.p, ed.q, k / nb0), q = lerpPt(ed.p, ed.q, (k + 1) / nb0);
        addWallQuad(landmarkBatch, p, q, ed.nx, ed.nz, 0, baseH, 0.07, cellUv(cells[4]), WHITE);
      }
      // 상부 패널 (층별 수평 분할 없이 큰 패널)
      const bayW = 9.4;
      const nb = Math.max(1, Math.round(L / bayW));
      const towerEdge = ed.i === 7 || ed.i === 0;
      const tStart = 0.5 - 10 / L, tEnd = 0.5 + 10 / L;
      for (let k = 0; k < nb; k++) {
        const t0 = k / nb, t1 = (k + 1) / nb, tm = (t0 + t1) / 2;
        const p = lerpPt(ed.p, ed.q, t0), q = lerpPt(ed.p, ed.q, t1);
        let ci;
        const inTower = towerEdge && tm >= tStart && tm <= tEnd;
        const orange = (ed.i === 6 && tm > 0.72) || (ed.i === 7 && tm < 0.17) || (ed.i === 0 && tm > 0.84);
        if (inTower) ci = 2;
        else if (orange) ci = 3;
        else if (ed.i === 0 || ed.i === 1 || ed.i === 2) ci = 1;
        else if (ed.i === 6 || ed.i === 7) ci = 0;
        else ci = rnd() < 0.5 ? 0 : 1;
        addWallQuad(landmarkBatch, p, q, ed.nx, ed.nz, baseH, H, 0.09, cellUv(cells[ci]), WHITE);
        // 수직 리브 3D 핀 (아이보리 구간)
        if (ci === 0 && ed.L > 12) {
          const step = 2.8;
          for (let s = t0 + 0.02; s < t1 - 0.01; s += step / L) {
            const px = ed.p[0] + (ed.q[0] - ed.p[0]) * s + ed.nx * 0.2;
            const pz = ed.p[1] + (ed.q[1] - ed.p[1]) * s + ed.nz * 0.2;
            addPrism(roofDetailBatch, px, pz, tx, tz, ed.nx, ed.nz, 0.16, 0.26, baseH + 0.3, H - 0.5, new THREE.Color(0xf0eadc), new THREE.Color(0xfaf6ec), new THREE.Color(0xdcd5c4));
          }
        }
      }
      // 서쪽(7번) 면 메인 입구: 이중 높이 유리 + 캐노피
      if (ed.i === 7) {
        const cw = Math.min(L * 0.24, 18);
        const nEnt = 3;
        for (let k = 0; k < nEnt; k++) {
          const c = 0.5 + ((k + 0.5) / nEnt - 0.5) * (cw / L);
          const p = lerpPt(ed.p, ed.q, c - cw / (2 * L * nEnt)), q = lerpPt(ed.p, ed.q, c + cw / (2 * L * nEnt));
          addWallQuad(landmarkBatch, p, q, ed.nx, ed.nz, 0, 10.4, 0.12, cellUv(cells[7]), WHITE);
        }
        // 입구 캐노피 슬래브
        const ccx = ed.p[0] + (ed.q[0] - ed.p[0]) * 0.5 + ed.nx * 1.3;
        const ccz = ed.p[1] + (ed.q[1] - ed.p[1]) * 0.5 + ed.nz * 1.3;
        addPrism(roofDetailBatch, ccx, ccz, tx, tz, ed.nx, ed.nz, cw + 2.4, 2.6, 9.6, 10.0, new THREE.Color(0xd5dbe2), new THREE.Color(0xf2f5f8), new THREE.Color(0xaab2bc), new THREE.Color(0x8c949e));
        // 캐노피 기둥
        for (const sd of [-1, -0.33, 0.33, 1]) {
          const px = ed.p[0] + (ed.q[0] - ed.p[0]) * 0.5 + tx * sd * (cw / 2) + ed.nx * 2.35;
          const pz = ed.p[1] + (ed.q[1] - ed.p[1]) * 0.5 + tz * sd * (cw / 2) + ed.nz * 2.35;
          addPrism(roofDetailBatch, px, pz, tx, tz, ed.nx, ed.nz, 0.28, 0.28, 0.1, 9.6, new THREE.Color(0xcfd5dc), new THREE.Color(0xe8ecf0), new THREE.Color(0xb4bcc6));
        }
      }
    }
    // 서쪽 중앙 유리 타워 크라운 + 루프 사인 (LOTTE MALL) — 지붕 위로 솟은 유리 매스
    const wEd = info.edges.find((e) => e.i === 7);
    if (wEd) {
      const Lw = wEd.L;
      const txw = (wEd.q[0] - wEd.p[0]) / Lw, tzw = (wEd.q[1] - wEd.p[1]) / Lw;
      const mxT = wEd.p[0] + (wEd.q[0] - wEd.p[0]) * 0.5 - wEd.nx * 3.2;
      const mzT = wEd.p[1] + (wEd.q[1] - wEd.p[1]) * 0.5 - wEd.nz * 3.2;
      addPrism(roofDetailBatch, mxT, mzT, txw, tzw, wEd.nx, wEd.nz, 20.5, 6.2, H, H + 5.6, new THREE.Color(0x9aa6b6), new THREE.Color(0xd8dee6), new THREE.Color(0x6f7a88), new THREE.Color(0x596270));
      addWallQuad(landmarkBatch, [mxT - txw * 10 + wEd.nx * 3.14, mzT - tzw * 10 + wEd.nz * 3.14], [mxT + txw * 10 + wEd.nx * 3.14, mzT + tzw * 10 + wEd.nz * 3.14], wEd.nx, wEd.nz, H - 0.05, H + 5.6, 0, cellUv(cells[2]), WHITE);
      addWallQuad(landmarkBatch, [mxT - txw * 10 - wEd.nx * 3.14, mzT - tzw * 10 - wEd.nz * 3.14], [mxT - txw * 10 + wEd.nx * 3.14, mzT - tzw * 10 + wEd.nz * 3.14], -txw, -tzw, H - 0.05, H + 5.6, 0, cellUv(cells[2]), WHITE);
      addWallQuad(landmarkBatch, [mxT + txw * 10 + wEd.nx * 3.14, mzT + tzw * 10 + wEd.nz * 3.14], [mxT + txw * 10 - wEd.nx * 3.14, mzT + tzw * 10 - wEd.nz * 3.14], txw, tzw, H - 0.05, H + 5.6, 0, cellUv(cells[2]), WHITE);
      const sx = mxT + wEd.nx * 3.35, sz = mzT + wEd.nz * 3.35;
      lotteSignBatch.addWall({ x: sx, y: H + 7.8, z: sz }, { x: wEd.nx, z: wEd.nz }, 17.2, 3.7, { u0: 0, v0: 0, u1: 1, v1: 1 }, 0xffffff, 1);
      for (const sd of [-1, 1]) addPrism(roofDetailBatch, sx + txw * sd * 8.2, sz + tzw * sd * 8.2, txw, tzw, wEd.nx, wEd.nz, 0.3, 0.6, H + 5.6, H + 9.9, silver, silver, darkM);
      addPrism(roofDetailBatch, sx, sz, txw, tzw, wEd.nx, wEd.nz, 17.6, 0.5, H + 9.7, H + 10.05, silver, ivory, darkM, darkM);
    }
    // 1층 캐노피(전면 둘레) 및 상단 코니스
    addCorniceRing(roofDetailBatch, info.edges, baseH - 0.12, baseH + 0.3, 0.55, silver, ivory, darkM);
    addCorniceRing(roofDetailBatch, info.edges, H - 0.5, H, 0.45, new THREE.Color(0xd9dee4), new THREE.Color(0xf4f2ea), darkM);
    // 오렌지 루버 코너 상단 액센트
    addPrism(roofDetailBatch, -592, -176, 1, 0, 0, 1, 16, 0.6, H, H + 0.9, red, new THREE.Color(0xf05252), red);
  }

  // ── 랜드마크 ② 진양고등학교: 교문·현판·표지석·진입로 ──────────────
  function buildJinyang(info) {
    const rp = nav.nearestOnGraph(info.cx, info.cz);
    if (!rp) return;
    const road = edges[rp.e];
    const half = road.w / 2 + SW_OF(road) + 1.0;
    let ux = info.cx - rp.x, uz = info.cz - rp.z;
    const dl = Math.hypot(ux, uz) || 1;
    ux /= dl; uz /= dl; // 도로 → 학교 방향
    const tx = -uz, tz = ux;
    const gx = rp.x + ux * half, gz = rp.z + uz * half;
    const white = new THREE.Color(0xf2f0e8), whiteTop = new THREE.Color(0xfbfaf5), stone = new THREE.Color(0xc9c3b3);
    // 교문 기둥 2개 + 상단 보
    for (const sd of [-1, 1]) {
      addPrism(roofDetailBatch, gx + tx * sd * 2.8, gz + tz * sd * 2.8, tx, tz, ux, uz, 0.72, 0.72, 0.08, 4.0, white, whiteTop, white);
    }
    addPrism(roofDetailBatch, gx, gz, tx, tz, ux, uz, 6.7, 0.8, 3.72, 4.52, white, whiteTop, white);
    const cell = lmJinyangCell;
    if (cell) {
      signBatch.addWall({ x: gx - ux * 0.43, y: 4.12, z: gz - uz * 0.43 }, { x: -ux, z: -uz }, 4.3, 0.68, cell, 0xffffff, 1);
      signBatch.addWall({ x: gx + ux * 0.43, y: 4.12, z: gz + uz * 0.43 }, { x: ux, z: uz }, 4.3, 0.68, cell, 0xffffff, 1);
    }
    // 교문 좌우 화강암 담장 + 기둥
    for (const sd of [-1, 1]) {
      const wx = gx + tx * sd * (2.8 + 4.9), wz = gz + tz * sd * (2.8 + 4.9);
      addPrism(roofDetailBatch, wx, wz, tx, tz, ux, uz, 8.8, 0.42, 0.08, 1.12, stone, new THREE.Color(0xe6e0d2), stone);
      for (const off of [-4.1, 0, 4.1]) {
        addPrism(roofDetailBatch, wx + tx * off, wz + tz * off, tx, tz, ux, uz, 0.68, 0.58, 0.08, 1.52, new THREE.Color(0xd8d1c2), new THREE.Color(0xefeadf), new THREE.Color(0xd8d1c2));
      }
    }
    // 표지석
    const mx = gx + ux * 3.2 + tx * 4.6, mz = gz + uz * 3.2 + tz * 4.6;
    addPrism(roofDetailBatch, mx, mz, tx, tz, ux, uz, 1.8, 0.62, 0.08, 1.35, new THREE.Color(0xb2ac9e), new THREE.Color(0xcfc9bb), new THREE.Color(0xb2ac9e));
    if (cell) signBatch.addWall({ x: mx - ux * 0.35, y: 0.82, z: mz - uz * 0.35 }, { x: -ux, z: -uz }, 1.45, 0.52, cell, 0xffffff, 1);
    // 진입로 (밝은 콘크리트) + 가로수
    const yWalk = 0.032;
    for (let s = 1.6; s < 28; s += 2) {
      const px = gx + ux * s, pz = gz + uz * s;
      let blocked = false;
      for (const c of colliders) {
        if (px < c.bbox[0] || px > c.bbox[1] || pz < c.bbox[2] || pz > c.bbox[3]) continue;
        if (pointInPoly(px, pz, c.poly)) { blocked = true; break; }
      }
      if (blocked) break;
      addFlatRect(lotBatch, px, pz, tx, tz, ux, uz, 3.4, 2.15, yWalk, s < 4 ? new THREE.Color(0x9c9990) : new THREE.Color(0xb7b3a8));
      if (s % 4 === 0 && lotTrees.length < (IS_CHUNK ? 120 : 260)) {
        for (const sd of [-1, 1]) {
          const treeX = px + tx * sd * 2.7, treeZ = pz + tz * sd * 2.7;
          if (roadClear(treeX, treeZ) > 1.5 && !colliders.some((c) => treeX > c.bbox[0] - 0.5 && treeX < c.bbox[1] + 0.5 && treeZ > c.bbox[2] - 0.5 && treeZ < c.bbox[3] + 0.5 && pointInPoly(treeX, treeZ, c.poly))) {
            lotTrees.push({ x: treeX, z: treeZ, s: 0.82 + rnd() * 0.22, c: TREE_COLS[Math.floor(rnd() * TREE_COLS.length)], r: rnd() * 6.28, street: false });
          }
        }
      }
    }
    // 국기 게양대 2개
    for (const sd of [-1, 1]) {
      const fx = gx + ux * 4.5 + tx * sd * 2.5, fz = gz + uz * 4.5 + tz * sd * 2.5;
      addPrism(roofDetailBatch, fx, fz, tx, tz, ux, uz, 0.09, 0.09, 0.08, 7.2, new THREE.Color(0xc8ccd2), new THREE.Color(0xdfe3e8), new THREE.Color(0xc8ccd2));
      addPrism(roofDetailBatch, fx + tx * 0.52, fz + tz * 0.52, tx, tz, ux, uz, 0.92, 0.03, 6.1, 6.72, sd < 0 ? new THREE.Color(0xd83a3a) : new THREE.Color(0x2a5bb8), sd < 0 ? new THREE.Color(0xe04c4c) : new THREE.Color(0x3a6ccc), sd < 0 ? new THREE.Color(0xd83a3a) : new THREE.Color(0x2a5bb8));
    }
  }

  // 랜드마크 맞춤 구현 호출
  for (const info of built) {
    if (info.isLotte) buildLotteMall(info);
    else if (info.isJinyang) buildJinyang(info);
  }
  // 랜드마크 디테일 확장(진주종합경기장·LH 타워·KOEN·KTL·중진공·승강기안전공단·국토안전관리원·
  // 국방기술품질원·충무공동 행정복지센터·복합혁신센터·진양고 운동장·롯데몰 루프)
  const lmExtra = buildLandmarkExtras({
    group, map, built, roadClear, roofCylinder, lotTrees, rnd,
    signBatch, roofDetailBatch, lotBatch, signCellByName,
  });

  function finishMesh(batch, mats, castShadow, name) {
    const g = batch.build();
    const mesh = new THREE.Mesh(g, mats);
    mesh.name = name || '';
    mesh.castShadow = castShadow;
    mesh.receiveShadow = false;
    mesh.renderOrder = 1;
    group.add(mesh);
    return mesh;
  }
  for (let i = 0; i < wallBatches.length; i++) {
    const b = wallBatches[i];
    if (b.empty) continue;
    const st = facadeStyles[i];
    const glassy = !!st.glassy;
    const mat = GD('mat.facade' + i, () => new THREE.MeshStandardMaterial({
      map: st.map,
      emissiveMap: st.emis,
      emissive: 0xffffff,
      emissiveIntensity: 1,
      vertexColors: true,
      roughness: glassy ? 0.24 : 0.82,
      metalness: glassy ? 0.42 : 0.05,
      envMapIntensity: glassy ? 1.4 : 0.65,
      side: THREE.DoubleSide,
    }));
    facadeMats.push(mat);
    finishMesh(b, mat, true, 'facade' + i);
    yield;
  }
  // 지붕·옥상 디테일은 대지·식재·상점 몸체와 함께 아래 finishSolid()에서 하나로 병합
  if (!groundBatch.empty) {
    const m = finishMesh(groundBatch, groundFacadeMat, false, 'groundFacade');
    m.receiveShadow = true;
  }
  if (!landmarkBatch.empty) {
    const m = finishMesh(landmarkBatch, landmarkMat, true, 'landmark');
    m.receiveShadow = true;
  }
  if (dongBatch.pos.length) {
    const m = new THREE.Mesh(dongBatch.build(), dongMat);
    m.name = 'dong';
    m.renderOrder = 4;
    group.add(m);
  }
  if (lotteSignBatch.pos.length) {
    const m = new THREE.Mesh(lotteSignBatch.build(), lotteSignMat);
    m.name = 'lotteSign';
    m.renderOrder = 5;
    group.add(m);
  }

  yield;
  // ── 사실 기반 건물 간판 (OSM에서 검증된 실제 상호·건물명만) ─────────
  // · map.signs: POI가 실제로 들어 있는 OSM 건물(인필 제외)에 1:1로 매칭된 간판 목록
  // · 간판 텍스트는 OSM name/name:ko·OSM 건물명에서만 온다 — 지어낸 간판 0개
  // · 한 건물에 여러 간판이 있으면 도로에 면한 파사드에 좌→우로 겹치지 않게 배치
  const signsByBid = new Map();
  for (const sg of signEntries) {
    let arr = signsByBid.get(sg.bid);
    if (!arr) { arr = []; signsByBid.set(sg.bid, arr); }
    arr.push(sg);
  }
  const SIGN_PRIO = { building: 0, public: 1, edu: 1, culture: 1, health: 1, service: 1, sport: 1, food: 2, mart: 2, shop: 2 };
  const signW = (nm) => clamp(1.5 + nm.length * 0.44, 2.2, 6.2);
  const STORE_CELLS_BY_KIND = {
    food: [3, 6, 7, 12],
    mart: [0, 1, 4, 11, 15],
    shop: [15, 1],
  };
  const storeCellFor = (kind) => {
    const list = STORE_CELLS_BY_KIND[kind] || STORE_CELLS_BY_KIND.shop;
    return list[Math.floor(rnd() * list.length)];
  };
  let wallSignCount = 0;
  if (lmLotteCell) {
    // 롯데몰 진주점: 기존 랜드마크 파사드 위에 절제된 몰 이름 간판 1개
    const info = built.find((x) => x.isLotte);
    if (info) {
      const fac = info.edgeInfo.filter((x) => x.facing && x.ed.L >= 16).sort((a, b) => b.ed.L - a.ed.L);
      const ed = (fac[0] || info.edgeInfo.slice().sort((a, b) => b.ed.L - a.ed.L)[0]).ed;
      const L = ed.L;
      const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
      const w = Math.min(L * 0.24, 8.0);
      const px = ed.p[0] + tx * L * 0.5 + ed.nx * 0.2, pz = ed.p[1] + tz * L * 0.5 + ed.nz * 0.2;
      signBatch.addWall({ x: px, y: 7.0, z: pz }, { x: ed.nx, z: ed.nz }, w, 1.25, lmLotteCell, 0xffffff, 1);
      wallSignCount++;
    }
  }
  __y = 0;
  for (const [bid, list] of signsByBid) {
    if ((__y++ & 7) === 7) yield;
    const info = builtByOsmId.get(bid);
    if (!info || info.isJinyang || info.isLotte || info.lmKind) continue; // 진양고·롯데몰·랜드마크 확장은 전용 사인
    // 간판면: 'facing' 플래그는 도로에서 9.5m 넘게 후퇴한 건물에서 전부 false가 되므로,
    // 각 변 중점에서 도로까지의 실제 거리(roadClear)가 가장 가까운 면(±6m)을 우선 선택한다.
    const edgeCand = info.edgeInfo
      .filter((x) => x.ed.L >= 4.2)
      .map((x) => {
        const ed = x.ed;
        const mx = (ed.p[0] + ed.q[0]) / 2 + ed.nx * 1.2;
        const mz = (ed.p[1] + ed.q[1]) / 2 + ed.nz * 1.2;
        return { ed, rd: roadClear(mx, mz), L: ed.L };
      })
      .sort((a, b) => (a.rd - b.rd) || (b.L - a.L));
    if (!edgeCand.length) continue;
    const edgesUse = edgeCand.filter((x) => x.rd <= edgeCand[0].rd + 6).slice(0, 3).map((x) => ({ ed: x.ed }));
    const ordered = list.slice().sort((a, b) => {
      const pa = SIGN_PRIO[a.kind] ?? 3, pb = SIGN_PRIO[b.kind] ?? 3;
      if (pa !== pb) return pa - pb;
      return b.name.length - a.name.length; // 긴 이름은 앞쪽 넓은 자리에
    });
    let overlayKind = null;
    const items = ordered
      .map((sg) => ({ sg, cell: signCellByName(sg.name), w: Math.min(signW(sg.name), 6.2) }))
      .filter((it) => !!it.cell);
    const GAP = 0.9;
    let itemIdx = 0;
    for (let eIdx = 0; eIdx < edgesUse.length && itemIdx < items.length; eIdx++) {
      const ed = edgesUse[eIdx].ed;
      const group = [];
      let total = 0;
      while (itemIdx < items.length && group.length < 3) {
        const it = items[itemIdx];
        const w = Math.min(it.w, ed.L - 0.8);
        const add = w + (group.length ? GAP : 0);
        if (w < 1.9 || total + add > ed.L - 0.8) break;
        group.push({ sg: it.sg, cell: it.cell, w });
        total += add;
        itemIdx++;
      }
      if (!group.length) continue;
      // 그룹을 파사드 가운데에 정렬 배치 (간판 1개면 정중앙)
      let cursor = (ed.L - total) / 2;
      for (const it of group) {
        const sg = it.sg;
        const isBuilding = sg.kind === 'building';
        const t = (cursor + it.w / 2) / ed.L;
        const px = ed.p[0] + (ed.q[0] - ed.p[0]) * t;
        const pz = ed.p[1] + (ed.q[1] - ed.p[1]) * t;
        const out = { x: ed.nx, z: ed.nz };
        const y = isBuilding ? (info.H >= 7.6 ? Math.min(info.H - 1.15, 5.45) : 3.62) : 3.56;
        const hSign = isBuilding ? 1.0 : 0.82;
        signBatch.addWall({ x: px + out.x * 0.17, y, z: pz + out.z * 0.17 }, out, it.w, hSign, it.cell, 0xffffff, 0.97);
        cursor += it.w + GAP;
        wallSignCount++;
        if (!isBuilding && (sg.kind === 'food' || sg.kind === 'mart' || sg.kind === 'shop')) overlayKind = sg.kind;
      }
    }
    // 간판이 있는 가게 건물: 가장 긴 도로면 1층에 업종에 맞는 무문자 진열창 1개
    if (overlayKind) {
      const ed = edgesUse[0].ed;
      const L = ed.L;
      const w = Math.min(L * 0.72, 9.5);
      if (w >= 2.4) {
        const cx = ed.p[0] + (ed.q[0] - ed.p[0]) * 0.5 + ed.nx * 0.11;
        const cz = ed.p[1] + (ed.q[1] - ed.p[1]) * 0.5 + ed.nz * 0.11;
        const sc = storeAtlas.cells[storeCellFor(overlayKind)];
        storeBatch.addWall({ x: cx, y: 1.72, z: cz }, { x: ed.nx, z: ed.nz }, w, 2.6, sc, 0xffffff);
      }
    }
  }

  yield;
  // ── 픽업 상점: 인도 위 입체 3D 상가 건물 ─────────────────────────
  // 앞면(유리 진열창 + 기둥 + 파사드) · 좌우/뒷벽 · 지붕 난간 · 실외기 · 문틀 · 돌출간판 · 소품
  const shopBodyBatch = new GeoBatch();
  const shopAwningBatch = new GeoBatch();
  const shopPoolBatch = new QuadBatch();
  const shopHeights = new Map();
  const SHOP_D_MAX = 3.1;

  const BODY_COLS = {
    food: [0xf0e4d2, 0xe6d2b4, 0xd8b99a, 0xf5efe6, 0xcaa88a, 0xe9dcc8],
    mart: [0xe3e7ec, 0xd2dce6, 0xeef1f4, 0xd6e2d6, 0xc9d4de, 0xece8e0],
  };
  const CAFE_BODY = [0xf1ede4, 0xe2d6c4, 0x3a3e46, 0xd9c7ac, 0x4a4440];
  const AWNING_SETS = {
    food: [[0xe23b3b, 0xf8f5ee], [0xf08a1c, 0xfff4d6], [0xc81e2a, 0xf4efe6], [0x1f8a4c, 0xf8f5ee]],
    mart: [[0x1f9d55, 0xf8f5ee], [0x2563eb, 0xf8f5ee], [0xe23b3b, 0xf8f5ee], [0x0e7490, 0xfdf6df]],
    cafe: [[0x2f3542, 0xf1ede4], [0x7a4a2a, 0xf1ede4], [0xe23b3b, 0xf8f5ee], [0x1c4f8a, 0xf8f5ee]],
  };
  const ACCENT_COLS = [0xd93a3a, 0x1c7ed6, 0x0f9d58, 0xf08a1c, 0x6b3fd4, 0x0e8f9e, 0x232830];
  const STORE_CELLS = {
    mart: [0, 1, 4, 11, 15],
    cafe: [2, 5, 8, 14],
    food: [3, 6, 7, 12],
    bakery: [9, 13],
    retail: [15, 10],
  };

  // 앞면에서 뒤(+n)로 건물과 겹치지 않는 최대 깊이 계산 — 건물 폴리곤과 진열창 사각형의 정확한 교차 검사
  function shopFreeDepth(fx, fz, nx, nz, tx, tz, hw) {
    const M = 0.14;
    const loc = (pt) => { const rx = pt[0] - fx, rz = pt[1] - fz; return [rx * tx + rz * tz, rx * nx + rz * nz]; };
    const segInt = (a, b, c, d) => {
      const r1x = b[0] - a[0], r1z = b[1] - a[1], r2x = d[0] - c[0], r2z = d[1] - c[1];
      const den = r1x * r2z - r1z * r2x;
      if (Math.abs(den) < 1e-12) return false;
      const t = ((c[0] - a[0]) * r2z - (c[1] - a[1]) * r2x) / den;
      const u = ((c[0] - a[0]) * r1z - (c[1] - a[1]) * r1x) / den;
      return t > 0 && t < 1 && u > 0 && u < 1;
    };
    const hitRect = (D) => {
      const u0 = -hw - M, u1 = hw + M, d0 = -M, d1 = D + M;
      const cx = fx + nx * (D * 0.5), cz = fz + nz * (D * 0.5);
      const rad = hw + D * 0.5 + 1.0;
      for (const b of buildingColliders) {
        if (b.cx < cx - rad || b.cx > cx + rad || b.cz < cz - rad || b.cz > cz + rad) continue;
        const poly = b.poly, n = poly.length;
        const P = new Array(n);
        let anyIn = false, allIn = true;
        for (let i = 0; i < n; i++) {
          const l = loc(poly[i]); P[i] = l;
          const ins = l[0] >= u0 && l[0] <= u1 && l[1] >= d0 && l[1] <= d1;
          if (ins) anyIn = true; else allIn = false;
        }
        if (anyIn) return true;
        if (allIn) return true;
        // 사각형 네 꼭짓점이 건물 안인가
        for (const c of [[u0, d0], [u1, d0], [u0, d1], [u1, d1]]) {
          let inside = false;
          for (let i = 0, j = n - 1; i < n; j = i++) {
            const xi = P[i][0], zi = P[i][1], xj = P[j][0], zj = P[j][1];
            if ((zi > c[1]) !== (zj > c[1]) && c[0] < ((xj - xi) * (c[1] - zi)) / (zj - zi) + xi) inside = !inside;
          }
          if (inside) return true;
        }
        // 건물 모서리와 사각형 변의 교차
        for (let i = 0; i < n; i++) {
          const a = P[i], b2 = P[(i + 1) % n];
          if (segInt(a, b2, [u0, d0], [u1, d0]) || segInt(a, b2, [u1, d0], [u1, d1]) || segInt(a, b2, [u1, d1], [u0, d1]) || segInt(a, b2, [u0, d1], [u0, d0])) return true;
        }
      }
      return false;
    };
    let best = 0.55;
    for (let D = SHOP_D_MAX; D >= 0.6; D -= 0.25) {
      if (!hitRect(D)) { best = D; break; }
    }
    return best;
  }

  __y = 0;
  for (let si = 0; si < map.shops.length; si++) {
    if ((__y++ & 1) === 1) yield;
    const s = map.shops[si];
    if (s.fx === undefined) continue;
    const nx = s.nx, nz = s.nz;
    const tx = -nz, tz = nx;
    const ox = -nx, oz = -nz; // 가게 → 도로 쪽(간판이 바라보는 방향)
    const w = s.w, hw = w / 2;
    const fx = s.fx, fz = s.fz;
    const sr = mulberry32((s.id + 1) * 7919 + 17);
    const kind = s.kind === 'mart' ? 'mart' : s.kind === 'cafe' ? 'cafe' : 'food';
    const bodyPalette = kind === 'cafe' ? CAFE_BODY : BODY_COLS[kind] || BODY_COLS.food;
    const bodyCol = new THREE.Color(bodyPalette[Math.floor(sr() * bodyPalette.length)]);
    const sideCol = bodyCol.clone().multiplyScalar(0.84);
    const aoCol = bodyCol.clone().multiplyScalar(0.55);
    const accentCol = new THREE.Color(ACCENT_COLS[Math.floor(sr() * ACCENT_COLS.length)]);
    const roofCol = new THREE.Color(0x4e535c).lerp(bodyCol, 0.2);
    const frameCol = new THREE.Color(0x23262d);
    const D = shopFreeDepth(fx, fz, nx, nz, tx, tz, hw);
    const H = 4.1 + sr() * 1.15; // 건물 높이
    const fascY = 2.98; // 유리 상단
    const pw = 0.36; // 기둥 폭
    const sillH = 0.27;
    const parapet = 0.42;
    const hasBox = D >= 0.95;

    // 로컬 좌표 → 월드: u는 파사드 접선, d는 뒤(+n) 또는 앞(-d), y는 높이
    const P = (u, d, y) => [fx + tx * u + nx * d, y, fz + tz * u + nz * d];
    const quadN = (p00, p10, p11, p01, n, c) => {
      shopBodyBatch.quad(p00, p10, p11, p01, n, n, n, n, [0, 0], [1, 0], [1, 1], [0, 1], c);
    };
    const nO = [ox, 0, oz], nB = [nx, 0, nz], nT = [tx, 0, tz], nL = [-tx, 0, -tz];
    const box = (u0, u1, d0, d1, y0, y1, cFront, cSide, cTop) => {
      // 앞(d0, 도로 쪽) · 뒤(d1) · 좌우 · 위
      quadN(P(u0, d0, y0), P(u1, d0, y0), P(u1, d0, y1), P(u0, d0, y1), nO, cFront);
      quadN(P(u0, d1, y0), P(u1, d1, y0), P(u1, d1, y1), P(u0, d1, y1), nB, cSide);
      quadN(P(u0, d0, y0), P(u0, d1, y0), P(u0, d1, y1), P(u0, d0, y1), nL, cSide);
      quadN(P(u1, d0, y0), P(u1, d1, y0), P(u1, d1, y1), P(u1, d0, y1), nT, cSide);
      if (cTop) quadN(P(u0, d0, y1), P(u1, d0, y1), P(u1, d1, y1), P(u0, d1, y1), UPV, cTop);
    };

    // 1) 파사드: 기둥 좌우(하단 AO 포함)
    const pillarCol = bodyCol.clone();
    for (const sd of [-1, 1]) {
      const u0 = sd < 0 ? -hw : hw - pw;
      const u1 = sd < 0 ? -hw + pw : hw;
      box(u0, u1, -0.07, hasBox ? 0.12 : 0.02, 0, 0.85, aoCol, aoCol);
      box(u0, u1, -0.07, hasBox ? 0.12 : 0.02, 0.85, fascY, pillarCol, sideCol);
    }
    // 하단 걸레받이(어두운 석재)
    box(-hw + pw, hw - pw, -0.065, 0.02, 0, sillH, bodyCol.clone().multiplyScalar(0.42), bodyCol.clone().multiplyScalar(0.4));
    // 2) 유리 진열창 (실내가 빛나는 쇼케이스 — 아틀라스에서 업종에 맞는 칸 선택)
    const cellList = STORE_CELLS[kind] || STORE_CELLS.food;
    const sc = storeAtlas.cells[cellList[Math.floor(sr() * cellList.length)]];
    storeBatch.addWall({ x: fx + ox * 0.03, y: (sillH + fascY) / 2, z: fz + oz * 0.03 }, { x: ox, z: oz }, w - pw * 2 - 0.04, fascY - sillH, sc, 0xffffff);
    // 3) 상부 파사드(간판 띠) + 포인트 라인
    const fasciaCol = bodyCol.clone();
    box(-hw, hw, -0.09, hasBox ? 0.1 : 0.02, fascY, H, fasciaCol, sideCol, roofCol);
    box(-hw, hw, -0.104, -0.09, fascY, fascY + 0.13, accentCol, accentCol);
    // 4) 좌우·뒷벽 (깊이가 있으면) — 하단 AO 띠 포함
    if (hasBox) {
      for (const sd of [-1, 1]) {
        const u = sd * hw;
        quadN(P(u, 0.05, 0), P(u, D, 0), P(u, D, 0.85), P(u, 0.05, 0.85), sd < 0 ? nL : nT, aoCol);
        quadN(P(u, 0.05, 0.85), P(u, D, 0.85), P(u, D, H), P(u, 0.05, H), sd < 0 ? nL : nT, sideCol);
        // 측면 하단 띠 (파사드 띠 이어짐) — 벽면과 겹치지 않게 살짝 바깥으로
        const ua = sd * (hw + 0.012);
        quadN(P(ua, 0.05, fascY), P(ua, D, fascY), P(ua, D, fascY + 0.13), P(ua, 0.05, fascY + 0.13), sd < 0 ? nL : nT, accentCol);
      }
      quadN(P(-hw, D, 0), P(hw, D, 0), P(hw, D, 0.85), P(-hw, D, 0.85), nB, aoCol);
      quadN(P(-hw, D, 0.85), P(hw, D, 0.85), P(hw, D, H), P(-hw, D, H), nB, sideCol);
      // 5) 지붕 + 옥상 난간(패러펫)
      quadN(P(-hw, 0.08, H), P(hw, 0.08, H), P(hw, D, H), P(-hw, D, H), UPV, roofCol);
      const parCol = bodyCol.clone().multiplyScalar(0.95);
      const parCap = bodyCol.clone().multiplyScalar(1.1);
      const pT2 = 0.16, py = H + parapet;
      box(-hw, hw, 0.02, 0.02 + pT2, H, py, parCol, parCol, parCap);
      box(-hw, hw, D - pT2, D, H, py, sideCol, sideCol, parCap);
      box(-hw, -hw + pT2, 0.02, D, H, py, sideCol, sideCol, parCap);
      box(hw - pT2, hw, 0.02, D, H, py, sideCol, sideCol, parCap);
      // 6) 옥상 실외기 · 환기관
      if (D >= 1.9) {
        const acCol = new THREE.Color(0xd6d9dd), acDark = new THREE.Color(0x2c3038);
        box(hw - 1.35, hw - 0.45, D - 0.7, D - 0.25, H, H + 0.62, acCol, acCol, acCol);
        quadN(P(hw - 1.25, D - 0.705, H + 0.1), P(hw - 0.55, D - 0.705, H + 0.1), P(hw - 0.55, D - 0.705, H + 0.52), P(hw - 1.25, D - 0.705, H + 0.52), nO, acDark);
        box(-hw + 0.55, -hw + 0.73, D - 0.6, D - 0.42, H, H + 0.85, new THREE.Color(0x8f949c), new THREE.Color(0x8f949c), new THREE.Color(0x9aa0a8));
      }
    } else {
      // 기존 건물에 붙은 매장: 얇은 지붕 처마
      box(-hw - 0.04, hw + 0.04, -0.16, 0.03, H - 0.12, H, parCol2(bodyCol), sideCol, roofCol);
    }
    function parCol2(c) { return c.clone().multiplyScalar(0.94); }

    // 7) 간판 (파사드 위 돌출 지지대 + 간판면)
    const signH = Math.min(1.5, (H - fascY) * 0.84);
    const signY = fascY + (H - fascY) * 0.54;
    box(-hw + 0.16, hw - 0.16, -0.2, -0.07, signY - signH / 2 - 0.07, signY + signH / 2 + 0.07, frameCol, frameCol);
    const cellIdx = shopCell.get(s.id);
    if (cellIdx !== undefined) {
      const cell = poiAtlas.cells[cellIdx];
      signBatch.addWall({ x: fx + ox * 0.215, y: signY, z: fz + oz * 0.215 }, { x: ox, z: oz }, w - 0.64, signH, cell, 0xffffff, 1);
    }
    // 8) 돌출 간판 (모서리에서 도로 방향으로 뻗은 작은 라이트박스)
    if (cellIdx !== undefined && (w >= 6.2 || sr() < 0.35)) {
      const cell = poiAtlas.cells[cellIdx];
      const bu = hw - 0.16;
      const bd0 = -0.06, bd1 = -1.42;
      const by = fascY + (H - fascY) * 0.32;
      const bh2 = 0.3;
      box(bu - 0.04, bu + 0.04, bd1 + 0.02, bd0, by - bh2 / 2 - 0.025, by + bh2 / 2 + 0.025, bodyCol.clone().multiplyScalar(0.55), bodyCol.clone().multiplyScalar(0.45));
      const cxu = bu, czd = (bd0 + bd1) / 2;
      const ctr = { x: fx + tx * cxu + nx * czd, y: by, z: fz + tz * cxu + nz * czd };
      bladeBatch.addWall({ x: ctr.x + tx * 0.05, y: by, z: ctr.z + tz * 0.05 }, { x: tx, z: tz }, 1.28, bh2, cell, 0xffffff);
      bladeBatch.addWall({ x: ctr.x - tx * 0.05, y: by, z: ctr.z - tz * 0.05 }, { x: -tx, z: -tz }, 1.28, bh2, cell, 0xffffff);
    }
    // 9) 출입문 (유리문 프레임 + 손잡이 + 입구 매트)
    const doorH = 2.58;
    const dfCol = frameCol;
    for (const sd of [-1, 1]) {
      box(sd * 0.78 - 0.045, sd * 0.78 + 0.045, -0.1, 0.0, sillH, doorH, dfCol, dfCol);
    }
    box(-0.82, 0.82, -0.1, 0.0, doorH - 0.09, doorH, dfCol, dfCol);
    box(-0.03, 0.03, -0.1, 0.0, sillH, doorH - 0.09, dfCol, dfCol);
    const handleCol = new THREE.Color(0xb9bec6);
    for (const sd of [-1, 1]) {
      box(sd * 0.13 - 0.016, sd * 0.13 + 0.016, -0.125, -0.085, 1.12, 1.5, handleCol, handleCol);
    }
    // 입구 매트 (인도 위)
    const matY = CURB_H + 0.013;
    quadN(P(-0.88, -1.02, matY), P(0.88, -1.02, matY), P(0.88, -0.14, matY), P(-0.88, -0.14, matY), UPV, new THREE.Color(0x2c2f35));
    // 10) 차양 (물결무늬 스트라이프)
    const awSet = AWNING_SETS[kind] || AWNING_SETS.food;
    const [cA, cB] = awSet[Math.floor(sr() * awSet.length)];
    const colA = new THREE.Color(cA), colB = new THREE.Color(cB);
    const aW = w - pw * 2 - 0.1;
    const N = Math.max(6, Math.round(aW / 0.6));
    const swd = aW / N;
    const yIn = 2.84, yOut = 2.56, proj = 1.0, valH = 0.22;
    for (let i = 0; i < N; i++) {
      const a0 = -aW / 2 + i * swd, a1 = a0 + swd;
      const c = i % 2 ? colB : colA;
      const iL = P(a0, -0.06, yIn), iR = P(a1, -0.06, yIn);
      const oL = P(a0, -proj, yOut), oR = P(a1, -proj, yOut);
      shopAwningBatch.quad(oL, oR, iR, iL, UPV, UPV, UPV, UPV, [0, 0], [1, 0], [1, 1], [0, 1], c);
      const vL = P(a0, -proj, yOut - valH), vR = P(a1, -proj, yOut - valH);
      shopAwningBatch.quad(vL, vR, oR, oL, nO, nO, nO, nO, [0, 0], [1, 0], [1, 1], [0, 1], c.clone().multiplyScalar(0.88));
    }
    // 11) 인도 소품: 입간판 · 음료 크레이트 · 화분 · 아이스크림 냉동고 · 쓰레기통
    const sy0 = CURB_H;
    const propSide = sr() < 0.5 ? -1 : 1;
    const pu = propSide * (hw - 0.85);
    // 입간판 (A자)
    {
      const dCol = new THREE.Color(0x2e3238);
      const pCol = accentCol.clone().lerp(new THREE.Color(0xf2efe8), 0.35);
      box(pu - 0.27, pu + 0.27, -0.92, -0.86, sy0, sy0 + 0.82, pCol, dCol, dCol);
      box(pu - 0.27, pu + 0.27, -0.86, -0.62, sy0, sy0 + 0.82, dCol, dCol, dCol);
      box(pu - 0.2, pu + 0.2, -0.87, -0.855, sy0 + 0.16, sy0 + 0.62, accentCol, accentCol);
    }
    if (kind === 'mart') {
      // 음료 크레이트 더미 + 아이스크림 냉동고
      const crateCols = [0x1f6fd0, 0x1e9d58, 0xe8b420, 0xd93a3a];
      const cu = -propSide * (hw - 0.85);
      for (let k = 0; k < 2; k++) {
        const cc = new THREE.Color(crateCols[Math.floor(sr() * crateCols.length)]);
        box(cu - 0.24, cu + 0.24, -0.86, -0.52, sy0 + k * 0.3, sy0 + k * 0.3 + 0.28, cc, cc.clone().multiplyScalar(0.86), cc.clone().multiplyScalar(1.08));
      }
      const fCol = new THREE.Color(0xeef1f4);
      box(propSide * (hw - 0.68) - 0.42, propSide * (hw - 0.68) + 0.42, -0.62, -0.12, sy0, sy0 + 0.86, fCol, fCol, fCol);
      box(propSide * (hw - 0.68) - 0.42, propSide * (hw - 0.68) + 0.42, -0.64, -0.62, sy0 + 0.45, sy0 + 0.62, new THREE.Color(0xd93a3a), new THREE.Color(0xd93a3a));
    } else if (kind === 'cafe') {
      // 화분 + 작은 의자
      const potCol = new THREE.Color(0x6b5a4a), leafCol = new THREE.Color(0x3f7a48);
      box(pu - 0.16, pu + 0.16, -0.68, -0.36, sy0, sy0 + 0.38, potCol, potCol, potCol);
      box(pu - 0.26, pu + 0.26, -0.78, -0.28, sy0 + 0.38, sy0 + 0.78, leafCol, leafCol.clone().multiplyScalar(0.85), leafCol.clone().multiplyScalar(1.15));
    } else {
      // 쓰레기통 + 화분
      const binCol = new THREE.Color(0x3c434c);
      box(pu - 0.18, pu + 0.18, -0.7, -0.34, sy0, sy0 + 0.68, binCol, binCol, new THREE.Color(0x2c3238));
      const potCol = new THREE.Color(0x7a6a58), leafCol = new THREE.Color(0x467e4a);
      const tu = -propSide * (hw - 0.8);
      box(tu - 0.15, tu + 0.15, -0.64, -0.34, sy0, sy0 + 0.36, potCol, potCol, potCol);
      box(tu - 0.24, tu + 0.24, -0.72, -0.26, sy0 + 0.36, sy0 + 0.72, leafCol, leafCol.clone().multiplyScalar(0.85), leafCol.clone().multiplyScalar(1.15));
    }
    // 12) 실내 불빛이 인도로 새는 영역 (밤·노을·비에서 켜짐)
    {
      const py = CURB_H + 0.018;
      const iw = hw - 0.42;
      shopPoolBatch.addCorners(P(-iw, -0.05, py), P(iw, -0.05, py), P(iw, -1.35, py), P(-iw, -1.35, py), 0xffc27a, 1);
    }
    // 13) 충돌 상자 (건물과 동일한 폴리곤 콜라이더)
    const colD = hasBox ? D : 0.3;
    const poly = [P(-hw, 0, 0).slice(0, 2), P(hw, 0, 0).slice(0, 2), P(hw, colD, 0).slice(0, 2), P(-hw, colD, 0).slice(0, 2)];
    let area2 = 0;
    for (let i = 0; i < 4; i++) {
      const p = poly[i], q = poly[(i + 1) % 4];
      area2 += p[0] * q[1] - q[0] * p[1];
    }
    const sgn = area2 > 0 ? 1 : -1;
    const bEdges = [];
    let perim = 0, minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < 4; i++) {
      const p = poly[i], q = poly[(i + 1) % 4];
      const dx = q[0] - p[0], dz = q[1] - p[1];
      const L = Math.hypot(dx, dz) || 0.01;
      bEdges.push({ i, p, q, L, nx: (sgn * dz) / L, nz: (-sgn * dx) / L, cum: perim });
      perim += L;
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]);
    }
    colliders.push({
      id: 'shop-' + s.id, poly, edges: bEdges,
      bbox: [minX, maxX, minZ, maxZ],
      cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, rad: Math.hypot(maxX - minX, maxZ - minZ) / 2,
      h: H,
    });
    shopHeights.set(s.id, H + parapet);
  }
  let shopBodyMat = null, shopAwningMat = null, shopPoolMat = null, shopPoolMesh = null;
  // 상점 몸체는 finishSolid()에서 지붕·대지와 병합
  if (!shopAwningBatch.empty) {
    shopAwningMat = GD('mat.shopAwning', () => new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: true }));
    const m = new THREE.Mesh(shopAwningBatch.build(), shopAwningMat);
    m.name = 'shopAwning';
    m.renderOrder = 5;
    group.add(m);
  }
  if (shopPoolBatch.count) {
    shopPoolMat = GD('mat.shopPool', () => new THREE.MeshBasicMaterial({ map: glowTex, vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }));
    shopPoolMesh = new THREE.Mesh(shopPoolBatch.build(false), shopPoolMat);
    shopPoolMesh.renderOrder = 4;
    shopPoolMesh.visible = false;
    group.add(shopPoolMesh);
  }

  const signMat = GA('signMat', () => new THREE.MeshBasicMaterial({ map: poiAtlas.tex, vertexColors: true, fog: true }));
  const storeMat = GD('mat.store', () => new THREE.MeshBasicMaterial({ map: storeAtlas.tex, vertexColors: true, fog: true }));
  const bladeMat = GA('bladeMat', () => new THREE.MeshBasicMaterial({ map: poiAtlas.tex, vertexColors: true, side: THREE.DoubleSide, fog: true }));
  const busAdMat = GD('mat.busAd', () => new THREE.MeshBasicMaterial({ map: busAdAtlas.tex, vertexColors: true, fog: true }));
  if (signBatch.pos.length) {
    const m = new THREE.Mesh(signBatch.build(), signMat);
    m.name = 'sign';
    m.renderOrder = 5;
    group.add(m);
  }
  if (storeBatch.pos.length) {
    const m = new THREE.Mesh(storeBatch.build(), storeMat);
    m.name = 'store';
    m.renderOrder = 5;
    group.add(m);
  }
  if (bladeBatch.pos.length) {
    const m = new THREE.Mesh(bladeBatch.build(), bladeMat);
    m.name = 'blade';
    m.renderOrder = 5;
    group.add(m);
  }

  yield;
  // ── 대지 정비: 주차장·광장·텃밭·담장·가로변 생울타리 ─────────────
  let plantMat = null;
  {
    const lotRnd = mulberry32(88123);
    const placed = [];
    const farFromPlaced = (x, z, r) => placed.every((p) => Math.hypot(p.x - x, p.z - z) > p.r + r);
    const polyBBox = (poly) => {
      let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
      for (const p of poly) { a = Math.min(a, p[0]); b = Math.max(b, p[0]); c = Math.min(c, p[1]); d = Math.max(d, p[1]); }
      return [a, b, c, d];
    };
    const waterPolys = map.water.map((w) => ({ b: polyBBox(w.poly), poly: w.poly }));
    const greenPolys = map.green.map((g) => ({ b: polyBBox(g.poly), poly: g.poly }));
    const colliderAt = (x, z, pad) => {
      for (const c of colliders) {
        if (x < c.bbox[0] - pad || x > c.bbox[1] + pad || z < c.bbox[2] - pad || z > c.bbox[3] + pad) continue;
        if (pointInPoly(x, z, c.poly)) return true;
        for (const ed of c.edges) {
          const dx = ed.q[0] - ed.p[0], dz = ed.q[1] - ed.p[1];
          const L2 = dx * dx + dz * dz || 1;
          let t = ((x - ed.p[0]) * dx + (z - ed.p[1]) * dz) / L2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          if (Math.hypot(x - (ed.p[0] + dx * t), z - (ed.p[1] + dz * t)) < pad) return true;
        }
      }
      return false;
    };
    const inPolyList = (x, z, list) => {
      for (const it of list) {
        if (x < it.b[0] || x > it.b[1] || z < it.b[2] || z > it.b[3]) continue;
        if (pointInPoly(x, z, it.poly)) return true;
      }
      return false;
    };
    const spotFree = (x, z, margin = 0.45) => {
      if (x < rect[0] + 6 || x > rect[1] - 6 || z < rect[2] + 6 || z > rect[3] - 6) return false;
      if (roadClear(x, z) < margin) return false;
      if (colliderAt(x, z, margin)) return false;
      if (inPolyList(x, z, waterPolys) || inPolyList(x, z, greenPolys)) return false;
      return true;
    };
    const rectFree = (cx, cz, tx, tz, nx, nz, w, d, margin = 0.45) => {
      for (const su of [-1, -0.5, 0, 0.5, 1]) {
        for (const sv of [-1, -0.5, 0, 0.5, 1]) {
          const x = cx + tx * su * w * 0.5 + nx * sv * d * 0.5;
          const z = cz + tz * su * w * 0.5 + nz * sv * d * 0.5;
          if (!spotFree(x, z, margin)) return false;
        }
      }
      return true;
    };
    const C = (v) => new THREE.Color(v);

    function buildParking(cx, cz, tx, tz, nx, nz, w, d) {
      const y0 = 0.03;
      addFlatRect(lotBatch, cx, cz, tx, tz, nx, nz, w, d, y0, C(0x40444b));
      const bd = 4.9;
      const nSt = Math.max(3, Math.floor((w - 1.2) / 2.5));
      const lineC = C(0xe8e8e2);
      const rowOffsets = [-(d / 2 - 0.3 - bd / 2), d / 2 - 0.3 - bd / 2];
      for (const ro of rowOffsets) {
        for (let k = 0; k <= nSt; k++) {
          const u = -w / 2 + 0.6 + (k * (w - 1.2)) / nSt;
          addFlatRect(lotBatch, cx + tx * u + nx * ro, cz + tz * u + nz * ro, tx, tz, nx, nz, 0.1, bd, y0 + 0.012, lineC);
        }
        const ex = cx + nx * (ro + Math.sign(ro) * (bd / 2 - 0.05));
        const ez = cz + nz * (ro + Math.sign(ro) * (bd / 2 - 0.05));
        addFlatRect(lotBatch, ex, ez, tx, tz, nx, nz, w - 1.2, 0.1, y0 + 0.012, lineC);
        for (let k = 0; k < nSt; k++) {
          const u = -w / 2 + 0.6 + ((k + 0.5) * (w - 1.2)) / nSt;
          const sx = cx + tx * u + nx * (ro - Math.sign(ro) * (bd / 2 - 0.7));
          const sz = cz + tz * u + nz * (ro - Math.sign(ro) * (bd / 2 - 0.7));
          addPrism(lotBatch, sx, sz, tx, tz, nx, nz, 1.5, 0.16, y0, y0 + 0.12, C(0xc9c5ba), C(0xe0dcd2), C(0xc9c5ba));
        }
      }
      const nDash = Math.max(2, Math.floor(w / 3.2));
      for (let k = 0; k < nDash; k++) {
        const u = -w / 2 + 1.1 + ((k + 0.5) * (w - 2.2)) / nDash;
        addFlatRect(lotBatch, cx + tx * u, cz + tz * u, tx, tz, nx, nz, 1.5, 0.12, y0 + 0.012, lineC);
      }
      // P 표지판 (도로 쪽 앞 모서리)
      const pu = -w / 2 + 0.85, pv = -d / 2 + 0.55;
      const px = cx + tx * pu + nx * pv, pz = cz + tz * pu + nz * pv;
      addPrism(lotBatch, px, pz, tx, tz, nx, nz, 0.1, 0.1, y0, y0 + 2.6, C(0x8d949c), C(0xb0b6bc), C(0x8d949c));
      addPrism(lotBatch, px, pz, tx, tz, nx, nz, 0.74, 0.08, y0 + 2.3, y0 + 3.04, C(0x1f5fc4), C(0x2d6fd8), C(0x1f5fc4));
      const blue = C(0x1f5fc4), whiteC = C(0xf4f6fa);
      const sw = -0.04;
      const pA = [px - tx * 0.37 + nx * sw, pz - tz * 0.37 + nz * sw];
      const pB = [px + tx * 0.37 + nx * sw, pz + tz * 0.37 + nz * sw];
      addWallQuad(lotBatch, pA, pB, -nx, -nz, y0 + 2.3, y0 + 3.04, 0, [0, 0, 1, 1], blue);
      const bar = (u0, u1, y0b, y1b) => {
        addWallQuad(lotBatch,
          [px + tx * u0 + nx * (sw - 0.012), pz + tz * u0 + nz * (sw - 0.012)],
          [px + tx * u1 + nx * (sw - 0.012), pz + tz * u1 + nz * (sw - 0.012)],
          -nx, -nz, y0 + y0b, y0 + y1b, 0, [0, 0, 1, 1], whiteC);
      };
      bar(-0.15, -0.06, 2.44, 2.9);
      bar(-0.15, 0.1, 2.82, 2.9);
      bar(0.08, 0.16, 2.62, 2.82);
      bar(-0.15, 0.1, 2.54, 2.62);
    }

    function buildPlaza(cx, cz, tx, tz, nx, nz, w, d) {
      const y0 = 0.03;
      addFlatRect(lotBatch, cx, cz, tx, tz, nx, nz, w, d, y0, C(0xa9a69e));
      const jc = C(0x7e7c76);
      const nJ = Math.max(2, Math.round(w / 2.6));
      for (let k = 1; k < nJ; k++) {
        const u = -w / 2 + (w * k) / nJ;
        addFlatRect(lotBatch, cx + tx * u, cz + tz * u, tx, tz, nx, nz, 0.07, d, y0 + 0.008, jc);
      }
      const nK = Math.max(1, Math.round(d / 2.6));
      for (let k = 1; k < nK; k++) {
        const v = -d / 2 + (d * k) / nK;
        addFlatRect(lotBatch, cx + nx * v, cz + nz * v, tx, tz, nx, nz, w, 0.07, y0 + 0.008, jc);
      }
      for (const sd of [-1, 1]) {
        const px = cx + tx * sd * w * 0.26 - nx * (d / 2 - 1.1);
        const pz = cz + tz * sd * w * 0.26 - nz * (d / 2 - 1.1);
        addPrism(lotBatch, px, pz, tx, tz, nx, nz, Math.min(3.4, w * 0.32), 1.35, y0, 0.52, C(0x8c7a66), C(0xa4937d), C(0x8c7a66));
        addPrism(plantBatch, px, pz, tx, tz, nx, nz, Math.min(3.1, w * 0.3), 1.08, 0.5, 0.98, C(0x4a7a4b), C(0x5b8c58), C(0x456f46));
        const fc = [0xe86a8a, 0xf0c040, 0xf2f0e8, 0xd85a5a][Math.floor(lotRnd() * 4)];
        for (let k = 0; k < 4; k++) {
          const fu = (lotRnd() - 0.5) * Math.min(2.6, w * 0.24);
          const fv = (lotRnd() - 0.5) * 0.7;
          addFlatRect(plantBatch, px + tx * fu + nx * fv, pz + tz * fu + nz * fv, tx, tz, nx, nz, 0.28, 0.28, 0.99, C(fc));
        }
      }
      const bx = cx + nx * (d / 2 - 2.1), bz = cz + nz * (d / 2 - 2.1);
      addPrism(lotBatch, bx, bz, tx, tz, nx, nz, 1.6, 0.46, 0.42, 0.5, C(0x8a6238), C(0xa67a48), C(0x8a6238));
      for (const sd of [-0.62, 0.62]) {
        addPrism(lotBatch, bx + tx * sd, bz + tz * sd, tx, tz, nx, nz, 0.08, 0.42, y0, 0.42, C(0x2c3038), C(0x3a3f48), C(0x2c3038));
      }
      for (const sd of [-1, 1]) {
        const txx = cx + tx * sd * (w / 2 - 1.6) + nx * (lotRnd() - 0.5) * (d * 0.3);
        const tzz = cz + tz * sd * (w / 2 - 1.6) + nz * (lotRnd() - 0.5) * (d * 0.3);
        if (spotFree(txx, tzz, 0.3) && lotTrees.length < (IS_CHUNK ? 150 : 470)) {
          lotTrees.push({ x: txx, z: tzz, s: 0.78 + lotRnd() * 0.25, c: TREE_COLS[Math.floor(lotRnd() * TREE_COLS.length)], r: lotRnd() * 6.28, street: false });
        }
      }
    }

    function buildGarden(cx, cz, tx, tz, nx, nz, w, d) {
      const y0 = 0.028;
      addFlatRect(lotBatch, cx, cz, tx, tz, nx, nz, w, d, y0, C(0x55714a));
      const rows = Math.max(2, Math.min(5, Math.floor(d / 1.9)));
      for (let r = 0; r < rows; r++) {
        const v = -d / 2 + 0.9 + ((d - 1.8) * (r + 0.5)) / rows;
        addFlatRect(lotBatch, cx + nx * v, cz + nz * v, tx, tz, nx, nz, w - 2.2, Math.min(1.1, d / rows - 0.6), y0 + 0.01, C(0x5a4634));
        const cropCol = [0x5d8a4a, 0x6b9a52, 0x7aa04e][Math.floor(lotRnd() * 3)];
        const nc = Math.max(2, Math.floor((w - 2.8) / 1.1));
        for (let k = 0; k < nc; k++) {
          const u = -w / 2 + 1.4 + ((k + 0.5) * (w - 2.8)) / nc;
          addPrism(plantBatch, cx + tx * u + nx * v, cz + tz * u + nz * v, tx, tz, nx, nz, 0.72, 0.5, y0, 0.3 + (r % 2) * 0.08, C(cropCol), C(cropCol).multiplyScalar(1.15), C(cropCol));
        }
      }
      const wood = C(0x8a6a48), woodD = C(0x6a5036);
      const fenceEdge = (ax, az, bx, bz) => {
        const L = Math.hypot(bx - ax, bz - az);
        if (L < 1) return;
        const tx2 = (bx - ax) / L, tz2 = (bz - az) / L;
        const nP = Math.max(1, Math.round(L / 2.2));
        for (let k = 0; k <= nP; k++) {
          const t = k / nP;
          const fx = ax + (bx - ax) * t, fz = az + (bz - az) * t;
          addPrism(lotBatch, fx, fz, tx2, tz2, -tz2, tx2, 0.1, 0.1, y0, 0.85, woodD, wood, woodD);
        }
        for (const ry of [0.42, 0.72]) {
          addPrism(lotBatch, (ax + bx) / 2, (az + bz) / 2, tx2, tz2, -tz2, tx2, L, 0.05, ry, ry + 0.09, wood, wood, wood);
        }
      };
      const corner = (su, sv) => [cx + (tx * su * w) / 2 + (nx * sv * d) / 2, cz + (tz * su * w) / 2 + (nz * sv * d) / 2];
      const c0 = corner(-1, -1), c1 = corner(1, -1), c2 = corner(1, 1), c3 = corner(-1, 1);
      fenceEdge(c0[0], c0[1], c1[0], c1[1]);
      fenceEdge(c0[0], c0[1], c3[0], c3[1]);
      fenceEdge(c1[0], c1[1], c2[0], c2[1]);
      addFlatRect(lotBatch, cx, cz, tx, tz, nx, nz, 0.9, d - 0.4, y0 + 0.012, C(0x9b978c));
      if (lotTrees.length < (IS_CHUNK ? 150 : 470)) {
        const txx = cx + tx * (w / 2 - 1.1), tzz = cz + tz * (w / 2 - 1.1);
        lotTrees.push({ x: txx, z: tzz, s: 0.8 + lotRnd() * 0.2, c: TREE_COLS[Math.floor(lotRnd() * TREE_COLS.length)], r: lotRnd() * 6.28, street: false });
      }
    }

    const roadList = edges.filter((e) => !e.bridge && (MAJOR_CLS[e.cls] || (e.cls === 'residential' && e.len > 45)) && e.len > 24);
    // 전체 도로에 고르게 배치되도록 결정론적으로 섞음 (앞쪽 도로에서 한도 소진 방지)
    for (let i = roadList.length - 1; i > 0; i--) {
      const j = Math.floor(lotRnd() * (i + 1));
      const tmp = roadList[i]; roadList[i] = roadList[j]; roadList[j] = tmp;
    }
    let nPark = 0, nPlaza = 0, nGarden = 0, nFence = 0, nHedge = 0;
    __y = 0;
    for (const e of roadList) {
      if ((__y++ & 1) === 1) yield;
      const sw = SW_OF(e);
      const baseOff = e.w / 2 + sw;
      const pts = e.pts;
      let acc = 0;
      let next = 14 + lotRnd() * 16;
      let side = lotRnd() < 0.5 ? 1 : -1;
      for (let k = 0; k < pts.length - 1; k++) {
        const ax = pts[k][0], az = pts[k][1], bx = pts[k + 1][0], bz = pts[k + 1][1];
        const segL = Math.hypot(bx - ax, bz - az);
        if (segL < 1) continue;
        const dx = (bx - ax) / segL, dz = (bz - az) / segL;
        const rx = -dz, rz = dx; // 진행 방향 오른쪽 법선
        while (next <= acc + segL) {
          if ((++__y2 & 7) === 0) yield; // 대지 소품 몇 개마다 제어권 반환
          const t = (next - acc) / segL;
          const sx = ax + dx * segL * t, sz = az + dz * segL * t;
          const nx = rx * side, nz = rz * side; // 도로 바깥 → 대지 안쪽
          const tx2 = dx, tz2 = dz;
          let made = false;
          if (nPark < 96 && lotRnd() < 0.34) {
            const w = 15 + lotRnd() * 5, d = 12.5;
            const off = baseOff + 1.8 + d / 2;
            const cx = sx + nx * off, cz = sz + nz * off;
            if (farFromPlaced(cx, cz, Math.min(w, d) * 0.5) && rectFree(cx, cz, tx2, tz2, nx, nz, w + 1.2, d + 1.2, 0.5)) {
              buildParking(cx, cz, tx2, tz2, nx, nz, w, d);
              placed.push({ x: cx, z: cz, r: Math.max(w, d) * 0.55 });
              nPark++;
              made = true;
            }
          }
          if (!made && nPlaza < 80 && lotRnd() < 0.3) {
            const w = 11 + lotRnd() * 4, d = 8 + lotRnd() * 2;
            const off = baseOff + 1.7 + d / 2;
            const cx = sx + nx * off, cz = sz + nz * off;
            if (farFromPlaced(cx, cz, Math.min(w, d) * 0.55) && rectFree(cx, cz, tx2, tz2, nx, nz, w + 1.2, d + 1.2, 0.45)) {
              buildPlaza(cx, cz, tx2, tz2, nx, nz, w, d);
              placed.push({ x: cx, z: cz, r: Math.max(w, d) * 0.55 });
              nPlaza++;
              made = true;
            }
          }
          if (!made && nGarden < 64 && lotRnd() < 0.26) {
            const w = 12 + lotRnd() * 4, d = 8 + lotRnd() * 2.5;
            const off = baseOff + 1.9 + d / 2;
            const cx = sx + nx * off, cz = sz + nz * off;
            if (farFromPlaced(cx, cz, Math.min(w, d) * 0.55) && rectFree(cx, cz, tx2, tz2, nx, nz, w + 1.4, d + 1.4, 0.5)) {
              buildGarden(cx, cz, tx2, tz2, nx, nz, w, d);
              placed.push({ x: cx, z: cz, r: Math.max(w, d) * 0.55 });
              nGarden++;
              made = true;
            }
          }
          if (!made && nFence < 110 && lotRnd() < 0.3) {
            const w = 18 + lotRnd() * 12;
            const off = baseOff + 1.35;
            const cx = sx + nx * off, cz = sz + nz * off;
            let ok = true;
            for (let u = -w / 2; u <= w / 2 + 0.1; u += 2.5) {
              if (!spotFree(cx + tx2 * u, cz + tz2 * u, 0.25) || !farFromPlaced(cx + tx2 * u, cz + tz2 * u, 2.4)) { ok = false; break; }
            }
            if (ok) {
              const wallCol = [0x9c978d, 0xb0aa9e, 0x8f8a80][Math.floor(lotRnd() * 3)];
              addPrism(lotBatch, cx, cz, tx2, tz2, nx, nz, w, 0.32, 0.02, 0.95, C(wallCol), C(0xc4bfb2), C(wallCol));
              for (let u = -w / 2 + 1.5; u < w / 2; u += 3.6) {
                addPrism(lotBatch, cx + tx2 * u, cz + tz2 * u, tx2, tz2, nx, nz, 0.44, 0.42, 0.02, 1.12, C(wallCol), C(0xd2cdc0), C(wallCol));
              }
              placed.push({ x: cx, z: cz, r: 3 });
              nFence++;
              made = true;
            }
          }
          if (nHedge < 560 && lotRnd() < 0.58) {
            const len = 5 + lotRnd() * 5;
            const off = baseOff + 1.05;
            const cx = sx + nx * off, cz = sz + nz * off;
            let ok = true;
            for (let u = -len / 2; u <= len / 2 + 0.1; u += 1.6) {
              if (!spotFree(cx + tx2 * u, cz + tz2 * u, 0.12) || !farFromPlaced(cx + tx2 * u, cz + tz2 * u, 2.0)) { ok = false; break; }
            }
            if (ok) {
              const hcol = [0x456b45, 0x4f774c, 0x3e6240][Math.floor(lotRnd() * 3)];
              addPrism(plantBatch, cx, cz, tx2, tz2, nx, nz, len, 0.8, 0.03, 0.46 + lotRnd() * 0.1, C(hcol), C(hcol).multiplyScalar(1.14), C(hcol).multiplyScalar(0.88));
              for (let q2 = 0; q2 < Math.floor(len / 1.5); q2++) {
                const u = -len / 2 + 0.7 + q2 * 1.5 + (lotRnd() - 0.5) * 0.5;
                const fc = [0xe1708a, 0xe8c451, 0xd85a5a, 0x6f9c5f][Math.floor(lotRnd() * 4)];
                if (lotRnd() < 0.5) addFlatRect(plantBatch, cx + tx2 * u, cz + tz2 * u, tx2, tz2, nx, nz, 0.34, 0.34, 0.505, C(fc));
              }
              nHedge++;
            }
          }
          next += 29 + lotRnd() * 14;
          side = -side;
        }
        acc += segL;
      }
    }

        // ── 가로변 완충녹지: 빈 대지 앞 잔디 띠 + 관목 + 가로수 ──
    let nBuf = 0;
    __y = 0;
    for (const e of roadList) {
      if ((__y++ & 1) === 1) yield;
      const sw = SW_OF(e);
      const baseOff = e.w / 2 + sw;
      const pts = e.pts;
      let acc = 0, next = 8 + lotRnd() * 10;
      let side = lotRnd() < 0.5 ? 1 : -1;
      for (let k = 0; k < pts.length - 1; k++) {
        const ax = pts[k][0], az = pts[k][1], bx = pts[k + 1][0], bz = pts[k + 1][1];
        const segL = Math.hypot(bx - ax, bz - az);
        if (segL < 1) continue;
        const dx = (bx - ax) / segL, dz = (bz - az) / segL;
        const rx = -dz, rz = dx;
        while (next <= acc + segL && nBuf < 700) {
          if ((++__y2 & 7) === 0) yield;
          const t = (next - acc) / segL;
          const sx = ax + dx * segL * t, sz = az + dz * segL * t;
          const nx = rx * side, nz = rz * side;
          const off = baseOff + 2.35;
          const cx = sx + nx * off, cz = sz + nz * off;
          if (spotFree(cx, cz, 0.5) && farFromPlaced(cx, cz, 2.4) && roadClear(cx, cz) > 1.8) {
            const gcol = [0x55754c, 0x5e7e52, 0x4c6c46][Math.floor(lotRnd() * 3)];
            addFlatRect(lotBatch, cx, cz, dx, dz, nx, nz, 3.0, 2.3, 0.024, C(gcol));
            addPrism(plantBatch, cx - nx * 0.55, cz - nz * 0.55, dx, dz, nx, nz, 2.2, 0.7, 0.03, 0.4 + lotRnd() * 0.12, C(0x466b45), C(0x577c52), C(0x3d5f3e));
            if (lotRnd() < 0.72 && lotTrees.length < (IS_CHUNK ? 170 : 470)) {
              lotTrees.push({ x: cx + nx * 0.35, z: cz + nz * 0.35, s: 0.8 + lotRnd() * 0.26, c: TREE_COLS[Math.floor(lotRnd() * TREE_COLS.length)], r: lotRnd() * 6.28, street: false });
            }
            nBuf++;
          }
          next += 13 + lotRnd() * 7;
          side = -side;
        }
        acc += segL;
      }
    }

  }

  // ── 'solid' 정적 메시 병합 ─────────────────────────────────────
  //  지붕·옥상 디테일·녹지·대지·식재·상점 몸체는 모두 같은 종류의 무지도(vertexColors) 표준 재질이라
  //  한 청크당 메시 하나로 합쳐 드로우콜을 크게 줄인다 (기존: 옥상 디테일만 4×4=16개 드로우콜).
  function* finishSolidGen() {
    const solidMat = GD('mat.solid', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.05, envMapIntensity: 0.6, side: THREE.DoubleSide }));
    const rc = roofMat.color;
    const parts = [];
    const add = (b, mul) => {
      if (!b || b.empty) return;
      if (mul) {
        const c = b.col;
        for (let i = 0; i < c.length; i += 3) { c[i] *= mul.r; c[i + 1] *= mul.g; c[i + 2] *= mul.b; }
      }
      parts.push(b);
    };
    add(greenBatch, null);
    add(roofBatch, rc);
    add(roofDetailBatch, null);
    add(lotBatch, null);
    add(plantBatch, null);
    add(shopBodyBatch, null);
    if (!parts.length) return;
    yield* splitSolidTilesGen(parts, solidMat);
  }
  yield* finishSolidGen();

  // 병합한 'solid' 정적 배치를 1km 타일별 지오메트리로 분할 (2패스: 타일별 개수 집계 → 복사)
  function* splitSolidTilesGen(parts, mat) {
    let totalTri = 0;
    for (const b of parts) totalTri += b.pos.length / 9;
    if (!totalTri) return;
    const tileIdx = new Int32Array(totalTri);
    const keys = [];
    const keyMap = new Map();
    let ti = 0;
    __y2 = 0;
    for (const b of parts) {
      const P = b.pos;
      const n = P.length / 9;
      for (let t = 0; t < n; t++) {
        if ((++__y2 & 8191) === 0) yield; // 8천 삼각형마다 제어권 반환
        const i = t * 9;
        const mx = (P[i] + P[i + 3] + P[i + 6]) * 0.3333333;
        const mz = (P[i + 2] + P[i + 5] + P[i + 8]) * 0.3333333;
        const tx = Math.floor(mx / TILE), tz = Math.floor(mz / TILE);
        const k = (tx + 1000) * 100000 + (tz + 1000);
        let ki = keyMap.get(k);
        if (ki === undefined) {
          ki = keys.length;
          keyMap.set(k, ki);
          keys.push([tx, tz]);
        }
        tileIdx[ti++] = ki;
      }
    }
    yield;
    const nTiles = keys.length;
    const cnt = new Int32Array(nTiles);
    for (let t = 0; t < totalTri; t++) cnt[tileIdx[t]]++;
    const bufs = [];
    for (let i = 0; i < nTiles; i++) {
      const c = cnt[i];
      bufs.push({ pos: new Float32Array(c * 9), nor: new Float32Array(c * 9), col: new Float32Array(c * 9), uv: new Float32Array(c * 6), cur: 0 });
    }
    const colCount = new Int32Array(nTiles);
    ti = 0;
    __y2 = 0;
    for (const b of parts) {
      const P = b.pos, Nn = b.nor, U = b.uv, C = b.col;
      const n = P.length / 9;
      for (let t = 0; t < n; t++) {
        if ((++__y2 & 4095) === 0) yield; // 4천 삼각형 복사마다 제어권 반환
        const ki = tileIdx[ti++];
        const dst = bufs[ki];
        const c = dst.cur++;
        const p0 = t * 9, o9 = c * 9, o6 = c * 6;
        for (let k = 0; k < 9; k++) {
          dst.pos[o9 + k] = P[p0 + k];
          dst.nor[o9 + k] = Nn[p0 + k];
          dst.col[o9 + k] = C[p0 + k];
        }
        for (let k = 0; k < 6; k++) dst.uv[o6 + k] = U[t * 6 + k];
      }
      b.pos = null; b.nor = null; b.col = null; b.uv = null;
    }
    for (let ki = 0; ki < nTiles; ki++) {
      const dst = bufs[ki];
      if (!dst.cur) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(dst.pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(dst.nor, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(dst.uv, 2));
      g.setAttribute('color', new THREE.BufferAttribute(dst.col, 3));
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = 'solid';
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.renderOrder = 1;
      const kk = keys[ki];
      addTileObjs(tileAt(kk[0] * TILE + 1, kk[1] * TILE + 1), mesh);
    }
  }

  yield;
  // ── 가로등 (도로변) ────────────────────────────────────────────
  const streetLights = [];
  {
    const list = edges
      .filter((e) => !e.bridge && (MAJOR_CLS[e.cls] || (e.cls === 'residential' && e.len > 45)))
      .sort((a, b) => (MAJOR_CLS[b.cls] || 0) - (MAJOR_CLS[a.cls] || 0) || b.len - a.len);
    __y = 0;
    outer: for (const e of list) {
      if ((__y++ & 3) === 3) yield;
      const step = 46;
      const sw = SIDEWALK_W[e.cls] ?? 1.9;
      const pts = e.pts;
      let acc = 0;
      let next = 18 + rnd() * 12;
      let sideSign = rnd() < 0.5 ? 1 : -1;
      for (let k = 0; k < pts.length - 1; k++) {
        const ax = pts[k][0], az = pts[k][1];
        const bx = pts[k + 1][0], bz = pts[k + 1][1];
        const L = Math.hypot(bx - ax, bz - az);
        if (L < 0.5) continue;
        const dx = (bx - ax) / L, dz = (bz - az) / L;
        while (next <= acc + L) {
          const t = (next - acc) / L;
          const cx = ax + dx * L * t, cz = az + dz * L * t;
          const ox = -dz * sideSign, oz = dx * sideSign;
          const off = e.w / 2 + Math.min(1.15, sw - 0.5);
          const px = cx + ox * off, pz = cz + oz * off;
          streetLights.push({ x: px, z: pz, out: { x: ox, z: oz } });
          const out = { x: ox, z: oz };
          const tan = { x: dz * sideSign, z: -dx * sideSign };
          poolBatch.add(px + ox * 4.2, pz + oz * 4.2, 11.5, 11.5, 0.2, 0, 0xffd8a2, [0, 0, 1, 1], 0.75);
          const hw = 1.05;
          const nC = { x: px + ox * 1.6, z: pz + oz * 1.6 };
          const fC = { x: px + ox * 13.6, z: pz + oz * 13.6 };
          streakBatch.addCorners(
            [fC.x - tan.x * hw, 0.058, fC.z - tan.z * hw],
            [fC.x + tan.x * hw, 0.058, fC.z + tan.z * hw],
            [nC.x + tan.x * hw, 0.058, nC.z + tan.z * hw],
            [nC.x - tan.x * hw, 0.058, nC.z - tan.z * hw],
            0xffe2b4,
            0.85
          );
          next += step;
          sideSign = -sideSign;
          if (streetLights.length >= (IS_CHUNK ? 110 : 250)) break outer;
        }
        acc += L;
      }
    }
  }
  let lampGlowMat = null;
  let lampHeadMat = null;
  if (streetLights.length) {
    const poleGeo = new THREE.CylinderGeometry(0.09, 0.14, 8.2, 6);
    const headGeo = new THREE.BoxGeometry(0.36, 0.14, 0.85);
    const armGeo = new THREE.BoxGeometry(0.1, 0.1, 2.5);
    const poleMat = GD('mat.pole', () => new THREE.MeshStandardMaterial({ color: 0x3a3f4a, roughness: 0.6, metalness: 0.5 }));
    lampHeadMat = GD('mat.lampHead', () => new THREE.MeshBasicMaterial({ color: 0xffe6c0, toneMapped: false }));
    // 기둥 + 팔을 하나의 인스턴스 지오메트리로 병합 (인스턴스 원점 = 기둥 중심 4.1+CURB_H, +z = 팔 방향)
    armGeo.translate(0, 4.18, 1.25);
    const poleArmGeo = mergeGeos([poleGeo, armGeo]);
    lampGlowMat = GD('mat.lampGlow', () => new THREE.PointsMaterial({
      map: glowTex,
      size: 3.1,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      fog: false,
    }));
    for (const grp of groupByTile(streetLights, (L) => L.x, (L) => L.z).values()) {
      const list = grp.list, n = list.length;
      const poles = new THREE.InstancedMesh(poleArmGeo, poleMat, n);
      poles.name = 'lamps';
      const heads = new THREE.InstancedMesh(headGeo, lampHeadMat, n);
      heads.name = 'lampHeads';
      const glowArr = new Float32Array(n * 3);
      const pa = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const L = list[i];
        const ry = Math.atan2(L.out.x, L.out.z);
        dummy.scale.set(1, 1, 1);
        dummy.position.set(L.x, 4.1 + CURB_H, L.z);
        dummy.rotation.set(0, ry, 0);
        dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix);
        dummy.position.set(L.x + L.out.x * 2.3, 8.2 + CURB_H, L.z + L.out.z * 2.3);
        dummy.updateMatrix();
        heads.setMatrixAt(i, dummy.matrix);
        pa[i * 3] = dummy.position.x;
        pa[i * 3 + 1] = 8.0 + CURB_H;
        pa[i * 3 + 2] = dummy.position.z;
        glowArr[i * 3] = 1;
        glowArr[i * 3 + 1] = 0.86;
        glowArr[i * 3 + 2] = 0.64;
      }
      poles.instanceMatrix.needsUpdate = true;
      heads.instanceMatrix.needsUpdate = true;
      const pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.BufferAttribute(pa, 3));
      pg.setAttribute('color', new THREE.BufferAttribute(glowArr, 3));
      const pts = new THREE.Points(pg, lampGlowMat);
      pts.name = 'lampGlowPts';
      pts.frustumCulled = false;
      pts.renderOrder = 3;
      addTileObjs(grp.tile, poles, heads, pts);
    }
  }

  // ── 젖은 노면 반사 + 빛 웅덩이 ─────────────────────────────────
  const streakMat = GD('mat.streak', () => new THREE.MeshBasicMaterial({
    map: streakTex,
    vertexColors: true,
    transparent: true,
    opacity: 0.6,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  }));
  const streakMesh = new THREE.Mesh(streakBatch.build(false), streakMat);
  streakMesh.name = 'streak';
  streakMesh.renderOrder = 3;
  streakMesh.frustumCulled = false;
  group.add(streakMesh);

  const poolMat = GD('mat.pool', () => new THREE.MeshBasicMaterial({
    map: glowTex,
    vertexColors: true,
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  }));
  const poolMesh = new THREE.Mesh(poolBatch.build(false), poolMat);
  poolMesh.name = 'pool';
  poolMesh.renderOrder = 3;
  poolMesh.frustumCulled = false;
  group.add(poolMesh);

  yield;
  // ── 가로수 (녹지 + 가로변 가로수 + 보호판) ──────────────────────
  const trees = lotTrees.slice();
  {
    __y = 0;
    for (const g of map.green) {
      if ((__y++ & 3) === 3) yield;
      const poly = g.poly;
      if (poly.length < 3) continue;
      const area = polyArea(poly);
      if (area < 300) continue;
      let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
      for (const p of poly) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minZ) minZ = p[1];
        if (p[1] > maxZ) maxZ = p[1];
      }
      const count = Math.min(26, Math.floor(area / 190));
      for (let k = 0; k < count && trees.length < (IS_CHUNK ? 150 : 300); k++) {
        for (let tryN = 0; tryN < 8; tryN++) {
          const x = minX + rnd() * (maxX - minX);
          const z = minZ + rnd() * (maxZ - minZ);
          if (!pointInPoly(x, z, poly)) continue;
          // 물 위에는 안 심음
          if (map.water.some((w) => pointInPoly(x, z, w.poly))) break;
          trees.push({ x, z, s: 0.8 + rnd() * 0.45, c: TREE_COLS[Math.floor(rnd() * TREE_COLS.length)], r: rnd() * 6.28, street: false });
          break;
        }
      }
    }
    // 가로변 가로수 (인도 위) — 넓어진 맵 전체에 고르게 분포하도록 가장 긴 간선부터 섞어 배치
    const major = edges.filter((e) => MAJOR_CLS[e.cls] && e.len > 20 && !e.bridge);
    for (let i = major.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const tmp = major[i]; major[i] = major[j]; major[j] = tmp;
    }
    __y = 0;
    for (const e of major) {
      if ((__y++ & 3) === 3) yield;
      if (trees.length >= (IS_CHUNK ? 230 : 470)) break;
      const sw = SIDEWALK_W[e.cls] ?? 2.0;
      const treeOff = e.w / 2 + Math.max(0.95, Math.min(1.65, sw - 0.45));
      const pts = e.pts;
      let acc = 0, next = 14;
      let side = 1;
      for (let k = 0; k < pts.length - 1; k++) {
        const ax = pts[k][0], az = pts[k][1], bx = pts[k + 1][0], bz = pts[k + 1][1];
        const L = Math.hypot(bx - ax, bz - az);
        if (L < 0.5) continue;
        const dx = (bx - ax) / L, dz = (bz - az) / L;
        while (next <= acc + L && trees.length < 470) {
          const t = (next - acc) / L;
          const x = ax + dx * L * t + -dz * treeOff * side;
          const z = az + dz * L * t + dx * treeOff * side;
          if (!map.shops.some((s) => Math.hypot(s.fx - x, s.fz - z) < 2.4)) {
            trees.push({ x, z, s: 0.78 + rnd() * 0.3, c: TREE_COLS[Math.floor(rnd() * TREE_COLS.length)], r: rnd() * 6.28, street: true });
          }
          next += 27;
          side = -side;
        }
        acc += L;
      }
    }
  }
  let foliageMat = null;
  if (trees.length) {
    const trunkGeo = new THREE.CylinderGeometry(0.12, 0.19, 3.6, 7);
    const trunkMat = GD('mat.trunk', () => new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 0.92 }));
    foliageMat = GD('mat.foliage', () => new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.94,
      metalness: 0,
      flatShading: false,
      emissive: 0x5a3c10,
      emissiveIntensity: 0.3,
    }));
    const foliageGeo = new THREE.IcosahedronGeometry(1, 1);
    const BLOBS = 3;
    const col = new THREE.Color();
    const offs = [
      [0, 4.55, 0, 1.95],
      [0.92, 3.95, 0.5, 1.5],
      [-0.85, 5.1, -0.32, 1.42],
    ];
    // 타일별로 나눠 안개 너머 타일의 가로수는 통째로 숨긴다
    for (const grp of groupByTile(trees, (t) => t.x, (t) => t.z).values()) {
      const list = grp.list, n = list.length;
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, n);
      const blobs = new THREE.InstancedMesh(foliageGeo, foliageMat, n * BLOBS);
      for (let i = 0; i < n; i++) {
        const t = list[i];
        dummy.rotation.set(0, t.r, 0);
        dummy.scale.set(t.s, t.s, t.s);
        dummy.position.set(t.x, 1.8 * t.s + (t.street ? CURB_H : 0), t.z);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);
        const base = t.street ? CURB_H : 0.02;
        for (let k = 0; k < BLOBS; k++) {
          const o = offs[k];
          const ox = o[0] * t.s * Math.cos(t.r) - o[2] * t.s * Math.sin(t.r);
          const oz = o[0] * t.s * Math.sin(t.r) + o[2] * t.s * Math.cos(t.r);
          dummy.position.set(t.x + ox, base + o[1] * t.s, t.z + oz);
          dummy.rotation.set(t.r * 1.3, t.r + k * 1.1, 0.3 * k);
          dummy.scale.set(o[3] * t.s, o[3] * t.s * 0.86, o[3] * t.s);
          dummy.updateMatrix();
          blobs.setMatrixAt(i * BLOBS + k, dummy.matrix);
          col.setHex(t.c);
          col.offsetHSL(0, 0, (k - 1) * 0.035);
          blobs.setColorAt(i * BLOBS + k, col);
        }
      }
      for (const t of list) {
        if (t.street) {
          // 가로수 보호판 (철제 그레이팅) — 바닥 배치는 청크 단위 1메시
          grateBatch.add(t.x, t.z, 1.42, 1.42, CURB_H + 0.008, t.r, 0xffffff);
        }
      }
      trunks.name = 'trunks';
      blobs.name = 'blobs';
      trunks.castShadow = true;
      blobs.castShadow = true;
      blobs.instanceColor.needsUpdate = true;
      addTileObjs(grp.tile, trunks, blobs);
    }
  }
  let grateMesh = null;
  if (grateBatch.count) {
    const grateMat = GD('mat.grate', () => new THREE.MeshBasicMaterial({ map: grateTex, vertexColors: true, transparent: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    grateMesh = new THREE.Mesh(grateBatch.build(false), grateMat);
    grateMesh.name = 'grate';
    grateMesh.renderOrder = 3;
    group.add(grateMesh);
  }

  yield;
  // ── 도시 가구: 볼라드 · 전신주·전선 · 버스정류장 · 공원 벤치/쓰레기통/자전거 거치대 ──
  // ① 교차로 볼라드 (신호등 교차로 모서리)
  {
    const pts = [];
    __y = 0;
    for (const sig of nav.signals) {
      if ((__y++ & 7) === 7) yield;
      for (const a of nav.adj[sig.n]) {
        if (a.e < 0) continue;
        const e = edges[a.e];
        const out = nav.edgePolyBetween(e, a.dir === 1 ? 0 : e.len, a.dir === 1 ? Math.min(6, e.len) : Math.max(0, e.len - 6));
        let dx = out[out.length - 1][0] - out[0][0], dz = out[out.length - 1][1] - out[0][1];
        const dl = Math.hypot(dx, dz) || 1;
        dx /= dl; dz /= dl;
        const tx = -dx, tz = -dz; // 교차로로 들어오는 진행 방향
        const rx = -tz, rz = tx;
        const stopD = sig.r + 1.6;
        for (const sgn of [-1, 1]) {
          const lat = sgn * (e.w / 2 + 0.42);
          for (let k = 0; k < 3; k++) {
            const d = stopD + k * 1.7;
            const px = sig.x - tx * d + rx * lat, pz = sig.z - tz * d + rz * lat;
            pts.push([px, pz]);
            if (pts.length >= 380) break;
          }
        }
      }
    }
    if (pts.length) {
      const g1 = paint(new THREE.CylinderGeometry(0.075, 0.09, 0.82, 8), 0x3c424a, { y: 0.41 });
      const g2 = paint(new THREE.CylinderGeometry(0.086, 0.086, 0.1, 8), 0xd8d2c0, { y: 0.64 });
      const geo = mergeGeos([g1, g2]);
      const mat = GD('mat.bollard', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 }));
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      for (const grp of groupByTile(pts, (p) => p[0], (p) => p[1]).values()) {
        const list = grp.list;
        const mesh = new THREE.InstancedMesh(geo, mat, list.length);
        mesh.name = 'bollards';
        for (let i = 0; i < list.length; i++) {
          dummy.position.set(list[i][0], CURB_H, list[i][1]);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
        mesh.castShadow = false;
        addTileObjs(grp.tile, mesh);
      }
    }
  }
  // ② 전신주 + 전선 (주거·이면도로)
  {
    const poleList = [];
    const wirePts = [];
    const list = edges.filter((e) => !e.bridge && (e.cls === 'residential' || e.cls === 'unclassified' || e.cls === 'tertiary' || e.cls === 'living_street') && e.len > 26);
    __y = 0;
    for (const e of list) {
      if ((__y++ & 3) === 3) yield;
      if (poleList.length >= 210) break;
      const sw = SIDEWALK_W[e.cls] ?? 1.9;
      const off = e.w / 2 + Math.max(0.7, sw - 0.35);
      const pts = e.pts;
      let acc = 0;
      let next = 8 + rnd() * 8;
      let side = rnd() < 0.5 ? 1 : -1;
      let prev = null;
      for (let k = 0; k < pts.length - 1; k++) {
        const ax = pts[k][0], az = pts[k][1], bx = pts[k + 1][0], bz = pts[k + 1][1];
        const L = Math.hypot(bx - ax, bz - az);
        if (L < 0.5) continue;
        const dx = (bx - ax) / L, dz = (bz - az) / L;
        while (next <= acc + L) {
          const t = (next - acc) / L;
          const x = ax + dx * L * t + -dz * off * side;
          const z = az + dz * L * t + dx * off * side;
          let bad = false;
          for (const b of buildingColliders) {
            if (x < b.bbox[0] || x > b.bbox[1] || z < b.bbox[2] || z > b.bbox[3]) continue;
            if (pointInPoly(x, z, b.poly)) { bad = true; break; }
          }
          if (!bad) {
            const px = -dz * side, pz = dx * side; // 가로 방향 (전선이 걸리는 방향)
            poleList.push({ x, z, px, pz });
            if (prev) {
              // 전선 2줄 (처짐 포함)
              for (const [dy, lat] of [[8.95, 0.85], [8.45, 0.6]]) {
                const a0 = [prev.x + prev.px * lat, CURB_H + dy, prev.z + prev.pz * lat];
                const b0 = [x + px * lat, CURB_H + dy, z + pz * lat];
                const mid = [(a0[0] + b0[0]) / 2, CURB_H + dy - 0.5, (a0[2] + b0[2]) / 2];
                wirePts.push(a0[0], a0[1], a0[2], mid[0], mid[1], mid[2], mid[0], mid[1], mid[2], b0[0], b0[1], b0[2]);
              }
            }
            prev = { x, z, px, pz };
          }
          next += 26 + rnd() * 6;
          side = -side;
        }
        acc += L;
      }
    }
    if (poleList.length) {
      const parts = [
        paint(new THREE.CylinderGeometry(0.105, 0.165, 9.4, 7), 0x9c978d, { y: 4.7 }),
        paint(new THREE.BoxGeometry(2.0, 0.085, 0.085), 0x565a62, { y: 8.9 }),
        paint(new THREE.BoxGeometry(1.5, 0.075, 0.075), 0x565a62, { y: 8.42 }),
        paint(new THREE.BoxGeometry(0.3, 0.42, 0.26), 0x6c7078, { y: 6.7, x: 0.19 }),
      ];
      const geo = mergeGeos(parts);
      const mat = GD('mat.utilityPole', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.05 }));
      dummy.scale.set(1, 1, 1);
      for (const grp of groupByTile(poleList, (p) => p.x, (p) => p.z).values()) {
        const list = grp.list;
        const mesh = new THREE.InstancedMesh(geo, mat, list.length);
        mesh.name = 'utilityPoles';
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          dummy.position.set(p.x, CURB_H, p.z);
          dummy.rotation.set(0, Math.atan2(p.px, p.pz), 0);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
        addTileObjs(grp.tile, mesh);
      }
    }
    if (wirePts.length) {
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(wirePts), 3));
      const wm = GD('mat.wire', () => new THREE.LineBasicMaterial({ color: 0x1b1d22, transparent: true, opacity: 0.62, fog: true }));
      const wires = new THREE.LineSegments(wg, wm);
      wires.name = 'wires';
      wires.frustumCulled = false;
      wires.renderOrder = 3;
      group.add(wires);
    }
  }
  // ③ 버스 정류장 쉘터
  {
    const shelterBatch = new GeoBatch();
    const steel = new THREE.Color(0x2c313a), roofC = new THREE.Color(0x39404c), benchC = new THREE.Color(0x6b563e);
    let nShelter = 0;
    const list = edges.filter((e) => !e.bridge && e.cls === 'secondary' && e.len > 90).sort((a, b) => b.len - a.len);
    __y = 0;
    for (const e of list) {
      if ((__y++ & 1) === 1) yield;
      if (nShelter >= 14) break;
      const pts = e.pts;
      let acc = 0;
      let next = 30 + rnd() * 20;
      let side = rnd() < 0.5 ? 1 : -1;
      for (let k = 0; k < pts.length - 1 && nShelter < 14; k++) {
        const ax = pts[k][0], az = pts[k][1], bx = pts[k + 1][0], bz = pts[k + 1][1];
        const L = Math.hypot(bx - ax, bz - az);
        if (L < 0.5) continue;
        const dx = (bx - ax) / L, dz = (bz - az) / L;
        while (next <= acc + L && nShelter < 14) {
          const t = (next - acc) / L;
          const cx = ax + dx * L * t, cz = az + dz * L * t;
          const outx = -dz * side, outz = dx * side; // 도로 쪽
          const sw = SIDEWALK_W[e.cls] ?? 3.0;
          const off = e.w / 2 + sw - 0.95;
          const sx = cx + outx * off, sz = cz + outz * off;
          // 로컬 축: lx = 진행 방향(dx,dz), lz = 도로 쪽(outx,outz)
          const P = (a, b, y) => [sx + dx * a + outx * b, y, sz + dz * a + outz * b];
          const quad = (p0, p1, p2, p3, c) => {
            const nx2 = outx, nz2 = outz;
            const ux = p1[0] - p0[0], uz = p1[2] - p0[2], wx = p3[0] - p0[0], wz = p3[2] - p0[2];
            // 근사 법선: 위쪽이면 up
            const cr = [uz * (p2[1] - p0[1]) - (p1[1] - p0[1]) * wz, wz * ux - ux * uz + 0, ux * (p2[1] - p0[1]) - (p1[1] - p0[1]) * ux];
            let n = [0, 1, 0];
            if (Math.abs(p2[1] - p0[1]) > 0.05) n = [nx2, 0, nz2];
            shelterBatch.quad(p0, p1, p2, p3, n, n, n, n, [0, 0], [1, 0], [1, 1], [0, 1], c);
          };
          const y0 = CURB_H;
          // 기둥 4개
          for (const a of [-1.9, 1.9]) for (const b of [0.5, -0.55]) {
            const p = P(a, b, y0), q = P(a + 0.08, b, y0), p2 = P(a + 0.08, b + 0.08, y0 + 2.45), q2 = P(a, b + 0.08, y0 + 2.45);
            shelterBatch.quad(p, q, p2, q2, [dx, 0, dz], [dx, 0, dz], [dx, 0, dz], [dx, 0, dz], [0, 0], [1, 0], [1, 1], [0, 1], steel);
          }
          // 지붕 (양면)
          quad(P(-2.1, 0.75, y0 + 2.46), P(2.1, 0.75, y0 + 2.46), P(2.1, -0.7, y0 + 2.62), P(-2.1, -0.7, y0 + 2.62), roofC);
          // 벤치
          quad(P(-1.5, -0.45, y0 + 0.44), P(1.5, -0.45, y0 + 0.44), P(1.5, -0.02, y0 + 0.44), P(-1.5, -0.02, y0 + 0.44), benchC);
          // 뒷유리 (반투명 대신 짙은 유리 느낌 박스)
          for (const a of [-1.9, 1.9]) {
            shelterBatch.quad(P(a - 0.04, 0.55, y0 + 0.1), P(a + 0.04, 0.55, y0 + 0.1), P(a + 0.04, 0.55, y0 + 2.3), P(a - 0.04, 0.55, y0 + 2.3), [dx, 0, dz], [dx, 0, dz], [dx, 0, dz], [dx, 0, dz], [0, 0], [1, 0], [1, 1], [0, 1], steel);
          }
          // 광고 라이트박스 (왼쪽 끝 벽면) — 양쪽 면
          const cell = busAdAtlas.cells[nShelter % busAdAtlas.cells.length];
          const bx = sx + dx * -1.45, bz = sz + dz * -1.45;
          const adC = { x: bx + outx * 0.58, y: y0 + 1.42, z: bz + outz * 0.58 };
          const adW = 1.15, adH = 1.6;
          busAdBatch.addWall({ x: adC.x + outx * 0.05, y: adC.y, z: adC.z + outz * 0.05 }, { x: outx, z: outz }, adW, adH, cell, 0xffffff);
          busAdBatch.addWall({ x: adC.x - outx * 0.05, y: adC.y, z: adC.z - outz * 0.05 }, { x: -outx, z: -outz }, adW, adH, cell, 0xffffff);
          shelterBatch.quad(P(-2.1, 0.62, y0), P(-0.8, 0.62, y0), P(-0.8, 0.62, y0 + 2.28), P(-2.1, 0.62, y0 + 2.28), [outx, 0, outz], [outx, 0, outz], [outx, 0, outz], [outx, 0, outz], [0, 0], [1, 0], [1, 1], [0, 1], steel);
          nShelter++;
          next += 320;
          side = -side;
        }
        acc += L;
      }
    }
    if (!shelterBatch.empty) {
      const mat = GD('mat.shelter', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.25, side: THREE.DoubleSide }));
      const m = new THREE.Mesh(shelterBatch.build(), mat);
      m.name = 'shelter';
      m.castShadow = true;
      m.renderOrder = 1;
      group.add(m);
    }
    if (busAdBatch.pos.length) {
      const m = new THREE.Mesh(busAdBatch.build(), busAdMat);
      m.name = 'busAd';
      m.renderOrder = 5;
      group.add(m);
    }
  }
  // ④ 공원 벤치 · 쓰레기통 · 자전거 거치대 + 도로변 쓰레기통
  {
    const benchPos = [], binPos = [], rackPos = [];
    for (const b of lotBenches) benchPos.push([b.x, b.z, b.r]);
    for (const g of map.green) {
      if (g.kind !== 'park') continue;
      const poly = g.poly;
      const area = polyArea(poly);
      if (area < 400) continue;
      let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
      for (const p of poly) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
      const nb = Math.min(5, Math.floor(area / 900));
      for (let k = 0; k < nb + 2; k++) {
        const x = minX + rnd() * (maxX - minX), z = minZ + rnd() * (maxZ - minZ);
        if (!pointInPoly(x, z, poly) || map.water.some((w) => pointInPoly(x, z, w.poly))) continue;
        if (k < nb) benchPos.push([x, z, rnd() * Math.PI]);
        else binPos.push([x, z]);
      }
      if (area > 1400 && rackPos.length < 24) {
        for (let k = 0; k < 2; k++) {
          const x = minX + rnd() * (maxX - minX), z = minZ + rnd() * (maxZ - minZ);
          if (pointInPoly(x, z, poly)) rackPos.push([x, z, rnd() * Math.PI]);
        }
      }
    }
    // 도로변 쓰레기통 (주요 도로 인도)
    {
      const list = edges.filter((e) => !e.bridge && MAJOR_CLS[e.cls] && e.len > 50);
      __y = 0;
      for (const e of list) {
        if ((__y++ & 3) === 3) yield;
        if (binPos.length >= 70) break;
        const sw = SIDEWALK_W[e.cls] ?? 2.6;
        const off = e.w / 2 + sw - 0.42;
        const pts = e.pts;
        let acc = 0, next = 18 + rnd() * 20;
        let side = rnd() < 0.5 ? 1 : -1;
        for (let k = 0; k < pts.length - 1 && binPos.length < 70; k++) {
          const ax = pts[k][0], az = pts[k][1], bx = pts[k + 1][0], bz = pts[k + 1][1];
          const L = Math.hypot(bx - ax, bz - az);
          if (L < 0.5) continue;
          const dx = (bx - ax) / L, dz = (bz - az) / L;
          while (next <= acc + L && binPos.length < 70) {
            const t = (next - acc) / L;
            binPos.push([ax + dx * L * t - dz * off * side, az + dz * L * t + dx * off * side, true]);
            next += 150 + rnd() * 60;
            side = -side;
          }
          acc += L;
        }
      }
    }
    const wood = 0x8a6238, woodD = 0x5f4427;
    if (benchPos.length) {
      const geo = mergeGeos([
        paint(new THREE.BoxGeometry(1.5, 0.07, 0.42), wood, { y: 0.44 }),
        paint(new THREE.BoxGeometry(1.5, 0.3, 0.06), wood, { y: 0.74, z: -0.2, rx: -0.12 }),
        paint(new THREE.BoxGeometry(0.07, 0.44, 0.4), 0x2c3038, { x: -0.62, y: 0.22 }),
        paint(new THREE.BoxGeometry(0.07, 0.44, 0.4), 0x2c3038, { x: 0.62, y: 0.22 }),
      ]);
      const mat = GD('mat.bench', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
      dummy.scale.set(1, 1, 1);
      for (const grp of groupByTile(benchPos, (p) => p[0], (p) => p[1]).values()) {
        const list = grp.list;
        const mesh = new THREE.InstancedMesh(geo, mat, list.length);
        mesh.name = 'benches';
        for (let i = 0; i < list.length; i++) {
          dummy.position.set(list[i][0], 0.025, list[i][1]);
          dummy.rotation.set(0, list[i][2], 0);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
        mesh.castShadow = true;
        addTileObjs(grp.tile, mesh);
      }
    }
    if (binPos.length) {
      const geo = mergeGeos([
        paint(new THREE.CylinderGeometry(0.25, 0.22, 0.78, 9), 0x3c5a48, { y: 0.39 }),
        paint(new THREE.CylinderGeometry(0.27, 0.27, 0.06, 9), 0x26332c, { y: 0.8 }),
      ]);
      const mat = GD('mat.bin', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 }));
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      for (const grp of groupByTile(binPos, (p) => p[0], (p) => p[1]).values()) {
        const list = grp.list;
        const mesh = new THREE.InstancedMesh(geo, mat, list.length);
        mesh.name = 'bins';
        for (let i = 0; i < list.length; i++) {
          dummy.position.set(list[i][0], list[i][2] ? CURB_H : 0.025, list[i][1]);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
        addTileObjs(grp.tile, mesh);
      }
    }
    if (rackPos.length) {
      const parts = [];
      for (let k = 0; k < 3; k++) {
        const x = (k - 1) * 0.62;
        parts.push(paint(new THREE.BoxGeometry(0.055, 0.78, 0.055), 0x9aa1aa, { x, y: 0.39 }));
        parts.push(paint(new THREE.BoxGeometry(0.055, 0.06, 0.5), 0x9aa1aa, { x, y: 0.76 }));
        parts.push(paint(new THREE.BoxGeometry(0.055, 0.5, 0.055), 0x9aa1aa, { x, y: 0.26, z: 0.25 }));
      }
      const geo = mergeGeos(parts);
      const mat = GD('mat.rack', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.65 }));
      dummy.scale.set(1, 1, 1);
      for (const grp of groupByTile(rackPos, (p) => p[0], (p) => p[1]).values()) {
        const list = grp.list;
        const mesh = new THREE.InstancedMesh(geo, mat, list.length);
        mesh.name = 'racks';
        for (let i = 0; i < list.length; i++) {
          dummy.position.set(list[i][0], 0.025, list[i][1]);
          dummy.rotation.set(0, list[i][2], 0);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
        addTileObjs(grp.tile, mesh);
      }
    }
  }

  // ── 보행자 (도로변 인도) ────────────────────────────────────────
  const PED_N = 72;
  const pedEdges = edges.filter((e) => e.len > 25 && (MAJOR_CLS[e.cls] || e.cls === 'residential'));
  const peds = (() => {
    const r = mulberry32(31337);
    const clothes = [0x1b1f2b, 0x2c3446, 0x8a6a4a, 0xa83232, 0xd8d4cc, 0x3c5a3a, 0xd96a9a, 0x222222, 0x4a6fa8, 0xb08a5a];
    const skins = [0xf0c8a0, 0xe2b48c, 0xd8a47a, 0xf5d2b0];
    const list = [];
    for (let i = 0; i < PED_N && pedEdges.length; i++) {
      const e = pedEdges[Math.floor(r() * pedEdges.length)];
      list.push({
        e: e.i,
        s: r() * e.len,
        dir: r() < 0.5 ? -1 : 1,
        side: r() < 0.5 ? 1 : -1,
        sp: 1.0 + r() * 0.65,
        col: clothes[Math.floor(r() * clothes.length)],
        skin: skins[Math.floor(r() * skins.length)],
        sc: 0.88 + r() * 0.2,
      });
    }
    const torsoMat = GD('mat.torso', () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }));
    const headMat = GD('mat.head', () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }));
    const legMat = GD('mat.leg', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
    const torso = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.19, 0.5, 3, 7), torsoMat, Math.max(1, list.length));
    const head = new THREE.InstancedMesh(new THREE.SphereGeometry(0.125, 8, 6), headMat, Math.max(1, list.length));
    const legs = new THREE.InstancedMesh(
      mergeGeos([
        paint(new THREE.CylinderGeometry(1, 1, 1, 6), 0x1c1f28, { x: -0.085, y: 0.37, sx: 0.075, sy: 0.72, sz: 0.075 }),
        paint(new THREE.CylinderGeometry(1, 1, 1, 6), 0x1c1f28, { x: 0.085, y: 0.37, sx: 0.075, sy: 0.72, sz: 0.075 }),
      ]),
      legMat,
      Math.max(1, list.length)
    );
    const c = new THREE.Color();
    list.forEach((p, i) => {
      c.setHex(p.col);
      torso.setColorAt(i, c);
      c.setHex(p.skin);
      head.setColorAt(i, c);
    });
    torso.name = 'pedTorso';
    head.name = 'pedHead';
    legs.name = 'pedLegs';
    if (torso.instanceColor) torso.instanceColor.needsUpdate = true;
    if (head.instanceColor) head.instanceColor.needsUpdate = true;
    group.add(torso, head, legs);
    return { list, torso, head, legs };
  })();
  const _pp = { x: 0, z: 0, dx: 0, dz: 0 };
  function pedPos(p, out) {
    const e = edges[p.e];
    const smp = nav.sampleEdge(p.e, p.s, 1);
    // 상점 입면 앞 인도를 걷도록 오프셋 조정
    const sw = SIDEWALK_W[e.cls] ?? 1.9;
    const off = Math.min(e.w / 2 + 1.25, e.w / 2 + sw - 0.35) * p.side;
    out.x = smp.x + -smp.dz * off;
    out.z = smp.z + smp.dx * off;
    out.dx = smp.dx * p.dir;
    out.dz = smp.dz * p.dir;
  }

  yield;
  // ── 비 (LineSegments 셰이더) — 코어 월드 전용 ─────────────────
  let rainMat = null, rain = null;
  if (!IS_CHUNK) {
  rainMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCam: { value: new THREE.Vector3() },
      uOpacity: { value: 0.4 },
      uColor: { value: new THREE.Color(0xa9c4ff) },
      uWind: { value: 1.4 },
    },
    vertexShader: `
      uniform float uTime; uniform vec3 uCam; uniform float uWind;
      attribute float aEnd; attribute float aSpd;
      varying float vA;
      void main() {
        vec3 p = position;
        float fall = mod(p.y - uTime * 27.0 * aSpd, 24.0);
        p.y = fall - 2.0;
        p.x += uWind * (24.0 - fall) * 0.02 + uWind * 0.25;
        vec3 wp = vec3(uCam.x + p.x, uCam.y + p.y, uCam.z + p.z);
        if (aEnd > 0.5) { wp.y += 0.95 * aSpd; wp.x -= uWind * 0.028; }
        vA = 0.35 + 0.6 * aSpd;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uOpacity; varying float vA;
      void main() { gl_FragColor = vec4(uColor, uOpacity * vA); }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  rain = (() => {
    const N = 900;
    const pos = new Float32Array(N * 2 * 3);
    const end = new Float32Array(N * 2);
    const spd = new Float32Array(N * 2);
    const r = mulberry32(8888);
    for (let i = 0; i < N; i++) {
      const x = (r() - 0.5) * 46;
      const y = r() * 24;
      const z = (r() - 0.5) * 46;
      const s = 0.75 + r() * 0.6;
      for (let k = 0; k < 2; k++) {
        const o = (i * 2 + k) * 3;
        pos[o] = x;
        pos[o + 1] = y;
        pos[o + 2] = z;
        end[i * 2 + k] = k;
        spd[i * 2 + k] = s;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    g.setAttribute('aSpd', new THREE.BufferAttribute(spd, 1));
    const lines = new THREE.LineSegments(g, rainMat);
    lines.name = 'rain';
    lines.frustumCulled = false;
    lines.renderOrder = 4;
    group.add(lines);
    return lines;
  })();
  } // !IS_CHUNK 비 끝

  // ── 목적지 마커: 은은한 바닥 펄스 링 + 간판 위에 떠 있는 핀 ──────
  function makeBeacon(color) {
    const g = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({
      map: ringTex,
      color,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      fog: false,
    });
    const ring = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 4.2), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = CURB_H + 0.03;
    ring.renderOrder = 4;
    const glowMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      color,
      transparent: true,
      opacity: 0.18,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    const glowM = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 4.6), glowMat);
    glowM.rotation.x = -Math.PI / 2;
    glowM.position.y = CURB_H + 0.025;
    glowM.renderOrder = 4;
    const pinMat = new THREE.SpriteMaterial({
      map: pinTex,
      color,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
      fog: false,
    });
    const pin = new THREE.Sprite(pinMat);
    pin.scale.set(1.12, 1.68, 1);
    pin.renderOrder = 6;
    g.add(ring, glowM, pin);
    g.visible = false;
    g.userData = { ring, ringMat, glowM, glowMat, pin, pinMat, baseY: 6.4 };
    group.add(g);
    return g;
  }
  const pickupBeacon = makeBeacon(0xffb324);
  const dropBeacon = makeBeacon(0x2ee68a);

  // ── 건물 충돌 (원 vs 건물 폴리곤) ──────────────────────────────
  const CELL = 28;
  const grid = new Map();
  __y2 = 0;
  for (let bi = 0; bi < colliders.length; bi++) {
    if ((++__y2 & 63) === 0) yield;
    const b = colliders[bi];
    const gx0 = Math.floor((b.bbox[0] - rect[0]) / CELL), gx1 = Math.floor((b.bbox[1] - rect[0]) / CELL);
    const gz0 = Math.floor((b.bbox[2] - rect[2]) / CELL), gz1 = Math.floor((b.bbox[3] - rect[2]) / CELL);
    for (let gz = gz0; gz <= gz1; gz++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        const k = gx + ',' + gz;
        let l = grid.get(k);
        if (!l) grid.set(k, (l = []));
        l.push(bi);
      }
    }
  }
  function circlePoly(cx, cz, R, b) {
    let bestD = 1e18, bpx = 0, bpz = 0, bEdge = null;
    const poly = b.poly;
    for (const ed of b.edges) {
      const dx = ed.q[0] - ed.p[0], dz = ed.q[1] - ed.p[1];
      const L2 = dx * dx + dz * dz || 1;
      let t = ((cx - ed.p[0]) * dx + (cz - ed.p[1]) * dz) / L2;
      t = clamp(t, 0, 1);
      const px = ed.p[0] + dx * t, pz = ed.p[1] + dz * t;
      const d = Math.hypot(cx - px, cz - pz);
      if (d < bestD) {
        bestD = d; bpx = px; bpz = pz; bEdge = ed;
      }
    }
    if (!bEdge) return null;
    const inside = pointInPoly(cx, cz, poly);
    if (!inside && bestD >= R) return null;
    if (inside || bestD < 1e-4) return { x: bpx + bEdge.nx * R, z: bpz + bEdge.nz * R };
    const k = (R - bestD) / bestD;
    return { x: cx + (cx - bpx) * k, z: cz + (cz - bpz) * k };
  }
  function collideCircle(x, z, R) {
    let cx = x, cz = z;
    let hit = false;
    const seen = new Set();
    for (let iter = 0; iter < 2; iter++) {
      const gx = Math.floor((cx - rect[0]) / CELL), gz = Math.floor((cz - rect[2]) / CELL);
      seen.clear();
      let moved = false;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const list = grid.get(gx + dx + ',' + (gz + dz));
          if (!list) continue;
          for (const bi of list) {
            if (seen.has(bi)) continue;
            seen.add(bi);
            const b = colliders[bi];
            if (cx < b.bbox[0] - R || cx > b.bbox[1] + R || cz < b.bbox[2] - R || cz > b.bbox[3] + R) continue;
            const res = circlePoly(cx, cz, R, b);
            if (res) {
              cx = res.x;
              cz = res.z;
              hit = true;
              moved = true;
            }
          }
        }
      }
      if (!moved) break;
    }
    return hit ? { x: cx, z: cz } : null;
  }

  // ── 프리셋 적용 ────────────────────────────────────────────────
  let cur = PRESETS.rain;
  let curCutoff = 700; // 안개에 완전히 묻히는 거리 — 이보다 먼 타일은 그리지 않는다
  let visInit = false, lastVisX = 1e9, lastVisZ = 1e9;
  const sunDirN = new THREE.Vector3(-0.35, 0.8, 0.45).normalize();
  const WATER_COL = { rain: 0x12233f, day: 0x1f5f96, dusk: 0x6a4460, night: 0x0b1728 };

  function applyPreset(id) {
    const p = PRESETS[id] || PRESETS.rain;
    cur = p;
    // FogExp2: 가시도 exp(-(d*density)^2) → 2% 미만이 되는 거리 ≈ 1.98 / density
    curCutoff = Math.min(2300, Math.max(380, 1.98 / Math.max(0.0004, p.fogDensity))) * 1.02;
    visInit = false;
    if (!_pmrem) {
      _pmrem = new THREE.PMREMGenerator(renderer);
      _pmrem.compileEquirectangularShader();
    }
    if (!_ENV_CACHE[p.id]) {
      const eq = makeEnvEquirect(p);
      _ENV_CACHE[p.id] = _pmrem.fromEquirectangular(eq).texture;
      eq.dispose();
    }
    scene.environment = _ENV_CACHE[p.id];
    if ('environmentIntensity' in scene) scene.environmentIntensity = p.envInt;
    scene.fog.color.setHex(p.fog);
    scene.fog.density = p.fogDensity;
    renderer.toneMappingExposure = p.exposure;

    if (skyMat) {
    skyMat.uniforms.top.value.setHex(p.skyTop);
    skyMat.uniforms.mid.value.setHex(p.skyMid);
    skyMat.uniforms.bot.value.setHex(p.skyBot);
    skyMat.uniforms.glow.value.setHex(p.skyGlow);
    skyMat.uniforms.glowAmt.value = p.horizonGlow;
    skyMat.uniforms.cloudLit.value.setHex(p.cloudLit ?? 0xffffff);
    skyMat.uniforms.cloudShade.value.setHex(p.cloudShade ?? 0x888888);
    skyMat.uniforms.cloudAmt.value = p.cloudAmt ?? 0.6;
    skyMat.uniforms.cloudCover.value = p.cloudCover ?? 0.45;
    skyMat.uniforms.sunAmt.value = p.sunAmt ?? 0.4;
    stars.material.opacity = p.stars;
    stars.visible = p.stars > 0.01;
    sunDirN.set(p.sunDir[0], p.sunDir[1], p.sunDir[2]).normalize();
    skyMat.uniforms.sunDir.value.copy(sunDirN);
    disc.position.copy(sunDirN).multiplyScalar(820);
    discMat.color.setHex(p.discColor);
    discMat.opacity = p.discOpacity;
    disc.scale.set(p.discSize, p.discSize, 1);
    disc.visible = p.discOpacity > 0.02;

    hemi.color.setHex(p.hemiSky);
    hemi.groundColor.setHex(p.hemiGround);
    hemi.intensity = p.hemiInt;
    sun.color.setHex(p.sunColor);
    sun.intensity = p.sunInt;
    sun.castShadow = p.shadows;
    } // core sky/light

    if (groundMat) groundMat.color.setHex(p.groundColor ?? p.sidewalkColor);
    sidewalkMat.color.setHex(p.sidewalkColor);
    curbMat.color.setHex(p.sidewalkColor);
    if (hillMat) hillMat.color.setHex(p.hillColor ?? p.fog);
    roadMat.color.setHex(p.roadColor);
    roadMat.roughness = clamp(p.roadRough / 0.72, 0.02, 1);
    roadMat.metalness = p.roadMetal;
    roadMat.envMapIntensity = p.envInt * 1.4;
    waterMat.color.setHex(WATER_COL[p.id] ?? 0x12233f);
    waterMat.roughness = p.id === 'day' ? 0.2 : 0.06;
    waterMat.metalness = p.id === 'day' ? 0.18 : 0.6;
    waterMat.envMapIntensity = p.envInt * (p.id === 'day' ? 0.8 : 1.7);
    if (greenMat) greenMat.emissiveIntensity = 0;
    markWhiteMat.color.setHex(p.markColor);
    markYellowMat.color.setHex(p.markYellow);
    roadDetailMat.color.setHex(p.markColor);
    signMat.color.setScalar(p.signGlow);
    storeMat.color.setScalar(p.storeGlow);
    bladeMat.color.setScalar(p.bladeGlow);
    busAdMat.color.setScalar(clamp(p.signGlow * 0.9 + p.windowGlow * 0.25, 0, 1.8));
    for (const m of facadeMats) m.emissiveIntensity = p.windowGlow;
    groundFacadeMat.emissiveIntensity = p.windowGlow * 0.95;
    landmarkMat.emissiveIntensity = p.windowGlow * 0.95;
    for (let i = 0; i < facadeMats.length; i++) {
      const st = facadeStyles[i];
      facadeMats[i].envMapIntensity = (st && st.glassy ? 1.45 : 0.65) * (0.55 + p.envInt * 0.45);
    }
    groundFacadeMat.envMapIntensity = 0.95 * (0.55 + p.envInt * 0.45);
    landmarkMat.envMapIntensity = 1.3 * (0.55 + p.envInt * 0.45);
    dongMat.color.setScalar(clamp(0.82 + p.windowGlow * 0.12, 0, 1.1));
    lotteSignMat.color.setScalar(clamp(0.8 + p.signGlow * 0.22, 0, 1.25));
    if (foliageMat) foliageMat.emissiveIntensity = p.treeGlow;
    if (lampGlowMat) lampGlowMat.color.setScalar(p.lampGlow);
    if (lampHeadMat) lampHeadMat.color.setScalar(0.18 + p.lampGlow * 0.72);
    poolMat.opacity = p.pool;
    streakMat.opacity = clamp(p.wet * 0.62, 0, 0.68);
    streakMesh.visible = p.wet > 0.02;
    poolMesh.visible = p.pool > 0.02;
    if (shopPoolMat) {
      shopPoolMat.opacity = p.shopPool ?? 0;
      shopPoolMesh.visible = shopPoolMat.opacity > 0.01;
    }
    if (rain) {
      rain.visible = p.rain > 0.01;
      rainMat.uniforms.uOpacity.value = 0.42 * p.rain;
    }
    if (lmExtra) lmExtra.applyPreset(p);
    return p;
  }

  function setTarget(kind, poi) {
    pickupBeacon.visible = false;
    dropBeacon.visible = false;
    if (!kind || !poi) return;
    const b = kind === 'pickup' ? pickupBeacon : dropBeacon;
    b.position.set(poi.x, 0, poi.z);
    // 픽업 핀은 가게 간판 위에, 배달 핀은 건물 위에 뜬다
    b.userData.baseY = kind === 'pickup' ? (shopHeights.get(poi.id) ?? 5.4) + 1.3 : 5.6;
    b.visible = true;
  }

  function update(dt, t, camera, focus) {
    // 안개 너머 타일 숨김 — 카메라가 8m 이상 움직였거나 프리셋이 바뀔 때만 재평가
    if (tileMap.size) {
      const cp = camera.position;
      if (!visInit || Math.abs(cp.x - lastVisX) > 8 || Math.abs(cp.z - lastVisZ) > 8) {
        visInit = true;
        lastVisX = cp.x;
        lastVisZ = cp.z;
        const c2 = curCutoff * curCutoff;
        for (const tl of tileMap.values()) {
          const r = tl.rect;
          const dx = cp.x < r[0] ? r[0] - cp.x : cp.x > r[1] ? cp.x - r[1] : 0;
          const dz = cp.z < r[2] ? r[2] - cp.z : cp.z > r[3] ? cp.z - r[3] : 0;
          const on = dx * dx + dz * dz <= c2;
          if (on !== tl.on) {
            tl.on = on;
            for (const o of tl.objs) o.visible = on;
          }
        }
      }
    }
    if (skyGroup) {
      skyGroup.position.copy(camera.position);
      skyMat.uniforms.cloudOff.value = t * 0.014;
      rainMat.uniforms.uTime.value = t;
      rainMat.uniforms.uCam.value.copy(camera.position);
      waterTex.offset.x = (t * 0.012) % 1;
      waterTex.offset.y = (t * 0.004) % 1;
      const f = focus || camera.position;
      sun.target.position.set(f.x, 0, f.z);
      sun.position.set(f.x + sunDirN.x * 130, sunDirN.y * 130, f.z + sunDirN.z * 130);
      sun.target.updateMatrixWorld();
    }
    // 보행자
    const { list, torso, head, legs } = peds;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const e = edges[p.e];
      p.s += p.sp * p.dir * dt;
      if (p.s > e.len) { p.s = e.len; p.dir = -1; }
      else if (p.s < 0) { p.s = 0; p.dir = 1; }
      pedPos(p, _pp);
      const sc = p.sc;
      const ry = Math.atan2(_pp.dx, _pp.dz);
      dummy.rotation.set(0, ry, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.position.set(_pp.x, CURB_H + 1.08 * sc, _pp.z);
      dummy.updateMatrix();
      torso.setMatrixAt(i, dummy.matrix);
      dummy.position.set(_pp.x, CURB_H + 1.68 * sc, _pp.z);
      dummy.updateMatrix();
      head.setMatrixAt(i, dummy.matrix);
      dummy.position.set(_pp.x, CURB_H, _pp.z);
      dummy.updateMatrix();
      legs.setMatrixAt(i, dummy.matrix);
    }
    torso.instanceMatrix.needsUpdate = true;
    head.instanceMatrix.needsUpdate = true;
    legs.instanceMatrix.needsUpdate = true;
    // 목적지 마커 애니메이션: 펄스 링 + 둥실거리는 핀 (가까우면 핀은 옅어짐)
    for (const b of [pickupBeacon, dropBeacon]) {
      if (!b.visible) continue;
      const u = b.userData;
      const dx = camera.position.x - b.position.x, dz = camera.position.z - b.position.z;
      const dist = Math.hypot(dx, dz);
      const near = clamp((dist - 4) / 12, 0, 1);
      const pulse = 0.5 + 0.5 * Math.sin(t * 2.8);
      const s = 0.92 + pulse * 0.16;
      u.ring.scale.set(s, s, 1);
      u.ringMat.opacity = (0.42 + pulse * 0.34) * (0.55 + 0.45 * clamp(dist / 16, 0, 1));
      u.glowMat.opacity = (0.1 + pulse * 0.08) * (0.5 + 0.5 * clamp(dist / 20, 0, 1));
      u.pin.position.y = u.baseY + 0.86 + Math.sin(t * 2.2) * 0.16;
      u.pinMat.opacity = 0.22 + 0.72 * near;
    }
  }

  const shops = map.shops.map((p) => ({ ...p }));
  const drops = map.drops.map((p) => ({ id: p.id, name: p.name, kind: p.kind, x: p.x, z: p.z, px: p.px, pz: p.pz }));

  return {
    group,
    shops,
    drops,
    rect,
    start: map.meta.start,
    mapMeta: map.meta,
    attribution: map.meta.attribution,
    landmarkTriangles: lmExtra ? lmExtra.triangles : 0,
    landmarkCheck: () => (lmExtra ? lmExtra.check(roadClear) : null),
    collideCircle,
    applyPreset,
    setTarget,
    update,
    get preset() {
      return cur;
    },
    get cutoff() {
      return curCutoff;
    },
    get tileStats() {
      let total = 0, shown = 0;
      for (const tl of tileMap.values()) { total++; if (tl.on) shown++; }
      return { total, shown };
    },
    glowTex,
  };
}

// 동기 래퍼 — 코어 월드처럼 한 번에 끝내야 하는 곳에서 사용
export function buildWorld(scene, renderer, map, nav, opts = {}) {
  const it = buildWorldGen(scene, renderer, map, nav, opts);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}

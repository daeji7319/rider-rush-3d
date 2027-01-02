// 진주 혁신도시 주요 랜드마크 맞춤 3D 디테일 (실사 외관 조사 기반 절차적 지오메트리)
// — 진주종합경기장(주경기장·보조경기장·인라인롤러경기장·광장·주차장)
// — LH 한국토지주택공사 본관(다이아그리드 타워+저층부+현판 광장)과 나래동·공감동·늘벗동
// — 한국남동발전(KOEN), 한국산업기술시험원(KTL), 중소벤처기업진흥공단, 한국승강기안전공단,
//   국토안전관리원 인재교육관, 국방기술품질원, 충무공동 행정복지센터, 경남진주혁신도시 복합혁신센터
// — 진양고등학교(본관·별관 디테일, 운동장·스탠드·옥상 태양광)
// — 롯데몰 진주점 루프 디테일 보완
// — 진주화평교회(충무공동 소호로 80): 장밋빛 화강암 타워·청록 커튼월·브라운 루버·회색 슬릿창 패널·십자가
// 모든 수치는 실제 외관 기사·공식자료·OSM 실측 폴리곤을 근거로 한다. (사진 복사 없음)
import THREE from './three.js';
import { mulberry32 } from './util.js';
import {
  addWallQuad, addPrism, addFlatRect, addCorniceRing, pointInPoly,
} from './buildings.js';
import {
  makeLmFacadeAtlas, makeBrandAtlas, makePitchTex, makeTurfTex, makePlazaTex, makeSeatTex, makeParkingTex,
} from './landmark-art.js';

// OSM building id → 랜드마크 종류
export const LM_KIND_BY_ID = {
  890736013: 'lh',       // 한국토지주택공사 본관 (타워는 별도 생성, 본체는 저층부)
  890736014: 'lhpodium', // 한국토지주택공사 나래동
  1112618187: 'lhpodium', // 한국토지주택공사 공감동 (토지주택박물관)
  1112618186: 'lhpodium', // 한국토지주택공사 늘벗동
  1082213780: 'koen',    // 한국남동발전 (본체는 저층부, 17층 타워 별도 생성)
  890736036: 'ktl',      // 한국산업기술시험원
  890736056: 'jung',     // 중소벤처기업진흥공단 본부
  471415582: 'elev',     // 한국승강기안전공단
  1091285565: 'kalis',   // 국토안전관리원 인재교육관
  890736058: 'dtq',      // 국방기술품질원
  950087195: 'comm',     // 충무공동 행정복지센터
  1177565288: 'complex', // 경남진주혁신도시 복합혁신센터
  951226632: 'jinyang',  // 진양고등학교 본관
  951226633: 'jinyang2', // 진양고등학교 별관(급식실·체육관)
  991629865: 'church',   // 진주화평교회 (소호로 80 · 충무공동 · OSM way 991629865)
};
// 본체 높이 재정의(실제 층수 기준). 지정 없으면 OSM 높이 유지.
export const LM_HEIGHT = {
  lh: 15.5, koen: 16.8, ktl: 27.0, jung: 30.0, elev: 22.5,
  kalis: 16.5, dtq: 21.5, comm: 13.5, church: 21.0,
};
export function landmarkKindOf(b) {
  return LM_KIND_BY_ID[b.id] || null;
}

const UPV = [0, 1, 0];
const WHITE = new THREE.Color(0xffffff);
const C = (v) => (v instanceof THREE.Color ? v : new THREE.Color(v));

class Batch {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.col = []; }
  tri(p1, p2, p3, n1, n2, n3, u1, u2, u3, c) {
    this.pos.push(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2]);
    this.nor.push(n1[0], n1[1], n1[2], n2[0], n2[1], n2[2], n3[0], n3[1], n3[2]);
    this.uv.push(u1[0], u1[1], u2[0], u2[1], u3[0], u3[1]);
    this.col.push(c.r, c.g, c.b, c.r, c.g, c.b, c.r, c.g, c.b);
  }
  quad(p00, p10, p11, p01, n00, n10, n11, n01, u00, u10, u11, u01, c) {
    this.tri(p00, p10, p11, n00, n10, n11, u00, u10, u11, c);
    this.tri(p00, p11, p01, n00, n11, n01, u00, u11, u01, c);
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
  get empty() { return this.pos.length === 0; }
}

function autoN(pts) {
  const a = pts[0], b = pts[1], d = pts[3];
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}
// 4점 쿼드 (p00,p10,p11,p01). n 미지정 시 자동 법선.
function q4(batch, pts, col, n = null, uvs = null) {
  const nn = n || autoN(pts);
  const c = C(col);
  const u = uvs || [[0, 0], [1, 0], [1, 1], [0, 1]];
  batch.quad(pts[0], pts[1], pts[2], pts[3], nn, nn, nn, nn, u[0], u[1], u[2], u[3], c);
}
// 벽면 쿼드 (p→q, 외향 법선 nx,nz, 높이 y0..y1, 바깥 off, 아틀라스 셀 uv)
function wall(batch, p, q, nx, nz, y0, y1, off, cell, col) {
  const n = [nx, 0, nz];
  const ax = p[0] + nx * off, az = p[1] + nz * off;
  const bx = q[0] + nx * off, bz = q[1] + nz * off;
  const pts = [[ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]];
  const uvs = [[cell.u0, cell.v0], [cell.u1, cell.v0], [cell.u1, cell.v1], [cell.u0, cell.v1]];
  q4(batch, pts, col, n, uvs);
}
// 평면 사인(브랜드 아틀라스 셀)
function signQuad(batch, cx, y, cz, nx, nz, w, h, cell, col) {
  const tx = nz, tz = -nx;
  const bl = [cx - (tx * w) / 2, y - h / 2, cz - (tz * w) / 2];
  const br = [cx + (tx * w) / 2, y - h / 2, cz + (tz * w) / 2];
  const pts = [bl, br, [br[0], y + h / 2, br[2]], [bl[0], y + h / 2, bl[2]]];
  const uvs = [[cell.u0, cell.v0], [cell.u1, cell.v0], [cell.u1, cell.v1], [cell.u0, cell.v1]];
  q4(batch, pts, col, [nx, 0, nz], uvs);
}
// 3D 빔(기둥·아치 현·대각재) — a→b 방향 단면 w×h 직사각 프리즘
function beam(batch, a, b, w, h, col) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const L = Math.hypot(dx, dy, dz) || 1e-4;
  const d = [dx / L, dy / L, dz / L];
  let sl = Math.hypot(dz, dx);
  let sx, sy, sz;
  if (sl < 1e-3) { sx = 1; sy = 0; sz = 0; } else { sx = -dz / sl; sy = 0; sz = dx / sl; }
  // up2 = side × dir
  let ux = sy * d[2] - sz * d[1], uy = sz * d[0] - sx * d[2], uz = sx * d[1] - sy * d[0];
  const c = C(col);
  const mk = (p, su, uv2) => [p[0] + sx * su * w / 2 + ux * uv2 * h / 2, p[1] + sy * su * w / 2 + uy * uv2 * h / 2, p[2] + sz * su * w / 2 + uz * uv2 * h / 2];
  const A = [mk(a, -1, -1), mk(a, 1, -1), mk(a, 1, 1), mk(a, -1, 1)];
  const B = [mk(b, -1, -1), mk(b, 1, -1), mk(b, 1, 1), mk(b, -1, 1)];
  // 4면
  q4(batch, [A[0], A[1], B[1], B[0]], c, null);
  q4(batch, [A[1], A[2], B[2], B[1]], c, null);
  q4(batch, [A[2], A[3], B[3], B[2]], c, null);
  q4(batch, [A[3], A[0], B[0], B[3]], c, null);
}
// 폴리곤을 y 높이의 평면으로 (삼각분할). uvFn(x,z) → [u,v]
function triPoly(batch, poly, y, col, uvFn = null, nrm = UPV) {
  const contour = poly.map((p) => new THREE.Vector2(p[0], p[1]));
  let tris = [];
  try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch (e) { tris = []; }
  const c = C(col);
  const uvOf = uvFn || (() => [0, 0]);
  for (const t of tris) {
    const a = poly[t[0]], b = poly[t[1]], d = poly[t[2]];
    batch.tri([a[0], y, a[1]], [b[0], y, b[1]], [d[0], y, d[1]], nrm, nrm, nrm,
      uvOf(a[0], a[1]), uvOf(b[0], b[1]), uvOf(d[0], d[1]), c);
  }
}
// 원판(수평 원형 슬래브)
function disc(batch, cx, cz, r, y0, y1, colSide, colTop, segs = 18) {
  const cs = C(colSide), ct = C(colTop);
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
    const p0 = [cx + Math.cos(a0) * r, 0, cz + Math.sin(a0) * r];
    const p1 = [cx + Math.cos(a1) * r, 0, cz + Math.sin(a1) * r];
    // 옆면
    const n0 = [Math.cos(a0), 0, Math.sin(a0)], n1 = [Math.cos(a1), 0, Math.sin(a1)];
    const nm = [(n0[0] + n1[0]) / 2, 0, (n0[2] + n1[2]) / 2];
    const nl = Math.hypot(nm[0], nm[2]) || 1; nm[0] /= nl; nm[2] /= nl;
    q4(batch, [[p0[0], y0, p0[2]], [p1[0], y0, p1[2]], [p1[0], y1, p1[2]], [p0[0], y1, p0[2]]], cs, nm);
    // 윗면
    batch.tri([cx, y1, cz], p0.map((v, k) => (k === 1 ? y1 : v)), p1.map((v, k) => (k === 1 ? y1 : v)),
      UPV, UPV, UPV, [0.5, 0.5], [0, 0], [1, 0], ct);
  }
}
// 로컬 프레임: p(lx,lz) → 월드 [x,z], v(lx,lz) → 월드 방향 [x,z]
function makeFrame(cx, cz, ang) {
  const ca = Math.cos(ang), sa = Math.sin(ang);
  return {
    p: (lx, lz) => [cx + lx * ca - lz * sa, cz + lx * sa + lz * ca],
    v: (lx, lz) => [lx * ca - lz * sa, lx * sa + lz * ca],
  };
}

const _LM_SHARED = new Map();
function lmShared(key, make) {
  let v = _LM_SHARED.get(key);
  if (v === undefined) {
    v = make();
    if (v && v.isMaterial) v.userData.__shared = true;
    _LM_SHARED.set(key, v);
  }
  return v;
}

export function buildLandmarkExtras(ctx) {
  const { group, built, roadClear, roofCylinder, lotTrees } = ctx;
  const signBatch = ctx.signBatch;
  const roofDetailBatch = ctx.roofDetailBatch;
  const lotBatch = ctx.lotBatch;
  const signCellByName = ctx.signCellByName;
  const rnd = mulberry32(31415);
  const probes = []; // 도로 이격 검증용 좌표(건물 밖으로 돌출한 캐노피·기둥·표지·스탠드 등)
  // 진양고 운동장·진주종합경기장은 기본 권역(hub)의 실측 절대 좌표 전용 → 다른 권역에서는 만들지 않는다
  const isBaseRegion = !ctx.map || !ctx.map.meta || !ctx.map.meta.id || ctx.map.meta.id === 'hub' || ctx.map.meta.id === 'hubchunk';
  const scopeOk = ctx.extraScope || (() => true); // 청크 모드: 절대좌표 전용 확장은 그 좌표를 소유한 청크에서만 생성
  const TREE_COLS = [0xffc21f, 0xf2a81a, 0xe8b422, 0xa8c43a, 0xf08a1c, 0xffd23a, 0x7da33c];
  const addTree = (x, z, r = 1.5) => {
    if (lotTrees.length >= 465) return;
    if (roadClear(x, z) < r + 0.6) return;
    lotTrees.push({ x, z, s: 0.8 + rnd() * 0.24, c: TREE_COLS[Math.floor(rnd() * TREE_COLS.length)], r: rnd() * 6.28, street: false });
  };

  // ── 아틀라스·재질 ──────────────────────────────────────────────
  const facadeAtlas = lmShared('tex.facadeAtlas', () => makeLmFacadeAtlas());
  const brandAtlas = lmShared('tex.brandAtlas', () => makeBrandAtlas());
  const pitchTex = lmShared('tex.pitch', () => makePitchTex());
  const turfTex = lmShared('tex.turf', () => makeTurfTex());
  const plazaTex = lmShared('tex.plaza', () => makePlazaTex());
  const seatTex = lmShared('tex.seat', () => makeSeatTex());
  const parkTex = lmShared('tex.park', () => makeParkingTex());

  const facadeMat = lmShared('mat.facade', () => new THREE.MeshStandardMaterial({
    map: facadeAtlas.tex, emissiveMap: facadeAtlas.emis, emissive: 0xffffff, emissiveIntensity: 1,
    vertexColors: true, roughness: 0.36, metalness: 0.22, envMapIntensity: 1.25, side: THREE.DoubleSide,
  }));
  const brandMat = lmShared('mat.brand', () => new THREE.MeshBasicMaterial({
    map: brandAtlas.tex, transparent: true, alphaTest: 0.06, vertexColors: true, fog: true, side: THREE.FrontSide,
  }));
  const roofMat = lmShared('mat.roof', () => new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.5, metalness: 0.1, envMapIntensity: 0.95, side: THREE.DoubleSide,
  }));
  const pitchMat = lmShared('mat.pitch', () => new THREE.MeshStandardMaterial({
    map: pitchTex, vertexColors: true, roughness: 0.92, metalness: 0.0, envMapIntensity: 0.35, side: THREE.DoubleSide,
  }));
  const turfMat = lmShared('mat.turf', () => new THREE.MeshStandardMaterial({
    map: turfTex, vertexColors: true, roughness: 0.92, metalness: 0.0, envMapIntensity: 0.35, side: THREE.DoubleSide,
  }));
  const plazaMat = lmShared('mat.plaza', () => new THREE.MeshStandardMaterial({
    map: plazaTex, vertexColors: true, roughness: 0.88, metalness: 0.02, envMapIntensity: 0.5, side: THREE.DoubleSide,
  }));
  const seatMat = lmShared('mat.seat', () => new THREE.MeshStandardMaterial({
    map: seatTex, vertexColors: true, roughness: 0.86, metalness: 0.02, envMapIntensity: 0.45, side: THREE.DoubleSide,
  }));
  const parkMat = lmShared('mat.park', () => new THREE.MeshStandardMaterial({
    map: parkTex, vertexColors: true, roughness: 0.86, metalness: 0.03, envMapIntensity: 0.5, side: THREE.DoubleSide,
  }));

  const facadeBatch = new Batch();
  const brandBatch = new Batch();
  const roofBatch = new Batch();
  const pitchBatch = new Batch();
  const turfBatch = new Batch();
  const plazaBatch = new Batch();
  const seatBatch = new Batch();
  const parkBatch = new Batch();

  const FC = facadeAtlas.cells; // 0 lhX 1 lhPodium 2 koen 3 ktl 4 jung 5 stone 6 blueFin 7 stadiumExt
  const BC = brandAtlas.cells;  // 0 LH 1 한국토지주택공사 2 KOEN 3 ktl 4 중진공 5 진주종합경기장 6 JINJU STADIUM 7 LH현판

  // 브랜드 간판 + 배경 판(흰 판/짙은 판) — 외벽 위에서도 글자가 읽히게
  function brandPlate(cx, y, cz, nx, nz, w, h, cell, plateCol, txtCol, off = 0.24) {
    const uvN = { u0: 0, v0: 0, u1: 1, v1: 1 };
    signQuad(lotBatch, cx + nx * (off - 0.03), y, cz + nz * (off - 0.03), nx, nz, w + 0.9, h + 0.7, uvN, plateCol);
    signQuad(brandBatch, cx + nx * off, y, cz + nz * off, nx, nz, w, h, cell, txtCol);
  }

  // 벽면을 모듈(셀) 단위로 덮는다
  function facadeByCell(info, cellIdx, opt = {}) {
    const { y0 = 0, y1 = info.H, bayW = 5.0, modH = 4.2, tint = WHITE, off = 0.09, edges = info.edges, cellOverride = null } = opt;
    const cell = cellOverride || FC[cellIdx];
    const Hgt = y1 - y0;
    if (Hgt < 0.4) return;
    const rows = Math.max(1, Math.round(Hgt / modH));
    const rh = Hgt / rows;
    for (const ed of edges) {
      if (ed.L < 0.8) continue;
      const nb = Math.max(1, Math.round(ed.L / bayW));
      for (let k = 0; k < nb; k++) {
        const t0 = k / nb, t1 = (k + 1) / nb;
        const p = [ed.p[0] + (ed.q[0] - ed.p[0]) * t0, ed.p[1] + (ed.q[1] - ed.p[1]) * t0];
        const q = [ed.p[0] + (ed.q[0] - ed.p[0]) * t1, ed.p[1] + (ed.q[1] - ed.p[1]) * t1];
        for (let r = 0; r < rows; r++) {
          wall(facadeBatch, p, q, ed.nx, ed.nz, y0 + r * rh, y0 + (r + 1) * rh, off, cell, tint);
        }
      }
    }
  }
  // 독립 박스(타워) 파사드
  function boxFacade(cx, cz, tx, tz, w, d, y0, y1, cellIdx, bayW, modH, tint = WHITE, off = 0) {
    const nx = -tz, nz = tx; // t 기준 오른쪽 법선
    const walls = [
      // [p, q, nx, nz, L]
      [[cx + tx * w / 2 - nx * d / 2, cz + tz * w / 2 - nz * d / 2], [cx + tx * w / 2 + nx * d / 2, cz + tz * w / 2 + nz * d / 2], tx, tz, d],
      [[cx - tx * w / 2 + nx * d / 2, cz - tz * w / 2 + nz * d / 2], [cx - tx * w / 2 - nx * d / 2, cz - tz * w / 2 - nz * d / 2], -tx, -tz, d],
      [[cx - tx * w / 2 + nx * d / 2, cz - tz * w / 2 + nz * d / 2], [cx + tx * w / 2 + nx * d / 2, cz + tz * w / 2 + nz * d / 2], nx, nz, w],
      [[cx + tx * w / 2 - nx * d / 2, cz + tz * w / 2 - nz * d / 2], [cx - tx * w / 2 - nx * d / 2, cz - tz * w / 2 - nz * d / 2], -nx, -nz, w],
    ];
    const cell = FC[cellIdx];
    const Hgt = y1 - y0;
    const rows = Math.max(1, Math.round(Hgt / modH));
    const rh = Hgt / rows;
    for (const [p, q, wnx, wnz, L] of walls) {
      const nb = Math.max(1, Math.round(L / bayW));
      for (let k = 0; k < nb; k++) {
        const t0 = k / nb, t1 = (k + 1) / nb;
        const pp = [p[0] + (q[0] - p[0]) * t0, p[1] + (q[1] - p[1]) * t0];
        const qq = [p[0] + (q[0] - p[0]) * t1, p[1] + (q[1] - p[1]) * t1];
        for (let r = 0; r < rows; r++) wall(facadeBatch, pp, qq, wnx, wnz, y0 + r * rh, y0 + (r + 1) * rh, off, cell, tint);
      }
    }
  }
  // 가장 긴 면(주 파사드) 선택
  function mainEdge(info) {
    let best = info.edges[0];
    for (const ed of info.edges) if (ed.L > best.L) best = ed;
    return best;
  }
  // 남향(+z) 면 중 가장 긴 면 (남쪽이 열린 부지의 주 파사드)
  function southEdge(info) {
    let best = null;
    for (const ed of info.edges) if (ed.nz > 0.7 && (!best || ed.L > best.L)) best = ed;
    return best || mainEdge(info);
  }
  // 도로에 가장 가까운 면(정면) 선택
  function faceEdge(info) {
    let best = null;
    for (const ed of info.edges) {
      const mx = (ed.p[0] + ed.q[0]) / 2 + ed.nx * 1.2, mz = (ed.p[1] + ed.q[1]) / 2 + ed.nz * 1.2;
      const rd = roadClear(mx, mz);
      const score = rd - Math.min(ed.L, 24) * 0.07;
      if (!best || score < best.score) best = { ed, score, rd };
    }
    return best ? best.ed : info.edges[0];
  }
  function poiSign(name, cx, y, cz, nx, nz, w, h) {
    const cell = signCellByName(name);
    if (!cell) return false;
    signBatch.addWall({ x: cx, y, z: cz }, { x: nx, z: nz }, w, h, cell, 0xffffff, 1);
    return true;
  }
  // 정면 입구 캐노피 + 기둥
  function entryCanopy(ed, w, depth, y, colorSide, colorTop, nCols = 2, colColor = null) {
    const L = ed.L;
    const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
    const mx = ed.p[0] + (ed.q[0] - ed.p[0]) * 0.5, mz = ed.p[1] + (ed.q[1] - ed.p[1]) * 0.5;
    const cx = mx + ed.nx * (depth * 0.5 + 0.08), cz = mz + ed.nz * (depth * 0.5 + 0.08);
    addPrism(roofDetailBatch, cx, cz, tx, tz, ed.nx, ed.nz, w, depth, y, y + 0.28, C(colorSide), C(colorTop), C(colorSide));
    probes.push([cx + tx * w * 0.5, cz + tz * w * 0.5, 'canopy'], [cx - tx * w * 0.5, cz - tz * w * 0.5, 'canopy'], [cx + ed.nx * depth * 0.5, cz + ed.nz * depth * 0.5, 'canopy']);
    const px = mx + ed.nx * (depth - 0.35), pz = mz + ed.nz * (depth - 0.35);
    const cc = C(colColor ?? colorSide);
    for (let i = 0; i < nCols; i++) {
      const sd = nCols === 1 ? 0 : (-0.36 + (0.72 * i) / (nCols - 1));
      addPrism(roofDetailBatch, px + tx * sd * w, pz + tz * sd * w, tx, tz, ed.nx, ed.nz, 0.28, 0.28, 0.1, y, cc, cc, cc);
      probes.push([px + tx * sd * w, pz + tz * sd * w, 'canopy-col']);
    }
  }
  // 옥상 태양광 패널 (기울어진 남향 패널) — lotBatch
  function solarPanel(cx, cz, tx, tz, w, d, y, tilt = 0.55) {
    const nx = -tz, nz = tx;
    const hBack = y + Math.sin(tilt) * d, hFront = y + 0.25;
    const pA = [cx - tx * w / 2 - nx * d / 2, hBack, cz - tz * w / 2 - nz * d / 2];
    const pB = [cx + tx * w / 2 - nx * d / 2, hBack, cz + tz * w / 2 - nz * d / 2];
    const pC = [cx + tx * w / 2 + nx * d / 2, hFront, cz + tz * w / 2 + nz * d / 2];
    const pD = [cx - tx * w / 2 + nx * d / 2, hFront, cz - tz * w / 2 + nz * d / 2];
    const n = autoN([pA, pB, pC, pD]);
    if (n[1] < 0) n[1] = -n[1];
    q4(lotBatch, [pA, pB, pC, pD], 0x1f3a66, n);
    // 테두리 프레임
    beam(lotBatch, pA, pB, 0.08, 0.08, 0xc8ccd2);
    beam(lotBatch, pD, pC, 0.08, 0.08, 0xc8ccd2);
  }

  // ════════════════════════════════════════════════════════════════
  // 1) LH 한국토지주택공사 본관 — 저층부(전체 폴리곤) + 다이아그리드 타워
  // ════════════════════════════════════════════════════════════════
  const lhInfo = built.find((b) => b.lmKind === 'lh');
  if (lhInfo) {
    const H = lhInfo.H; // 15.5 (저층부 포디움)
    facadeByCell(lhInfo, 1, { y0: 0, y1: H, bayW: 8.0, modH: 7.6, off: 0.1 });
    addCorniceRing(roofDetailBatch, lhInfo.edges, H - 0.45, H + 0.25, 0.6, C(0xdfe4e9), C(0xf3f6f8), C(0xaab4be));
    // 저층부 옥상 녹화(잔디마당)
    triPoly(lotBatch, lhInfo.poly, H + 0.06, 0x5c8a4b);
    // ── 타워 (실제 본관: 남북 장변 81m·깊이 35m 슬래브, 동측 날개 부분) ──
    const tw = { cx: 93.0, cz: -45.0, tx: 0.9981, tz: 0.0616, w: 62, d: 25, y0: 14.8, y1: 86 };
    const tnx = -tw.tz, tnz = tw.tx; // 남향 법선 (z 증가 방향)
    boxFacade(tw.cx, tw.cz, tw.tx, tw.tz, tw.w, tw.d, tw.y0, tw.y1, 0, 6.0, 7.12, WHITE, 0);
    // 타워 모서리 화이트 수직 프레임
    for (const su of [-1, 1]) for (const sv of [-1, 1]) {
      const px = tw.cx + tw.tx * su * (tw.w / 2) + tnx * sv * (tw.d / 2);
      const pz = tw.cz + tw.tz * su * (tw.w / 2) + tnz * sv * (tw.d / 2);
      addPrism(roofDetailBatch, px, pz, tw.tx, tw.tz, tnx, tnz, 0.9, 0.9, tw.y0, tw.y1 + 0.4, C(0xe8ecf0), C(0xf7f9fa), C(0xdfe4e9));
    }
    // 상단 화이트 크라운 (기울어진 지붕 느낌의 캡)
    addPrism(roofDetailBatch, tw.cx, tw.cz, tw.tx, tw.tz, tnx, tnz, tw.w + 2.2, tw.d + 2.2, tw.y1, tw.y1 + 2.4, C(0xe6eaee), C(0xf6f8fa), C(0xd9dfe5), C(0xc5ccd4));
    // 타워 지붕 설비
    for (let i = 0; i < 4; i++) {
      const u = -0.28 + i * 0.19;
      const px = tw.cx + tw.tx * u * tw.w + tnx * 4, pz = tw.cz + tw.tz * u * tw.w + tnz * 4;
      addPrism(roofDetailBatch, px, pz, tw.tx, tw.tz, tnx, tnz, 6.5, 8.5, tw.y1 + 2.4, tw.y1 + 4.6, C(0xc9cfd6), C(0xdde2e7), C(0xb8bfc8));
    }
    // 타워 상단 LH 로고 (남측 좌상단 + 북측·서측에도 — 어느 도로에서도 보이게)
    {
      const lx = tw.cx - tw.tx * (tw.w / 2 - 9.5) + tnx * (tw.d / 2 + 0.14);
      const lz = tw.cz - tw.tz * (tw.w / 2 - 9.5) + tnz * (tw.d / 2 + 0.14);
      brandPlate(lx, tw.y1 - 5.2, lz, tnx, tnz, 12.5, 3.15, BC[0], 0xf3f6f8, 0xffffff, 0.14);
      const nx1 = tw.cx - tnx * (tw.d / 2 + 0.14), nz1 = tw.cz - tnz * (tw.d / 2 + 0.14);
      brandPlate(nx1, tw.y1 - 5.2, nz1, -tnx, -tnz, 12.5, 3.15, BC[0], 0xf3f6f8, 0xffffff, 0.14);
      const wx1 = tw.cx - tw.tx * (tw.w / 2 + 0.14), wz1 = tw.cz - tw.tz * (tw.w / 2 + 0.14);
      brandPlate(wx1, tw.y1 - 6.0, wz1, -tw.tx, -tw.tz, 9.5, 2.4, BC[0], 0xf3f6f8, 0xffffff, 0.14);
    }
    // ── 남측 주출입구 원형 캐노피 (천년나무 상징 원형 캐노피) ──
    {
      const ex = 94.5, ez = -29.5; // 남측 장변 중앙
      const cx = ex + tnx * 3.4, cz = ez + tnz * 3.4;
      disc(roofDetailBatch, cx, cz, 7.2, 6.4, 6.95, C(0xc8d0d8), C(0xf3f6f8), 22);
      for (const sd of [-1, 1]) {
        const px = cx + tw.tx * sd * 4.6 + tnx * 3.2, pz = cz + tw.tz * sd * 4.6 + tnz * 3.2;
        roofCylinder(px, pz, 0.42, 0.1, 6.3, 0xe9edf1, 10);
      }
      // 유리 입구 (이중 높이)
      const p1 = [ex - tw.tx * 6.5, ez - tw.tz * 6.5], q1 = [ex + tw.tx * 6.5, ez + tw.tz * 6.5];
      wall(facadeBatch, p1, q1, tnx, tnz, 0, 6.4, 0.18, FC[1], WHITE);
    }
    // ── 현판 광장: 전면 원형 광장·잔디·국기 게양대·'LH 한국토지주택공사' 표지벽 ──
    {
      const bcx = 92.8, bcz = -1.6; // 타워 남측 28m 앞
      // 광장 포장(밝은 베이지) + 잔디 라운드
      disc(lotBatch, bcx, bcz, 23, 0.028, 0.036, C(0xbdb8ab), C(0xcfc9ba), 30);
      disc(lotBatch, bcx, bcz, 11.5, 0.036, 0.044, C(0x4e7e42), C(0x60924e), 26);
      // 진입로
      addFlatRect(lotBatch, bcx + tnx * 12, bcz + tnz * 12, tw.tx, tw.tz, tnx, tnz, 9, 26, 0.04, C(0xc3beb1));
      // 표지벽 (짙은 화강암 + 백색 패널) — 'LH 한국토지주택공사'
      const mx = bcx - tnx * 6 + tw.tx * 12, mz = bcz - tnz * 6 + tw.tz * 12;
      addPrism(roofDetailBatch, mx, mz, tw.tx, tw.tz, tnx, tnz, 16.5, 1.1, 0.06, 4.0, C(0x3a3e46), C(0x4d525b), C(0x33373e), C(0x2c3037));
      signQuad(brandBatch, mx + tnx * 0.58, 2.35, mz + tnz * 0.58, tnx, tnz, 15.2, 3.0, BC[7], 0xffffff);
      signQuad(brandBatch, mx - tnx * 0.58, 2.35, mz - tnz * 0.58, -tnx, -tnz, 15.2, 3.0, BC[7], 0xffffff);
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        probes.push([bcx + Math.cos(a) * 23, bcz + Math.sin(a) * 23, 'lh-plaza'], [mx + tw.tx * (k % 2 ? 8 : -8), mz, 'lh-monument']);
      }
      // 국기 게양대 3기
      for (let i = -1; i <= 1; i++) {
        const fx = bcx + tw.tx * i * 3.2 + tnx * 3.2, fz = bcz + tw.tz * i * 3.2 + tnz * 3.2;
        roofCylinder(fx, fz, 0.09, 0.04, 11.5, 0xcfd4da, 6);
        const col = i === 0 ? 0xffffff : i < 0 ? 0xd83a3a : 0x2f5fbf;
        addPrism(roofDetailBatch, fx + tw.tx * 0.65, fz + tw.tz * 0.65, tw.tx, tw.tz, tnx, tnz, 1.2, 0.03, 9.6, 10.4, C(col), C(col), C(col));
      }
      // 광장 가로수
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + 0.3;
        addTree(bcx + Math.cos(a) * 19, bcz + Math.sin(a) * 19, 1.4);
      }
    }
    // LH 저층부 도로면 명판
    {
      const ed = faceEdge(lhInfo);
      const L = ed.L;
      const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
      const px = ed.p[0] + tx * L * 0.5 + ed.nx * 0.2, pz = ed.p[1] + tz * L * 0.5 + ed.nz * 0.2;
      poiSign('한국토지주택공사 본관', px, Math.min(H - 1.2, 6.4), pz, ed.nx, ed.nz, Math.min(L * 0.3, 8.5), 1.4);
    }
  }

  // ── LH 나래동·공감동·늘벗동 (저층 커튼월 날개동 + 녹화지붕) ──────
  for (const info of built) {
    if (info.lmKind !== 'lhpodium') continue;
    facadeByCell(info, 1, { y0: 0, y1: info.H, bayW: 8.0, modH: 7.2, off: 0.1 });
    addCorniceRing(roofDetailBatch, info.edges, info.H - 0.4, info.H + 0.2, 0.55, C(0xdfe4e9), C(0xf3f6f8), C(0xaab4be));
    triPoly(lotBatch, info.poly, info.H + 0.06, 0x5c8a4b);
    const ed = faceEdge(info);
    const L = ed.L;
    const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
    const px = ed.p[0] + tx * L * 0.5 + ed.nx * 0.22, pz = ed.p[1] + tz * L * 0.5 + ed.nz * 0.22;
    poiSign(info.name, px, Math.min(info.H - 1.3, 5.2), pz, ed.nx, ed.nz, Math.min(L * 0.36, 8.0), 1.3);
  }

  // ════════════════════════════════════════════════════════════════
  // 2) 한국남동발전(KOEN) — 17층 사옥 타워 + 4층 포디움
  // ════════════════════════════════════════════════════════════════
  const koenInfo = built.find((b) => b.lmKind === 'koen');
  if (koenInfo) {
    const H = koenInfo.H; // 16.8
    facadeByCell(koenInfo, 2, { y0: 0, y1: H, bayW: 4.5, modH: 4.2, off: 0.1 });
    addCorniceRing(roofDetailBatch, koenInfo.edges, H - 0.35, H + 0.3, 0.5, C(0xb8c0c8), C(0xe3e8ec), C(0x8d97a2));
    triPoly(lotBatch, koenInfo.poly, H + 0.06, 0x8f979f);
    // 17층 타워 (지상 17층, 은색 금속 패널 + 청유리 띠)
    const tw = { cx: -21.0, cz: -259.5, tx: 1, tz: 0, w: 54, d: 15, y0: 8, y1: 74 };
    boxFacade(tw.cx, tw.cz, tw.tx, tw.tz, tw.w, tw.d, tw.y0, tw.y1, 2, 4.5, 4.2, WHITE, 0);
    addPrism(roofDetailBatch, tw.cx, tw.cz, tw.tx, tw.tz, 0, 1, tw.w + 1.6, tw.d + 1.6, tw.y1, tw.y1 + 1.7, C(0xd7dce1), C(0xeef1f4), C(0xc3cad2), C(0xaab3bd));
    // 옥상 태양광·설비
    addPrism(roofDetailBatch, tw.cx - 14, tw.cz, tw.tx, tw.tz, 0, 1, 12, 8, tw.y1 + 1.7, tw.y1 + 3.5, C(0xb9c0c8), C(0xd5dae0), C(0xa6aeb8));
    addPrism(roofDetailBatch, tw.cx + 16, tw.cz, tw.tx, tw.tz, 0, 1, 10, 7, tw.y1 + 1.7, tw.y1 + 3.1, C(0xb9c0c8), C(0xd5dae0), C(0xa6aeb8));
    for (let i = 0; i < 4; i++) {
      solarPanel(tw.cx - 22 + i * 4.6, tw.cz + 4.7, tw.tx, tw.tz, 4.0, 6.4, tw.y1 + 1.75, 0.5);
    }
    // 타워 상단 KOEN 로고 (남측·북측 — 북측이 주 접근 도로면)
    brandPlate(tw.cx, tw.y1 - 5.4, tw.cz + tw.d / 2 + 0.12, 0, 1, 19.0, 4.75, BC[2], 0xf4f7fa, 0xffffff, 0.14);
    brandPlate(tw.cx, tw.y1 - 5.4, tw.cz - tw.d / 2 - 0.12, 0, -1, 19.0, 4.75, BC[2], 0xf4f7fa, 0xffffff, 0.14);
    // 주출입구 캐노피 (남측)
    {
      const ed = faceEdge(koenInfo);
      entryCanopy(ed, Math.min(12, ed.L * 0.4), 3.0, 5.6, 0xc8d0d8, 0xeef2f5, 2, 0xdfe4e9);
      const L = ed.L;
      const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
      const px = ed.p[0] + tx * L * 0.5 + ed.nx * 0.22, pz = ed.p[1] + tz * L * 0.5 + ed.nz * 0.22;
      poiSign('한국남동발전', px, 7.4, pz, ed.nx, ed.nz, Math.min(L * 0.3, 8.5), 1.5);
    }
    // 개방형 태양광 주차 캐노피 (남서측 광장)
    for (let i = 0; i < 3; i++) {
      const px = -52 + i * 11, pz = -222;
      for (const sd of [-1, 1]) roofCylinder(px + sd * 4.5, pz, 0.12, 0.04, 3.0, 0x9aa3ad, 6);
      solarPanel(px, pz - 2.5, 1, 0, 10, 5.0, 3.05, 0.35);
      probes.push([px - 5, pz - 5, 'koen-carport'], [px + 5, pz, 'koen-carport']);
    }
  }

  // ════════════════════════════════════════════════════════════════
  // 3) 한국산업기술시험원(KTL) — 지하1·지상6층 커튼월 + 옥상녹화
  // ════════════════════════════════════════════════════════════════
  const ktlInfo = built.find((b) => b.lmKind === 'ktl');
  if (ktlInfo) {
    const H = ktlInfo.H; // 27
    facadeByCell(ktlInfo, 3, { y0: 0, y1: H, bayW: 4.4, modH: 4.4, off: 0.1 });
    addCorniceRing(roofDetailBatch, ktlInfo.edges, H - 0.45, H + 0.3, 0.55, C(0xe2e7ea), C(0xf6f8f9), C(0xbcc5cc));
    triPoly(lotBatch, ktlInfo.poly, H + 0.07, 0x5f8f4d);
    const ed = faceEdge(ktlInfo);
    const L = ed.L;
    const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
    const mx = ed.p[0] + (ed.q[0] - ed.p[0]) * 0.5, mz = ed.p[1] + (ed.q[1] - ed.p[1]) * 0.5;
    // 동판(브론즈) 파사드 띠 + ktl 로고
    const wf = Math.min(14.5, L * 0.62);
    addPrism(roofDetailBatch, mx + ed.nx * 0.32, mz + ed.nz * 0.32, tx, tz, ed.nx, ed.nz, wf + 1.4, 0.5, 5.2, 6.6, C(0x6d4c34), C(0x8a6244), C(0x5c3f2b));
    signQuad(brandBatch, mx + ed.nx * 0.62, 5.9, mz + ed.nz * 0.62, ed.nx, ed.nz, wf, 2.7, BC[3], 0xffffff);
    entryCanopy(ed, wf * 0.8, 2.6, 4.9, 0xb8c0c8, 0xeef2f5, 2, 0xd5dbe1);
    poiSign('한국산업기술시험원', mx + ed.nx * 0.2, 3.85, mz + ed.nz * 0.2, ed.nx, ed.nz, Math.min(L * 0.42, 9.8), 1.5);
  }

  // ════════════════════════════════════════════════════════════════
  // 4) 중소벤처기업진흥공단 본부 — 지상7층 청유리+백색 루버, 경사 상부
  // ════════════════════════════════════════════════════════════════
  const jungInfo = built.find((b) => b.lmKind === 'jung');
  if (jungInfo) {
    const H = jungInfo.H; // 30
    facadeByCell(jungInfo, 4, { y0: 0, y1: H, bayW: 5.0, modH: 4.3, off: 0.1 });
    // 경사진 상부 파라펫 (실제 건물의 사선 지붕 라인) — 가장 긴 두 장변에 상승 웨지
    const longEdges = jungInfo.edges.slice().sort((a, b) => b.L - a.L).slice(0, 3);
    for (const ed of longEdges) {
      if (ed.L < 26) continue;
      const L = ed.L;
      const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
      const rise = 4.2;
      const tA = [ed.p[0], ed.p[1]], tB = [ed.q[0], ed.q[1]];
      const yA = H, yB = H + rise;
      const n = [ed.nx, 0, ed.nz];
      // 외부 웨지 벽
      q4(facadeBatch, [[tA[0] + ed.nx * 0.6, yA, tA[1] + ed.nz * 0.6], [tB[0] + ed.nx * 0.6, yA, tB[1] + ed.nz * 0.6],
        [tB[0] + ed.nx * 0.6, yB, tB[1] + ed.nz * 0.6], [tA[0] + ed.nx * 0.6, yA, tA[1] + ed.nz * 0.6]], WHITE, n,
      [[FC[4].u0, FC[4].v0], [FC[4].u1, FC[4].v0], [FC[4].u1, FC[4].v1], [FC[4].u0, FC[4].v1]]);
      // 윗면(사선)
      q4(roofDetailBatch, [[tA[0], yA, tA[1]], [tB[0], yB, tB[1]], [tB[0] - ed.nx * 2.2, yB, tB[1] - ed.nz * 2.2], [tA[0] - ed.nx * 2.2, yA, tA[1] - ed.nz * 2.2]], 0xdfe4e8, null);
      // 끝 삼각벽
      q4(roofDetailBatch, [[tB[0], yA, tB[1]], [tB[0], yB, tB[1]], [tB[0] - ed.nx * 2.2, yB, tB[1] - ed.nz * 2.2], [tB[0] - ed.nx * 2.2, yA, tB[1] - ed.nz * 2.2]], 0xe9edf0, [tx, 0, tz]);
      break;
    }
    addCorniceRing(roofDetailBatch, jungInfo.edges, H - 0.35, H + 0.22, 0.4, C(0xd9dfe4), C(0xf2f5f7), C(0xb3bcc5));
    triPoly(lotBatch, jungInfo.poly, H + 0.045, 0x9aa1a8, null, UPV);
    // 옥상 설비
    addPrism(roofDetailBatch, -684, -244, 1, 0, 0, 1, 12, 7, H + 4.2, H + 6.4, C(0xc7cfd6), C(0xe1e6ea), C(0xb3bcc5));
    // 정면 입구·사인 (동측 도로면)
    const ed = faceEdge(jungInfo);
    const L = ed.L;
    const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
    const mx = ed.p[0] + (ed.q[0] - ed.p[0]) * 0.5, mz = ed.p[1] + (ed.q[1] - ed.p[1]) * 0.5;
    entryCanopy(ed, Math.min(11, L * 0.4), 2.8, 5.4, 0xc8d3de, 0xf1f5f8, 2, 0xdae1e8);
    brandPlate(mx, Math.min(8.6, H - 1.0), mz, ed.nx, ed.nz, Math.min(16, L * 0.55), 4.0, BC[4], 0xf4f7fa, 0xffffff, 0.24);
    poiSign('중소벤처기업진흥공단 본부', mx + ed.nx * 0.22, 4.1, mz + ed.nz * 0.22, ed.nx, ed.nz, Math.min(L * 0.36, 9.0), 1.4);
  }

  // ════════════════════════════════════════════════════════════════
  // 5) 한국승강기안전공단 — 지상6층 베이지 석재 + 중앙 청유리 코어
  // ════════════════════════════════════════════════════════════════
  const elevInfo = built.find((b) => b.lmKind === 'elev');
  if (elevInfo) {
    const H = elevInfo.H; // 22.5
    facadeByCell(elevInfo, 5, { y0: 0, y1: H, bayW: 3.2, modH: 3.75, off: 0.1, tint: C(0xf3ecdd) });
    addCorniceRing(roofDetailBatch, elevInfo.edges, H - 0.4, H + 0.25, 0.45, C(0xd6cfbf), C(0xeee8da), C(0xb3ab99));
    triPoly(lotBatch, elevInfo.poly, H + 0.045, 0x9aa1a8, null, UPV);
    const ed = faceEdge(elevInfo);
    const L = ed.L;
    const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
    const mx = ed.p[0] + (ed.q[0] - ed.p[0]) * 0.5, mz = ed.p[1] + (ed.q[1] - ed.p[1]) * 0.5;
    // 중앙 청유리 계단실 코어 (전체 높이)
    const wc = Math.min(6.2, L * 0.24);
    {
      const p = [mx - tx * wc / 2, mz - tz * wc / 2], q = [mx + tx * wc / 2, mz + tz * wc / 2];
      const rows = 5, rh = H / rows;
      for (let r = 0; r < rows; r++) wall(facadeBatch, p, q, ed.nx, ed.nz, r * rh, (r + 1) * rh, 0.2, FC[6], C(0xdce8f2));
    }
    entryCanopy(ed, wc + 2.2, 2.2, 4.2, 0xc6c0b2, 0xeae4d6, 2, 0xd3cdbd);
    // 옥상 입간판 (한국승강기안전공단)
    {
      const w = Math.min(11.5, L * 0.55);
      const px = mx + ed.nx * 0.25 + tx * (L * 0.16), pz = mz + ed.nz * 0.25 + tz * (L * 0.16);
      poiSign('한국승강기안전공단', px, H + 1.5, pz, ed.nx, ed.nz, w, 1.7);
      for (const sd of [-0.42, 0.42]) {
        addPrism(roofDetailBatch, px + tx * sd * w - ed.nx * 0.2, pz + tz * sd * w - ed.nz * 0.2, tx, tz, ed.nx, ed.nz, 0.14, 0.14, H, H + 0.8, C(0x9aa1a8), C(0xbfc5cb), C(0x9aa1a8));
      }
    }
    poiSign('한국승강기안전공단', mx + ed.nx * 0.24, 5.4, mz + ed.nz * 0.24, ed.nx, ed.nz, Math.min(L * 0.34, 8.0), 1.2);
    // 정면 국기 게양대 3기
    for (let i = -1; i <= 1; i++) {
      const fx = mx + ed.nx * 9 + tx * i * 2.4, fz = mz + ed.nz * 9 + tz * i * 2.4;
      if (roadClear(fx, fz) < 2.2) continue;
      probes.push([fx, fz, 'elev-flag']);
      roofCylinder(fx, fz, 0.07, 0.03, 10.5, 0xd0d5da, 6);
      const col = i === 0 ? 0xffffff : i < 0 ? 0xd83a3a : 0x2f5fbf;
      addPrism(roofDetailBatch, fx + tx * 0.55, fz + tz * 0.55, tx, tz, ed.nx, ed.nz, 1.05, 0.03, 8.9, 9.65, C(col), C(col), C(col));
    }
  }

  // ════════════════════════════════════════════════════════════════
  // 6) 국토안전관리원 인재교육관 — 지상4층 화이트·블루 커튼월
  // ════════════════════════════════════════════════════════════════
  const kalisInfo = built.find((b) => b.lmKind === 'kalis');
  if (kalisInfo) {
    const H = kalisInfo.H; // 16.5
    facadeByCell(kalisInfo, 6, { y0: 0, y1: H, bayW: 4.2, modH: 4.1, off: 0.1, tint: C(0xe9f3f8) });
    addCorniceRing(roofDetailBatch, kalisInfo.edges, H - 0.4, H + 0.25, 0.45, C(0xdde4e9), C(0xf5f8fa), C(0xb6c0c9));
    triPoly(lotBatch, kalisInfo.poly, H + 0.045, 0x9aa1a8, null, UPV);
    const ed = mainEdge(kalisInfo);
    const L = ed.L;
    const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
    const mx = ed.p[0] + (ed.q[0] - ed.p[0]) * 0.5, mz = ed.p[1] + (ed.q[1] - ed.p[1]) * 0.5;
    entryCanopy(ed, Math.min(9, L * 0.45), 2.4, 4.6, 0xc5cdd5, 0xeef2f5, 2, 0xd6dce2);
    poiSign('국토안전관리원 인재교육관', mx + ed.nx * 0.22, 5.9, mz + ed.nz * 0.22, ed.nx, ed.nz, Math.min(L * 0.55, 12.0), 1.9);
  }

  // ════════════════════════════════════════════════════════════════
  // 7) 국방기술품질원 — 지상5층 블루 커튼월 + 백색 핀
  // ════════════════════════════════════════════════════════════════
  const dtqInfo = built.find((b) => b.lmKind === 'dtq');
  if (dtqInfo) {
    const H = dtqInfo.H; // 21.5
    facadeByCell(dtqInfo, 6, { y0: 0, y1: H, bayW: 4.2, modH: 4.3, off: 0.1, tint: C(0xf2f7fb) });
    addCorniceRing(roofDetailBatch, dtqInfo.edges, H - 0.4, H + 0.28, 0.5, C(0xdae1e8), C(0xf5f8fa), C(0xb1bbc5));
    triPoly(lotBatch, dtqInfo.poly, H + 0.06, 0x8a929a);
    const ed = southEdge(dtqInfo);
    const L = ed.L;
    const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
    const mx = ed.p[0] + (ed.q[0] - ed.p[0]) * 0.5, mz = ed.p[1] + (ed.q[1] - ed.p[1]) * 0.5;
    // 백색 경사핀 출입구 3개 + 캐노피
    entryCanopy(ed, Math.min(11, L * 0.36), 3.0, 5.0, 0xc3ccd5, 0xeff3f6, 2, 0xe4e9ee);
    for (const sd of [-0.42, 0, 0.42]) {
      const px = mx + ed.nx * 3.2 + tx * sd * Math.min(11, L * 0.36);
      const pz = mz + ed.nz * 3.2 + tz * sd * Math.min(11, L * 0.36);
      beam(roofDetailBatch, [px, 0.1, pz], [px - ed.nx * 1.4, 7.6, pz - ed.nz * 1.4], 0.42, 0.6, 0xf0f3f6);
      probes.push([px, pz, 'dtq-fin']);
    }
    poiSign('국방기술품질원', mx + ed.nx * 0.24, 6.5, mz + ed.nz * 0.24, ed.nx, ed.nz, Math.min(L * 0.42, 13), 1.9);
  }

  // ════════════════════════════════════════════════════════════════
  // 8) 충무공동 행정복지센터 — 지상3층 화강암 + 주민 광장 입구
  // ════════════════════════════════════════════════════════════════
  const commInfo = built.find((b) => b.lmKind === 'comm');
  if (commInfo) {
    const H = commInfo.H; // 13.5
    facadeByCell(commInfo, 5, { y0: 0, y1: H, bayW: 3.1, modH: 3.4, off: 0.1, tint: C(0xf6efe2) });
    addCorniceRing(roofDetailBatch, commInfo.edges, H - 0.4, H + 0.3, 0.5, C(0xd8d0c0), C(0xefe9dc), C(0xb2aa98));
    triPoly(lotBatch, commInfo.poly, H + 0.045, 0x9aa1a8, null, UPV);
    const ed = faceEdge(commInfo);
    const L = ed.L;
    const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
    const mx = ed.p[0] + (ed.q[0] - ed.p[0]) * 0.5, mz = ed.p[1] + (ed.q[1] - ed.p[1]) * 0.5;
    // 2층 높이 포르티코 (흰 원형 기둥 2개 + 캐노피)
    const wc = Math.min(10, L * 0.44);
    addPrism(roofDetailBatch, mx + ed.nx * 1.6, mz + ed.nz * 1.6, tx, tz, ed.nx, ed.nz, wc + 1.4, 3.2, 6.0, 6.5, C(0xd9d3c6), C(0xf3eee2), C(0xcdc7b9));
    for (const sd of [-1, 1]) {
      const px = mx + ed.nx * 2.7 + tx * sd * wc * 0.42, pz = mz + ed.nz * 2.7 + tz * sd * wc * 0.42;
      roofCylinder(px, pz, 0.46, 0.1, 6.0, 0xefeade, 12);
    }
    // 유리 로비
    wall(facadeBatch, [mx - tx * wc * 0.42, mz - tz * wc * 0.42], [mx + tx * wc * 0.42, mz + tz * wc * 0.42], ed.nx, ed.nz, 0, 6.0, 0.18, FC[1], C(0xfff4e2));
    poiSign('충무공동 행정복지센터', mx + ed.nx * 1.65, 6.9, mz + ed.nz * 1.65, ed.nx, ed.nz, Math.min(wc + 1, 10), 1.5);
  }

  // ════════════════════════════════════════════════════════════════
  // 9) 경남진주혁신도시 복합혁신센터 — 지상4층 + 원형 기둥 포르티코
  // ════════════════════════════════════════════════════════════════
  const cxInfo = built.find((b) => b.lmKind === 'complex');
  if (cxInfo) {
    const H = cxInfo.H; // 17.1
    facadeByCell(cxInfo, 6, { y0: 0, y1: H, bayW: 4.2, modH: 4.28, off: 0.1, tint: C(0xa8b2bd) });
    addCorniceRing(roofDetailBatch, cxInfo.edges, H - 0.4, H + 0.3, 0.55, C(0xc2cad2), C(0xe6eaee), C(0x99a3ad));
    triPoly(lotBatch, cxInfo.poly, H + 0.045, 0x9aa1a8, null, UPV);
    const ed = mainEdge(cxInfo);
    const L = ed.L;
    const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
    const mx = ed.p[0] + (ed.q[0] - ed.p[0]) * 0.5, mz = ed.p[1] + (ed.q[1] - ed.p[1]) * 0.5;
    const wc = Math.min(15, L * 0.46);
    addPrism(roofDetailBatch, mx + ed.nx * 1.9, mz + ed.nz * 1.9, tx, tz, ed.nx, ed.nz, wc + 2.6, 3.8, 6.6, 7.2, C(0xd2d8de), C(0xf1f4f6), C(0xbfc7cf));
    for (const sd of [-1, 1]) {
      const px = mx + ed.nx * 3.4 + tx * sd * wc * 0.42, pz = mz + ed.nz * 3.4 + tz * sd * wc * 0.42;
      roofCylinder(px, pz, 0.6, 0.1, 6.6, 0xe8ecef, 14);
    }
    wall(facadeBatch, [mx - tx * wc * 0.42, mz - tz * wc * 0.42], [mx + tx * wc * 0.42, mz + tz * wc * 0.42], ed.nx, ed.nz, 0, 6.6, 0.2, FC[1], C(0xd8e4ee));
    poiSign('경남진주혁신도시 복합혁신센터', mx + ed.nx * 2.05, 7.6, mz + ed.nz * 2.05, ed.nx, ed.nz, Math.min(wc + 2, 13.5), 2.0);
  }

  // ════════════════════════════════════════════════════════════════
  // 10) 진양고등학교 — 본관·별관 디테일 + 운동장·스탠드·옥상 태양광
  // ════════════════════════════════════════════════════════════════
  const jyInfo = built.find((b) => b.lmKind === 'jinyang');
  const jy2Info = built.find((b) => b.lmKind === 'jinyang2');
  if (jyInfo) {
    const H = jyInfo.H;
    addCorniceRing(roofDetailBatch, jyInfo.edges, H - 0.35, H + 0.28, 0.45, C(0xe3ddd2), C(0xf6f2e8), C(0xbfb8a8));
    triPoly(lotBatch, jyInfo.poly, H + 0.05, 0x9aa1a8, null, UPV);
    // 지붕 태양광 패널 (실제 진양고 옥상 태양열·태양광 패널)
    {
      let placed = 0;
      for (let iz = 0; iz < 5 && placed < 14; iz++) {
        for (let ix = 0; ix < 5 && placed < 14; ix++) {
          const px = 548 + ix * 13.5, pz = 206 + iz * 11.5;
          if (!pointInPoly(px, pz, jyInfo.poly)) continue;
          if (!pointInPoly(px - 3, pz - 2, jyInfo.poly) || !pointInPoly(px + 3, pz + 2, jyInfo.poly) || !pointInPoly(px - 3, pz + 2, jyInfo.poly) || !pointInPoly(px + 3, pz - 2, jyInfo.poly)) continue;
          solarPanel(px, pz, 1, 0, 5.2, 3.4, H + 0.15, 0.45);
          placed++;
        }
      }
    }
    // 정면 입구 캐노피 + 건물명 간판
    const ed = faceEdge(jyInfo);
    const L = ed.L;
    const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
    const mx = ed.p[0] + (ed.q[0] - ed.p[0]) * 0.5, mz = ed.p[1] + (ed.q[1] - ed.p[1]) * 0.5;
    entryCanopy(ed, Math.min(9, L * 0.32), 2.6, 4.4, 0xd9d4c8, 0xf4f1e8, 2, 0xe6e1d4);
    poiSign('진양고등학교', mx + ed.nx * 0.22, 12.4, mz + ed.nz * 0.22, ed.nx, ed.nz, 8.5, 1.6);
    poiSign('진양고등학교', mx + ed.nx * 0.24, 5.2, mz + ed.nz * 0.24, ed.nx, ed.nz, 6.4, 1.15);
    // 운동장(남측)을 향한 장변에도 학교명 간판
    const se = mainEdge(jyInfo);
    if (se !== ed) {
      const sL = se.L, stx = (se.q[0] - se.p[0]) / sL, stz = (se.q[1] - se.p[1]) / sL;
      const sx = se.p[0] + stx * sL * 0.5 + se.nx * 0.22, sz = se.p[1] + stz * sL * 0.5 + se.nz * 0.22;
      poiSign('진양고등학교', sx, 13.2, sz, se.nx, se.nz, 8.5, 1.6);
    }
  }
  if (jy2Info) {
    addCorniceRing(roofDetailBatch, jy2Info.edges, jy2Info.H - 0.35, jy2Info.H + 0.28, 0.45, C(0xe3ddd2), C(0xf6f2e8), C(0xbfb8a8));
    triPoly(lotBatch, jy2Info.poly, jy2Info.H + 0.05, 0x9aa1a8, null, UPV);
    // 체육관·급식실 별관: 큰 유리 출입구
    const ed = faceEdge(jy2Info);
    const L = ed.L;
    const tx = (ed.q[0] - ed.p[0]) / L, tz = (ed.q[1] - ed.p[1]) / L;
    const mx = ed.p[0] + (ed.q[0] - ed.p[0]) * 0.5, mz = ed.p[1] + (ed.q[1] - ed.p[1]) * 0.5;
    entryCanopy(ed, 7.5, 2.2, 3.8, 0xd9d4c8, 0xf4f1e8, 2, 0xe6e1d4);
    poiSign('진양고등학교', mx + ed.nx * 0.22, 9.6, mz + ed.nz * 0.22, ed.nx, ed.nz, 5.5, 1.1);
  }
  // 학교 운동장: 인조잔디 구장 + 붉은 트랙 띠 + 스탠드 + 조명탑 (OSM 캠퍼스 남쪽 68×45m, 도로 이격 12.9m 확인)
  if (isBaseRegion && scopeOk(580, 293)) {
    const FX0 = 547, FX1 = 613, FZ0 = 272, FZ1 = 315;
    const T = 2.4; // 트랙 띠 폭
    const y = 0.055;
    // 트랙 띠 (테라코타) 4변
    const tc = C(0xb0503a);
    q4(lotBatch, [[FX0, y, FZ0], [FX1, y, FZ0], [FX1, y, FZ0 + T], [FX0, y, FZ0 + T]], tc, UPV);
    q4(lotBatch, [[FX0, y, FZ1 - T], [FX1, y, FZ1 - T], [FX1, y, FZ1], [FX0, y, FZ1]], tc, UPV);
    q4(lotBatch, [[FX0, y, FZ0], [FX0 + T, y, FZ0], [FX0 + T, y, FZ1], [FX0, y, FZ1]], tc, UPV);
    q4(lotBatch, [[FX1 - T, y, FZ0], [FX1, y, FZ0], [FX1, y, FZ1], [FX1 - T, y, FZ1]], tc, UPV);
    // 인조잔디 (turfBatch, 타일 UV)
    const GX0 = FX0 + T, GX1 = FX1 - T, GZ0 = FZ0 + T, GZ1 = FZ1 - T;
    const uvT = (x, z) => [x / 5.5, z / 5.5];
    q4(turfBatch, [[GX0, y + 0.035, GZ0], [GX1, y + 0.035, GZ0], [GX1, y + 0.035, GZ1], [GX0, y + 0.035, GZ1]], WHITE, UPV,
      [uvT(GX0, GZ0), uvT(GX1, GZ0), uvT(GX1, GZ1), uvT(GX0, GZ1)]);
    // 흰 라인 (경계·하프라인·센터서클·골박스) — lotBatch 얇은 띠
    const wc = C(0xf4f6f2), yl = y + 0.06, lw = 0.12;
    const line = (x0, z0, x1, z1) => {
      const dx = x1 - x0, dz = z1 - z0, ll = Math.hypot(dx, dz) || 1;
      const nx = (-dz / ll) * lw / 2, nz = (dx / ll) * lw / 2;
      q4(lotBatch, [[x0 + nx, yl, z0 + nz], [x0 - nx, yl, z0 - nz], [x1 - nx, yl, z1 - nz], [x1 + nx, yl, z1 + nz]], wc, UPV);
    };
    const ix0 = GX0 + 1.8, ix1 = GX1 - 1.8, iz0 = GZ0 + 1.8, iz1 = GZ1 - 1.8;
    line(ix0, iz0, ix1, iz0); line(ix1, iz0, ix1, iz1); line(ix1, iz1, ix0, iz1); line(ix0, iz1, ix0, iz0);
    const mz = (iz0 + iz1) / 2, mx = (ix0 + ix1) / 2;
    line(ix0, mz, ix1, mz);
    // 센터서클 (24각 근사)
    const cr = 4.6;
    for (let k = 0; k < 24; k++) {
      const a0 = (k / 24) * Math.PI * 2, a1 = ((k + 1) / 24) * Math.PI * 2;
      line(mx + Math.cos(a0) * cr, mz + Math.sin(a0) * cr, mx + Math.cos(a1) * cr, mz + Math.sin(a1) * cr);
    }
    // 골박스 (양 끝)
    for (const sgn of [-1, 1]) {
      const gz = sgn < 0 ? iz0 : iz1;
      const bz = gz - sgn * 4.0;
      line(mx - 7.5, gz, mx - 7.5, bz); line(mx + 7.5, gz, mx + 7.5, bz); line(mx - 7.5, bz, mx + 7.5, bz);
      // 골대 (흰 프레임)
      const gx0 = mx - 3.0, gx1 = mx + 3.0, gh = 2.0, gzz = gz + sgn * 0.15;
      beam(lotBatch, [gx0, yl, gzz], [gx0, yl + gh, gzz], 0.12, 0.12, 0xf2f4f0);
      beam(lotBatch, [gx1, yl, gzz], [gx1, yl + gh, gzz], 0.12, 0.12, 0xf2f4f0);
      beam(lotBatch, [gx0, yl + gh, gzz], [gx1, yl + gh, gzz], 0.12, 0.12, 0xf2f4f0);
    }
    // 스탠드 (남쪽辺, 3단 계단식 + 파란 좌석)
    {
      const sx0 = 556, sx1 = 604, sz = 312.5;
      for (let k = 0; k < 3; k++) {
        const z0 = sz + k * 1.05, z1 = z0 + 1.05, h = 0.5 + k * 0.52;
        addPrism(lotBatch, (sx0 + sx1) / 2, (z0 + z1) / 2, 1, 0, 0, 1, sx1 - sx0, 1.05, 0.04, h, C(0x9aa1a8), C(0x2f6fb8), C(0x8a9198));
      }
      probes.push([sx0, sz + 3.15, 'jy-stand'], [sx1, sz + 3.15, 'jy-stand']);
      // 스탠드 뒤 난간
      beam(lotBatch, [sx0, 2.05, sz + 3.15], [sx1, 2.05, sz + 3.15], 0.08, 0.08, 0xd8dce0);
      for (let x = sx0; x <= sx1 + 0.1; x += 6) beam(lotBatch, [x, 1.55, sz + 3.15], [x, 2.05, sz + 3.15], 0.07, 0.07, 0xd8dce0);
    }
    // 조명탑 2기
    for (const [lx, lz] of [[FX0 + 1.2, FZ0 + 1.2], [FX1 - 1.2, FZ0 + 1.2]]) {
      roofCylinder(lx, lz, 0.16, 0.04, 11.5, 0x9aa3ad, 6);
      addPrism(roofDetailBatch, lx, lz, 1, 0, 0, 1, 2.1, 0.55, 11.0, 12.2, C(0x8f979f), C(0xb9c0c6), C(0x8f979f));
    }
    // 운동장 주변 가로수
    addTree(544, 274, 1.3); addTree(544, 313, 1.3); addTree(616, 274, 1.3); addTree(616, 313, 1.3);
  }

  // ════════════════════════════════════════════════════════════════
  // 11) 롯데몰 진주점 — 기준선 유지 + 옥상 스카이라이트·설비 보완
  // ════════════════════════════════════════════════════════════════
  const lotteInfo = built.find((b) => b.isLotte);
  if (lotteInfo) {
    const H = lotteInfo.H;
    triPoly(lotBatch, lotteInfo.poly, H + 0.045, 0xb4b9bf, null, UPV);
    // 지붕 중앙 천창 3기
    for (let i = 0; i < 3; i++) {
      addPrism(roofDetailBatch, -575 + i * 16, -213, 1, 0, 0, 1, 11, 7, H, H + 1.9, C(0x9fb0c2), C(0xc9d6e2), C(0x8ea0b4), C(0x7b8ca0));
      addPrism(roofDetailBatch, -575 + i * 16, -213, 1, 0, 0, 1, 9.2, 5.2, H + 1.9, H + 2.25, C(0x6f89a4), C(0xa9c0d6), C(0x6f89a4));
    }
    // 옥상 실외기·기계실
    addPrism(roofDetailBatch, -548, -197, 1, 0, 0, 1, 7, 5, H, H + 2.7, C(0xb9c0c7), C(0xd6dbe0), C(0xa9b1b9));
    addPrism(roofDetailBatch, -535, -258, 1, 0, 0, 1, 9, 6, H, H + 2.4, C(0xb9c0c7), C(0xd6dbe0), C(0xa9b1b9));
    for (let i = 0; i < 4; i++) addPrism(roofDetailBatch, -590 + i * 9, -262, 1, 0, 0, 1, 2.0, 1.3, H, H + 1.1, C(0xc8cdd3), C(0xe2e6ea), C(0xb4bac1));
  }

  // ════════════════════════════════════════════════════════════════
  // 12) 진주종합경기장 (주경기장·보조경기장·인라인롤러경기장·광장·주차장)
  //   OSM 실측 위치: 중심 (-925.5, -545), OSM stadium 폴리곤 반경 약 123m
  //   모든 신규 요소는 반경 118m 이내 → 도로 이격 ≥ 10.5m (검증 스크립트 별도)
  // ════════════════════════════════════════════════════════════════
  //  (진주종합경기장은 기본 권역(hub)의 실측 좌표 전용 → 좌표를 소유한 청크에서만 만든다)
  if (isBaseRegion && scopeOk(-925.5, -545)) {
    const SCX = -925.5, SCZ = -545.0;
    const F = makeFrame(SCX, SCZ, -0.0462); // 필드 장축(남북)이 동쪽으로 약 2.65° 기울어진 OSM 실측 방향
    const R_PLAZA = 130.0, R_PLAZAZ = 118.0;
    // (a) 광장 타원 디스크 (방사형 테라코타 포장) — 장축 동서 130m·남북 118m, 도로 이격 ≥ 7.0m 검증
    {
      const N = 72;
      for (let i = 0; i < N; i++) {
        const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2;
        const p0 = F.p(Math.cos(a0) * R_PLAZA, Math.sin(a0) * R_PLAZAZ);
        const p1 = F.p(Math.cos(a1) * R_PLAZA, Math.sin(a1) * R_PLAZAZ);
        const uv0 = [0.5 + Math.cos(a0) * 0.485, 0.5 - Math.sin(a0) * 0.485];
        const uv1 = [0.5 + Math.cos(a1) * 0.485, 0.5 - Math.sin(a1) * 0.485];
        plazaBatch.tri([SCX, 0.035, SCZ], [p0[0], 0.035, p0[1]], [p1[0], 0.035, p1[1]], UPV, UPV, UPV, [0.5, 0.5], uv0, uv1, WHITE);
      }
    }
    // (b) 트랙 내부 잔디 + 축구장 (80m×176m 텍스처 매핑)
    const TR_R = 36.5, TR_HL = 42.2, LANE = 1.22, NLANE = 8;
    function ringPts(R, HL, nArc = 14, nStr = 2) {
      const pts = [];
      for (let i = 0; i < nStr; i++) pts.push([R, -HL + (2 * HL * i) / nStr]);
      for (let i = 0; i < nArc; i++) { const a = (i / nArc) * Math.PI; pts.push([Math.cos(a) * R, HL + Math.sin(a) * R]); }
      for (let i = 0; i < nStr; i++) pts.push([-R, HL - (2 * HL * i) / nStr]);
      for (let i = 0; i < nArc; i++) { const a = Math.PI + (i / nArc) * Math.PI; pts.push([Math.cos(a) * R, -HL + Math.sin(a) * R]); }
      return pts;
    }
    {
      const inner = ringPts(TR_R, TR_HL);
      const uvOf = (lx, lz) => [0.5 + lx / 80, 0.5 - lz / 176];
      const cW = C(0xffffff);
      for (let i = 0; i < inner.length; i++) {
        const a = inner[i], b = inner[(i + 1) % inner.length];
        const wa = F.p(a[0], a[1]), wb = F.p(b[0], b[1]);
        pitchBatch.tri([SCX, 0.13, SCZ], [wa[0], 0.13, wa[1]], [wb[0], 0.13, wb[1]], UPV, UPV, UPV,
          [0.5, 0.5], uvOf(a[0], a[1]), uvOf(b[0], b[1]), cW);
      }
    }
    // (c) 8레인 400m 트랙 (테라코타 우레탄) + 흰 레인 라인
    {
      const colTrack = C(0xb44a33), colTrack2 = C(0xaa412d), cw = C(0xf3f4f0);
      for (let k = 0; k < NLANE; k++) {
        const rA = ringPts(TR_R + k * LANE, TR_HL), rB = ringPts(TR_R + (k + 1) * LANE, TR_HL);
        const col = k % 2 === 0 ? colTrack : colTrack2;
        for (let i = 0; i < rA.length; i++) {
          const j = (i + 1) % rA.length;
          const a0 = F.p(rA[i][0], rA[i][1]), a1 = F.p(rA[j][0], rA[j][1]);
          const b0 = F.p(rB[i][0], rB[i][1]), b1 = F.p(rB[j][0], rB[j][1]);
          q4(lotBatch, [[a0[0], 0.07, a0[1]], [a1[0], 0.07, a1[1]], [b1[0], 0.07, b1[1]], [b0[0], 0.07, b0[1]]], col, UPV);
        }
      }
      // 레인 경계선 (흰색)
      for (let k = 0; k <= NLANE; k++) {
        const R = TR_R + k * LANE;
        const rA = ringPts(R - 0.04, TR_HL), rB = ringPts(R + 0.04, TR_HL);
        for (let i = 0; i < rA.length; i++) {
          const j = (i + 1) % rA.length;
          const a0 = F.p(rA[i][0], rA[i][1]), a1 = F.p(rA[j][0], rA[j][1]);
          const b0 = F.p(rB[i][0], rB[i][1]), b1 = F.p(rB[j][0], rB[j][1]);
          q4(lotBatch, [[a0[0], 0.098, a0[1]], [a1[0], 0.098, a1[1]], [b1[0], 0.098, b1[1]], [b0[0], 0.098, b0[1]]], cw, UPV);
        }
      }
      // 안쪽 커브 (흰 접지 띠)
      {
        const R0 = TR_R - 0.05, R1 = TR_R + 0.22;
        const rA = ringPts(R0 - 0.1, TR_HL), rB = ringPts(R1, TR_HL);
        for (let i = 0; i < rA.length; i++) {
          const j = (i + 1) % rA.length;
          const a0 = F.p(rA[i][0], rA[i][1]), a1 = F.p(rA[j][0], rA[j][1]);
          const b0 = F.p(rB[i][0], rB[i][1]), b1 = F.p(rB[j][0], rB[j][1]);
          q4(lotBatch, [[a0[0], 0.102, a0[1]], [a1[0], 0.102, a1[1]], [b1[0], 0.102, b1[1]], [b0[0], 0.102, b0[1]]], cw, UPV);
        }
      }
      // 골대 2기 (7.32m × 2.44m)
      for (const sgn of [-1, 1]) {
        const gz = sgn * 52.5;
        const pw = F.p(-3.66, gz), pW2 = F.p(3.66, gz), pb = F.p(0, gz);
        const pL = F.p(-3.66, gz + sgn * 0.1), pR = F.p(3.66, gz + sgn * 0.1);
        beam(roofBatch, [pL[0], 0.13, pL[1]], [pL[0], 2.56, pL[1]], 0.14, 0.14, 0xf4f6f6);
        beam(roofBatch, [pR[0], 0.13, pR[1]], [pR[0], 2.56, pR[1]], 0.14, 0.14, 0xf4f6f6);
        beam(roofBatch, [pL[0], 2.56, pL[1]], [pR[0], 2.56, pR[1]], 0.14, 0.14, 0xf4f6f6);
      }
    }
    // (d) 관중석 단상 (타원형 2층 구조, 20,116석 규모)
    const BOWL = { rxi: 57.0, rzi: 91.8, rxo: 80.5, rzo: 106.5 };
    const rxAt = (t) => BOWL.rxi + t * (BOWL.rxo - BOWL.rxi);
    const rzAt = (t) => BOWL.rzi + t * (BOWL.rzo - BOWL.rzi);
    const NS = 72;
    function tierRings(t0, t1, steps, y0, y1, colFn, isLower) {
      for (let k = 0; k < steps; k++) {
        const ta = t0 + ((t1 - t0) * k) / steps, tb = t0 + ((t1 - t0) * (k + 1)) / steps;
        const ya = y0 + ((y1 - y0) * k) / steps, yb = y0 + ((y1 - y0) * (k + 1)) / steps;
        const rxa = rxAt(ta), rza = rzAt(ta), rxb = rxAt(tb), rzb = rzAt(tb);
        for (let i = 0; i < NS; i++) {
          const f0 = (i / NS) * Math.PI * 2, f1 = ((i + 1) / NS) * Math.PI * 2, fm = (f0 + f1) / 2;
          const col = colFn(fm);
          // 라이저 (경기장 쪽을 바라봄)
          const pA0 = F.p(Math.cos(f0) * rxa, Math.sin(f0) * rza);
          const pA1 = F.p(Math.cos(f1) * rxa, Math.sin(f1) * rza);
          const nL0 = [-Math.cos(fm) / rxa, -Math.sin(fm) / rza];
          const nl = Math.hypot(nL0[0], nL0[1]) || 1;
          const nw = F.v(nL0[0] / nl, nL0[1] / nl);
          const nrm = [nw[0], 0, nw[1]];
          const du = (i + 1) * 0.5 + (isLower ? 0 : 3); // 좌석 타일 U (한 타일 = 4석 = 2m)
          q4(seatBatch, [[pA0[0], ya, pA0[1]], [pA1[0], ya, pA1[1]], [pA1[0], yb, pA1[1]], [pA0[0], yb, pA0[1]]], col, nrm,
            [[du, 0], [du + 0.5, 0], [du + 0.5, 1], [du, 1]]);
          // 트레드 (계단 디딤면)
          const pB0 = F.p(Math.cos(f0) * rxb, Math.sin(f0) * rzb);
          const pB1 = F.p(Math.cos(f1) * rxb, Math.sin(f1) * rzb);
          q4(lotBatch, [[pA0[0], yb, pA0[1]], [pA1[0], yb, pA1[1]], [pB1[0], yb, pB1[1]], [pB0[0], yb, pB0[1]]], 0x8f8b82, UPV);
        }
      }
    }
    // 좌석 색: 측면(동·서) 붉은 주황/빨강, 양 끝(남·북) 노랑, 상층 코너 파랑
    const seatLower = (f) => {
      const s = Math.abs(Math.sin(f));
      return s > 0.56 ? C(0xe6a41c) : C(0xd8542f);
    };
    const seatUpper = (f) => {
      const s = Math.abs(Math.sin(f));
      if (s > 0.58) return C(0xefb42a);
      if (s > 0.46) return C(0x2e6cb4);
      return C(0xc2382a);
    };
    tierRings(0.02, 0.35, 14, 0.9, 9.5, seatLower, true);
    // 콘코스 (중간 통로) t 0.35→0.44, y 9.7
    {
      for (let i = 0; i < NS; i++) {
        const f0 = (i / NS) * Math.PI * 2, f1 = ((i + 1) / NS) * Math.PI * 2;
        const a0 = F.p(Math.cos(f0) * rxAt(0.35), Math.sin(f0) * rzAt(0.35));
        const a1 = F.p(Math.cos(f1) * rxAt(0.35), Math.sin(f1) * rzAt(0.35));
        const b0 = F.p(Math.cos(f0) * rxAt(0.44), Math.sin(f0) * rzAt(0.44));
        const b1 = F.p(Math.cos(f1) * rxAt(0.44), Math.sin(f1) * rzAt(0.44));
        q4(lotBatch, [[a0[0], 9.7, a0[1]], [a1[0], 9.7, a1[1]], [b1[0], 9.7, b1[1]], [b0[0], 9.7, b0[1]]], 0xa8a39a, UPV);
        // 콘코스 앞 전면벽 (하부 티어 백월)
        q4(lotBatch, [[a0[0], 9.5, a0[1]], [a1[0], 9.5, a1[1]], [a1[0], 9.7, a1[1]], [a0[0], 9.7, a0[1]]], 0x7f7b73, UPV);
      }
    }
    tierRings(0.44, 1.0, 20, 10.0, 24.0, seatUpper, false);
    // 통로 계단 (방사형 16개)
    {
      const aisles = 16;
      for (let a = 0; a < aisles; a++) {
        const f = (a / aisles) * Math.PI * 2 + Math.PI / aisles;
        const c0 = Math.cos(f), s0 = Math.sin(f);
        const half = 0.85; // m
        for (const [tA, tB, steps, yA, yB] of [[0.02, 0.35, 14, 0.9, 9.5], [0.44, 1.0, 20, 10.0, 24.0]]) {
          for (let k = 0; k < steps; k++) {
            const ta = tA + ((tB - tA) * k) / steps, tb = tA + ((tB - tA) * (k + 1)) / steps;
            const ya = yA + ((yB - yA) * k) / steps, yb = yA + ((yB - yA) * (k + 1)) / steps;
            const rxa = rxAt(ta), rza = rzAt(ta), rxb = rxAt(tb), rzb = rzAt(tb);
            // 각도 폭: 호길이 half*2
            const dfa = half / ((rxa + rza) / 2), dfb = half / ((rxb + rzb) / 2);
            const q = (R, RZ, fa, fb, y) => [F.p(Math.cos(f - fa) * R, Math.sin(f - fa) * RZ), F.p(Math.cos(f + fa) * R, Math.sin(f + fa) * RZ)];
            const a0 = q(rxa, rza, dfa, dfa, ya), b0 = q(rxb, rzb, dfb, dfb, yb);
            // 라이저
            q4(lotBatch, [[a0[0][0], ya, a0[0][1]], [a0[1][0], ya, a0[1][1]], [a0[1][0], yb, a0[1][1]], [a0[0][0], yb, a0[0][1]]], 0xaaa69d, null);
            // 디딤면
            q4(lotBatch, [[a0[0][0], yb, a0[0][1]], [a0[1][0], yb, a0[1][1]], [b0[1][0], yb, b0[1][1]], [b0[0][0], yb, b0[0][1]]], 0xbcb8ae, UPV);
          }
        }
      }
    }
    // (e) 외벽 (전체 높이 24m, 스타디움 외벽 모듈) + 코니스 + 기둥
    {
      const AW = { rx: 80.5, rz: 106.5 };
      for (let i = 0; i < NS; i++) {
        const f0 = (i / NS) * Math.PI * 2, f1 = ((i + 1) / NS) * Math.PI * 2, fm = (f0 + f1) / 2;
        const p = F.p(Math.cos(f0) * AW.rx, Math.sin(f0) * AW.rz);
        const q = F.p(Math.cos(f1) * AW.rx, Math.sin(f1) * AW.rz);
        const nL = [Math.cos(fm) / AW.rx, Math.sin(fm) / AW.rz];
        const nl = Math.hypot(nL[0], nL[1]) || 1;
        const nw = F.v(nL[0] / nl, nL[1] / nl);
        wall(facadeBatch, p, q, nw[0], nw[1], 0, 24.0, 0.06, FC[7], WHITE);
        // 상단 파라펫 캡
        const q2 = F.p(Math.cos(f1) * (AW.rx + 0.9), Math.sin(f1) * (AW.rz + 0.9));
        const p2 = F.p(Math.cos(f0) * (AW.rx + 0.9), Math.sin(f0) * (AW.rz + 0.9));
        q4(lotBatch, [[p[0], 24.0, p[1]], [q[0], 24.0, q[1]], [q2[0], 24.35, q2[1]], [p2[0], 24.35, p2[1]]], 0xd9d2c2, [0, 1, 0]);
        q4(lotBatch, [[p2[0], 24.35, p2[1]], [q2[0], 24.35, q2[1]], [q2[0], 24.0, q2[1]], [p[0], 24.0, p[1]]], 0xbfb8a8, [nw[0], 0, nw[1]]);
      }
      // 1층 콘코스 발코니 슬래브 링 (8.2m)
      for (let i = 0; i < NS; i++) {
        const f0 = (i / NS) * Math.PI * 2, f1 = ((i + 1) / NS) * Math.PI * 2;
        const p = F.p(Math.cos(f0) * AW.rx, Math.sin(f0) * AW.rz);
        const q = F.p(Math.cos(f1) * AW.rx, Math.sin(f1) * AW.rz);
        const p2 = F.p(Math.cos(f0) * (AW.rx + 1.3), Math.sin(f0) * (AW.rz + 1.3));
        const q2 = F.p(Math.cos(f1) * (AW.rx + 1.3), Math.sin(f1) * (AW.rz + 1.3));
        q4(lotBatch, [[p[0], 8.35, p[1]], [q[0], 8.35, q[1]], [q2[0], 8.35, q2[1]], [p2[0], 8.35, p2[1]]], 0xd8d1c1, UPV);
        q4(lotBatch, [[p[0], 8.05, p[1]], [q[0], 8.05, q[1]], [q2[0], 8.05, q2[1]], [p2[0], 8.05, p2[1]]], 0xa39c8e, [0, -1, 0]);
      }
      // 외부 원형 기둥 25개 (P1 레벨 피어)
      for (let i = 0; i < 25; i++) {
        const f = (i / 25) * Math.PI * 2 + 0.06;
        const pw = F.p(Math.cos(f) * (AW.rx + 1.6), Math.sin(f) * (AW.rz + 1.6));
        roofCylinder(pw[0], pw[1], 0.42, 0.05, 8.05, 0xe6e0d2, 8);
      }
    }
    // (f) 흰색 막구조 지붕 (유등 형태) — 타원 고리 + 방사 리브
    const ROOF = { rxo: 82.5, rzo: 108.2, rxi: 52.0, rzi: 66.0 };
    const roofY = (t, f) => {
      const sm = t * t * (3 - 2 * t);
      return 25.7 + 8.9 * sm - 3.0 * sm * Math.sin(f) * Math.sin(f);
    };
    {
      const RT = 6;
      const colW = C(0xf6f7f6), colEdge = C(0xe4e7e8);
      const pt = (t, f) => {
        const rx = ROOF.rxo + t * (ROOF.rxi - ROOF.rxo), rz = ROOF.rzo + t * (ROOF.rzi - ROOF.rzo);
        const w = F.p(Math.cos(f) * rx, Math.sin(f) * rz);
        return [w[0], roofY(t, f), w[1]];
      };
      for (let i = 0; i < NS; i++) {
        const f0 = (i / NS) * Math.PI * 2, f1 = ((i + 1) / NS) * Math.PI * 2;
        for (let k = 0; k < RT; k++) {
          const t0 = k / RT, t1 = (k + 1) / RT;
          const a = pt(t0, f0), b = pt(t0, f1), c = pt(t1, f1), d = pt(t1, f0);
          const shade = 0.9 + 0.1 * (k / RT);
          q4(roofBatch, [a, b, c, d], new THREE.Color(shade, shade, shade), UPV);
        }
        // 외곽 처마 파시아 (베이지)
        const e0 = pt(0, f0), e1 = pt(0, f1);
        const ow = 1.1;
        const g0 = F.p(Math.cos(f0) * (ROOF.rxo + 0.1), Math.sin(f0) * (ROOF.rzo + 0.1));
        const g1 = F.p(Math.cos(f1) * (ROOF.rxo + 0.1), Math.sin(f1) * (ROOF.rzo + 0.1));
        const nL = [Math.cos((f0 + f1) / 2) / ROOF.rxo, Math.sin((f0 + f1) / 2) / ROOF.rzo];
        const nl = Math.hypot(nL[0], nL[1]) || 1; const nw = F.v(nL[0] / nl, nL[1] / nl);
        q4(lotBatch, [[g0[0], 24.6, g0[1]], [g1[0], 24.6, g1[1]], [g1[0], 25.9, g1[1]], [g0[0], 25.9, g0[1]]], 0xd6cfbf, [nw[0], 0, nw[1]]);
        // 안쪽 개구부 처마 (흰 막)
        const m0 = pt(1, f0), m1 = pt(1, f1);
        const iL = [-Math.cos((f0 + f1) / 2), -Math.sin((f0 + f1) / 2)];
        const nwi = F.v(iL[0], iL[1]);
        q4(roofBatch, [[m0[0], m0[1] - 1.3, m0[2]], [m1[0], m1[1] - 1.3, m1[2]], [m1[0], m1[1], m1[2]], [m0[0], m0[1], m0[2]]], 0xeceeee, [nwi[0], 0, nwi[1]]);
      }
      // 방사형 지붕 리브 (32개)
      for (let r = 0; r < 32; r++) {
        const f = (r / 32) * Math.PI * 2;
        const df = 0.011;
        for (let k = 0; k < RT; k++) {
          const t0 = 0.04 + (k / RT) * 0.92, t1 = 0.04 + ((k + 1) / RT) * 0.92;
          const a = pt(t0, f - df), b = pt(t0, f + df), c = pt(t1, f + df), d = pt(t1, f - df);
          q4(roofBatch, [[a[0], a[1] + 0.22, a[2]], [b[0], b[1] + 0.22, b[2]], [c[0], c[1] + 0.22, c[2]], [d[0], d[1] + 0.22, d[2]]], 0xffffff, UPV);
        }
      }
    }
    // (g) 새들아치 2기 (상모돌리기 이미지, 최고 45.1m) — 지붕 위 백색 트러스 아치
    {
      const archX = 29;
      const Zend = 103;
      for (const sgn of [-1, 1]) {
        const lx = sgn * archX;
        const N = 14;
        const chordTop = (z) => 25.9 + 19.2 * Math.cos((z / Zend) * Math.PI / 2); // 중앙 45.1m
        const chordBot = (z) => 25.9 + 14.0 * Math.cos((z / Zend) * Math.PI / 2);
        const P3 = (x, y, z) => { const w = F.p(x, z); return [w[0], y, w[1]]; };
        let prevT = null, prevB = null;
        for (let i = 0; i <= N; i++) {
          const z = -Zend + (2 * Zend * i) / N;
          const pT = P3(lx, chordTop(z), z), pB = P3(lx, chordBot(z), z);
          if (prevT) {
            beam(roofBatch, prevT, pT, 0.72, 0.72, 0xf3f5f6);
            beam(roofBatch, prevB, pB, 0.5, 0.5, 0xe8ecee);
            // 웨브 대각재
            if (i % 2 === 0) beam(roofBatch, prevB, pT, 0.3, 0.3, 0xe1e6e9);
            else beam(roofBatch, prevT, pB, 0.3, 0.3, 0xe1e6e9);
            // 수직재
            if (i % 2 === 0) beam(roofBatch, pB, pT, 0.24, 0.24, 0xdde2e6);
          }
          prevT = pT; prevB = pB;
        }
      }
    }
    // (h) 조명탑 4기
    for (const [mx, mz] of [[-66, -82], [66, -82], [-66, 82], [66, 82]]) {
      const w = F.p(mx, mz);
      roofCylinder(w[0], w[1], 0.95, 0.05, 21, 0x9aa3ad, 8);
      roofCylinder(w[0], w[1], 0.58, 21, 18.5, 0xaab2bb, 8);
      // 헤드 (경기장 중심을 향함)
      const dx = SCX - w[0], dz = SCZ - w[1];
      const dl = Math.hypot(dx, dz) || 1;
      const nx = dx / dl, nz = dz / dl, tx = -nz, tz = nx;
      const hx = w[0] + nx * 0.2, hz = w[1] + nz * 0.2;
      addPrism(roofDetailBatch, hx, hz, tx, tz, nx, nz, 10.5, 1.3, 36.0, 41.2, C(0x7f8a96), C(0xaab3bd), C(0x6f7a86));
      // 램프 4×2 (밝은 백색 패널)
      for (let r = 0; r < 2; r++) for (let c2 = 0; c2 < 4; c2++) {
        const off = 1.4 + r * 2.2, lat = (-1.5 + c2) * 2.3;
        const px = hx + nx * 0.72 + tx * lat, pz = hz + nz * 0.72 + tz * lat;
        const p = [px - tx * 0.95, 40.7 - off, pz - tz * 0.95];
        q4(lotBatch, [[p[0], p[1], p[2]], [p[0] + tx * 1.9, p[1], p[2] + tz * 1.9], [p[0] + tx * 1.9, p[1] + 1.6, p[2] + tz * 1.9], [p[0], p[1] + 1.6, p[2]]], 0xfff8e2, [nx, 0, nz]);
      }
    }
    // (i) 전광판 (북측 상층 단상 뒤편 — 남쪽 경기장을 향함)
    {
      const wz = -103.6;
      const w0 = F.p(0, wz);
      const tF = F.v(1, 0), nF = F.v(0, 1);
      addPrism(roofDetailBatch, w0[0], w0[1], tF[0], tF[1], nF[0], nF[1], 16.5, 1.2, 23.2, 31.4, C(0x2c3138), C(0x3d434c), C(0x22262c));
      const fn = F.v(0, 1); // 남쪽(+local z) 법선
      const bg = F.p(0, wz + 0.64);
      const uvN = { u0: 0, v0: 0, u1: 1, v1: 1 };
      signQuad(lotBatch, bg[0], 27.4, bg[1], fn[0], fn[1], 15.0, 6.0, uvN, 0x10261c);
      signQuad(brandBatch, bg[0] + fn[0] * 0.06, 27.4, bg[1] + fn[1] * 0.06, fn[0], fn[1], 14.0, 3.5, BC[5], 0xffffff);
      for (const sd of [-1, 1]) {
        const p0 = F.p(sd * 6.5, wz - 1.4);
        beam(roofDetailBatch, [p0[0], 21.5, p0[1]], [p0[0], 23.6, p0[1]], 0.3, 0.3, 0x8f99a4);
      }
    }
    // (j) 경기장 간판: 남측 메인 입면 '진주종합경기장' + JINJU STADIUM, 동측(주차장 방면)
    //     곡면 외벽을 따라 6분할해 휘어 붙인다(간판 끝이 벽에 파묻히지 않게).
    {
      const ARX = 80.5, ARZ = 106.5;
      const signArc = (phiDeg, widthM, y, h, cell, col) => {
        const fc = (phiDeg * Math.PI) / 180;
        const px = Math.cos(fc) * ARX, pz = Math.sin(fc) * ARZ;
        const dphi = widthM / Math.max(12, Math.hypot(px, pz)); // 호 길이 기준 각폭
        const SEG = 6;
        // 짙은 남색 간판판(가독성) — 글자보다 조금 크게
        const plateQ = (pp, hh, off, cc) => {
          for (let k = 0; k < SEG; k++) {
            const f0 = fc - dphi / 2 + (dphi * k) / SEG, f1 = fc - dphi / 2 + (dphi * (k + 1)) / SEG;
            const p0 = F.p(Math.cos(f0) * ARX, Math.sin(f0) * ARZ), p1 = F.p(Math.cos(f1) * ARX, Math.sin(f1) * ARZ);
            const nL = [Math.cos((f0 + f1) / 2) / ARX, Math.sin((f0 + f1) / 2) / ARZ];
            const nl = Math.hypot(nL[0], nL[1]) || 1;
            const nw = F.v(nL[0] / nl, nL[1] / nl);
            const a = [p1[0] + nw[0] * off, y - hh / 2, p1[1] + nw[1] * off];
            const b = [p0[0] + nw[0] * off, y - hh / 2, p0[1] + nw[1] * off];
            q4(pp, [a, b, [b[0], y + hh / 2, b[2]], [a[0], y + hh / 2, a[2]]], cc, [nw[0], 0, nw[1]]);
          }
        };
        plateQ(lotBatch, h + 1.0, 0.2, 0x143050);
        for (let k = 0; k < SEG; k++) {
          const f0 = fc - dphi / 2 + (dphi * k) / SEG, f1 = fc - dphi / 2 + (dphi * (k + 1)) / SEG;
          const p0 = F.p(Math.cos(f0) * ARX, Math.sin(f0) * ARZ), p1 = F.p(Math.cos(f1) * ARX, Math.sin(f1) * ARZ);
          const nL = [Math.cos((f0 + f1) / 2) / ARX, Math.sin((f0 + f1) / 2) / ARZ];
          const nl = Math.hypot(nL[0], nL[1]) || 1;
          const nw = F.v(nL[0] / nl, nL[1] / nl);
          // phi 감소 방향이 외부에서 볼 때 좌→우 (p1=왼쪽, p0=오른쪽)
          // k=0 세그먼트가 외부에서 볼 때 가장 오른쪽이므로 좌→우 = k 감소 방향으로 U를 매긴다.
          // (기존에는 k 증가 방향·세그먼트 안 U가 모두 뒤집혀 간판이 거울상으로 보였음)
          const off = 0.27;
          const a = [p1[0] + nw[0] * off, y - h / 2, p1[1] + nw[1] * off];
          const b = [p0[0] + nw[0] * off, y - h / 2, p0[1] + nw[1] * off];
          const du = (cell.u1 - cell.u0) / SEG;
          const uL = cell.u0 + du * (SEG - 1 - k), uR = cell.u0 + du * (SEG - k);
          q4(brandBatch, [a, b, [b[0], y + h / 2, b[2]], [a[0], y + h / 2, a[2]]], col, [nw[0], 0, nw[1]],
            [[uL, cell.v0], [uR, cell.v0], [uR, cell.v1], [uL, cell.v1]]);
        }
      };
      signArc(90, 24, 12.9, 6.0, BC[5], 0xffffff);
      signArc(90, 13, 9.0, 3.1, BC[6], 0xffffff);
      signArc(0, 19, 12.7, 4.75, BC[5], 0xffffff);
      signArc(0, 10.5, 9.15, 2.5, BC[6], 0xffffff);
    }
    // (k) 남측 진입 광장: 국기 게양대 8기 + 진입 기둥 + 광장 가로수
    {
      for (let i = 0; i < 8; i++) {
        const lx = -28 + i * 8;
        const w = F.p(lx, 110.5);
        roofCylinder(w[0], w[1], 0.11, 0.05, 13, 0xd0d5da, 6);
        const fcol = [0xd83a3a, 0x2f5fbf, 0xffffff, 0xe8a81c, 0xd83a3a, 0x2f5fbf, 0xffffff, 0xe8a81c][i];
        addPrism(roofDetailBatch, w[0] + 0.75, w[1], 1, 0, 0, 1, 1.4, 0.03, 10.9, 11.8, C(fcol), C(fcol), C(fcol));
      }
      for (const sd of [-1, 1]) {
        const w = F.p(sd * 27, 113.5);
        addPrism(roofDetailBatch, w[0], w[1], 1, 0, 0, 1, 2.2, 2.2, 0.05, 7.2, C(0xdad3c3), C(0xefe9db), C(0xcfc8b8));
        probes.push([w[0], w[1], 'stadium-gate']);
      }
      for (const [lxg, lzg] of [[-28, 110.5], [28, 110.5]]) { const wg = F.p(lxg, lzg); probes.push([wg[0], wg[1], 'stadium-flag']); }
      for (let k = 0; k < 20; k++) {
        const f = (k / 20) * Math.PI * 2 + 0.16;
        if (Math.sin(f) > 0.82) continue; // 남측 진입로 비움
        const w = F.p(Math.cos(f) * 124.5, Math.sin(f) * 113.0);
        addTree(w[0], w[1], 1.5);
      }
    }
    // (l) 서측 주차장 (OSM parking 1091739342 — 도로 이격 100m+ 확인)
    {
      const poly = [[-1071, -605], [-1045, -597], [-1048, -579], [-1054, -555], [-1053, -532], [-1050, -513], [-1040, -484], [-1029, -462], [-1010, -442], [-1025, -425], [-1049, -447], [-1065, -469], [-1075, -500], [-1079, -537], [-1082, -566], [-1079, -586]];
      triPoly(parkBatch, poly, 0.05, WHITE, (x, z) => [x / 2.7, z / 5.2]);
    }
    // (m) 보조경기장 (OSM pitch 631895483: x -1176..-1093, z -729..-613) — 400m 6레인 축소 트랙 + 인조잔디 + 550석 스탠드
    {
      const AX = -1134.5, AZ = -671.0;
      const AF = makeFrame(AX, AZ, 0);
      const R0 = 25, LHL = 22, laneW = 1.0, lanes = 6;
      const rPts = (R) => {
        const pts = [];
        for (let i = 0; i < 2; i++) pts.push([R, -LHL + 2 * LHL * i]);
        for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI; pts.push([Math.cos(a) * R, LHL + Math.sin(a) * R]); }
        for (let i = 0; i < 2; i++) pts.push([-R, LHL - 2 * LHL * i]);
        for (let i = 0; i < 12; i++) { const a = Math.PI + (i / 12) * Math.PI; pts.push([Math.cos(a) * R, -LHL + Math.sin(a) * R]); }
        return pts;
      };
      const colT = C(0xb44a33), colW = C(0xf3f4f0);
      for (let k = 0; k < lanes; k++) {
        const rA = rPts(R0 + k * laneW), rB = rPts(R0 + (k + 1) * laneW);
        for (let i = 0; i < rA.length; i++) {
          const j = (i + 1) % rA.length;
          const a0 = AF.p(rA[i][0], rA[i][1]), a1 = AF.p(rA[j][0], rA[j][1]);
          const b0 = AF.p(rB[i][0], rB[i][1]), b1 = AF.p(rB[j][0], rB[j][1]);
          q4(lotBatch, [[a0[0], 0.07, a0[1]], [a1[0], 0.07, a1[1]], [b1[0], 0.07, b1[1]], [b0[0], 0.07, b0[1]]], colT, UPV);
        }
      }
      for (let k = 0; k <= lanes; k++) {
        const R = R0 + k * laneW;
        const rA = rPts(R - 0.045), rB = rPts(R + 0.045);
        for (let i = 0; i < rA.length; i++) {
          const j = (i + 1) % rA.length;
          const a0 = AF.p(rA[i][0], rA[i][1]), a1 = AF.p(rA[j][0], rA[j][1]);
          const b0 = AF.p(rB[i][0], rB[i][1]), b1 = AF.p(rB[j][0], rB[j][1]);
          q4(lotBatch, [[a0[0], 0.095, a0[1]], [a1[0], 0.095, a1[1]], [b1[0], 0.095, b1[1]], [b0[0], 0.095, b0[1]]], colW, UPV);
        }
      }
      // 인조잔디 필드 (트랙 안쪽, 타일 UV)
      {
        const inner = rPts(R0);
        const uvT = (lx, lz) => [lx / 5.5, lz / 5.5];
        const cW = C(0xffffff);
        for (let i = 0; i < inner.length; i++) {
          const a = inner[i], b = inner[(i + 1) % inner.length];
          const wa = AF.p(a[0], a[1]), wb = AF.p(b[0], b[1]);
          turfBatch.tri([AX, 0.115, AZ], [wa[0], 0.115, wa[1]], [wb[0], 0.115, wb[1]], UPV, UPV, UPV,
            [0, 0], uvT(a[0], a[1]), uvT(b[0], b[1]), cW);
        }
        // 흰 필드 라인 (36×22m)
        const LW = [[-18, -11, 18, -11], [18, -11, 18, 11], [18, 11, -18, 11], [-18, 11, -18, -11], [-18, 0, 18, 0]];
        for (const [x0, z0, x1, z1] of LW) {
          const a = AF.p(x0, z0), b = AF.p(x1, z1);
          const dx = b[0] - a[0], dz = b[1] - a[1], ll = Math.hypot(dx, dz) || 1;
          const nx = (-dz / ll) * 0.07, nz = (dx / ll) * 0.07;
          q4(lotBatch, [[a[0] + nx, 0.135, a[1] + nz], [a[0] - nx, 0.135, a[1] - nz], [b[0] - nx, 0.135, b[1] - nz], [b[0] + nx, 0.135, b[1] + nz]], 0xf4f6f2, UPV);
        }
      }
      // 스탠드 (동측, 6단 + 파란 좌석 + 지붕 캐노피)
      {
        const sx = 33.5;
        for (let k = 0; k < 6; k++) {
          const x0 = sx + k * 1.15, x1 = x0 + 1.15, h = 0.7 + k * 0.62;
          const cc = AF.p((x0 + x1) / 2, 0);
          addPrism(lotBatch, cc[0], cc[1], 0, 1, 1, 0, 44, 1.15, 0.04, h, C(0x9aa1a8), C(0x2f6fb8), C(0x8a9198));
        }
        const cw0 = AF.p(sx + 3.4, -23), cw1 = AF.p(sx + 3.4, 23);
        for (const sd of [-1, 1]) {
          const pp = AF.p(sx + 3.4, sd * 20);
          roofCylinder(pp[0], pp[1], 0.14, 0.04, 6.4, 0x9aa3ad, 6);
        }
        // 얇은 흰 캐노피
        const c0 = AF.p(sx - 0.5, -22), c1 = AF.p(sx - 0.5, 22);
        const c2 = AF.p(sx + 5.2, 22), c3 = AF.p(sx + 5.2, -22);
        q4(roofBatch, [[c0[0], 6.4, c0[1]], [c1[0], 6.4, c1[1]], [c2[0], 6.9, c2[1]], [c3[0], 6.9, c3[1]]], 0xf2f4f5, UPV);
        q4(roofBatch, [[c0[0], 6.15, c0[1]], [c1[0], 6.15, c1[1]], [c1[0], 6.4, c1[1]], [c0[0], 6.4, c0[1]]], 0xd6dbdf, [1, 0, 0]);
      }
      // 보조경기장 간판
      const sg = AF.p(0, 55.6);
      signQuad(brandBatch, sg[0], 3.2, sg[1], 0, 1, 14, 3.5, BC[5], 0xffffff);
    }
    // (n) 인라인롤러경기장 (OSM poly 473325146: x -1136..-1091, z -450..-350) — 200m 오벌 트랙
    {
      const IX = -1113.5, IZ = -400.0;
      const IF = makeFrame(IX, IZ, 0.0);
      const R0 = 11, LHL = 32, wTrack = 6;
      const rPts = (R) => {
        const pts = [];
        for (let i = 0; i < 2; i++) pts.push([R, -LHL + 2 * LHL * i]);
        for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI; pts.push([Math.cos(a) * R, LHL + Math.sin(a) * R]); }
        for (let i = 0; i < 2; i++) pts.push([-R, LHL - 2 * LHL * i]);
        for (let i = 0; i < 10; i++) { const a = Math.PI + (i / 10) * Math.PI; pts.push([Math.cos(a) * R, -LHL + Math.sin(a) * R]); }
        return pts;
      };
      const rA = rPts(R0), rB = rPts(R0 + wTrack);
      // 센터 코트
      triPoly(lotBatch, rA.map(([x, z]) => IF.p(x, z)), 0.06, 0xb9c0c4);
      // 트랙 밴드
      for (let i = 0; i < rA.length; i++) {
        const j = (i + 1) % rA.length;
        const a0 = IF.p(rA[i][0], rA[i][1]), a1 = IF.p(rA[j][0], rA[j][1]);
        const b0 = IF.p(rB[i][0], rB[i][1]), b1 = IF.p(rB[j][0], rB[j][1]);
        q4(lotBatch, [[a0[0], 0.08, a0[1]], [a1[0], 0.08, a1[1]], [b1[0], 0.08, b1[1]], [b0[0], 0.08, b0[1]]], 0x6f7a88, UPV);
      }
      // 안쪽·바깥 흰 라인
      for (const R of [R0, R0 + wTrack]) {
        const lA = rPts(R - 0.08), lB = rPts(R + 0.08);
        for (let i = 0; i < lA.length; i++) {
          const j = (i + 1) % lA.length;
          const a0 = IF.p(lA[i][0], lA[i][1]), a1 = IF.p(lA[j][0], lA[j][1]);
          const b0 = IF.p(lB[i][0], lB[i][1]), b1 = IF.p(lB[j][0], lB[j][1]);
          q4(lotBatch, [[a0[0], 0.105, a0[1]], [a1[0], 0.105, a1[1]], [b1[0], 0.105, b1[1]], [b0[0], 0.105, b0[1]]], 0xf3f4f0, UPV);
        }
      }
      // 서측 소형 스탠드 (4단) + 캐노피
      for (let k = 0; k < 4; k++) {
        const cc = IF.p(-(R0 + wTrack + 1.2 + k * 1.0), 0);
        addPrism(lotBatch, cc[0], cc[1], 0, 1, 1, 0, 26, 1.0, 0.04, 0.7 + k * 0.6, C(0x9aa1a8), C(0xc74a3a), C(0x8a9198));
      }
      for (const sd of [-1, 1]) { const pp = IF.p(-(R0 + wTrack + 2.4), sd * 12); roofCylinder(pp[0], pp[1], 0.12, 0.04, 5.2, 0x9aa3ad, 6); }
      {
        const c0 = IF.p(-(R0 + wTrack + 0.4), -14), c1 = IF.p(-(R0 + wTrack + 0.4), 14);
        const c2 = IF.p(-(R0 + wTrack + 4.4), 14), c3 = IF.p(-(R0 + wTrack + 4.4), -14);
        q4(roofBatch, [[c0[0], 5.3, c0[1]], [c1[0], 5.3, c1[1]], [c2[0], 5.7, c2[1]], [c3[0], 5.7, c3[1]]], 0xeef1f3, UPV);
      }
      const sg = IF.p(0, 49.5);
      signQuad(brandBatch, sg[0], 2.6, sg[1], 0, 1, 8.5, 2.1, BC[6], 0xffffff);
    }
    // (o) 생활체육시설: 테니스장(5면)·농구장·풋살장·배드민턴장 — OSM green 위에 코트 포장 + 라인
    {
      const rectCourt = (x0, x1, z0, z1, col, lines) => {
        q4(lotBatch, [[x0, 0.062, z0], [x1, 0.062, z0], [x1, 0.062, z1], [x0, 0.062, z1]], col, UPV);
        for (const [a, b, c, d] of lines) {
          const dx = b - a, dz = d - c, ll = Math.hypot(dx, dz) || 1;
          const nx = (-dz / ll) * 0.06, nz = (dx / ll) * 0.06;
          q4(lotBatch, [[a + nx, 0.085, c + nz], [a - nx, 0.085, c - nz], [b - nx, 0.085, d - nz], [b + nx, 0.085, d + nz]], 0xf4f6f2, UPV);
        }
      };
      // 테니스장 (파란 하드코트) x -1173..-1088, z -579..-538
      for (let k = 0; k < 5; k++) {
        const x0 = -1172 + k * 16.8, x1 = x0 + 15.0;
        const z0 = -576.5, z1 = -540.5;
        rectCourt(x0, x1, z0, z1, 0x2f6f9f, [
          [x0 + 1.2, x1 - 1.2, z0 + 1.0, z0 + 1.0], [x0 + 1.2, x1 - 1.2, z1 - 1.0, z1 - 1.0],
          [x0 + 1.2, x0 + 1.2, z0 + 1.0, z1 - 1.0], [x1 - 1.2, x1 - 1.2, z0 + 1.0, z1 - 1.0],
          [x0 + 1.2, x1 - 1.2, (z0 + z1) / 2, (z0 + z1) / 2],
        ]);
      }
      // 농구장 (x -1124..-1084, z -526..-485) — 청록 코트 2면
      rectCourt(-1123, -1106, -525, -486, 0x3c7f76, [
        [-1123, -1106, -525, -525], [-1123, -1106, -486, -486], [-1123, -1123, -525, -486], [-1106, -1106, -525, -486],
      ]);
      rectCourt(-1104, -1085, -525, -486, 0x3c7f76, [
        [-1104, -1085, -525, -525], [-1104, -1085, -486, -486], [-1104, -1104, -525, -486], [-1085, -1085, -525, -486],
      ]);
      // 풋살장 (x -1163..-1130, z -526..-480) — 인조잔디 밝은 초록
      rectCourt(-1161, -1131, -524, -481, 0x4f9140, [
        [-1161, -1131, -524, -524], [-1161, -1131, -481, -481], [-1161, -1161, -524, -481], [-1131, -1131, -524, -481],
      ]);
      // 배드민턴장 (x -1159..-1140, z -477..-460) — 녹색 2면
      rectCourt(-1158, -1141, -476, -461, 0x2f7d5a, [
        [-1158, -1141, -476, -476], [-1158, -1141, -461, -461], [-1158, -1158, -476, -461], [-1141, -1141, -476, -461],
      ]);
    }
  }

  // ════════════════════════════════════════════════════════════════
  // 13) 진주화평교회 — 경남 진주시 충무공동 소호로 80 (OSM way 991629865)
  //   실제 외관(2014 준공 사진·지도·교회 홈페이지 시설 안내 기반):
  //   북측 주차장을 향한 정면. 왼쪽(동측) 청록 유리 커튼월 + 브라운 루버 띠,
  //   중앙 장밋빛 화강암 타워 위 푸른 유리 크라운과 흰십자가(높이 약 39m),
  //   오른쪽 회색 패널의 세로 슬릿창 4층 날개 + 서측 돌출 녹화지붕 날개.
  // ════════════════════════════════════════════════════════════════
  const churchInfo = built.find((b) => b.lmKind === 'church');
  if (churchInfo) {
    // 로컬 좌표: u = 정면 북쪽에서 볼 때 왼쪽(동)→오른쪽(서), v = 건물 안쪽(남)
    // OSM 폴리곤 실측 꼭짓점 (-893.75,255.01)→(-921.11,256.38) 기준
    const CH = { ox: -893.75, oz: 255.01, ux: -0.99875, uz: 0.05001, vx: 0.05001, vz: 0.99875 };
    const CP = (u, v) => [CH.ox + CH.ux * u + CH.vx * v, CH.oz + CH.uz * u + CH.vz * v];
    const CV = (u, v) => [CH.ux * u + CH.vx * v, CH.uz * u + CH.vz * v];
    const cwall = (uA, vA, uB, vB, y0, y1, cellIdx, bayW, modH, tint, nlu, nlv, off = 0.09) => {
      const p = CP(uA, vA), q = CP(uB, vB);
      const n = CV(nlu, nlv);
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (L < 0.05 || y1 - y0 < 0.2) return;
      const nb = Math.max(1, Math.round(L / bayW));
      const rows = Math.max(1, Math.round((y1 - y0) / modH));
      const rh = (y1 - y0) / rows;
      const cell = FC[cellIdx];
      for (let k = 0; k < nb; k++) {
        const t0 = k / nb, t1 = (k + 1) / nb;
        const p0 = [p[0] + (q[0] - p[0]) * t0, p[1] + (q[1] - p[1]) * t0];
        const p1 = [p[0] + (q[0] - p[0]) * t1, p[1] + (q[1] - p[1]) * t1];
        for (let r = 0; r < rows; r++) wall(facadeBatch, p0, p1, n[0], n[1], y0 + r * rh, y0 + (r + 1) * rh, off, cell, tint);
      }
    };
    const cflat = (uA, vA, uB, vB, y0, y1, col, nlu, nlv, off = 0.1) => {
      const p = CP(uA, vA), q = CP(uB, vB);
      const n = CV(nlu, nlv);
      const ox = n[0] * off, oz = n[1] * off;
      const pts = [
        [p[0] + ox, y0, p[1] + oz], [q[0] + ox, y0, q[1] + oz],
        [q[0] + ox, y1, q[1] + oz], [p[0] + ox, y1, p[1] + oz],
      ];
      q4(lotBatch, pts, C(col), [n[0], 0, n[1]]);
    };
    const croof = (u0, u1, v0, v1, y, col) => {
      const a = CP(u0, v0), b = CP(u1, v0), c = CP(u1, v1), d = CP(u0, v1);
      q4(lotBatch, [[a[0], y, a[1]], [b[0], y, b[1]], [c[0], y, c[1]], [d[0], y, d[1]]], C(col), UPV);
    };
    const cprism = (u, v, wU, dV, y0, y1, top, side, bottom, batch = roofDetailBatch) => {
      const p = CP(u, v);
      const t = CV(1, 0), n = CV(0, 1);
      addPrism(batch, p[0], p[1], t[0], t[1], n[0], n[1], wU, dV, y0, y1, C(side ?? top), C(top), C(bottom ?? side ?? top));
    };
    const beamW = (uA, vA, yA, uB, vB, yB, w, h, col, batch = lotBatch) => {
      const a = CP(uA, vA), b = CP(uB, vB);
      beam(batch, [a[0], yA, a[1]], [b[0], yB, b[1]], w, h, col);
    };
    const WHT = WHITE;
    const NORTH = [0, -1], SOUTH = [0, 1], EAST = [-1, 0], WEST = [1, 0];

    // ── 1) 동측(화면 왼쪽) 청록 유리 커튼월 날개 + 브라운 루버 띠 + 간판 파라펫 (u 0..10) ──
    cwall(0, -0.01, 8.3, -0.01, 0.05, 19.15, 8, 2.1, 4.2, WHT, NORTH[0], NORTH[1], 0.08);
    cwall(8.3, -0.05, 10.0, -0.05, 0.12, 21.1, 9, 1.7, 4.2, WHT, NORTH[0], NORTH[1], 0.10);
    cflat(0, -0.02, 10.0, -0.02, 19.15, 21.1, 0xa8aaac, NORTH[0], NORTH[1], 0.11);
    cwall(0, 0, 0, 12.15, 0.05, 19.15, 8, 2.1, 4.2, WHT, EAST[0], EAST[1], 0.08);
    cflat(0, 0, 0, 12.15, 19.15, 21.1, 0xa8aaac, EAST[0], EAST[1], 0.11);
    cwall(0, 12.15, 8.44, 12.15, 0, 21.1, 11, 2.7, 4.2, WHT, SOUTH[0], SOUTH[1], 0.07);
    croof(0, 10.0, 0, 12.15, 21.12, 0x7d848d);
    // 파라펫 은색 가로 트림 · 상부 캡 · 유리/루버 경계 흰 멀리언
    cflat(0, -0.18, 10.0, -0.18, 19.0, 19.2, 0xd8dde2, NORTH[0], NORTH[1], 0.12);
    cprism(5.0, -0.16, 10.15, 0.62, 21.1, 21.44, 0xe2e7eb, 0xc4ccd4, 0xaab3bc);
    cprism(8.3, -0.19, 0.22, 0.28, 0.1, 21.08, 0xe6eaee, 0xcfd6dd, 0xb7c0c9);

    // 간판: 정면 상단 회색 파라펫의 흰 글자 '진주화평교회' (UV 좌우반전 없음 검증 대상)
    {
      const sp = CP(4.35, -0.24);
      const sn = CV(NORTH[0], NORTH[1]);
      signQuad(brandBatch, sp[0], 20.14, sp[1], sn[0], sn[1], 6.7, 1.68, BC[8], 0xffffff);
    }
    // 간판: 소호로 방향(서측) 상단 회색 파라펫의 흰 글자 '진주화평교회' — 도로 주행 중 정면으로 보이는 면
    {
      const sp = CP(36.04, 3.2);
      const sn = CV(WEST[0], WEST[1]);
      signQuad(brandBatch, sp[0], 10.32, sp[1], sn[0], sn[1], 8.0, 2.0, BC[8], 0xffffff);
    }

    // 정면 왼쪽의 경사진 푸른 유리 아트리움 (실제 건물의 대각 유리면)
    {
      const n = CV(NORTH[0], NORTH[1]);
      const c6 = FC[6];
      const a = CP(0.6, -1.35), b = CP(7.1, -1.35);
      const pts = [
        [a[0], 0.16, a[1]], [b[0], 0.16, b[1]], [b[0], 7.35, b[1]], [a[0], 3.85, a[1]],
      ];
      q4(facadeBatch, pts, C(0xb9d7ec), [n[0], 0, n[1]],
        [[c6.u0, c6.v0], [c6.u1, c6.v0], [c6.u1, c6.v1], [c6.u0, c6.v1]]);
      // 흰색 알루미늄 프레임
      beamW(0.6, -1.4, 3.85, 7.1, -1.4, 7.35, 0.26, 0.3, 0xdde3e8);
      beamW(0.6, -1.4, 0.16, 0.6, -1.4, 3.85, 0.24, 0.28, 0xdde3e8);
      beamW(7.1, -1.4, 0.16, 7.1, -1.4, 7.35, 0.24, 0.28, 0xdde3e8);
      beamW(0.6, -1.4, 0.16, 7.1, -1.4, 0.16, 0.24, 0.28, 0xcdd4da);
      // 측면 삼각 유리 (왼쪽)
      const pts2 = [[a[0], 0.16, a[1]], [a[0], 3.85, a[1]], [a[0], 7.35, a[1]]];
      // (닫힘용 삼각면은 단순화 — 정면 유리와 프레임으로 실루엣 유지)
      const ax = CP(0.6, -1.35), bx = CP(0.6, -0.02);
      q4(facadeBatch, [[ax[0], 0.16, ax[1]], [bx[0], 0.16, bx[1]], [bx[0], 3.85, bx[1]], [ax[0], 3.85, ax[1]]], C(0xa9cbe0), [CV(-1, 0)[0], 0, CV(-1, 0)[1]],
        [[c6.u0, c6.v0], [c6.u1, c6.v0], [c6.u1, c6.v1], [c6.u0, c6.v1]]);
    }

    // 주출입구 흰 캐노피 (유리 아트리움 우측 끝)
    cprism(5.7, -0.95, 3.6, 1.9, 4.12, 4.38, 0xeef2f4, 0xcfd6dc, 0xb6bec7);
    for (const uu of [4.15, 7.25]) cprism(uu, -1.72, 0.18, 0.18, 0.1, 4.12, 0xe3e8ec, 0xc6ced5, 0xaeb7c2);

    // ── 2) 중앙 장밋빛 화강암 타워 + 푸른 유리 크라운 + 흰십자가 (u 10..15.4) ──
    cwall(10.0, -0.12, 15.4, -0.12, 0.05, 25.6, 11, 2.7, 4.27, WHT, NORTH[0], NORTH[1], 0.06);
    cwall(10.0, -0.12, 10.0, 6.6, 0.05, 25.6, 11, 2.7, 4.27, WHT, EAST[0], EAST[1], 0.08); // 동측면
    cwall(15.4, -0.12, 15.4, 6.6, 0.05, 25.6, 11, 2.7, 4.27, WHT, WEST[0], WEST[1], 0.08);
    cwall(10.0, 6.6, 15.4, 6.6, 0.05, 25.6, 11, 2.7, 4.27, WHT, SOUTH[0], SOUTH[1], 0.08);
    croof(10.0, 15.4, 0, 6.6, 25.6, 0x888f98);
    // 타워 모서리 밝은 석재 트림
    for (const uu of [10.0, 15.4]) cprism(uu, -0.2, 0.34, 0.34, 0.1, 25.55, 0xcdb6aa, 0xb99e91, 0xa58b7f);
    // 푸른 유리 크라운 (지상 약 29.3m)
    cwall(10.35, 0.25, 14.865, 0.25, 25.6, 29.3, 6, 1.55, 3.7, WHITE, NORTH[0], NORTH[1], 0.1);
    cwall(10.35, 0.25, 10.35, 6.2, 25.6, 29.3, 6, 1.55, 3.7, WHITE, EAST[0], EAST[1], 0.1);
    cwall(14.865, 6.2, 14.865, 0.25, 25.6, 29.3, 6, 1.55, 3.7, WHITE, WEST[0], WEST[1], 0.1);
    cwall(10.35, 6.2, 14.865, 6.2, 25.6, 29.3, 6, 1.55, 3.7, WHITE, SOUTH[0], SOUTH[1], 0.1);
    croof(10.35, 14.865, 0.25, 6.2, 29.3, 0x2f5f8f);
    // 흰십자가 (타워 꼭대기 29.3m → 39.2m) + 연분홍 LED 띠
    cprism(12.7, 3.0, 0.5, 0.44, 29.3, 39.2, 0xf4f5f6, 0xe9ebee, 0xd5d9dd);
    cprism(12.7, 3.0, 4.25, 0.46, 35.82, 36.26, 0xf6f7f8, 0xe9ebee, 0xd5d9dd);
    cprism(12.7, 2.68, 0.16, 0.16, 29.52, 39.0, 0xffccd8, 0xffb3c4, 0xf59cb2);
    cprism(12.7, 2.68, 3.9, 0.16, 35.95, 36.12, 0xffccd8, 0xffb3c4, 0xf59cb2);
    // 타워 전면 청동십자가 (높이 14.5~19.4m)
    cprism(14.45, -0.34, 0.18, 0.15, 14.5, 19.4, 0xb27d50, 0x94653f, 0x7e5334);
    cprism(14.45, -0.34, 2.05, 0.15, 17.05, 17.26, 0xb27d50, 0x94653f, 0x7e5334);

    // ── 3) 서측(화면 오른쪽) 회색 패널 + 세로 슬릿창 4층 날개 (u 15.4..27.4) ──
    cwall(15.4, -0.02, 27.4, -0.02, 0.05, 4.1, 8, 2.0, 4.0, C(0xc9d8e4), NORTH[0], NORTH[1], 0.08);
    cwall(15.4, -0.03, 27.4, -0.03, 4.1, 13.4, 10, 3.0, 3.1, WHT, NORTH[0], NORTH[1], 0.09);
    cwall(15.4, -0.07, 27.4, -0.07, 13.4, 16.2, 9, 1.2, 2.8, WHT, NORTH[0], NORTH[1], 0.12);
    cwall(15.4, 14.86, 27.4, 14.86, 0.05, 13.4, 10, 3.0, 3.1, WHT, SOUTH[0], SOUTH[1], 0.08);
    cwall(15.4, 14.86, 27.4, 14.86, 13.4, 16.2, 9, 1.2, 2.8, WHT, SOUTH[0], SOUTH[1], 0.1);
    cwall(15.4, -0.02, 15.4, 14.86, 0.05, 13.4, 10, 3.0, 3.1, WHT, EAST[0], EAST[1], 0.08);
    cwall(15.4, -0.02, 15.4, 14.86, 13.4, 16.2, 9, 1.2, 2.8, WHT, EAST[0], EAST[1], 0.1);
    cwall(27.4, -0.02, 27.4, 14.86, 0.05, 13.4, 10, 3.0, 3.1, WHT, WEST[0], WEST[1], 0.08);
    cwall(27.4, -0.02, 27.4, 14.86, 13.4, 16.2, 9, 1.2, 2.8, WHT, WEST[0], WEST[1], 0.1);
    croof(15.4, 27.4, 0, 14.86, 16.2, 0x848b93);
    // 1층 유리 로비의 흰 기둥
    for (const uu of [15.85, 18.35, 20.85, 23.35, 25.85, 27.05]) cprism(uu, -0.08, 0.32, 0.32, 0.08, 4.1, 0xe9edf0, 0xd7dde3, 0xc4ccd4);
    // 상부 루버 위 흰 파라펫 캡
    cprism(21.4, -0.08, 12.15, 0.56, 16.2, 16.44, 0xe2e6ea, 0xcbd2d8, 0xb4bcc4);
    // 옥상 실외기
    cprism(19.0, 8.0, 4.4, 3.0, 16.2, 17.35, 0xc4cbd2, 0xaab3bc, 0x939ca6);
    cprism(24.4, 10.0, 3.5, 2.6, 16.2, 17.15, 0xbcc4cc, 0xa3adb6, 0x8c96a1);
    // 출입구 명판 (골드 글자 '진주화평교회')
    cflat(15.7, -0.1, 19.1, -0.1, 4.12, 4.94, 0x343b47, NORTH[0], NORTH[1], 0.11);
    {
      const sp = CP(17.4, -0.24);
      const sn = CV(NORTH[0], NORTH[1]);
      signQuad(brandBatch, sp[0], 4.53, sp[1], sn[0], sn[1], 3.25, 0.8, BC[8], 0xffd28a);
    }

    // ── 4) 서측 돌출 날개 (u 27.4..35.8, v -8.35..14.8) — 녹화지붕 ──
    cwall(27.4, -8.35, 35.8, -8.35, 0.05, 4.0, 8, 2.1, 4.0, C(0xc9d8e4), NORTH[0], NORTH[1], 0.08);
    cwall(27.4, -8.37, 35.8, -8.37, 4.0, 11.6, 10, 3.0, 2.55, WHT, NORTH[0], NORTH[1], 0.09);
    cwall(27.4, -8.4, 35.8, -8.4, 11.6, 13.6, 9, 1.3, 2.0, WHT, NORTH[0], NORTH[1], 0.11);
    cwall(27.4, -8.35, 27.4, 14.8, 0.05, 11.6, 10, 3.0, 2.55, WHT, EAST[0], EAST[1], 0.08);
    cwall(27.4, -8.35, 27.4, 14.8, 11.6, 13.6, 9, 1.3, 2.0, WHT, EAST[0], EAST[1], 0.1);
    cwall(35.8, -8.35, 35.8, 14.8, 0.05, 11.6, 10, 3.0, 2.55, WHT, WEST[0], WEST[1], 0.08);
    cwall(35.8, -8.35, 35.8, 14.8, 11.6, 13.6, 9, 1.3, 2.0, WHT, WEST[0], WEST[1], 0.1);
    cwall(27.4, 14.8, 35.8, 14.8, 0.05, 11.6, 10, 3.0, 2.55, WHT, SOUTH[0], SOUTH[1], 0.08);
    cwall(27.4, 14.8, 35.8, 14.8, 11.6, 13.6, 9, 1.3, 2.0, WHT, SOUTH[0], SOUTH[1], 0.1);
    croof(27.4, 35.8, -8.35, 14.8, 13.6, 0x5f8d4d);
    // 녹화지붕 테두리 흰 파라펫 + 옥상 설비
    cprism(31.6, -8.42, 8.5, 0.42, 13.6, 13.84, 0xdfe4e8, 0xc7cfd6, 0xb0b9c2);
    cprism(31.6, 14.86, 8.5, 0.42, 13.6, 13.84, 0xdfe4e8, 0xc7cfd6, 0xb0b9c2);
    cprism(30.5, 2.0, 3.2, 2.2, 13.6, 14.45, 0xc0c7ce, 0xa6afb8, 0x8f99a4);

    // ── 4b) 서측(소호로 방향) 입구 — 1층 청유리 로비 · 흰 캐노피 · 입구 명판 ──
    //   실제 건물의 서측 1층 유리 로비를 소호로에서 바로 보도록 서측 벽면(u=35.8)에 마감
    cwall(35.8, -1.0, 35.8, 7.4, 0.1, 4.1, 6, 2.1, 4.0, WHITE, WEST[0], WEST[1], 0.12);
    // 흰 주출입구 캐노피와 기둥 (소호로 쪽으로 1.6m 돌출, 도로까지는 약 20m 여유)
    cprism(36.7, 3.2, 1.6, 5.2, 4.1, 4.38, 0xeef2f4, 0xcfd6dc, 0xb6bec7);
    for (const vv of [0.95, 5.45]) cprism(37.42, vv, 0.2, 0.2, 0.1, 4.1, 0xe3e8ec, 0xc6ced5, 0xaeb7c2);
    // 출입구 명판 (골드 글자 '진주화평교회')
    cflat(35.8, 1.4, 35.8, 5.0, 4.48, 5.32, 0x343b47, WEST[0], WEST[1], 0.14);
    {
      const sp = CP(36.0, 3.2);
      const sn = CV(WEST[0], WEST[1]);
      signQuad(brandBatch, sp[0], 4.9, sp[1], sn[0], sn[1], 3.25, 0.8, BC[8], 0xffd28a);
    }

    // ── 5) 타워 뒤 후면 예배당 매스 (u 8.44..15.4, v 6.6..14.86, 높이 21m) ──
    cwall(8.44, 14.86, 15.4, 14.86, 0.05, 21.0, 11, 2.7, 4.2, WHT, SOUTH[0], SOUTH[1], 0.07);
    cwall(8.44, 6.6, 8.44, 14.86, 0.05, 21.0, 11, 2.7, 4.2, WHT, EAST[0], EAST[1], 0.07);
    cwall(15.4, 6.6, 15.4, 14.86, 0.05, 21.0, 11, 2.7, 4.2, WHT, WEST[0], WEST[1], 0.07);
    croof(8.44, 15.4, 6.6, 14.86, 21.0, 0x7a818a);

    // ── 6) 앞마당 주차장 (실제 북측 주차장 자리: OSM 건물과 겹치지 않는 범위) ──
    croof(-1.0, 27.4, -18.5, -0.06, 0.06, 0x4c5058);
    croof(27.4, 35.5, -18.5, -8.42, 0.06, 0x4c5058);
    // 진입로 밝은 차선 밴드
    croof(3.0, 9.0, -18.4, -2.4, 0.068, 0x565b64);
    // 주차선 (흰색 얇은 사각선) — 정면 주차장
    const lineY = 0.079;
    for (let uu = 0.2; uu <= 27.0; uu += 2.7) {
      const a = CP(uu, -17.6), b = CP(uu + 0.14, -17.6), c = CP(uu + 0.14, -13.2), d = CP(uu, -13.2);
      q4(lotBatch, [[a[0], lineY, a[1]], [b[0], lineY, b[1]], [c[0], lineY, c[1]], [d[0], lineY, d[1]]], C(0xcdd2d8), UPV);
    }
    {
      const a = CP(0.2, -17.6), b = CP(27.0, -17.6), c = CP(27.0, -17.46), d = CP(0.2, -17.46);
      q4(lotBatch, [[a[0], lineY, a[1]], [b[0], lineY, b[1]], [c[0], lineY, c[1]], [d[0], lineY, d[1]]], C(0xcdd2d8), UPV);
    }
    for (let uu = 28.2; uu <= 35.0; uu += 2.7) {
      const a = CP(uu, -17.6), b = CP(uu + 0.14, -17.6), c = CP(uu + 0.14, -13.2), d = CP(uu, -13.2);
      q4(lotBatch, [[a[0], lineY, a[1]], [b[0], lineY, b[1]], [c[0], lineY, c[1]], [d[0], lineY, d[1]]], C(0xcdd2d8), UPV);
    }
    // 앞마당 가장자리 가로수 (실제 정면 좌우의 나무)
    for (const [tu, tv, tr] of [[-2.4, -3.2, 1.5], [-2.6, -16.2, 1.4], [28.6, -18.2, 1.4], [37.0, -4.5, 1.45], [10.5, -19.0, 1.3]]) {
      const tp = CP(tu, tv);
      addTree(tp[0], tp[1], tr);
    }

    // 도로 이격 검증용 돌출점 (유리 아트리움·캐노피·주차장 모서리)
    for (const [pu, pv, tag] of [
      [0.6, -1.5, 'church-atrium'], [7.1, -1.5, 'church-atrium'],
      [3.9, -2.0, 'church-canopy'], [7.5, -2.0, 'church-canopy'],
      [-1.0, -18.5, 'church-parking'], [35.5, -18.5, 'church-parking'], [35.5, -8.42, 'church-parking'],
      [37.5, 0.6, 'church-west-canopy'], [37.5, 5.8, 'church-west-canopy'],
    ]) {
      const pp = CP(pu, pv);
      probes.push([pp[0], pp[1], tag]);
    }
  }

  // ── 메시 생성 ──────────────────────────────────────────────────
  function addMesh(batch, mat, castShadow, receiveShadow, renderOrder) {
    if (batch.empty) return null;
    const m = new THREE.Mesh(batch.build(), mat);
    m.castShadow = castShadow;
    m.receiveShadow = receiveShadow;
    m.renderOrder = renderOrder;
    group.add(m);
    return m;
  }
  addMesh(facadeBatch, facadeMat, true, true, 1);
  addMesh(roofBatch, roofMat, true, false, 1);
  addMesh(seatBatch, seatMat, false, true, 1);
  addMesh(turfBatch, turfMat, false, true, 1);
  addMesh(pitchBatch, pitchMat, false, true, 1);
  addMesh(plazaBatch, plazaMat, false, true, 1);
  addMesh(parkBatch, parkMat, false, true, 1);
  const brandMesh = addMesh(brandBatch, brandMat, false, false, 6);

  const triangleCount = [facadeBatch, brandBatch, roofBatch, pitchBatch, turfBatch, plazaBatch, seatBatch, parkBatch]
    .reduce((s, b) => s + b.pos.length / 9, 0);

  // 도로 이격(도로 침범) 검증 — 모든 신규 지오메트리 정점 + 돌출 요소
  function check(roadClearFn) {
    let min = Infinity, worst = null, bad = 0;
    const test = (x, z, tag) => {
      const d = roadClearFn(x, z);
      if (d < 0.05) bad++;
      if (d < min) { min = d; worst = [tag, Math.round(x), Math.round(z), +d.toFixed(2)]; }
    };
    const sets = [[facadeBatch, 'facade'], [brandBatch, 'brand'], [roofBatch, 'roof'], [pitchBatch, 'pitch'], [turfBatch, 'turf'], [plazaBatch, 'plaza'], [seatBatch, 'seat'], [parkBatch, 'park']];
    for (const [b, tag] of sets) {
      const P = b.pos;
      for (let i = 0; i < P.length; i += 3) test(P[i], P[i + 2], tag);
    }
    for (const [x, z, tag] of probes) test(x, z, tag);
    return { min: +min.toFixed(2), worst, bad, vertices: sets.reduce((s2, [b]) => s2 + b.pos.length / 3, 0), probes: probes.length };
  }

  return {
    triangles: triangleCount,
    check,
    applyPreset(p) {
      // 낮에는 발광 거의 없음, 밤·비·노을에는 창문 불빛
      const wg = p.windowGlow ?? 1;
      facadeMat.emissiveIntensity = Math.max(0.02, wg * 0.95);
      facadeMat.envMapIntensity = 1.25 * (0.55 + (p.envInt ?? 1) * 0.45);
      seatMat.envMapIntensity = 0.45 * (0.55 + (p.envInt ?? 1) * 0.45);
      plazaMat.envMapIntensity = 0.5 * (0.55 + (p.envInt ?? 1) * 0.45);
      if (brandMesh) brandMat.color.setScalar(Math.max(0.75, Math.min(1.25, 0.82 + (p.signGlow ?? 1) * 0.14)));
    },
  };
}

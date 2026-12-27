import THREE from './three.js';
import { PRESETS, SIGN_TEXTS } from './config.js';
import { mulberry32, clamp, mergeGeos, paint, QuadBatch } from './util.js';
import {
  makeGlowTex,
  makeStreakTex,
  makeAsphaltTextures,
  makeSidewalkTex,
  makeLotTex,
  makeCloudTex,
  makeSignAtlas,
  makeVerticalAtlas,
  makeStorefrontAtlas,
  makeFacadeStyles,
  makeEnvEquirect,
  makePoiSignAtlas,
  makeWaterTex,
  makeRoadMarkAtlas,
  makeRingTex,
  makePinTex,
  makeBusAdAtlas,
  makeGrateTex,
} from './textures.js';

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
  [0xffffff, 0xf2f5f8, 0xe2e8ee, 0xf6efe2, 0xdde4ea], // office 글램커튼월
  [0xffffff, 0xf2ede2, 0xe8e2d4, 0xdfdcd4, 0xd2d4d8], // concrete
  [0xffffff, 0xf4e8dc, 0xe9d6c4, 0xd9c2b0, 0xfff0e6], // brick
  [0xffffff, 0xe4e9f0, 0xd5dbe4], // dark
  [0xffffff, 0xf7f4ec, 0xece8de], // white stucco
  [0xffffff, 0xe6efe8, 0xdbe8e2], // teal
  [0xffffff, 0xf6efe0, 0xefe4cf, 0xe9dcc4], // apt 베이지
  [0xffffff, 0xeaf0f6, 0xdbe6f0], // curtain
];
const TREE_COLS = [0xffc21f, 0xf2a81a, 0xe8b422, 0xa8c43a, 0xf08a1c, 0xffd23a, 0xd9aa22, 0x8fae42, 0x7da33c];
const MAJOR_CLS = { secondary: 5, secondary_link: 4, tertiary: 4, tertiary_link: 3 };
const SIDEWALK_W = { secondary: 3.4, secondary_link: 2.8, tertiary: 3.0, tertiary_link: 2.4, unclassified: 2.2, residential: 1.9, living_street: 1.7 };
const CURB_H = 0.14;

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

export function buildWorld(scene, renderer, map, nav) {
  const group = new THREE.Group();
  group.name = 'city';
  scene.add(group);
  const rnd = mulberry32(20261227);
  const dummy = new THREE.Object3D();
  const edges = nav.edges;
  const rect = map.meta.rect; // [xMin, xMax, zMin, zMax]

  const glowTex = makeGlowTex();
  const streakTex = makeStreakTex();
  const ringTex = makeRingTex();
  const pinTex = makePinTex();

  // ── 하늘 그룹 (그라데이션 + 구름 + 태양 광채) ─────────────────────
  const skyGroup = new THREE.Group();
  scene.add(skyGroup);
  const cloudTex = makeCloudTex();
  const skyMat = new THREE.ShaderMaterial({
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
  const stars = (() => {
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
  const discMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0xa9bcff,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
    fog: false,
    blending: THREE.AdditiveBlending,
  });
  const disc = new THREE.Sprite(discMat);
  disc.scale.set(90, 90, 1);
  skyGroup.add(disc);

  // ── 조명 ────────────────────────────────────────────────────────
  const hemi = new THREE.HemisphereLight(0x51679f, 0x14151f, 0.68);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xa7b8ff, 0.42);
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
  const hillMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true, side: THREE.DoubleSide, toneMapped: false });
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
  const lotTex = makeLotTex();
  lotTex.repeat.set(240, 240);
  const groundMat = new THREE.MeshStandardMaterial({
    map: lotTex,
    color: 0x4c5364,
    roughness: 0.95,
    metalness: 0.0,
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = 0;
  ground.receiveShadow = true;
  group.add(ground);

  // ── 녹지 (공원·녹지대) ──────────────────────────────────────────
  let greenMat = null;
  {
    const batch = new GeoBatch();
    const nUp = [0, 1, 0];
    map.green.forEach((g, gi) => {
      const poly = g.poly;
      if (poly.length < 3) return;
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
    });
    if (!batch.empty) {
      greenMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.0, side: THREE.DoubleSide, envMapIntensity: 0.4 });
      const mesh = new THREE.Mesh(batch.build(), greenMat);
      mesh.receiveShadow = true;
      mesh.renderOrder = 0;
      group.add(mesh);
    }
  }

  // ── 물 (영천강·연못·갈전천) ─────────────────────────────────────
  const waterTex = makeWaterTex();
  waterTex.repeat.set(1, 1);
  const waterMat = new THREE.MeshStandardMaterial({
    map: waterTex,
    color: 0x12233f,
    roughness: 0.08,
    metalness: 0.55,
    envMapIntensity: 1.8,
    side: THREE.DoubleSide,
  });
  {
    const geos = [];
    map.water.forEach((w, i) => {
      if (w.poly.length < 3) return;
      const g = shapeGeoFromPoly(w.poly, 0.012 + i * 0.0006, 16);
      geos.push(paint(g, 0xffffff));
    });
    const wb = new GeoBatch();
    for (const wl of map.waterways) {
      if (wl.kind === 'river') continue; // 영천강은 폴리곤으로 그려짐
      addRibbon(wb, wl.pts, wl.w || 7, 0.04, 0xffffff, { uvScale: 12 });
    }
    if (!wb.empty) geos.push(wb.build());
    if (geos.length) {
      const wgeo = geos.length === 1 ? geos[0] : mergeGeos(geos);
      const wmesh = new THREE.Mesh(wgeo, waterMat);
      wmesh.renderOrder = 1;
      group.add(wmesh);
    }
  }

  // ── 도로 노면 (실제 OSM 도로 폴리라인 → 리본) ───────────────────
  const asphalt = makeAsphaltTextures();
  const roadMat = new THREE.MeshStandardMaterial({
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
  });
  {
    const batch = new GeoBatch();
    const clsTone = { secondary: 1.0, secondary_link: 0.98, tertiary: 0.95, tertiary_link: 0.95, unclassified: 0.9, residential: 0.88, living_street: 0.85 };
    for (const e of edges) {
      const tone = clsTone[e.cls] ?? 0.9;
      const c = new THREE.Color(tone, tone, tone);
      addRibbon(batch, e.pts, e.w, 0.045, c, { uvScale: 8 });
    }
    const roadMesh = new THREE.Mesh(batch.build(), roadMat);
    roadMesh.receiveShadow = true;
    roadMesh.renderOrder = 2;
    group.add(roadMesh);
  }

  // 교량 난간
  {
    const rb = new GeoBatch();
    const c = new THREE.Color(0x9aa3b2);
    for (const e of edges) {
      if (!e.bridge) continue;
      addRailRibbon(rb, e.pts, e.w / 2 + 0.25, 0.05, 1.05, c);
      addRailRibbon(rb, e.pts, -(e.w / 2 + 0.25), 0.05, 1.05, c);
    }
    if (!rb.empty) {
      const railMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide });
      const railMesh = new THREE.Mesh(rb.build(), railMat);
      railMesh.renderOrder = 2;
      group.add(railMesh);
    }
  }

  // ── 인도 + 연석 (도로 양쪽 보도블록 띠 + 커브 턱) ────────────────
  const sidewalkTex = makeSidewalkTex();
  const sidewalkMat = new THREE.MeshStandardMaterial({ map: sidewalkTex, color: 0xb7b5ae, roughness: 0.9, metalness: 0.02, vertexColors: true });
  const curbMat = new THREE.MeshStandardMaterial({ color: 0xb7b5ae, roughness: 0.82, metalness: 0.02, vertexColors: true, side: THREE.DoubleSide });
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
        const e2 = edges[a.e];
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
    for (const e of edges) {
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
      m.receiveShadow = true;
      m.renderOrder = 2;
      group.add(m);
    }
    if (!cbBatch.empty) {
      const m = new THREE.Mesh(cbBatch.build(), curbMat);
      m.receiveShadow = true;
      m.renderOrder = 2;
      group.add(m);
    }
  }

  // ── 도로 표시선 (차선·중앙선·정지선·횡단보도·노면 디테일) ─────────────
  const whiteBatch = new QuadBatch();
  const yellowBatch = new QuadBatch();
  const detailBatch = new QuadBatch();
  const roadMarkAtlas = makeRoadMarkAtlas();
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
      const e2 = edges[a.e];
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
  for (const e of edges) {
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

  // ② 신호등 교차로 정지선·횡단보도·진입 화살표
  const cellA = roadMarkAtlas.cells[3];
  for (const sig of nav.signals) {
    const seenDir = [];
    for (const a of nav.adj[sig.n]) {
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
    for (const e of edges) {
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
  const markWhiteMat = new THREE.MeshBasicMaterial({ ...markOpts, color: 0x9aa6c2 });
  const markYellowMat = new THREE.MeshBasicMaterial({ ...markOpts, color: 0xb98a1c });
  const roadDetailMat = new THREE.MeshBasicMaterial({ ...markOpts, map: roadMarkAtlas.tex, transparent: true, depthWrite: false, color: 0xf2f4f8, toneMapped: false });
  if (whiteBatch.count) {
    const m = new THREE.Mesh(whiteBatch.build(), markWhiteMat);
    m.renderOrder = 3;
    group.add(m);
  }
  if (yellowBatch.count) {
    const m = new THREE.Mesh(yellowBatch.build(), markYellowMat);
    m.renderOrder = 3;
    group.add(m);
  }
  if (detailBatch.count) {
    const m = new THREE.Mesh(detailBatch.build(), roadDetailMat);
    m.renderOrder = 3;
    group.add(m);
  }

  // ── 아틀라스 ────────────────────────────────────────────────────
  const signAtlas = makeSignAtlas();
  const vertAtlas = makeVerticalAtlas();
  const storeAtlas = makeStorefrontAtlas();
  const facadeStyles = makeFacadeStyles();
  const busAdAtlas = makeBusAdAtlas();
  const grateTex = makeGrateTex();

  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2b2f38, roughness: 0.92, metalness: 0.05, vertexColors: true, side: THREE.DoubleSide });
  const roofDetailMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.08, side: THREE.DoubleSide, envMapIntensity: 0.7 });
  const facadeMats = [];
  const wallBatches = facadeStyles.map(() => new GeoBatch());
  const roofBatch = new GeoBatch();
  const roofDetailBatch = new GeoBatch();
  const signBatch = new SurfBatch();
  const storeBatch = new SurfBatch();
  const bladeBatch = new SurfBatch();
  const busAdBatch = new SurfBatch();
  const streakBatch = new QuadBatch();
  const poolBatch = new QuadBatch();
  const grateBatch = new QuadBatch();

  function pickStyle(b, r) {
    const k = b.kind;
    const nm = b.name || '';
    if (nm.includes('롯데몰') || k === 'commercial' || k === 'retail') return [0, 3, 7, 5][Math.floor(r() * 4)];
    if (k === 'apartments') return r() < 0.62 ? 6 : r() < 0.5 ? 4 : 1;
    if (k === 'school' || k === 'public' || k === 'university' || k === 'kindergarten') return r() < 0.55 ? 4 : 6;
    if (k === 'house' || k === 'residential' || k === 'terrace') return r() < 0.55 ? 2 : 4;
    if (k === 'industrial' || k === 'warehouse' || k === 'garage' || k === 'garages' || k === 'shed' || k === 'greenhouse') return 1;
    return [0, 3, 7, 4, 6, 1, 2, 5][Math.floor(r() * 8)];
  }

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

  // 건물 정보(충돌·간판용)
  const colliders = [];
  const AO_H = 0.85;
  map.buildings.forEach((b, bi) => {
    const poly = b.poly;
    const n = poly.length;
    if (n < 3) return;
    let area2 = 0;
    for (let i = 0; i < n; i++) {
      const p = poly[i], q = poly[(i + 1) % n];
      area2 += p[0] * q[1] - q[0] * p[1];
    }
    const sgn = area2 > 0 ? 1 : -1;
    const styleIdx = pickStyle(b, rnd);
    const batch = wallBatches[styleIdx];
    const tintPal = STYLE_TINTS[styleIdx] || STYLE_TINTS[0];
    const tint = new THREE.Color(tintPal[Math.floor(rnd() * tintPal.length)]);
    const tintAO = tint.clone().multiplyScalar(0.56);
    let perim = 0;
    const bEdges = [];
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    const aoH = Math.min(AO_H, b.h * 0.45);
    for (let i = 0; i < n; i++) {
      const p = poly[i], q = poly[(i + 1) % n];
      const dx = q[0] - p[0], dz = q[1] - p[1];
      const L = Math.hypot(dx, dz);
      if (L < 0.2) continue;
      const nx = (sgn * dz) / L, nz = (-sgn * dx) / L;
      bEdges.push({ i, p, q, L, nx, nz, cum: perim });
      const u0 = perim / 12.8, u1 = (perim + L) / 12.8;
      const vTop = b.h / 13.2;
      const vAO = aoH / 13.2;
      const nn = [nx, 0, nz];
      // 접지 그림자 띠 (건물 하단 어둡게 → 바닥에 붙어 보임)
      batch.quad(
        [p[0], -0.1, p[1]], [q[0], -0.1, q[1]], [q[0], aoH, q[1]], [p[0], aoH, p[1]],
        nn, nn, nn, nn,
        [u0, 0], [u1, 0], [u1, vAO], [u0, vAO],
        tintAO
      );
      batch.quad(
        [p[0], aoH, p[1]], [q[0], aoH, q[1]], [q[0], b.h, q[1]], [p[0], b.h, p[1]],
        nn, nn, nn, nn,
        [u0, vAO], [u1, vAO], [u1, vTop], [u0, vTop],
        tint
      );
      perim += L;
      for (const pt of [p, q]) {
        if (pt[0] < minX) minX = pt[0];
        if (pt[0] > maxX) maxX = pt[0];
        if (pt[1] < minZ) minZ = pt[1];
        if (pt[1] > maxZ) maxZ = pt[1];
      }
    }
    // 지붕
    const roofCol = new THREE.Color(0x4a4f5c).lerp(tint, 0.25);
    try {
      const contour = poly.map((p) => new THREE.Vector2(p[0], p[1]));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      for (const t of tris) {
        const a = poly[t[0]], bb = poly[t[1]], c = poly[t[2]];
        roofBatch.tri(
          [a[0], b.h, a[1]], [bb[0], b.h, bb[1]], [c[0], b.h, c[1]],
          [0, 1, 0], [0, 1, 0], [0, 1, 0],
          [a[0] / 8, -a[1] / 8], [bb[0] / 8, -bb[1] / 8], [c[0] / 8, -c[1] / 8],
          roofCol
        );
      }
    } catch (e) {}

    // ── 옥상 디테일: 난간(패러펫) · 물탱크 · 실외기 · 계단실 ──
    if (b.h >= 3 && bEdges.length) {
      const pH = 0.46, pT = 0.2;
      const cPar = tint.clone().multiplyScalar(0.98);
      const cParIn = tint.clone().multiplyScalar(0.8);
      const cCap = tint.clone().multiplyScalar(1.12);
      for (const ed of bEdges) {
        if (ed.L < 1.2) continue;
        const ox = ed.nx, oz = ed.nz; // 바깥 법선
        const ax = ed.p[0], az = ed.p[1], bx = ed.q[0], bz = ed.q[1];
        const ix = -ox * pT, iz = -oz * pT;
        const y0 = b.h, y1 = b.h + pH;
        const nOut = [ox, 0, oz], nIn = [-ox, 0, -oz];
        roofDetailBatch.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], nOut, nOut, nOut, nOut, [0, 0], [1, 0], [1, 1], [0, 1], cPar);
        roofDetailBatch.quad([ax + ix, y0, az + iz], [bx + ix, y0, bz + iz], [bx + ix, y1, bz + iz], [ax + ix, y1, az + iz], nIn, nIn, nIn, nIn, [0, 0], [1, 0], [1, 1], [0, 1], cParIn);
        roofDetailBatch.quad([ax, y1, az], [bx, y1, bz], [bx + ix, y1, bz + iz], [ax + ix, y1, az + iz], UPV, UPV, UPV, UPV, [0, 0], [1, 0], [1, 1], [0, 1], cCap);
      }
      // 옥상 소품 배치 헬퍼: 점이 폴리곤 안인지 (여유 0.45m)
      const insideRoof = (x, z) => {
        if (!pointInPoly(x, z, poly)) return false;
        for (const ed of bEdges) {
          const ddx = ed.q[0] - ed.p[0], ddz = ed.q[1] - ed.p[1];
          const L2 = ddx * ddx + ddz * ddz || 1;
          let t = ((x - ed.p[0]) * ddx + (z - ed.p[1]) * ddz) / L2;
          t = clamp(t, 0, 1);
          if (Math.hypot(x - (ed.p[0] + ddx * t), z - (ed.p[1] + ddz * t)) < 0.45) return false;
        }
        return true;
      };
      const area = polyArea(poly);
      const [ccx, ccz] = centroidOf(poly);
      const tryPlace = (fn) => {
        for (let k = 0; k < 6; k++) {
          const px = ccx + (rnd() - 0.5) * (maxX - minX) * 0.62;
          const pz = ccz + (rnd() - 0.5) * (maxZ - minZ) * 0.62;
          if (insideRoof(px, pz)) {
            fn(px, pz);
            return true;
          }
        }
        return false;
      };
      if (area > 70 && b.h >= 6) {
        // 계단실 · 옥탑
        if (rnd() < 0.42) {
          tryPlace((px, pz) => {
            const cT = tint.clone().multiplyScalar(0.92);
            const cS = tint.clone().multiplyScalar(0.84);
            roofBox(px, pz, 1, 0, 2.5, 2.3, 0, 2.35, cT, cS, b.h);
          });
        }
        // 물탱크 (노란/스테인리스 원통 + 다리)
        if (rnd() < 0.34) {
          tryPlace((px, pz) => {
            const col = rnd() < 0.45 ? 0xd9c25a : 0x9fa8b2;
            for (const [lx, lz] of [[-0.55, -0.55], [0.55, -0.55], [0.55, 0.55], [-0.55, 0.55]]) {
              roofBox(px + lx, pz + lz, 1, 0, 0.14, 0.14, 0, 0.7, new THREE.Color(0x50545c), new THREE.Color(0x3c4048), b.h);
            }
            roofCylinder(px, pz, 0.86, b.h + 0.7, 1.55, col, 10);
          });
        }
      }
      // 실외기 (AC) 1~3대
      if (rnd() < 0.68) {
        const nAc = 1 + Math.floor(rnd() * 2.4);
        for (let k = 0; k < nAc; k++) {
          tryPlace((px, pz) => {
            roofBox(px, pz, 1, 0, 0.88, 0.42, 0, 0.62, new THREE.Color(0xd8dbdf), new THREE.Color(0xb9bec6), b.h);
            roofBox(px, pz - 0.22, 1, 0, 0.66, 0.03, 0.1, 0.42, new THREE.Color(0x2a2e35), new THREE.Color(0x2a2e35), b.h);
          });
        }
      }
      // 환기관 · 안테나
      if (rnd() < 0.5) {
        tryPlace((px, pz) => {
          roofBox(px, pz, 1, 0, 0.12, 0.12, 0, 0.75 + rnd() * 0.5, new THREE.Color(0x8f949c), new THREE.Color(0x70757c), b.h);
        });
      }
      if (b.h >= 15 && rnd() < 0.3) {
        tryPlace((px, pz) => {
          roofBox(px, pz, 1, 0, 0.05, 0.05, 0, 2.6, new THREE.Color(0x9aa0a8), new THREE.Color(0x7d838c), b.h);
          roofBox(px, pz, 1, 0, 0.9, 0.05, 0.6, 0.04, new THREE.Color(0x9aa0a8), new THREE.Color(0x7d838c), b.h + 1.9);
        });
      }
    }

    colliders.push({
      id: bi, poly, edges: bEdges,
      bbox: [minX, maxX, minZ, maxZ],
      cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, rad: Math.hypot(maxX - minX, maxZ - minZ) / 2,
      h: b.h,
    });
  });
  const buildingColliders = colliders.slice();

  function finishMesh(batch, mats, castShadow) {
    const g = batch.build();
    const mesh = new THREE.Mesh(g, mats);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = false;
    mesh.renderOrder = 1;
    group.add(mesh);
    return mesh;
  }
  wallBatches.forEach((b, i) => {
    if (b.empty) return;
    const st = facadeStyles[i];
    const glassy = !!st.glassy;
    const mat = new THREE.MeshStandardMaterial({
      map: st.map,
      emissiveMap: st.emis,
      emissive: 0xffffff,
      emissiveIntensity: 1,
      vertexColors: true,
      roughness: glassy ? 0.32 : 0.82,
      metalness: glassy ? 0.32 : 0.05,
      envMapIntensity: 1.0,
      side: THREE.DoubleSide,
    });
    facadeMats.push(mat);
    finishMesh(b, mat, true);
  });
  if (!roofBatch.empty) finishMesh(roofBatch, roofMat, true);
  if (!roofDetailBatch.empty) finishMesh(roofDetailBatch, roofDetailMat, true);

  // ── 실제 POI 이름 간판 + 상점 진열창 ────────────────────────────
  function nearestEdgeOfBuilding(b, px, pz) {
    let best = null;
    for (const ed of b.edges) {
      const dx = ed.q[0] - ed.p[0], dz = ed.q[1] - ed.p[1];
      const L2 = dx * dx + dz * dz || 1;
      let t = ((px - ed.p[0]) * dx + (pz - ed.p[1]) * dz) / L2;
      t = clamp(t, 0, 1);
      const x = ed.p[0] + dx * t, z = ed.p[1] + dz * t;
      const d = Math.hypot(px - x, pz - z);
      if (!best || d < best.d) best = { d, x, z, ed, t };
    }
    return best;
  }
  function nearestBuilding(px, pz, maxDist) {
    let best = null;
    for (const b of colliders) {
      const dd = Math.hypot(b.cx - px, b.cz - pz) - b.rad;
      if (dd > maxDist) continue;
      const hit = nearestEdgeOfBuilding(b, px, pz);
      if (hit.d <= maxDist && (!best || hit.d < best.d)) best = { b, ...hit };
    }
    return best;
  }

  // 간판 아틀라스: 실제 POI 이름 (최대 160개)
  const poiList = [...map.shops, ...map.drops].filter((p, i, arr) => arr.findIndex((q) => q.id === p.id) === i);
  const seenPoi = new Set();
  const signPois = [];
  for (const p of poiList) {
    if (seenPoi.has(p.id)) continue;
    seenPoi.add(p.id);
    if (p.name.length > 24) continue;
    signPois.push(p);
    if (signPois.length >= 160) break;
  }
  const poiAtlas = makePoiSignAtlas(signPois.map((p) => p.name));
  const shopCell = new Map();
  signPois.forEach((p, i) => { if (p.fx !== undefined) shopCell.set(p.id, i); });
  const usedSign = new Set();
  signPois.forEach((p, i) => {
    const cell = poiAtlas.cells[i];
    // 픽업 상점은 인도 위 전용 3D 매장 건물과 큰 간판을 따로 가지므로 건물 벽면 간판은 생략
    if (p.fx !== undefined) return;
    const hit = nearestBuilding(p.px, p.pz, 75);
    if (!hit) return;
    const b = hit.b;
    const ed = hit.ed;
    const out = { x: ed.nx, z: ed.nz };
    // 벽면 모서리 밖으로 벗어나지 않게 가장자리 중앙으로 클램프
    const dx = ed.q[0] - ed.p[0], dz = ed.q[1] - ed.p[1];
    const L = ed.L;
    const t = clamp(hit.t, 0.5 / L, 1 - 0.5 / L);
    const px = ed.p[0] + dx * t, pz = ed.p[1] + dz * t;
    const w = Math.min(L * 0.78, Math.max(4.2, Math.min(11, p.name.length * 0.95)));
    const y = Math.min(4.9, Math.max(2.6, b.h - 1.0));
    signBatch.addWall({ x: px + out.x * 0.14, y, z: pz + out.z * 0.14 }, out, w, 1.65, cell, 0xffffff, 0.98);
    if (b.h > 4.2) {
      const sc = storeAtlas.cells[Math.floor(rnd() * storeAtlas.cells.length)];
      storeBatch.addWall({ x: px + out.x * 0.1, y: 1.75, z: pz + out.z * 0.1 }, out, Math.min(L * 0.84, 12), 2.7, sc, 0xffffff);
    }
    usedSign.add(b.id);
  });

  // 간판이 없는 도로변 건물: 랜덤 상가 간판/진열창
  for (const b of colliders) {
    if (typeof b.id !== 'number' || usedSign.has(b.id)) continue;
    if (rnd() > 0.42) continue;
    const rp = nav.nearestOnGraph(b.cx, b.cz);
    if (!rp || rp.dist > 30) continue;
    const ed = nearestEdgeOfBuilding(b, rp.x, rp.z).ed;
    const out = { x: ed.nx, z: ed.nz };
    const L = ed.L;
    if (L < 4.5) continue;
    const mx = (ed.p[0] + ed.q[0]) / 2, mz = (ed.p[1] + ed.q[1]) / 2;
    const sc = storeAtlas.cells[Math.floor(rnd() * storeAtlas.cells.length)];
    storeBatch.addWall({ x: mx + out.x * 0.1, y: 1.75, z: mz + out.z * 0.1 }, out, Math.min(L * 0.82, 11), 2.6, sc, 0xffffff);
    const cell = signAtlas.cells[Math.floor(rnd() * SIGN_TEXTS.length)];
    const w = Math.min(L * 0.72, 9.5);
    const y = Math.min(4.5, Math.max(2.5, b.h - 1.0));
    signBatch.addWall({ x: mx + out.x * 0.14, y, z: mz + out.z * 0.14 }, out, w, 1.45, cell, 0xffffff, 0.95);
    // 세로 돌출 간판(간혹)
    if (b.h > 14 && rnd() < 0.3) {
      const tan = { x: out.z, z: -out.x };
      const vcell = vertAtlas.cells[Math.floor(rnd() * vertAtlas.cells.length)];
      const bx = ed.p[0] + tan.x * 0.9 + out.x * 0.6, bz = ed.p[1] + tan.z * 0.9 + out.z * 0.6;
      bladeBatch.addWall({ x: bx + tan.x * 0.05, y: 4.1, z: bz + tan.z * 0.05 }, tan, 1.05, 5.2, vcell, 0xffffff);
      bladeBatch.addWall({ x: bx - tan.x * 0.05, y: 4.1, z: bz - tan.z * 0.05 }, { x: -tan.x, z: -tan.z }, 1.05, 5.2, vcell, 0xffffff);
    }
  }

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

  // 앞면에서 뒤(+n)로 건물과 겹치지 않는 최대 깊이 계산
  function shopFreeDepth(fx, fz, nx, nz, tx, tz, hw) {
    const us = [-hw + 0.32, 0, hw - 0.32];
    const hitAt = (u, d) => {
      const px = fx + tx * u + nx * d, pz = fz + tz * u + nz * d;
      for (const b of buildingColliders) {
        if (px < b.bbox[0] - 0.15 || px > b.bbox[1] + 0.15 || pz < b.bbox[2] - 0.15 || pz > b.bbox[3] + 0.15) continue;
        if (pointInPoly(px, pz, b.poly)) return true;
        for (const ed of b.edges) {
          const ddx = ed.q[0] - ed.p[0], ddz = ed.q[1] - ed.p[1];
          const L2 = ddx * ddx + ddz * ddz || 1;
          let t = ((px - ed.p[0]) * ddx + (pz - ed.p[1]) * ddz) / L2;
          t = clamp(t, 0, 1);
          if (Math.hypot(px - (ed.p[0] + ddx * t), pz - (ed.p[1] + ddz * t)) < 0.14) return true;
        }
      }
      return false;
    };
    let best = 0.55;
    outer: for (let D = SHOP_D_MAX; D >= 0.6; D -= 0.25) {
      for (const u of us) {
        for (let d = 0.55; d <= D + 1e-6; d += 0.3) {
          if (hitAt(u, Math.min(d, D))) continue outer;
        }
      }
      best = D;
      break;
    }
    return best;
  }

  map.shops.forEach((s) => {
    if (s.fx === undefined) return;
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
  });
  let shopBodyMat = null, shopAwningMat = null, shopPoolMat = null, shopPoolMesh = null;
  if (!shopBodyBatch.empty) {
    shopBodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.04, side: THREE.DoubleSide, envMapIntensity: 0.85 });
    const m = new THREE.Mesh(shopBodyBatch.build(), shopBodyMat);
    m.castShadow = true;
    m.renderOrder = 1;
    group.add(m);
  }
  if (!shopAwningBatch.empty) {
    shopAwningMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: true });
    const m = new THREE.Mesh(shopAwningBatch.build(), shopAwningMat);
    m.renderOrder = 5;
    group.add(m);
  }
  if (shopPoolBatch.count) {
    shopPoolMat = new THREE.MeshBasicMaterial({ map: glowTex, vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
    shopPoolMesh = new THREE.Mesh(shopPoolBatch.build(false), shopPoolMat);
    shopPoolMesh.renderOrder = 4;
    shopPoolMesh.visible = false;
    group.add(shopPoolMesh);
  }

  const signMat = new THREE.MeshBasicMaterial({ map: poiAtlas.tex, vertexColors: true, fog: true });
  const storeMat = new THREE.MeshBasicMaterial({ map: storeAtlas.tex, vertexColors: true, fog: true });
  const bladeMat = new THREE.MeshBasicMaterial({ map: vertAtlas.tex, vertexColors: true, side: THREE.DoubleSide, fog: true });
  const busAdMat = new THREE.MeshBasicMaterial({ map: busAdAtlas.tex, vertexColors: true, fog: true });
  if (signBatch.pos.length) {
    const m = new THREE.Mesh(signBatch.build(), signMat);
    m.renderOrder = 5;
    group.add(m);
  }
  if (storeBatch.pos.length) {
    const m = new THREE.Mesh(storeBatch.build(), storeMat);
    m.renderOrder = 5;
    group.add(m);
  }
  if (bladeBatch.pos.length) {
    const m = new THREE.Mesh(bladeBatch.build(), bladeMat);
    m.renderOrder = 5;
    group.add(m);
  }

  // ── 가로등 (도로변) ────────────────────────────────────────────
  const streetLights = [];
  {
    const list = edges
      .filter((e) => !e.bridge && (MAJOR_CLS[e.cls] || (e.cls === 'residential' && e.len > 45)))
      .sort((a, b) => (MAJOR_CLS[b.cls] || 0) - (MAJOR_CLS[a.cls] || 0) || b.len - a.len);
    outer: for (const e of list) {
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
          if (streetLights.length >= 250) break outer;
        }
        acc += L;
      }
    }
  }
  let lampGlowMat = null;
  let lampHeadMat = null;
  if (streetLights.length) {
    const n = streetLights.length;
    const poleGeo = new THREE.CylinderGeometry(0.09, 0.14, 8.2, 6);
    const headGeo = new THREE.BoxGeometry(0.36, 0.14, 0.85);
    const armGeo = new THREE.BoxGeometry(0.1, 0.1, 2.5);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3a3f4a, roughness: 0.6, metalness: 0.5 });
    lampHeadMat = new THREE.MeshBasicMaterial({ color: 0xffe6c0, toneMapped: false });
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, n);
    const arms = new THREE.InstancedMesh(armGeo, poleMat, n);
    const heads = new THREE.InstancedMesh(headGeo, lampHeadMat, n);
    const glowArr = new Float32Array(n * 3);
    const pa = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const L = streetLights[i];
      const ry = Math.atan2(L.out.x, L.out.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(L.x, 4.1 + CURB_H, L.z);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      dummy.position.set(L.x + L.out.x * 1.25, 8.28 + CURB_H, L.z + L.out.z * 1.25);
      dummy.rotation.set(0, ry, 0);
      dummy.updateMatrix();
      arms.setMatrixAt(i, dummy.matrix);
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
    arms.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    group.add(poles, arms, heads);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pa, 3));
    pg.setAttribute('color', new THREE.BufferAttribute(glowArr, 3));
    lampGlowMat = new THREE.PointsMaterial({
      map: glowTex,
      size: 3.1,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      fog: false,
    });
    const pts = new THREE.Points(pg, lampGlowMat);
    pts.frustumCulled = false;
    pts.renderOrder = 3;
    group.add(pts);
  }

  // ── 젖은 노면 반사 + 빛 웅덩이 ─────────────────────────────────
  const streakMat = new THREE.MeshBasicMaterial({
    map: streakTex,
    vertexColors: true,
    transparent: true,
    opacity: 0.6,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  });
  const streakMesh = new THREE.Mesh(streakBatch.build(false), streakMat);
  streakMesh.renderOrder = 3;
  streakMesh.frustumCulled = false;
  group.add(streakMesh);

  const poolMat = new THREE.MeshBasicMaterial({
    map: glowTex,
    vertexColors: true,
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const poolMesh = new THREE.Mesh(poolBatch.build(false), poolMat);
  poolMesh.renderOrder = 3;
  poolMesh.frustumCulled = false;
  group.add(poolMesh);

  // ── 가로수 (녹지 + 가로변 가로수 + 보호판) ──────────────────────
  const trees = [];
  {
    for (const g of map.green) {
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
      for (let k = 0; k < count && trees.length < 300; k++) {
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
    // 가로변 가로수 (인도 위)
    const major = edges.filter((e) => MAJOR_CLS[e.cls] && e.len > 20 && !e.bridge);
    for (const e of major) {
      if (trees.length >= 470) break;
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
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 0.92 });
    foliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.94,
      metalness: 0,
      flatShading: false,
      emissive: 0x5a3c10,
      emissiveIntensity: 0.3,
    });
    const foliageGeo = new THREE.IcosahedronGeometry(1, 1);
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
    const BLOBS = 3;
    const blobs = new THREE.InstancedMesh(foliageGeo, foliageMat, trees.length * BLOBS);
    const col = new THREE.Color();
    const offs = [
      [0, 4.55, 0, 1.95],
      [0.92, 3.95, 0.5, 1.5],
      [-0.85, 5.1, -0.32, 1.42],
    ];
    trees.forEach((t, i) => {
      dummy.rotation.set(0, t.r, 0);
      dummy.scale.set(t.s, t.s, t.s);
      dummy.position.set(t.x, 1.8 * t.s + (t.street ? CURB_H : 0), t.z);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      const base = t.street ? CURB_H : 0.02;
      offs.forEach((o, k) => {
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
      });
      if (t.street) {
        // 가로수 보호판 (철제 그레이팅)
        grateBatch.add(t.x, t.z, 1.42, 1.42, CURB_H + 0.008, t.r, 0xffffff);
      }
    });
    trunks.castShadow = true;
    blobs.castShadow = true;
    blobs.instanceColor.needsUpdate = true;
    group.add(trunks, blobs);
  }
  let grateMesh = null;
  if (grateBatch.count) {
    const grateMat = new THREE.MeshBasicMaterial({ map: grateTex, vertexColors: true, transparent: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    grateMesh = new THREE.Mesh(grateBatch.build(false), grateMat);
    grateMesh.renderOrder = 3;
    group.add(grateMesh);
  }

  // ── 도시 가구: 볼라드 · 전신주·전선 · 버스정류장 · 공원 벤치/쓰레기통/자전거 거치대 ──
  // ① 교차로 볼라드 (신호등 교차로 모서리)
  {
    const pts = [];
    for (const sig of nav.signals) {
      for (const a of nav.adj[sig.n]) {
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
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 });
      const mesh = new THREE.InstancedMesh(geo, mat, pts.length);
      pts.forEach((p, i) => {
        dummy.position.set(p[0], CURB_H, p[1]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = false;
      group.add(mesh);
    }
  }
  // ② 전신주 + 전선 (주거·이면도로)
  {
    const poleList = [];
    const wirePts = [];
    const list = edges.filter((e) => !e.bridge && (e.cls === 'residential' || e.cls === 'unclassified' || e.cls === 'tertiary' || e.cls === 'living_street') && e.len > 26);
    for (const e of list) {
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
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.05 });
      const mesh = new THREE.InstancedMesh(geo, mat, poleList.length);
      poleList.forEach((p, i) => {
        dummy.position.set(p.x, CURB_H, p.z);
        dummy.rotation.set(0, Math.atan2(p.px, p.pz), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      group.add(mesh);
    }
    if (wirePts.length) {
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(wirePts), 3));
      const wm = new THREE.LineBasicMaterial({ color: 0x1b1d22, transparent: true, opacity: 0.62, fog: true });
      const wires = new THREE.LineSegments(wg, wm);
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
    for (const e of list) {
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
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.25, side: THREE.DoubleSide });
      const m = new THREE.Mesh(shelterBatch.build(), mat);
      m.castShadow = true;
      m.renderOrder = 1;
      group.add(m);
    }
    if (busAdBatch.pos.length) {
      const m = new THREE.Mesh(busAdBatch.build(), busAdMat);
      m.renderOrder = 5;
      group.add(m);
    }
  }
  // ④ 공원 벤치 · 쓰레기통 · 자전거 거치대 + 도로변 쓰레기통
  {
    const benchPos = [], binPos = [], rackPos = [];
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
      for (const e of list) {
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
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
      const mesh = new THREE.InstancedMesh(geo, mat, benchPos.length);
      benchPos.forEach((p, i) => {
        dummy.position.set(p[0], 0.025, p[1]);
        dummy.rotation.set(0, p[2], 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = true;
      group.add(mesh);
    }
    if (binPos.length) {
      const geo = mergeGeos([
        paint(new THREE.CylinderGeometry(0.25, 0.22, 0.78, 9), 0x3c5a48, { y: 0.39 }),
        paint(new THREE.CylinderGeometry(0.27, 0.27, 0.06, 9), 0x26332c, { y: 0.8 }),
      ]);
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 });
      const mesh = new THREE.InstancedMesh(geo, mat, binPos.length);
      binPos.forEach((p, i) => {
        dummy.position.set(p[0], p[2] ? CURB_H : 0.025, p[1]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      group.add(mesh);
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
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.65 });
      const mesh = new THREE.InstancedMesh(geo, mat, rackPos.length);
      rackPos.forEach((p, i) => {
        dummy.position.set(p[0], 0.025, p[1]);
        dummy.rotation.set(0, p[2], 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      group.add(mesh);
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
    for (let i = 0; i < PED_N; i++) {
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
    const torsoMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
    const legMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    const torso = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.19, 0.5, 3, 7), torsoMat, PED_N);
    const head = new THREE.InstancedMesh(new THREE.SphereGeometry(0.125, 8, 6), headMat, PED_N);
    const legs = new THREE.InstancedMesh(
      mergeGeos([
        paint(new THREE.CylinderGeometry(1, 1, 1, 6), 0x1c1f28, { x: -0.085, y: 0.37, sx: 0.075, sy: 0.72, sz: 0.075 }),
        paint(new THREE.CylinderGeometry(1, 1, 1, 6), 0x1c1f28, { x: 0.085, y: 0.37, sx: 0.075, sy: 0.72, sz: 0.075 }),
      ]),
      legMat,
      PED_N
    );
    const c = new THREE.Color();
    list.forEach((p, i) => {
      c.setHex(p.col);
      torso.setColorAt(i, c);
      c.setHex(p.skin);
      head.setColorAt(i, c);
    });
    torso.instanceColor.needsUpdate = true;
    head.instanceColor.needsUpdate = true;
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

  // ── 비 (LineSegments 셰이더) ──────────────────────────────────
  const rainMat = new THREE.ShaderMaterial({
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
  const rain = (() => {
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
    lines.frustumCulled = false;
    lines.renderOrder = 4;
    group.add(lines);
    return lines;
  })();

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
  colliders.forEach((b, bi) => {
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
  });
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
  let pmrem = null;
  const envCache = {};
  let cur = PRESETS.rain;
  const sunDirN = new THREE.Vector3(-0.35, 0.8, 0.45).normalize();
  const WATER_COL = { rain: 0x12233f, day: 0x1f5f96, dusk: 0x6a4460, night: 0x0b1728 };

  function applyPreset(id) {
    const p = PRESETS[id] || PRESETS.rain;
    cur = p;
    if (!pmrem) {
      pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader();
    }
    if (!envCache[p.id]) {
      const eq = makeEnvEquirect(p);
      envCache[p.id] = pmrem.fromEquirectangular(eq).texture;
      eq.dispose();
    }
    scene.environment = envCache[p.id];
    if ('environmentIntensity' in scene) scene.environmentIntensity = p.envInt;
    scene.fog.color.setHex(p.fog);
    scene.fog.density = p.fogDensity;
    renderer.toneMappingExposure = p.exposure;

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

    groundMat.color.setHex(p.groundColor ?? p.sidewalkColor);
    sidewalkMat.color.setHex(p.sidewalkColor);
    curbMat.color.setHex(p.sidewalkColor);
    hillMat.color.setHex(p.hillColor ?? p.fog);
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
    rain.visible = p.rain > 0.01;
    rainMat.uniforms.uOpacity.value = 0.42 * p.rain;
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
    collideCircle,
    applyPreset,
    setTarget,
    update,
    get preset() {
      return cur;
    },
    glowTex,
  };
}

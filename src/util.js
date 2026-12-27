import THREE from './three.js';

// 결정론적 난수 (같은 도시가 매번 동일하게 생성되도록)
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const smoothstep = (t) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};

export function angleDiff(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
export function angleLerp(a, b, t) {
  return a + angleDiff(a, b) * t;
}
export function angleDamp(a, b, lambda, dt) {
  return a + angleDiff(a, b) * (1 - Math.exp(-lambda * dt));
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d') };
}

export function canvasTexture(canvas, opts = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = opts.linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  if (opts.repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(opts.repeat[0], opts.repeat[1]);
  }
  if (opts.wrap) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  }
  tex.anisotropy = opts.aniso || 4;
  tex.needsUpdate = true;
  return tex;
}

// BufferGeometry 병합 (position, normal, uv, color)
export function mergeGeos(list) {
  const geos = [];
  let total = 0;
  for (const g of list) {
    const ng = g.index ? g.toNonIndexed() : g;
    geos.push(ng);
    total += ng.attributes.position.count;
  }
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const col = new Float32Array(total * 3);
  let o = 0;
  for (const g of geos) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const t = g.attributes.uv;
    const c = g.attributes.color;
    pos.set(p.array, o * 3);
    if (n) nor.set(n.array, o * 3);
    if (t) uv.set(t.array, o * 2);
    if (c) col.set(c.array, o * 3);
    else col.fill(1, o * 3, (o + p.count) * 3);
    o += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

// 지오메트리를 색칠해서 변형 복사 (파츠 조립용)
const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
export function paint(geo, color, t = {}) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  _e.set(t.rx || 0, t.ry || 0, t.rz || 0, t.order || 'XYZ');
  _q.setFromEuler(_e);
  _v.set(t.x || 0, t.y || 0, t.z || 0);
  _s.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
  _m4.compose(_v, _q, _s);
  g.applyMatrix4(_m4);
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

// XZ 평면 사각형 배치 (도로 표시선, 반사 스트립, 빛 웅덩이 등)
export class QuadBatch {
  constructor() {
    this.pos = [];
    this.col = [];
    this.uv = [];
  }
  // 중심 (cx, cz), 크기 sx × sz, rotY 회전. uvRect = [u0,v0,u1,v1] (기본 가득)
  add(cx, cz, sx, sz, y, rotY = 0, color = 0xffffff, uv = [0, 0, 1, 1], alphaMul = 1) {
    const c = Math.cos(rotY);
    const s = Math.sin(rotY);
    const hx = sx / 2;
    const hz = sz / 2;
    const local = [
      [-hx, -hz],
      [hx, -hz],
      [hx, hz],
      [-hx, hz],
    ];
    const w = local.map(([x, z]) => [cx + x * c + z * s, y, cz - x * s + z * c]);
    // 정점 순서: 0(-,-) 1(+,-) 2(+,+) 3(-,+), uv (0,0)(1,0)(1,1)(0,1)
    const u0 = uv[0],
      v0 = uv[1],
      u1 = uv[2],
      v1 = uv[3];
    const uvs = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
    const tris = [0, 2, 1, 0, 3, 2];
    const cc = new THREE.Color(color);
    for (const i of tris) {
      this.pos.push(w[i][0], w[i][1], w[i][2]);
      this.uv.push(uvs[i][0], uvs[i][1]);
      this.col.push(cc.r * alphaMul, cc.g * alphaMul, cc.b * alphaMul);
    }
  }
  // 임의의 사각형 (p00=uv(0,0), p10=uv(1,0), p11=uv(1,1), p01=uv(0,1)) — 3D 좌표 배열 [x,y,z]
  addCorners(p00, p10, p11, p01, color, alphaMul = 1) {
    const w = [p00, p10, p11, p01];
    const uvs = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    const tris = [0, 2, 1, 0, 3, 2];
    const cc = new THREE.Color(color);
    for (const i of tris) {
      this.pos.push(w[i][0], w[i][1], w[i][2]);
      this.uv.push(uvs[i][0], uvs[i][1]);
      this.col.push(cc.r * alphaMul, cc.g * alphaMul, cc.b * alphaMul);
    }
  }
  get count() {
    return this.pos.length / 3;
  }
  build(normalsUp = true) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    const n = this.pos.length / 3;
    if (normalsUp) {
      const nor = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) nor[i * 3 + 1] = 1;
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    }
    g.computeBoundingSphere();
    return g;
  }
}

// 방향(정수 0..3) 유틸: 0:+x, 1:+z, 2:-x, 3:-z
export const DIRS = [
  { x: 1, z: 0 },
  { x: 0, z: 1 },
  { x: -1, z: 0 },
  { x: 0, z: -1 },
];
export const rightOf = (d) => ({ x: -d.z, z: d.x });
export const dirIndex = (dx, dz) => (dx === 1 ? 0 : dz === 1 ? 1 : dx === -1 ? 2 : 3);
export const headingOf = (d) => Math.atan2(d.x, d.z);

export function formatWon(n) {
  const sign = n < 0 ? '-' : '';
  return sign + '₩' + Math.abs(Math.round(n)).toLocaleString('ko-KR');
}

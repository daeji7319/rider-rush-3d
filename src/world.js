import THREE from './three.js';
import { PRESETS, SIGN_TEXTS } from './config.js';
import { mulberry32, clamp, mergeGeos, paint, QuadBatch } from './util.js';
import {
  makeGlowTex,
  makeStreakTex,
  makeAsphaltTextures,
  makeSidewalkTex,
  makeSignAtlas,
  makeVerticalAtlas,
  makeStorefrontAtlas,
  makeFacadeStyles,
  makeEnvEquirect,
  makePoiSignAtlas,
  makeWaterTex,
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

const TINTS = [
  0xffffff, 0xf0e6d2, 0xd9d2c4, 0xc4c9d2, 0xa8b3c2, 0x8f9aa8, 0xe6d8c4, 0xc9b8a4, 0x9fb0c2, 0xd2c6b8, 0xb8c2cc,
  0x7f8a98, 0xe8e0d0, 0xbcc6d2,
];
const TREE_COLS = [0xffc21f, 0xf2a81a, 0xe8b422, 0xa8c43a, 0xf08a1c, 0xffd23a, 0xd9aa22];
const MAJOR_CLS = { secondary: 5, secondary_link: 4, tertiary: 4, tertiary_link: 3 };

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

// 수직 띠(교량 난간)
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

  // ── 하늘 그룹 ───────────────────────────────────────────────────
  const skyGroup = new THREE.Group();
  scene.add(skyGroup);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      top: { value: new THREE.Color(0x03060f) },
      mid: { value: new THREE.Color(0x0c1530) },
      bot: { value: new THREE.Color(0x1a2647) },
      glow: { value: new THREE.Color(0x5463b8) },
      glowAmt: { value: 0.5 },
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
      uniform vec3 top; uniform vec3 mid; uniform vec3 bot; uniform vec3 glow; uniform float glowAmt;
      void main() {
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 c = mix(bot, mid, smoothstep(0.40, 0.52, h));
        c = mix(c, top, smoothstep(0.52, 0.97, h));
        c += glow * glowAmt * exp(-abs(h - 0.5) * 24.0);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 24, 12), skyMat);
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

  // ── 지면 (인도·대지) ────────────────────────────────────────────
  const sidewalkTex = makeSidewalkTex();
  sidewalkTex.repeat.set(360, 360);
  const groundMat = new THREE.MeshStandardMaterial({
    map: sidewalkTex,
    color: 0x4c5364,
    roughness: 0.86,
    metalness: 0.04,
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
      const c = new THREE.Color(g.kind === 'park' || g.kind === 'garden' ? 0x2e5a3e : g.kind === 'school' ? 0x3a4a4a : 0x33553c);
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
      greenMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.0, side: THREE.DoubleSide, envMapIntensity: 0.5 });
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
      addRibbon(batch, e.pts, e.w, 0.045, c, { uvScale: 9 });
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

  // ── 도로 표시선 (중앙선·정지선·횡단보도) ────────────────────────
  const whiteBatch = new QuadBatch();
  const yellowBatch = new QuadBatch();
  const MY = 0.07;
  for (const e of edges) {
    if (e.cls !== 'secondary' && e.cls !== 'tertiary') continue;
    const pts = e.pts;
    for (let k = 0; k < pts.length - 1; k++) {
      const ax = pts[k][0], az = pts[k][1];
      const bx = pts[k + 1][0], bz = pts[k + 1][1];
      const L = Math.hypot(bx - ax, bz - az);
      if (L < 2) continue;
      const h = Math.atan2(bx - ax, bz - az);
      for (let d = 1.5; d < L; d += 6.5) {
        const cx = ax + (bx - ax) * (d / L);
        const cz = az + (bz - az) * (d / L);
        yellowBatch.add(cx, cz, 0.16, 2.6, MY, h);
      }
    }
  }
  // 신호등 교차로 정지선·횡단보도
  for (const sig of nav.signals) {
    const seenDir = [];
    for (const a of nav.adj[sig.n]) {
      const e = edges[a.e];
      // 이 교차로로 들어오는 진행 방향
      const out = nav.edgePolyBetween(e, a.dir === 1 ? 0 : e.len, a.dir === 1 ? Math.min(6, e.len) : Math.max(0, e.len - 6));
      let dx = out[out.length - 1][0] - out[0][0], dz = out[out.length - 1][1] - out[0][1];
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl; dz /= dl;
      // 들어오는 방향은 노드 쪽으로 가는 방향
      const tx = -dx, tz = -dz;
      const key = Math.round(Math.atan2(tx, tz) * 4);
      if (seenDir.some((v) => Math.abs(Math.atan2(Math.sin(v - Math.atan2(tx, tz)), Math.cos(v - Math.atan2(tx, tz)))) < 0.5)) continue;
      seenDir.push(Math.atan2(tx, tz));
      const h = Math.atan2(tx, tz);
      const rx = -tz, rz = tx; // 진행 방향 오른쪽
      const stopD = sig.r + 1.1;
      const sx = sig.x - tx * stopD, sz = sig.z - tz * stopD;
      // 정지선 (우측 차로 절반)
      whiteBatch.add(sx + rx * (e.w * 0.25), sz + rz * (e.w * 0.25), e.w * 0.46, 0.5, MY + 0.002, h);
      // 횡단보도 (진행 방향과 나란한 줄무늬)
      const cwD = sig.r - 1.8;
      const cx0 = sig.x - tx * cwD, cz0 = sig.z - tz * cwD;
      const nStripe = Math.max(4, Math.floor((e.w - 0.8) / 1.15));
      for (let k = 0; k < nStripe; k++) {
        const off = -e.w / 2 + 0.9 + ((e.w - 1.8) * k) / Math.max(1, nStripe - 1);
        whiteBatch.add(cx0 + rx * off, cz0 + rz * off, 0.55, 2.9, MY + 0.002, h);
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

  // ── 아틀라스 ────────────────────────────────────────────────────
  const signAtlas = makeSignAtlas();
  const vertAtlas = makeVerticalAtlas();
  const storeAtlas = makeStorefrontAtlas();
  const facadeStyles = makeFacadeStyles();

  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2b2f38, roughness: 0.92, metalness: 0.05, vertexColors: true, side: THREE.DoubleSide });
  const facadeMats = [];
  const wallBatches = facadeStyles.map(() => new GeoBatch());
  const roofBatch = new GeoBatch();
  const signBatch = new SurfBatch();
  const storeBatch = new SurfBatch();
  const bladeBatch = new SurfBatch();
  const streakBatch = new QuadBatch();
  const poolBatch = new QuadBatch();

  function pickStyle(b, r) {
    const k = b.kind;
    const nm = b.name || '';
    if (nm.includes('롯데몰') || k === 'commercial' || k === 'retail') return [0, 3, 5][Math.floor(r() * 3)];
    if (k === 'apartments') return r() < 0.5 ? 4 : 1;
    if (k === 'school' || k === 'public' || k === 'university' || k === 'kindergarten') return r() < 0.5 ? 4 : 1;
    if (k === 'house' || k === 'residential' || k === 'terrace') return r() < 0.6 ? 2 : 4;
    if (k === 'industrial' || k === 'warehouse' || k === 'garage' || k === 'garages' || k === 'shed' || k === 'greenhouse') return 1;
    return [0, 3, 5, 4, 1, 2][Math.floor(r() * 6)];
  }

  // 건물 정보(충돌·간판용)
  const colliders = [];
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
    const tint = new THREE.Color(TINTS[Math.floor(rnd() * TINTS.length)]);
    let perim = 0;
    const bEdges = [];
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < n; i++) {
      const p = poly[i], q = poly[(i + 1) % n];
      const dx = q[0] - p[0], dz = q[1] - p[1];
      const L = Math.hypot(dx, dz);
      if (L < 0.2) continue;
      const nx = (sgn * dz) / L, nz = (-sgn * dx) / L;
      bEdges.push({ i, p, q, L, nx, nz, cum: perim });
      const u0 = perim / 12.8, u1 = (perim + L) / 12.8;
      const vTop = b.h / 13.2;
      batch.quad(
        [p[0], -0.1, p[1]], [q[0], -0.1, q[1]], [q[0], b.h, q[1]], [p[0], b.h, p[1]],
        [nx, 0, nz], [nx, 0, nz], [nx, 0, nz], [nx, 0, nz],
        [u0, 0], [u1, 0], [u1, vTop], [u0, vTop],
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
    try {
      const contour = poly.map((p) => new THREE.Vector2(p[0], p[1]));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      const roofCol = new THREE.Color(0x4a4f5c).lerp(tint, 0.25);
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
    colliders.push({
      id: bi, poly, edges: bEdges,
      bbox: [minX, maxX, minZ, maxZ],
      cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, rad: Math.hypot(maxX - minX, maxZ - minZ) / 2,
      h: b.h,
    });
  });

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
    const glassy = i === 0 || i === 3 || i === 5;
    const mat = new THREE.MeshStandardMaterial({
      map: st.map,
      emissiveMap: st.emis,
      emissive: 0xffffff,
      emissiveIntensity: 1,
      vertexColors: true,
      roughness: glassy ? 0.3 : 0.82,
      metalness: glassy ? 0.35 : 0.05,
      envMapIntensity: 1.0,
      side: THREE.DoubleSide,
    });
    facadeMats.push(mat);
    finishMesh(b, mat, true);
  });
  if (!roofBatch.empty) finishMesh(roofBatch, roofMat, true);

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
    // 픽업 상점은 인도 위 전용 3D 매장 입면과 큰 간판을 따로 가지므로 건물 벽면 간판은 생략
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
    if (usedSign.has(b.id)) continue;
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

  // ── 픽업 상점: 도로변 인도 위 실제 3D 매장 입면 ──────────────────
  // 유리 진열창 + 스트라이프 차양 + 가게 이름이 크게 박힌 간판 + 입구 앞 픽업 존
  const shopBodyBatch = new GeoBatch();
  const shopAwningBatch = new GeoBatch();
  const shopPadBatch = new QuadBatch();
  const SHOP_H = 4.2;
  const SHOP_D = 0.6;
  const AWNING_SETS = [
    [0xe23b3b, 0xf8f5ee], [0x1f9d55, 0xf8f5ee], [0x2563eb, 0xf8f5ee],
    [0xf08a1c, 0xfff4d6], [0xd81b60, 0xf8f5ee], [0x0e7490, 0xfdf6df],
  ];
  const BODY_COLS = {
    food: [0xf2e3cc, 0xecd8b6, 0xdfc7a2, 0xf6ead8],
    mart: [0xdbe8f4, 0xcfe0ee, 0xe6f0f7, 0xd5e6d8],
  };
  const V3 = (x, y, z) => [x, y, z];
  function shopQuad(batch, p00, p10, p11, p01, n, col) {
    batch.quad(p00, p10, p11, p01, n, n, n, n, [0, 0], [1, 0], [1, 1], [0, 1], col);
  }
  map.shops.forEach((s) => {
    if (s.fx === undefined) return;
    const nx = s.nx, nz = s.nz;
    const tx = -nz, tz = nx;
    const ox = -nx, oz = -nz; // 가게 → 도로 쪽(간판이 바라보는 방향)
    const w = s.w, hw2 = w / 2;
    const fx = s.fx, fz = s.fz;
    const sr = mulberry32((s.id + 1) * 7919 + 17);
    const bodyPalette = BODY_COLS[s.kind] || BODY_COLS.food;
    const bodyCol = new THREE.Color(bodyPalette[Math.floor(sr() * bodyPalette.length)]);
    const roofCol = bodyCol.clone().multiplyScalar(0.62);
    const nRoad = V3(ox, 0, oz);
    // 입면 상자(앞면 + 양옆 + 지붕)
    const FLb = V3(fx - tx * hw2, 0, fz - tz * hw2);
    const FRb = V3(fx + tx * hw2, 0, fz + tz * hw2);
    const FRt = V3(fx + tx * hw2, SHOP_H, fz + tz * hw2);
    const FLt = V3(fx - tx * hw2, SHOP_H, fz - tz * hw2);
    shopQuad(shopBodyBatch, FLb, FRb, FRt, FLt, nRoad, bodyCol);
    const BLb = V3(FLb[0] + nx * SHOP_D, 0, FLb[2] + nz * SHOP_D);
    const BRb = V3(FRb[0] + nx * SHOP_D, 0, FRb[2] + nz * SHOP_D);
    const BRt = V3(FRt[0] + nx * SHOP_D, SHOP_H, FRt[2] + nz * SHOP_D);
    const BLt = V3(FLt[0] + nx * SHOP_D, SHOP_H, FLt[2] + nz * SHOP_D);
    shopQuad(shopBodyBatch, BLb, FLb, FLt, BLt, V3(-tx, 0, -tz), bodyCol.clone().multiplyScalar(0.86));
    shopQuad(shopBodyBatch, FRb, BRb, BRt, FRt, V3(tx, 0, tz), bodyCol.clone().multiplyScalar(0.86));
    shopQuad(shopBodyBatch, FLt, FRt, BRt, BLt, [0, 1, 0], roofCol);
    // 유리 진열창 (매장 내부가 빛나는 쇼케이스)
    const sc = storeAtlas.cells[Math.floor(sr() * storeAtlas.cells.length)];
    storeBatch.addWall({ x: fx + ox * 0.05, y: 1.32, z: fz + oz * 0.05 }, { x: ox, z: oz }, w - 0.5, 1.86, sc, 0xffffff);
    // 가게 이름 간판
    const cell = poiAtlas.cells[shopCell.get(s.id)];
    if (cell) {
      signBatch.addWall({ x: fx + ox * 0.1, y: 3.42, z: fz + oz * 0.1 }, { x: ox, z: oz }, w - 0.36, 1.22, cell, 0xffffff, 1);
    }
    // 스트라이프 차양 (벽면 → 도로 쪽으로 살짝 기울어 나옴)
    const [cA, cB] = AWNING_SETS[Math.floor(sr() * AWNING_SETS.length)];
    const colA = new THREE.Color(cA), colB = new THREE.Color(cB);
    const aW = w + 0.24;
    const N = Math.max(6, Math.round(aW / 0.62));
    const sw = aW / N;
    const yIn = 2.72, yOut = 2.42, proj = 1.12, valH = 0.24;
    for (let i = 0; i < N; i++) {
      const a0 = -aW / 2 + i * sw, a1 = a0 + sw;
      const c = i % 2 ? colB : colA;
      const iL = V3(fx + tx * a0 + nx * 0.04, yIn, fz + tz * a0 + nz * 0.04);
      const iR = V3(fx + tx * a1 + nx * 0.04, yIn, fz + tz * a1 + nz * 0.04);
      const oL = V3(fx + tx * a0 + ox * proj, yOut, fz + tz * a0 + oz * proj);
      const oR = V3(fx + tx * a1 + ox * proj, yOut, fz + tz * a1 + oz * proj);
      shopQuad(shopAwningBatch, oL, oR, iR, iL, [0, 1, 0], c);
      const vL = V3(oL[0], yOut - valH, oL[2]);
      const vR = V3(oR[0], yOut - valH, oR[2]);
      shopQuad(shopAwningBatch, vL, vR, oR, oL, nRoad, c);
    }
    // 입구 앞 인도 픽업 존 마커 (노란 패드)
    const padHalf = Math.max(1.4, hw2 - 0.55);
    const py = 0.058;
    const pA = V3(fx + ox * 1.2 - tx * padHalf, py, fz + oz * 1.2 - tz * padHalf);
    const pB = V3(fx + ox * 1.2 + tx * padHalf, py, fz + oz * 1.2 + tz * padHalf);
    const pC = V3(fx + ox * 0.14 + tx * padHalf, py, fz + oz * 0.14 + tz * padHalf);
    const pD = V3(fx + ox * 0.14 - tx * padHalf, py, fz + oz * 0.14 - tz * padHalf);
    shopPadBatch.addCorners(pA, pB, pC, pD, 0xffc81f, 1);
    const inHalf = padHalf - 0.28;
    const qA = V3(fx + ox * 1.02 - tx * inHalf, py + 0.002, fz + oz * 1.02 - tz * inHalf);
    const qB = V3(fx + ox * 1.02 + tx * inHalf, py + 0.002, fz + oz * 1.02 + tz * inHalf);
    const qC = V3(fx + ox * 0.34 + tx * inHalf, py + 0.002, fz + oz * 0.34 + tz * inHalf);
    const qD = V3(fx + ox * 0.34 - tx * inHalf, py + 0.002, fz + oz * 0.34 - tz * inHalf);
    shopPadBatch.addCorners(qA, qB, qC, qD, 0x3a2c08, 1);
    // 충돌 상자 (건물과 동일한 폴리곤 콜라이더)
    const poly = [
      [FLb[0], FLb[2]],
      [FRb[0], FRb[2]],
      [BRb[0], BRb[2]],
      [BLb[0], BLb[2]],
    ];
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
      h: SHOP_H,
    });
  });
  let shopBodyMat = null, shopAwningMat = null, shopPadMat = null;
  if (!shopBodyBatch.empty) {
    shopBodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.05, side: THREE.DoubleSide, envMapIntensity: 0.9 });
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
  if (shopPadBatch.count) {
    shopPadMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const m = new THREE.Mesh(shopPadBatch.build(false), shopPadMat);
    m.renderOrder = 4;
    group.add(m);
  }

  const signMat = new THREE.MeshBasicMaterial({ map: poiAtlas.tex, vertexColors: true, fog: true });
  const storeMat = new THREE.MeshBasicMaterial({ map: storeAtlas.tex, vertexColors: true, fog: true });
  const bladeMat = new THREE.MeshBasicMaterial({ map: vertAtlas.tex, vertexColors: true, side: THREE.DoubleSide, fog: true });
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
      .filter((e) => MAJOR_CLS[e.cls] || (e.cls === 'residential' && e.len > 45))
      .sort((a, b) => (MAJOR_CLS[b.cls] || 0) - (MAJOR_CLS[a.cls] || 0) || b.len - a.len);
    outer: for (const e of list) {
      const step = 46;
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
          const off = e.w / 2 + 1.3;
          const px = cx + ox * off, pz = cz + oz * off;
          streetLights.push({ x: px, z: pz, out: { x: ox, z: oz } });
          const out = { x: ox, z: oz };
          const tan = { x: dz * sideSign, z: -dx * sideSign };
          poolBatch.add(px + ox * 4.2, pz + oz * 4.2, 11.5, 11.5, 0.034, 0, 0xffd8a2, [0, 0, 1, 1], 0.75);
          const hw = 1.05;
          const nC = { x: px + ox * 1.6, z: pz + oz * 1.6 };
          const fC = { x: px + ox * 13.6, z: pz + oz * 13.6 };
          streakBatch.addCorners(
            [fC.x - tan.x * hw, 0.036, fC.z - tan.z * hw],
            [fC.x + tan.x * hw, 0.036, fC.z + tan.z * hw],
            [nC.x + tan.x * hw, 0.036, nC.z + tan.z * hw],
            [nC.x - tan.x * hw, 0.036, nC.z - tan.z * hw],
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
    const poleGeo = new THREE.CylinderGeometry(0.11, 0.15, 8.2, 6);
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
      dummy.position.set(L.x, 4.1, L.z);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      dummy.position.set(L.x + L.out.x * 1.25, 8.28, L.z + L.out.z * 1.25);
      dummy.rotation.set(0, ry, 0);
      dummy.updateMatrix();
      arms.setMatrixAt(i, dummy.matrix);
      dummy.position.set(L.x + L.out.x * 2.3, 8.2, L.z + L.out.z * 2.3);
      dummy.updateMatrix();
      heads.setMatrixAt(i, dummy.matrix);
      pa[i * 3] = dummy.position.x;
      pa[i * 3 + 1] = 8.0;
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
  streakMesh.renderOrder = 2;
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
  poolMesh.renderOrder = 2;
  poolMesh.frustumCulled = false;
  group.add(poolMesh);

  // ── 가로수 (녹지 + 가로변) ──────────────────────────────────────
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
      for (let k = 0; k < count && trees.length < 330; k++) {
        for (let tryN = 0; tryN < 8; tryN++) {
          const x = minX + rnd() * (maxX - minX);
          const z = minZ + rnd() * (maxZ - minZ);
          if (!pointInPoly(x, z, poly)) continue;
          // 물 위에는 안 심음
          if (map.water.some((w) => pointInPoly(x, z, w.poly))) break;
          trees.push({ x, z, s: 0.8 + rnd() * 0.45, c: TREE_COLS[Math.floor(rnd() * TREE_COLS.length)], r: rnd() * 6.28 });
          break;
        }
      }
    }
    // 가로변 가로수
    const major = edges.filter((e) => MAJOR_CLS[e.cls] && e.len > 20);
    for (const e of major) {
      if (trees.length >= 410) break;
      const pts = e.pts;
      let acc = 0, next = 14;
      let side = 1;
      for (let k = 0; k < pts.length - 1; k++) {
        const ax = pts[k][0], az = pts[k][1], bx = pts[k + 1][0], bz = pts[k + 1][1];
        const L = Math.hypot(bx - ax, bz - az);
        if (L < 0.5) continue;
        const dx = (bx - ax) / L, dz = (bz - az) / L;
        while (next <= acc + L && trees.length < 410) {
          const t = (next - acc) / L;
          const off = e.w / 2 + 2.1;
          const x = ax + dx * L * t + -dz * off * side;
          const z = az + dz * L * t + dx * off * side;
          trees.push({ x, z, s: 0.78 + rnd() * 0.3, c: TREE_COLS[Math.floor(rnd() * TREE_COLS.length)], r: rnd() * 6.28 });
          next += 33;
          side = -side;
        }
        acc += L;
      }
    }
  }
  let foliageMat = null;
  if (trees.length) {
    const trunkGeo = new THREE.CylinderGeometry(0.13, 0.2, 3.6, 6);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 0.9 });
    foliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0,
      flatShading: true,
      emissive: 0x6a4a10,
      emissiveIntensity: 0.3,
    });
    const foliageGeo = new THREE.IcosahedronGeometry(1, 0);
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
    const blobs = new THREE.InstancedMesh(foliageGeo, foliageMat, trees.length * 3);
    const col = new THREE.Color();
    const offs = [
      [0, 4.5, 0, 2.0],
      [0.95, 3.95, 0.55, 1.5],
      [-0.85, 5.2, -0.35, 1.45],
    ];
    trees.forEach((t, i) => {
      dummy.rotation.set(0, t.r, 0);
      dummy.scale.set(t.s, t.s, t.s);
      dummy.position.set(t.x, 1.8 * t.s, t.z);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      offs.forEach((o, k) => {
        const ox = o[0] * t.s * Math.cos(t.r) - o[2] * t.s * Math.sin(t.r);
        const oz = o[0] * t.s * Math.sin(t.r) + o[2] * t.s * Math.cos(t.r);
        dummy.position.set(t.x + ox, o[1] * t.s, t.z + oz);
        dummy.rotation.set(t.r * 1.3, t.r + k * 1.1, 0.3 * k);
        dummy.scale.set(o[3] * t.s, o[3] * t.s * 0.85, o[3] * t.s);
        dummy.updateMatrix();
        blobs.setMatrixAt(i * 3 + k, dummy.matrix);
        col.setHex(t.c);
        col.offsetHSL(0, 0, (k - 1) * 0.03);
        blobs.setColorAt(i * 3 + k, col);
      });
    });
    trunks.castShadow = true;
    blobs.castShadow = true;
    blobs.instanceColor.needsUpdate = true;
    group.add(trunks, blobs);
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
    // 상점 입면(hw+1.35) 앞 인도 띠(커브~상점 앞)를 걷도록 오프셋을 좁힘
    const off = (e.w / 2 + 0.72) * p.side;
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

  // ── 목적지 비콘 ────────────────────────────────────────────────
  function makeBeacon(color, gemY = 4.4) {
    const g = new THREE.Group();
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.95, gemY + 24, 10, 1, true),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
        fog: false,
      })
    );
    beam.position.y = (gemY + 24) / 2;
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.6), new THREE.MeshBasicMaterial({ color, toneMapped: false }));
    gem.position.y = gemY;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.3, 2.95, 28),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
        fog: false,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.09;
    const glowDisc = new THREE.Mesh(
      new THREE.PlaneGeometry(9, 9),
      new THREE.MeshBasicMaterial({
        map: glowTex,
        color,
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      })
    );
    glowDisc.rotation.x = -Math.PI / 2;
    glowDisc.position.y = 0.07;
    g.add(beam, gem, ring, glowDisc);
    g.visible = false;
    g.userData = { gem, ring, gemY };
    group.add(g);
    return g;
  }
  const pickupBeacon = makeBeacon(0xffb020, 6.2);
  const dropBeacon = makeBeacon(0x2ee68a, 4.4);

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
    stars.material.opacity = p.stars;
    stars.visible = p.stars > 0.01;
    sunDirN.set(p.sunDir[0], p.sunDir[1], p.sunDir[2]).normalize();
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

    groundMat.color.setHex(p.sidewalkColor);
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
    signMat.color.setScalar(p.signGlow);
    storeMat.color.setScalar(p.storeGlow);
    bladeMat.color.setScalar(p.bladeGlow);
    for (const m of facadeMats) m.emissiveIntensity = p.windowGlow;
    if (foliageMat) foliageMat.emissiveIntensity = p.treeGlow;
    if (lampGlowMat) lampGlowMat.color.setScalar(p.lampGlow);
    if (lampHeadMat) lampHeadMat.color.setScalar(0.18 + p.lampGlow * 0.72);
    poolMat.opacity = p.pool;
    streakMat.opacity = clamp(p.wet * 0.62, 0, 0.68);
    streakMesh.visible = p.wet > 0.02;
    poolMesh.visible = p.pool > 0.02;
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
    b.visible = true;
  }

  function update(dt, t, camera, focus) {
    skyGroup.position.copy(camera.position);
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
      dummy.position.set(_pp.x, 1.08 * sc, _pp.z);
      dummy.updateMatrix();
      torso.setMatrixAt(i, dummy.matrix);
      dummy.position.set(_pp.x, 1.68 * sc, _pp.z);
      dummy.updateMatrix();
      head.setMatrixAt(i, dummy.matrix);
      dummy.position.set(_pp.x, 0, _pp.z);
      dummy.updateMatrix();
      legs.setMatrixAt(i, dummy.matrix);
    }
    torso.instanceMatrix.needsUpdate = true;
    head.instanceMatrix.needsUpdate = true;
    legs.instanceMatrix.needsUpdate = true;
    // 비콘 애니메이션
    for (const b of [pickupBeacon, dropBeacon]) {
      if (!b.visible) continue;
      b.userData.gem.rotation.y = t * 2.2;
      b.userData.gem.position.y = b.userData.gemY + Math.sin(t * 3) * 0.25;
      const s = 1 + Math.sin(t * 4.5) * 0.22;
      b.userData.ring.scale.set(s, s, 1);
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

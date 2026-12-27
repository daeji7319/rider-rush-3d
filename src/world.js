import THREE from './three.js';
import {
  GRID,
  BLOCKS,
  BLOCK_HALF,
  CROSSWALK,
  STOP_LINE,
  SIDE_DIRS,
  nodeX,
  nodeZ,
  blockX,
  blockZ,
  PRESETS,
  SHOP_DEFS,
  DROP_NAMES,
  SIGN_TEXTS,
} from './config.js';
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
} from './textures.js';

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

// 옆면 4개(그룹 0) + 지붕(그룹 1) 건물 박스 지오메트리
function makeBuildingGeo(w, h, d) {
  const hw = w / 2,
    hd = d / 2,
    hh = h / 2;
  const pos = [];
  const nor = [];
  const uv = [];
  const quad = (a, b, c, dd, n) => {
    for (const p of [a, b, c, a, c, dd]) {
      pos.push(p[0], p[1], p[2]);
      nor.push(n[0], n[1], n[2]);
    }
    uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  };
  quad([-hw, -hh, hd], [hw, -hh, hd], [hw, hh, hd], [-hw, hh, hd], [0, 0, 1]);
  quad([hw, -hh, -hd], [-hw, -hh, -hd], [-hw, hh, -hd], [hw, hh, -hd], [0, 0, -1]);
  quad([hw, -hh, hd], [hw, -hh, -hd], [hw, hh, -hd], [hw, hh, hd], [1, 0, 0]);
  quad([-hw, -hh, -hd], [-hw, -hh, hd], [-hw, hh, hd], [-hw, hh, -hd], [-1, 0, 0]);
  quad([-hw, hh, hd], [hw, hh, hd], [hw, hh, -hd], [-hw, hh, -hd], [0, 1, 0]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.addGroup(0, 24, 0);
  g.addGroup(24, 6, 1);
  g.computeBoundingSphere();
  return g;
}

const TINTS = [
  0xffffff, 0xf0e6d2, 0xd9d2c4, 0xc4c9d2, 0xa8b3c2, 0x8f9aa8, 0xe6d8c4, 0xc9b8a4, 0x9fb0c2, 0xd2c6b8, 0xb8c2cc,
  0x7f8a98, 0xe8e0d0, 0xbcc6d2,
];
const TREE_COLS = [0xffc21f, 0xf2a81a, 0xe8b422, 0xa8c43a, 0xf08a1c, 0xffd23a, 0xd9aa22];

export function buildWorld(scene, renderer) {
  const group = new THREE.Group();
  group.name = 'city';
  scene.add(group);
  const rnd = mulberry32(20261227);
  const dummy = new THREE.Object3D();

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
  sun.shadow.camera.left = -62;
  sun.shadow.camera.right = 62;
  sun.shadow.camera.top = 62;
  sun.shadow.camera.bottom = -62;
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 260;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.05;
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);
  scene.add(sun.target);
  scene.fog = new THREE.FogExp2(0x0b1224, 0.0039);

  // ── 아스팔트 바닥 ───────────────────────────────────────────────
  const asphalt = makeAsphaltTextures();
  asphalt.map.repeat.set(1400 / 10, 1400 / 10);
  asphalt.rough.repeat.set(1400 / 10, 1400 / 10);
  const groundMat = new THREE.MeshStandardMaterial({
    map: asphalt.map,
    roughnessMap: asphalt.rough,
    color: 0x2a3142,
    roughness: 0.2,
    metalness: 0.6,
    envMapIntensity: 1.4,
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  // ── 인도 블록 ───────────────────────────────────────────────────
  const sidewalkTex = makeSidewalkTex();
  sidewalkTex.repeat.set(22, 22);
  const slabMat = new THREE.MeshStandardMaterial({
    map: sidewalkTex,
    color: 0x4c5364,
    roughness: 0.82,
    metalness: 0.04,
  });
  const blocks = [];
  for (let bz = 0; bz < BLOCKS; bz++) {
    for (let bx = 0; bx < BLOCKS; bx++) {
      blocks.push({ bx, bz, x: blockX(bx), z: blockZ(bz), half: BLOCK_HALF });
    }
  }
  {
    const slabGeo = new THREE.BoxGeometry(BLOCK_HALF * 2, 0.2, BLOCK_HALF * 2);
    const slabs = new THREE.InstancedMesh(slabGeo, slabMat, blocks.length);
    blocks.forEach((b, i) => {
      dummy.position.set(b.x, 0.1, b.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      slabs.setMatrixAt(i, dummy.matrix);
    });
    slabs.receiveShadow = true;
    slabs.instanceMatrix.needsUpdate = true;
    group.add(slabs);
  }

  // ── 도로 표시선 ─────────────────────────────────────────────────
  const whiteBatch = new QuadBatch();
  const yellowBatch = new QuadBatch();
  const MY = 0.03;
  for (let i = 0; i < GRID; i++) {
    for (let k = 0; k < GRID - 1; k++) {
      const x0 = nodeX(k) + 9.6,
        x1 = nodeX(k + 1) - 9.6;
      for (const off of [-0.3, 0.3]) {
        yellowBatch.add((x0 + x1) / 2, nodeZ(i) + off, x1 - x0, 0.22, MY);
        yellowBatch.add(nodeX(i) + off, (nodeZ(k) + nodeZ(k + 1)) / 2, 0.22, x1 - x0, MY);
      }
      const a = x0 + 3.9,
        b = x1 - 3.9;
      for (let x = a; x <= b; x += 8.5) {
        for (const off of [-3.8, 3.8]) {
          whiteBatch.add(x, nodeZ(i) + off, 3.2, 0.16, MY);
          whiteBatch.add(nodeX(i) + off, x, 0.16, 3.2, MY);
        }
      }
    }
  }
  const cwCenter = (CROSSWALK[0] + CROSSWALK[1]) / 2;
  const cwLen = CROSSWALK[1] - CROSSWALK[0];
  for (let iz = 0; iz < GRID; iz++) {
    for (let ix = 0; ix < GRID; ix++) {
      const nx = nodeX(ix),
        nz = nodeZ(iz);
      for (const sgn of [-1, 1]) {
        const zc = nz + sgn * cwCenter;
        for (let x = -7.2; x <= 7.21; x += 1.1) whiteBatch.add(nx + x, zc, 0.56, cwLen, MY);
        const xc = nx + sgn * cwCenter;
        for (let z = -7.2; z <= 7.21; z += 1.1) whiteBatch.add(xc, nz + z, cwLen, 0.56, MY);
      }
      whiteBatch.add(nx - 3.95, nz - STOP_LINE - 0.3, 7.3, 0.5, MY);
      whiteBatch.add(nx + 3.95, nz + STOP_LINE + 0.3, 7.3, 0.5, MY);
      whiteBatch.add(nx - STOP_LINE - 0.3, nz + 3.95, 0.5, 7.3, MY);
      whiteBatch.add(nx + STOP_LINE + 0.3, nz - 3.95, 0.5, 7.3, MY);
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
  const markWhite = new THREE.Mesh(whiteBatch.build(), markWhiteMat);
  const markYellow = new THREE.Mesh(yellowBatch.build(), markYellowMat);
  markWhite.renderOrder = 1;
  markYellow.renderOrder = 1;
  group.add(markWhite, markYellow);

  // ── 아틀라스 ────────────────────────────────────────────────────
  const signAtlas = makeSignAtlas();
  const vertAtlas = makeVerticalAtlas();
  const storeAtlas = makeStorefrontAtlas();
  const facadeStyles = makeFacadeStyles();

  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2b2f38, roughness: 0.92, metalness: 0.05 });
  const facadeMats = [];
  const signBatch = new SurfBatch();
  const storeBatch = new SurfBatch();
  const bladeBatch = new SurfBatch();
  const roofSignBatch = new SurfBatch();
  const streakBatch = new QuadBatch();
  const poolBatch = new QuadBatch();
  const signColors = signAtlas.cells.map((c) => {
    const col = new THREE.Color(c.bg);
    const lum = col.r * 0.3 + col.g * 0.59 + col.b * 0.11;
    const k = lum > 0.5 ? 0.2 : 0.78;
    return col.multiplyScalar(k).getHex();
  });

  const streetLights = [];
  const trees = [];
  const shops = [];
  const drops = [];

  function addBuilding(x, z, w, d, h, styleIdx, tint) {
    const st = facadeStyles[styleIdx];
    const rx = Math.max(1, Math.round(Math.max(w, d) / 11.2));
    const ry = Math.max(1, Math.round(h / 12.6));
    const map = st.map.clone();
    map.repeat.set(rx, ry);
    map.needsUpdate = true;
    const emis = st.emis.clone();
    emis.repeat.set(rx, ry);
    emis.needsUpdate = true;
    const glassy = styleIdx === 0 || styleIdx === 3 || styleIdx === 5;
    const mat = new THREE.MeshStandardMaterial({
      map,
      emissiveMap: emis,
      emissive: 0xffffff,
      emissiveIntensity: 1,
      color: tint,
      roughness: glassy ? 0.3 : 0.82,
      metalness: glassy ? 0.45 : 0.05,
      envMapIntensity: 1.0,
    });
    facadeMats.push(mat);
    const mesh = new THREE.Mesh(makeBuildingGeo(w, h, d), [mat, roofMat]);
    mesh.position.set(x, 0.2 + h / 2, z);
    mesh.castShadow = true;
    group.add(mesh);
  }

  function addBladeSign(tx, tz, w, d, pH, h) {
    if (rnd() > 0.74) return;
    const s = Math.floor(rnd() * 4);
    const out = SIDE_DIRS[s];
    const tan = { x: out.z, z: -out.x };
    const cell = vertAtlas.cells[Math.floor(rnd() * vertAtlas.cells.length)];
    const y = 0.2 + pH + 2.4 + rnd() * Math.max(2, h * 0.4);
    const cxw = tx + out.x * (w / 2 + 0.58) + tan.x * (d / 2 - 0.9);
    const czw = tz + out.z * (w / 2 + 0.58) + tan.z * (d / 2 - 0.9);
    bladeBatch.addWall({ x: cxw + tan.x * 0.05, y, z: czw + tan.z * 0.05 }, tan, 1.05, 5.4, cell, 0xffffff);
    bladeBatch.addWall({ x: cxw - tan.x * 0.05, y, z: czw - tan.z * 0.05 }, { x: -tan.x, z: -tan.z }, 1.05, 5.4, cell, 0xffffff);
  }

  function addTowerSign(tx, tz, w, d, pH, h) {
    if (h < 19 || rnd() > 0.72) return;
    const s = Math.floor(rnd() * 4);
    const out = SIDE_DIRS[s];
    const cell = signAtlas.cells[Math.floor(rnd() * SIGN_TEXTS.length)];
    const sw = Math.min(out.x !== 0 ? d * 0.72 : w * 0.72, 10.5);
    const y = 0.2 + pH + 3.4;
    const dist = (out.x !== 0 ? w : d) / 2 + 0.08;
    signBatch.addWall({ x: tx + out.x * dist, y, z: tz + out.z * dist }, out, sw, 1.8, cell, 0xffffff, 0.96);
  }

  blocks.forEach((b, bi) => {
    const { bx, bz, x: cx, z: cz } = b;
    const centerDist = Math.hypot(cx, cz) / 205;
    const pH = 7.4 + rnd() * 2.2;
    const pHalf = 22.2;
    addBuilding(cx, cz, pHalf * 2, pHalf * 2, pH, [1, 2, 4, 1, 2][bi % 5], TINTS[bi % TINTS.length]);

    const shopSide = (bx * 3 + bz * 2 + 1) % 4;
    const dropSide = (shopSide + 1 + ((bx + bz) % 3)) % 4;

    for (let s = 0; s < 4; s++) {
      const out = SIDE_DIRS[s];
      const tan = { x: out.z, z: -out.x };
      for (let k = 0; k < 2; k++) {
        const t = k === 0 ? -10 : 10;
        const isPickup = s === shopSide && k === 0;
        const signIdx = isPickup ? SHOP_DEFS[bi].sign : Math.floor(rnd() * SIGN_TEXTS.length);
        const cell = signAtlas.cells[signIdx];
        const storeCell = storeAtlas.cells[Math.floor(rnd() * storeAtlas.cells.length)];
        const wx = cx + out.x * (pHalf + 0.07) + tan.x * t;
        const wz = cz + out.z * (pHalf + 0.07) + tan.z * t;
        storeBatch.addWall({ x: wx, y: 1.9, z: wz }, out, 16.6, 2.8, storeCell, 0xffffff);
        signBatch.addWall({ x: wx, y: 4.25, z: wz }, out, 16.6, 1.5, cell, 0xffffff);
        // 2층 간판 밴드 (한국 상가 특유의 층별 간판)
        if (rnd() < 0.72) {
          const cell2 = signAtlas.cells[Math.floor(rnd() * SIGN_TEXTS.length)];
          signBatch.addWall({ x: wx, y: 6.08, z: wz }, out, 15.8, 1.1, cell2, 0xffffff, 0.95);
        }
        if (s === shopSide || rnd() < 0.8) {
          const sc = signColors[signIdx];
          const nearD = BLOCK_HALF + 0.4;
          const farD = BLOCK_HALF + 6.4;
          const nC = { x: cx + out.x * nearD + tan.x * t, z: cz + out.z * nearD + tan.z * t };
          const fC = { x: cx + out.x * farD + tan.x * t, z: cz + out.z * farD + tan.z * t };
          const hw = 2.1;
          streakBatch.addCorners(
            [fC.x - tan.x * hw, 0.036, fC.z - tan.z * hw],
            [fC.x + tan.x * hw, 0.036, fC.z + tan.z * hw],
            [nC.x + tan.x * hw, 0.036, nC.z + tan.z * hw],
            [nC.x - tan.x * hw, 0.036, nC.z - tan.z * hw],
            sc,
            0.62
          );
        }
      }
      for (const t of [-17, 17]) {
        const px = cx + out.x * (BLOCK_HALF - 1.0) + tan.x * t;
        const pz = cz + out.z * (BLOCK_HALF - 1.0) + tan.z * t;
        streetLights.push({ x: px, z: pz, out, tan });
        poolBatch.add(px + out.x * 4.4, pz + out.z * 4.4, 12, 12, 0.032, 0, 0xffd8a2, [0, 0, 1, 1], 0.8);
        const hw = 1.15;
        const nC = { x: px + out.x * 1.6, z: pz + out.z * 1.6 };
        const fC = { x: px + out.x * 14.6, z: pz + out.z * 14.6 };
        streakBatch.addCorners(
          [fC.x - tan.x * hw, 0.034, fC.z - tan.z * hw],
          [fC.x + tan.x * hw, 0.034, fC.z + tan.z * hw],
          [nC.x + tan.x * hw, 0.034, nC.z + tan.z * hw],
          [nC.x - tan.x * hw, 0.034, nC.z - tan.z * hw],
          0xffe2b4,
          0.85
        );
      }
    }

    const twin = centerDist < 0.42 && rnd() < 0.5;
    if (twin) {
      const axis = rnd() < 0.5 ? 0 : 1;
      for (let k = 0; k < 2; k++) {
        const w = 14 + rnd() * 4.5;
        const d = 15 + rnd() * 5;
        const off = (k === 0 ? -1 : 1) * (10.2 + rnd() * 1.2);
        const tx = cx + (axis === 0 ? off : (rnd() - 0.5) * 5);
        const tz = cz + (axis === 1 ? off : (rnd() - 0.5) * 5);
        const h = Math.max(16, (1 - centerDist * 0.55) * (26 + rnd() * 30) * (k === 1 && rnd() < 0.35 ? 0.78 : 1));
        addBuilding(tx, tz, w, d, h, [0, 3, 5, 4, 1][(bi + k) % 5], TINTS[(bi * 3 + k * 5) % TINTS.length]);
        addBladeSign(tx, tz, w, d, pH, h);
        addTowerSign(tx, tz, w, d, pH, h);
      }
    } else {
      const w = 19 + rnd() * 12;
      const d = 19 + rnd() * 12;
      const maxJ = Math.max(0, pHalf - 0.6 - Math.max(w, d) / 2);
      const tx = cx + (rnd() - 0.5) * 2 * maxJ;
      const tz = cz + (rnd() - 0.5) * 2 * maxJ;
      const h = Math.max(15, (1 - centerDist * 0.6) * (22 + rnd() * 38));
      addBuilding(tx, tz, w, d, h, [0, 3, 5, 4, 1, 0][bi % 6], TINTS[(bi * 5 + 2) % TINTS.length]);
      addBladeSign(tx, tz, w, d, pH, h);
      addTowerSign(tx, tz, w, d, pH, h);
    }

    if (rnd() < 0.45) {
      const s = Math.floor(rnd() * 4);
      const out = SIDE_DIRS[s];
      const cell = signAtlas.cells[Math.floor(rnd() * SIGN_TEXTS.length)];
      roofSignBatch.addWall(
        { x: cx + out.x * (pHalf - 0.8), y: pH + 1.85, z: cz + out.z * (pHalf - 0.8) },
        out,
        11,
        2.2,
        cell,
        0xffffff
      );
    }

    {
      const out = SIDE_DIRS[shopSide];
      const tan = { x: out.z, z: -out.x };
      shops.push({
        id: bi,
        name: SHOP_DEFS[bi].name,
        sign: SHOP_DEFS[bi].sign,
        x: cx + out.x * (BLOCK_HALF + 2.4) + tan.x * -10,
        z: cz + out.z * (BLOCK_HALF + 2.4) + tan.z * -10,
        bx,
        bz,
      });
      const out2 = SIDE_DIRS[dropSide];
      const tan2 = { x: out2.z, z: -out2.x };
      drops.push({
        id: bi,
        name: DROP_NAMES[bi % DROP_NAMES.length],
        x: cx + out2.x * (BLOCK_HALF + 2.4) + tan2.x * -10,
        z: cz + out2.z * (BLOCK_HALF + 2.4) + tan2.z * -10,
        bx,
        bz,
      });
    }

    for (let s = 0; s < 4; s++) {
      const out = SIDE_DIRS[s];
      const tan = { x: out.z, z: -out.x };
      for (const t of [-19.5, 0, 19.5]) {
        if (rnd() < 0.22) continue;
        trees.push({
          x: cx + out.x * (BLOCK_HALF - 1.8) + tan.x * t,
          z: cz + out.z * (BLOCK_HALF - 1.8) + tan.z * t,
          s: 0.86 + rnd() * 0.34,
          c: TREE_COLS[Math.floor(rnd() * TREE_COLS.length)],
          r: rnd() * 6.28,
        });
      }
    }
  });

  // ── 간판·진열창 메시 ───────────────────────────────────────────
  const signMat = new THREE.MeshBasicMaterial({ map: signAtlas.tex, vertexColors: true, fog: true });
  const storeMat = new THREE.MeshBasicMaterial({ map: storeAtlas.tex, vertexColors: true, fog: true });
  const bladeMat = new THREE.MeshBasicMaterial({ map: vertAtlas.tex, vertexColors: true, side: THREE.DoubleSide, fog: true });
  const roofSignMat = new THREE.MeshBasicMaterial({ map: signAtlas.tex, vertexColors: true, fog: true });
  group.add(new THREE.Mesh(signBatch.build(), signMat));
  group.add(new THREE.Mesh(storeBatch.build(), storeMat));
  group.add(new THREE.Mesh(bladeBatch.build(), bladeMat));
  group.add(new THREE.Mesh(roofSignBatch.build(), roofSignMat));

  // ── 가로등 (인스턴스) ──────────────────────────────────────────
  let lampGlowMat = null;
  let lampHeadMat = null;
  {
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
      dummy.position.set(L.x, 0.2 + 4.1, L.z);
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

  // ── 가로수 ──────────────────────────────────────────────────────
  let foliageMat = null;
  {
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
      dummy.position.set(t.x, 0.2 + 1.8 * t.s, t.z);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      offs.forEach((o, k) => {
        const ox = (o[0] * t.s) * Math.cos(t.r) - (o[2] * t.s) * Math.sin(t.r);
        const oz = (o[0] * t.s) * Math.sin(t.r) + (o[2] * t.s) * Math.cos(t.r);
        dummy.position.set(t.x + ox, 0.2 + o[1] * t.s, t.z + oz);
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

  // ── 보행자 (인도 위 실루엣) ────────────────────────────────────
  const PED_N = 72;
  const PED_PERIM = 4 * 2 * 23.6;
  const peds = (() => {
    const r = mulberry32(31337);
    const clothes = [0x1b1f2b, 0x2c3446, 0x8a6a4a, 0xa83232, 0xd8d4cc, 0x3c5a3a, 0xd96a9a, 0x222222, 0x4a6fa8, 0xb08a5a];
    const skins = [0xf0c8a0, 0xe2b48c, 0xd8a47a, 0xf5d2b0];
    const list = [];
    for (let i = 0; i < PED_N; i++) {
      list.push({
        b: Math.floor(r() * blocks.length),
        s: r() * PED_PERIM,
        dir: r() < 0.5 ? -1 : 1,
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

  function pedPos(p, out) {
    const h = 23.6;
    const seg = Math.min(3, Math.floor(p.s / (2 * h)));
    const u = (p.s - seg * 2 * h) / (2 * h);
    const corners = [
      [-h, -h],
      [h, -h],
      [h, h],
      [-h, h],
    ];
    const a = corners[seg];
    const b = corners[(seg + 1) % 4];
    const x = a[0] + (b[0] - a[0]) * u;
    const z = a[1] + (b[1] - a[1]) * u;
    const blk = blocks[p.b];
    out.x = blk.x + x;
    out.z = blk.z + z;
    out.dx = (b[0] - a[0]) * p.dir;
    out.dz = (b[1] - a[1]) * p.dir;
  }
  const _pp = { x: 0, z: 0, dx: 0, dz: 0 };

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
  function makeBeacon(color) {
    const g = new THREE.Group();
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.95, 28, 10, 1, true),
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
    beam.position.y = 14;
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.6), new THREE.MeshBasicMaterial({ color, toneMapped: false }));
    gem.position.y = 4.4;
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
    g.userData = { gem, ring };
    group.add(g);
    return g;
  }
  const pickupBeacon = makeBeacon(0xffb020);
  const dropBeacon = makeBeacon(0x2ee68a);

  // ── 프리셋 적용 ────────────────────────────────────────────────
  let pmrem = null;
  const envCache = {};
  let cur = PRESETS.rain;
  const sunDirN = new THREE.Vector3(-0.35, 0.8, 0.45).normalize();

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

    groundMat.color.setHex(p.roadColor);
    groundMat.roughness = clamp(p.roadRough / 0.72, 0.02, 1);
    groundMat.metalness = p.roadMetal;
    groundMat.envMapIntensity = p.envInt * 1.4;
    slabMat.color.setHex(p.sidewalkColor);
    markWhiteMat.color.setHex(p.markColor);
    markYellowMat.color.setHex(p.markYellow);
    signMat.color.setScalar(p.signGlow);
    storeMat.color.setScalar(p.storeGlow);
    bladeMat.color.setScalar(p.bladeGlow);
    roofSignMat.color.setScalar(p.signGlow * 0.95);
    for (const m of facadeMats) m.emissiveIntensity = p.windowGlow;
    foliageMat.emissiveIntensity = p.treeGlow;
    lampGlowMat.color.setScalar(p.lampGlow);
    lampHeadMat.color.setScalar(0.18 + p.lampGlow * 0.72);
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
    // 태양/그림자 추적
    const f = focus || camera.position;
    sun.target.position.set(f.x, 0, f.z);
    sun.position.set(f.x + sunDirN.x * 120, sunDirN.y * 120, f.z + sunDirN.z * 120);
    sun.target.updateMatrixWorld();
    // 보행자
    const { list, torso, head, legs } = peds;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      p.s = (p.s + p.sp * p.dir * dt + PED_PERIM) % PED_PERIM;
      pedPos(p, _pp);
      const sc = p.sc;
      const head2 = Math.atan2(_pp.dx, _pp.dz);
      dummy.rotation.set(0, head2, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.position.set(_pp.x, 0.2 + 1.08 * sc, _pp.z);
      dummy.updateMatrix();
      torso.setMatrixAt(i, dummy.matrix);
      dummy.position.set(_pp.x, 0.2 + 1.68 * sc, _pp.z);
      dummy.updateMatrix();
      head.setMatrixAt(i, dummy.matrix);
      dummy.position.set(_pp.x, 0.2, _pp.z);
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
      b.userData.gem.position.y = 4.4 + Math.sin(t * 3) * 0.25;
      const s = 1 + Math.sin(t * 4.5) * 0.22;
      b.userData.ring.scale.set(s, s, 1);
    }
  }

  return {
    group,
    blocks,
    shops,
    drops,
    applyPreset,
    setTarget,
    update,
    get preset() {
      return cur;
    },
    glowTex,
  };
}

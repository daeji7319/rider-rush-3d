import THREE from './three.js';
import { PRESETS } from './config.js';
import { clamp, angleDamp, mulberry32 } from './util.js';
import { createModelMaterials, createCarKits } from './models.js';
import { makeBlobTex } from './textures.js';

const LAMP_NAMES = ['red', 'yellow', 'green'];
const LAMP_COLORS = [new THREE.Color(0xff2222), new THREE.Color(0xffc400), new THREE.Color(0x22ff78)];
const DIM_COLORS = [new THREE.Color(0x2a0707), new THREE.Color(0x2a2005), new THREE.Color(0x05280f)];

// 자동차 색상 팔레트
const CAR_PALETTE = {
  sedan: [0xf2f3f5, 0xf2f3f5, 0xf2f3f5, 0xc7ccd4, 0xc7ccd4, 0x1a1c22, 0x1a1c22, 0x8a9099, 0x1f2f55, 0x9b1c24],
  suv: [0xf0f1f3, 0x2a2d34, 0x6b7280, 0x1e3a5f, 0xd9d9d9, 0xf0f1f3],
  taxi: [0xf58a1f, 0xf58a1f, 0xd4d7dc],
  van: [0xf2f2f2, 0xd0d3d8, 0x9aa0a8],
  truck: [0xe8eaee, 0x2b5fa8, 0xd23c3c, 0x3f7a4a],
};
const CAR_TYPES = [
  ['sedan', 9],
  ['suv', 7],
  ['taxi', 5],
  ['van', 4],
  ['truck', 3],
];
const CLS_WEIGHT = {
  secondary: 3.0,
  secondary_link: 2.2,
  tertiary: 2.3,
  tertiary_link: 1.6,
  unclassified: 1.0,
  residential: 1.0,
  living_street: 0.7,
};

export function createTraffic(scene, world, nav) {
  const group = new THREE.Group();
  group.name = 'traffic';
  scene.add(group);
  const mats = createModelMaterials();
  const kits = createCarKits();
  const rnd = mulberry32(777);
  const dummy = new THREE.Object3D();
  const edges = nav.edges;

  // ── 3구 신호등 (실제 교차로 노드마다 접근 방향별 헤드) ────────────
  const headInfo = [];
  for (const sig of nav.signals) {
    const dirs = [];
    for (const a of nav.adj[sig.n]) {
      const e = edges[a.e];
      const pts = e.pts;
      let dx, dz;
      if (e.a === sig.n) {
        dx = pts[1][0] - pts[0][0];
        dz = pts[1][1] - pts[0][1];
      } else {
        const n = pts.length;
        dx = pts[n - 2][0] - pts[n - 1][0];
        dz = pts[n - 2][1] - pts[n - 1][1];
      }
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      const tx = -dx, tz = -dz; // 교차로로 들어오는 진행 방향
      if (dirs.some((d) => d.tx * tx + d.tz * tz > 0.9)) continue;
      dirs.push({ tx, tz, w: e.w, group: nav.signalGroup(sig, tx, tz) });
    }
    for (const d of dirs) {
      headInfo.push({ sig, tx: d.tx, tz: d.tz, w: d.w, group: d.group });
    }
  }
  const nHeads = headInfo.length;
  const sigIndex = new Map();
  nav.signals.forEach((s, i) => sigIndex.set(s, i));
  // 테스트·검증용 헤드 메타 (위치·방향·축 그룹) — 실제 인스턴스 행렬과 동일한 좌표
  const headPos = headInfo.map((info) => {
    const tx = info.tx, tz = info.tz;
    const rx = -tz, rz = tx;
    return { n: info.sig.n, tx, tz, group: info.group, x: info.sig.x + tx * (info.sig.r + 1.5) + rx * (info.w * 0.25), z: info.sig.z + tz * (info.sig.r + 1.5) + rz * (info.w * 0.25) };
  });

  const housingGeo = new THREE.BoxGeometry(1.5, 0.52, 0.3);
  const lampGeo = new THREE.CircleGeometry(0.165, 12);
  const glowGeo = new THREE.PlaneGeometry(1.25, 1.25);
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x15171d, roughness: 0.6, metalness: 0.4 });
  const lampMat = new THREE.MeshBasicMaterial({ toneMapped: false });
  const sigGlowMat = new THREE.MeshBasicMaterial({
    map: world.glowTex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false,
  });
  const housings = new THREE.InstancedMesh(housingGeo, housingMat, nHeads);
  const lampMeshes = [0, 1, 2].map((i) => new THREE.InstancedMesh(lampGeo, lampMat, nHeads));
  const sigGlows = new THREE.InstancedMesh(glowGeo, sigGlowMat, nHeads);
  const poleGeo = new THREE.CylinderGeometry(0.1, 0.13, 6.5, 6);
  const armGeo = new THREE.BoxGeometry(0.09, 0.09, 1);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x31353e, roughness: 0.6, metalness: 0.5 });
  const poles = new THREE.InstancedMesh(poleGeo, poleMat, nHeads);
  const arms = new THREE.InstancedMesh(armGeo, poleMat, nHeads);
  {
    for (let hi = 0; hi < nHeads; hi++) {
      const info = headInfo[hi];
      const sig = info.sig;
      const tx = info.tx, tz = info.tz;
      const rx = -tz, rz = tx;
      const fwd = sig.r + 1.5;
      const hOff = info.w * 0.25;
      const hx = sig.x + tx * fwd + rx * hOff;
      const hz = sig.z + tz * fwd + rz * hOff;
      const hy = 6.25;
      const rotY = Math.atan2(-tx, -tz);
      dummy.position.set(hx, hy, hz);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      housings.setMatrixAt(hi, dummy.matrix);
      const headM = dummy.matrix.clone();
      const local = new THREE.Matrix4();
      for (let l = 0; l < 3; l++) {
        local.makeTranslation((l - 1) * 0.47, 0, 0.16);
        lampMeshes[l].setMatrixAt(hi, headM.clone().multiply(local));
      }
      local.makeTranslation(0, 0, 0.2);
      sigGlows.setMatrixAt(hi, headM.clone().multiply(local));
      // 기둥 (도로 가장자리)
      const pOff = info.w / 2 + 1.5;
      const px = sig.x + tx * fwd + rx * pOff;
      const pz = sig.z + tz * fwd + rz * pOff;
      dummy.position.set(px, 3.25, pz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      poles.setMatrixAt(hi, dummy.matrix);
      // 가로 팔
      const ax = (px + hx) / 2, az = (pz + hz) / 2;
      const alen = Math.hypot(hx - px, hz - pz);
      dummy.position.set(ax, hy + 0.3, az);
      dummy.rotation.set(0, Math.atan2(hx - px, hz - pz), 0);
      dummy.scale.set(1, 1, alen);
      dummy.updateMatrix();
      arms.setMatrixAt(hi, dummy.matrix);
    }
    for (const m of [housings, ...lampMeshes, sigGlows, poles, arms]) m.instanceMatrix.needsUpdate = true;
    for (let l = 0; l < 3; l++) {
      for (let i = 0; i < nHeads; i++) lampMeshes[l].setColorAt(i, DIM_COLORS[l]);
      if (lampMeshes[l].instanceColor) lampMeshes[l].instanceColor.needsUpdate = true;
    }
    const black = new THREE.Color(0, 0, 0);
    for (let i = 0; i < nHeads; i++) sigGlows.setColorAt(i, black);
    if (sigGlows.instanceColor) sigGlows.instanceColor.needsUpdate = true;
    group.add(housings, ...lampMeshes, sigGlows, poles, arms);
  }

  let simTime = 0;
  let lastSignalKey = '';
  const _c = new THREE.Color();
  function updateSignals(t, force) {
    if (!nHeads) return; // 신호등이 없는 권역(농촌·산간): 갱신할 3D 램프 없음
    let key = '';
    const states = [];
    for (const sig of nav.signals) {
      const st = nav.signalState(sig.n, t);
      states.push(st);
      key += st.g0[0] + st.g1[0];
    }
    if (key === lastSignalKey && !force) return;
    lastSignalKey = key;
    const black = new THREE.Color(0, 0, 0);
    for (let h = 0; h < nHeads; h++) {
      const info = headInfo[h];
      const st = states[sigIndex.get(info.sig)];
      const light = info.group === 0 ? st.g0 : st.g1;
      for (let l = 0; l < 3; l++) {
        const on = LAMP_NAMES[l] === light;
        lampMeshes[l].setColorAt(h, on ? LAMP_COLORS[l] : DIM_COLORS[l]);
        if (l === 0) {
          if (on) sigGlows.setColorAt(h, _c.setRGB(LAMP_COLORS[0].r * 0.62, LAMP_COLORS[0].g * 0.62, LAMP_COLORS[0].b * 0.62));
          else sigGlows.setColorAt(h, black);
        } else if (on) {
          sigGlows.setColorAt(h, _c.setRGB(LAMP_COLORS[l].r * 0.62, LAMP_COLORS[l].g * 0.62, LAMP_COLORS[l].b * 0.62));
        }
      }
    }
    for (let l = 0; l < 3; l++) if (lampMeshes[l].instanceColor) lampMeshes[l].instanceColor.needsUpdate = true;
    if (sigGlows.instanceColor) sigGlows.instanceColor.needsUpdate = true;
  }

  // ── 시민 차량 (실제 도로 그래프 위 주행) ─────────────────────────
  const paintCache = {};
  function getPaintMat(color) {
    if (!paintCache[color]) {
      paintCache[color] = new THREE.MeshStandardMaterial({
        color,
        vertexColors: true,
        roughness: 0.3,
        metalness: 0.55,
        envMapIntensity: 1.2,
      });
    }
    return paintCache[color];
  }
  function makeCarMesh(type, color) {
    const kit = kits[type];
    const g = new THREE.Group();
    g.add(new THREE.Mesh(kit.paint, getPaintMat(color)));
    g.add(new THREE.Mesh(kit.part, mats.part));
    g.add(new THREE.Mesh(kit.glow, mats.glow));
    const brake = new THREE.Mesh(kit.brake, mats.brake);
    brake.visible = false;
    g.add(brake);
    return { group: g, brake, W: kit.W, L: kit.L, H: kit.H };
  }

  const cars = [];
  {
    const typeList = [];
    for (const [t, n] of CAR_TYPES) for (let i = 0; i < n; i++) typeList.push(t);
    const candEdges = edges.filter((e) => e.len >= 32);
    for (const type of typeList) {
      let placed = false;
      for (let attempt = 0; attempt < 80 && !placed; attempt++) {
        const e = candEdges[Math.floor(rnd() * candEdges.length)];
        const dir = e.oneway ? 1 : rnd() < 0.5 ? 1 : -1;
        const s = 5 + rnd() * (e.len - 10);
        const smp = nav.sampleEdge(e.i, s, dir);
        if (cars.some((o) => Math.hypot(o.pos.x - smp.x, o.pos.z - smp.z) < 24)) continue;
        const pal = CAR_PALETTE[type];
        const color = pal[Math.floor(rnd() * pal.length)];
        const mesh = makeCarMesh(type, color);
        group.add(mesh.group);
        const maxSpeed = type === 'truck' ? 8.6 + rnd() * 1.4 : type === 'taxi' ? 11.0 + rnd() * 2.0 : 9.4 + rnd() * 2.4;
        const lane = e.lane.laneCenter; // 차선 한가운데 (도로 폭·일방통행 규격)
        const rx = -smp.dz, rz = smp.dx;
        cars.push({
          type,
          group: mesh.group,
          brakeMesh: mesh.brake,
          W: mesh.W,
          L: mesh.L,
          H: mesh.H,
          edge: e.i,
          dir,
          s,
          lane,
          speed: maxSpeed * 0.5,
          maxSpeed,
          rotY: smp.heading,
          braking: false,
          pos: { x: smp.x + rx * lane, z: smp.z + rz * lane, fx: smp.dx, fz: smp.dz },
        });
        placed = true;
      }
    }
  }

  // ── 전역 그래프용: 라이더 주변으로 멀어진 차량 재배치 ──────────────
  //  (연속 월드에서는 교통 그래프가 진주~하동 전역이라, 28대가 전역에 흩어지지 않게 플레이어 주변으로 모은다)
  const nearEdgeCache = { key: '', list: [] };
  function nearbyEdges(px, pz) {
    const CH = 3000;
    const pcx = Math.floor(px / CH), pcz = Math.floor(pz / CH);
    const key = pcx + '_' + pcz;
    if (nearEdgeCache.key === key) return nearEdgeCache.list;
    const list = [];
    const byCh = nav.edgesByChunk;
    if (byCh) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const arr = byCh.get(pcx + dx + '_' + (pcz + dz));
          if (!arr) continue;
          for (const gi of arr) {
            const e = edges[gi];
            if (e.len >= 32) list.push(gi);
          }
        }
      }
    }
    nearEdgeCache.key = key;
    nearEdgeCache.list = list;
    return list;
  }
  function rehomeCars(px, pz) {
    const cand = nearbyEdges(px, pz);
    if (!cand.length) return;
    for (const c of cars) {
      const d = Math.hypot(c.pos.x - px, c.pos.z - pz);
      if (d <= 250) continue;
      for (let attempt = 0; attempt < 36; attempt++) {
        const gi = cand[Math.floor(rnd() * cand.length)];
        const e = edges[gi];
        const dir = e.oneway ? 1 : rnd() < 0.5 ? 1 : -1;
        const s = 5 + rnd() * (e.len - 10);
        const smp = nav.sampleEdge(gi, s, dir);
        const dd = Math.hypot(smp.x - px, smp.z - pz);
        if (dd < 40 || dd > 210) continue;
        if (cars.some((o) => o !== c && Math.hypot(o.pos.x - smp.x, o.pos.z - smp.z) < 22)) continue;
        c.edge = gi;
        c.dir = dir;
        c.s = s;
        c.lane = e.lane.laneCenter;
        c.speed = c.maxSpeed * 0.5;
        c.braking = false;
        c.rotY = smp.heading;
        const rx = -smp.dz, rz = smp.dx;
        c.pos.x = smp.x + rx * c.lane;
        c.pos.z = smp.z + rz * c.lane;
        c.pos.fx = smp.dx;
        c.pos.fz = smp.dz;
        break;
      }
    }
  }

  function chooseNextEdge(car, node) {
    const opts = [];
    for (const a of nav.adj[node]) {
      if (a.e === car.edge) continue;
      const e = edges[a.e];
      if (e.oneway && a.dir === -1) continue;
      const pts = e.pts;
      let dx, dz;
      if (e.a === node) {
        dx = pts[1][0] - pts[0][0];
        dz = pts[1][1] - pts[0][1];
      } else {
        const n = pts.length;
        dx = pts[n - 2][0] - pts[n - 1][0];
        dz = pts[n - 2][1] - pts[n - 1][1];
      }
      const L = Math.hypot(dx, dz) || 1;
      dx /= L; dz /= L;
      const straight = dx * car.pos.fx + dz * car.pos.fz;
      const w = (CLS_WEIGHT[e.cls] || 1) * Math.max(0.1, (straight + 1.15) / 2.15) * (e.len > 22 ? 1 : 0.5);
      opts.push({ a, w });
    }
    if (!opts.length) return null;
    const total = opts.reduce((s, o) => s + o.w, 0);
    let rv = rnd() * total;
    for (const o of opts) {
      rv -= o.w;
      if (rv <= 0) return o.a;
    }
    return opts[opts.length - 1].a;
  }

  function updateCars(dt, playerPos) {
    for (const c of cars) {
      const e = edges[c.edge];
      const remaining = e.len - c.s;
      let lim = c.maxSpeed;
      const endNode = c.dir > 0 ? e.b : e.a;
      const sig = nav.signalByNode.get(endNode);
      if (sig) {
        const st = nav.signalState(endNode, simTime);
        const g = nav.signalGroup(sig, c.pos.fx, c.pos.fz);
        const light = g === 0 ? st.g0 : st.g1;
        const gap = remaining - sig.r - 1.0;
        if (gap > -0.5 && (light === 'red' || (light === 'yellow' && gap > 6))) {
          lim = Math.min(lim, Math.max(0, (gap - 0.9) * 0.85));
        }
      }
      // 앞차
      for (const o of cars) {
        if (o === c) continue;
        const dx = o.pos.x - c.pos.x, dz = o.pos.z - c.pos.z;
        const ahead = dx * c.pos.fx + dz * c.pos.fz;
        if (ahead <= 0 || ahead > 18) continue;
        const side = Math.abs(dx * -c.pos.fz + dz * c.pos.fx);
        if (side > 2.0) continue;
        const gap = ahead - (c.L / 2 + o.L / 2 + 2.2);
        if (gap < 14) lim = Math.min(lim, Math.max(0, gap * 1.0));
      }
      // 플레이어 (정지·서행 중에도 안전하게 서행 정지하도록 제동거리 기반 감속)
      if (playerPos) {
        const dx = playerPos.x - c.pos.x, dz = playerPos.z - c.pos.z;
        const ahead = dx * c.pos.fx + dz * c.pos.fz;
        const side = Math.abs(dx * -c.pos.fz + dz * c.pos.fx);
        if (ahead > 0 && ahead < 24 && side < 2.2) {
          const gap = ahead - c.L / 2 - 2.8;
          const stopLim = gap <= 0.4 ? 0 : Math.sqrt(2 * 9 * (gap - 0.4));
          lim = Math.min(lim, stopLim);
        }
      }
      if (c.speed < lim) c.speed = Math.min(lim, c.speed + 4.8 * dt);
      else c.speed = Math.max(lim, c.speed - 11 * dt);
      if (c.speed < 0.05 && lim < 0.05) c.speed = 0;
      c.braking = lim < c.speed - 0.35 || (c.speed < 0.4 && lim < 0.8);

      c.s += c.speed * dt;
      if (c.s >= e.len) {
        const carry = c.s - e.len;
        const next = chooseNextEdge(c, endNode);
        if (next) {
          c.edge = next.e;
          c.dir = next.dir;
          const ne = edges[c.edge];
          c.s = Math.min(carry, ne.len - 0.1);
          c.lane = ne.lane.laneCenter;
        } else {
          // 막다른길: 같은 도로에서 유턴
          c.s = clamp(e.len - carry, 0.1, e.len - 0.1);
          c.dir = -c.dir;
        }
      }
      const e2 = edges[c.edge];
      const smp = nav.sampleEdge(c.edge, clamp(c.s, 0, e2.len), c.dir);
      const rx = -smp.dz, rz = smp.dx;
      c.pos.x = smp.x + rx * c.lane;
      c.pos.z = smp.z + rz * c.lane;
      c.pos.fx = smp.dx;
      c.pos.fz = smp.dz;
      c.rotY = angleDamp(c.rotY, smp.heading, 6, dt);
      c.group.position.set(c.pos.x, 0.02, c.pos.z);
      c.group.rotation.y = c.rotY;
      c.brakeMesh.visible = c.braking;
    }
  }

  // ── 동적 데칼: 그림자 + 젖은 노면 꼬리/헤드라이트 웅덩이 ────────
  const blobTex = makeBlobTex();
  const shadowMat = new THREE.MeshBasicMaterial({
    map: blobTex,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const nShadow = cars.length;
  const shadows = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), shadowMat, nShadow);
  shadows.frustumCulled = false;
  shadows.renderOrder = 2;
  group.add(shadows);

  const nQuads = cars.length * 2;
  const dPos = new Float32Array(nQuads * 6 * 3);
  const dUv = new Float32Array(nQuads * 6 * 2);
  const dCol = new Float32Array(nQuads * 6 * 3);
  {
    const uv = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1];
    for (let q = 0; q < nQuads; q++) dUv.set(uv, q * 12);
  }
  const decalGeo = new THREE.BufferGeometry();
  decalGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
  decalGeo.setAttribute('uv', new THREE.BufferAttribute(dUv, 2));
  decalGeo.setAttribute('color', new THREE.BufferAttribute(dCol, 3));
  const decalMat = new THREE.MeshBasicMaterial({
    map: world.glowTex,
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    side: THREE.DoubleSide,
  });
  const decals = new THREE.Mesh(decalGeo, decalMat);
  decals.frustumCulled = false;
  decals.renderOrder = 2;
  group.add(decals);

  let curPreset = PRESETS.rain;

  function setQuad(qi, nearL, nearR, farR, farL, r, g, b) {
    const o = qi * 18;
    const cols = [farL, farR, nearR, farL, nearR, nearL];
    for (let i = 0; i < 6; i++) {
      const p = cols[i];
      dPos[o + i * 3] = p[0];
      dPos[o + i * 3 + 1] = p[1];
      dPos[o + i * 3 + 2] = p[2];
      dCol[o + i * 3] = r;
      dCol[o + i * 3 + 1] = g;
      dCol[o + i * 3 + 2] = b;
    }
  }

  function updateDecals() {
    dummy.rotation.order = 'YXZ';
    let si = 0;
    for (const c of cars) {
      dummy.rotation.set(-Math.PI / 2, c.rotY, 0);
      dummy.scale.set(c.W + 0.8, c.L + 1.0, 1);
      dummy.position.set(c.pos.x, 0.05, c.pos.z);
      dummy.updateMatrix();
      shadows.setMatrixAt(si++, dummy.matrix);
    }
    shadows.instanceMatrix.needsUpdate = true;

    const wetAmt = curPreset.wet;
    const headAmt = curPreset.headPool;
    decals.visible = wetAmt > 0.03 || headAmt > 0.03;
    if (!decals.visible) return;
    let q = 0;
    for (const c of cars) {
      const fx = c.pos.fx, fz = c.pos.fz;
      const rx = -fz, rz = fx;
      const hw = c.W * 0.42;
      const rearD = c.L / 2 + 0.5;
      const len = 5.5 + c.L * 0.9;
      const nx = c.pos.x - fx * rearD, nz = c.pos.z - fz * rearD;
      const fxp = nx - fx * len, fzp = nz - fz * len;
      const tl = curPreset.carGlow * 0.5 * wetAmt;
      setQuad(
        q++,
        [nx - rx * hw, 0.045, nz - rz * hw],
        [nx + rx * hw, 0.045, nz + rz * hw],
        [fxp + rx * hw * 1.5, 0.045, fzp + rz * hw * 1.5],
        [fxp - rx * hw * 1.5, 0.045, fzp - rz * hw * 1.5],
        1.0 * tl,
        0.12 * tl,
        0.1 * tl
      );
      const frontD = c.L / 2 + 0.2;
      const hlen = 11;
      const hx0 = c.pos.x + fx * frontD, hz0 = c.pos.z + fz * frontD;
      const hx1 = hx0 + fx * hlen, hz1 = hz0 + fz * hlen;
      const hhw0 = c.W * 0.48, hhw1 = c.W * 0.85;
      const hl = headAmt * curPreset.carGlow * 0.42;
      setQuad(
        q++,
        [hx0 - rx * hhw0, 0.05, hz0 - rz * hhw0],
        [hx0 + rx * hhw0, 0.05, hz0 + rz * hhw0],
        [hx1 + rx * hhw1, 0.05, hz1 + rz * hhw1],
        [hx1 - rx * hhw1, 0.05, hz1 - rz * hhw1],
        1.0 * hl,
        0.95 * hl,
        0.78 * hl
      );
    }
    decalGeo.attributes.position.needsUpdate = true;
    decalGeo.attributes.color.needsUpdate = true;
  }

  function applyPreset(p) {
    curPreset = p;
    mats.glow.color.setScalar(p.carGlow);
    mats.brake.color.setRGB(1.0 * p.carGlow * 0.9, 0.08 * p.carGlow, 0.06 * p.carGlow);
    mats.lit.emissiveIntensity = p.id === 'day' ? 0 : p.id === 'dusk' ? 0.5 : 1.0;
    sigGlowMat.opacity = Math.min(1, 0.55 + p.lampGlow * 0.3);
  }

  function update(dt, t, playerPos) {
    simTime += dt;
    updateSignals(simTime, false);
    if (playerPos) rehomeCars(playerPos.x, playerPos.z);
    updateCars(dt, playerPos);
    updateDecals();
  }

  updateSignals(0, true);

  return {
    group,
    cars,
    signalState: (nodeIdx, t) => nav.signalState(nodeIdx, t === undefined ? simTime : t),
    signalGroup: nav.signalGroup,
    lights: (nodeIdx) => nav.signalState(nodeIdx, simTime),
    heads: headPos,
    get time() {
      return simTime;
    },
    applyPreset,
    update,
    mats,
    get headCount() {
      return nHeads;
    },
  };
}

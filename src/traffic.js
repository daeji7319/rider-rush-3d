import THREE from './three.js';
import {
  GRID,
  PITCH,
  STOP_LINE,
  LANES,
  nodeX,
  nodeZ,
  RIVALS,
  VEHICLES,
  PRESETS,
} from './config.js';
import {
  clamp,
  damp,
  angleDamp,
  angleDiff,
  DIRS,
  rightOf,
  dirIndex,
  headingOf,
  mulberry32,
} from './util.js';
import { createModelMaterials, createCarKits, buildRiderModel } from './models.js';
import { buildRoute, buildWaypoints } from './nav.js';
import { makeBlobTex, makeNameTagTex } from './textures.js';

// ── 신호 주기 ────────────────────────────────────────────────────
const CYC = { nsG: 9.5, nsY: 2.2, allR1: 0.7, ewG: 9.5, ewY: 2.2, allR2: 0.7 };
const CYCL = CYC.nsG + CYC.nsY + CYC.allR1 + CYC.ewG + CYC.ewY + CYC.allR2;
function phaseAt(ix, iz, t) {
  const off = ((ix * 7 + iz * 13) % 6) * 1.55;
  const lt = (t + off) % CYCL;
  if (lt < CYC.nsG) return { ns: 'green', ew: 'red' };
  if (lt < CYC.nsG + CYC.nsY) return { ns: 'yellow', ew: 'red' };
  if (lt < CYC.nsG + CYC.nsY + CYC.allR1) return { ns: 'red', ew: 'red' };
  const t2 = lt - CYC.nsG - CYC.nsY - CYC.allR1;
  if (t2 < CYC.ewG) return { ns: 'red', ew: 'green' };
  if (t2 < CYC.ewG + CYC.ewY) return { ns: 'red', ew: 'yellow' };
  return { ns: 'red', ew: 'red' };
}
const AXES = ['ns', 'ew'];
const LAMP_NAMES = ['red', 'yellow', 'green'];
const LAMP_COLORS = [new THREE.Color(0xff2222), new THREE.Color(0xffc400), new THREE.Color(0x22ff78)];
const DIM_COLORS = [new THREE.Color(0x2a0707), new THREE.Color(0x2a2005), new THREE.Color(0x05280f)];

const APPROACHES = [
  { d: DIRS[1], axis: 'ns' }, // +z
  { d: DIRS[3], axis: 'ns' }, // -z
  { d: DIRS[0], axis: 'ew' }, // +x
  { d: DIRS[2], axis: 'ew' }, // -x
];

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

export function createTraffic(scene, world, options = {}) {
  const group = new THREE.Group();
  group.name = 'traffic';
  scene.add(group);
  const mats = createModelMaterials();
  const kits = createCarKits();
  const rnd = mulberry32(777);
  const dummy = new THREE.Object3D();

  // ── 신호등 인스턴스 ────────────────────────────────────────────
  const nInter = GRID * GRID;
  const nHeads = nInter * 4;
  const interIdx = (ix, iz) => iz * GRID + ix;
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
  const headInfo = []; // {ix,iz,axis,index}
  {
    let hi = 0;
    for (let iz = 0; iz < GRID; iz++) {
      for (let ix = 0; ix < GRID; ix++) {
        const nx = nodeX(ix),
          nz = nodeZ(iz);
        for (const ap of APPROACHES) {
          const d = ap.d;
          const r = rightOf(d);
          // 머리 위치 (교차로 건너편 차로 위)
          const hx = nx + d.x * 9.3 + r.x * 2.7;
          const hz = nz + d.z * 9.3 + r.z * 2.7;
          const hy = 6.25;
          const rotY = Math.atan2(-d.x, -d.z);
          dummy.position.set(hx, hy, hz);
          dummy.rotation.set(0, rotY, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          housings.setMatrixAt(hi, dummy.matrix);
          const q = dummy.quaternion.clone();
          const headM = dummy.matrix.clone();
          const local = new THREE.Matrix4();
          for (let l = 0; l < 3; l++) {
            local.makeTranslation((l - 1) * 0.47, 0, 0.16);
            lampMeshes[l].setMatrixAt(hi, headM.clone().multiply(local));
          }
          local.makeTranslation(0, 0, 0.2);
          sigGlows.setMatrixAt(hi, headM.clone().multiply(local));
          // 기둥 (도로 모서리 인도 위)
          const px = nx + d.x * 9.3 + r.x * 8.9;
          const pz = nz + d.z * 9.3 + r.z * 8.9;
          dummy.position.set(px, 0.2 + 3.25, pz);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          poles.setMatrixAt(hi, dummy.matrix);
          // 가로 팔
          const ax = (px + hx) / 2,
            az = (pz + hz) / 2;
          const alen = Math.hypot(hx - px, hz - pz);
          dummy.position.set(ax, hy + 0.3, az);
          dummy.rotation.set(0, Math.atan2(hx - px, hz - pz), 0);
          dummy.scale.set(1, 1, alen);
          dummy.updateMatrix();
          arms.setMatrixAt(hi, dummy.matrix);
          headInfo.push({ ix, iz, axis: ap.axis, index: interIdx(ix, iz) });
          hi++;
        }
      }
    }
    housings.instanceMatrix.needsUpdate = true;
    for (const lm of lampMeshes) lm.instanceMatrix.needsUpdate = true;
    sigGlows.instanceMatrix.needsUpdate = true;
    poles.instanceMatrix.needsUpdate = true;
    arms.instanceMatrix.needsUpdate = true;
    // 초기 색
    const black = new THREE.Color(0x000000);
    for (let l = 0; l < 3; l++) {
      for (let i = 0; i < nHeads; i++) lampMeshes[l].setColorAt(i, DIM_COLORS[l]);
      lampMeshes[l].instanceColor.needsUpdate = true;
    }
    for (let i = 0; i < nHeads; i++) sigGlows.setColorAt(i, black);
    sigGlows.instanceColor.needsUpdate = true;
    group.add(housings, ...lampMeshes, sigGlows, poles, arms);
  }
  let signalStates = new Array(nInter);
  let lastSignalKey = '';
  const _c = new THREE.Color();
  function updateSignals(t, force) {
    let key = '';
    for (let i = 0; i < nInter; i++) {
      const ix = i % GRID,
        iz = Math.floor(i / GRID);
      const st = phaseAt(ix, iz, t);
      signalStates[i] = st;
      key += st.ns[0] + st.ew[0];
    }
    if (key === lastSignalKey && !force) return;
    lastSignalKey = key;
    const black = new THREE.Color(0, 0, 0);
    for (let h = 0; h < nHeads; h++) {
      const info = headInfo[h];
      const st = signalStates[info.index][info.axis];
      for (let l = 0; l < 3; l++) {
        const on = LAMP_NAMES[l] === st;
        lampMeshes[l].setColorAt(h, on ? LAMP_COLORS[l] : DIM_COLORS[l]);
        if (l === 0) {
          if (on) {
            const gcol = LAMP_COLORS[0];
            sigGlows.setColorAt(h, _c.setRGB(gcol.r * 0.62, gcol.g * 0.62, gcol.b * 0.62));
          } else sigGlows.setColorAt(h, black);
        } else if (on) {
          const gcol = LAMP_COLORS[l];
          sigGlows.setColorAt(h, _c.setRGB(gcol.r * 0.62, gcol.g * 0.62, gcol.b * 0.62));
        }
      }
    }
    for (let l = 0; l < 3; l++) lampMeshes[l].instanceColor.needsUpdate = true;
    sigGlows.instanceColor.needsUpdate = true;
  }
  function lights(ix, iz) {
    if (ix < 0 || iz < 0 || ix >= GRID || iz >= GRID) return null;
    return signalStates[interIdx(ix, iz)] || null;
  }

  // ── 자동차 ───────────────────────────────────────────────────────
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
    for (const type of typeList) {
      let ok = false;
      for (let attempt = 0; attempt < 40 && !ok; attempt++) {
        const ix = Math.floor(rnd() * GRID);
        const iz = Math.floor(rnd() * GRID);
        const dir = Math.floor(rnd() * 4);
        const d = DIRS[dir];
        // 다음 교차로가 범위 안이어야 함
        if (ix + d.x < 0 || ix + d.x >= GRID || iz + d.z < 0 || iz + d.z >= GRID) continue;
        const dist = 8 + rnd() * (PITCH - 20);
        const lane = Math.floor(rnd() * 2);
        const laneOffset = LANES[lane];
        const W = kits[type].W;
        const L = kits[type].L;
        // 겹침 확인
        let clash = false;
        const d2 = d,
          r2 = rightOf(d);
        const sx = nodeX(ix) + d2.x * dist + r2.x * laneOffset;
        const sz = nodeZ(iz) + d2.z * dist + r2.z * laneOffset;
        for (const o of cars) if (Math.hypot(o.pos.x - sx, o.pos.z - sz) < 7) clash = true;
        if (clash) continue;
        const pal = CAR_PALETTE[type];
        const color = pal[Math.floor(rnd() * pal.length)];
        const mesh = makeCarMesh(type, color);
        group.add(mesh.group);
        const maxSpeed = type === 'truck' ? 8.2 + rnd() * 1.4 : type === 'taxi' ? 10.8 + rnd() * 2 : 9.2 + rnd() * 2.3;
        cars.push({
          type,
          group: mesh.group,
          brakeMesh: mesh.brake,
          W,
          L,
          H: mesh.H,
          curIx: ix,
          curIz: iz,
          dir,
          dist,
          laneOffset,
          latFrom: laneOffset,
          speed: maxSpeed * (0.4 + rnd() * 0.4),
          maxSpeed,
          rotY: headingOf(d),
          braking: false,
          pos: { x: sx, z: sz, fx: d.x, fz: d.z },
        });
        ok = true;
      }
    }
  }

  // ── 경쟁 라이더 5명 ─────────────────────────────────────────────
  const riders = [];
  for (let i = 0; i < RIVALS.length; i++) {
    const rv = RIVALS[i];
    const pal = { helmet: rv.helmet, jacket: rv.jacket, box: rv.box, accent: rv.accent };
    const model = buildRiderModel(mats, 'ebike', pal, 0xcfd6de, null);
    const nameTex = makeNameTagTex(rv.name, rv.helmet);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTex, transparent: true, depthWrite: false, toneMapped: false, fog: false }));
    spr.scale.set(1.75, 0.49, 1);
    spr.position.set(0, 2.5, 0);
    model.root.add(spr);
    group.add(model.root);
    const r = {
      idx: i,
      name: rv.name,
      colorCss: '#' + rv.helmet.toString(16).padStart(6, '0'),
      pal,
      model,
      x: -70 + i * 6,
      z: 60 + i * 8,
      heading: 0,
      speed: 0,
      lean: 0,
      cruise: 9,
      phase: 'roam',
      wps: [],
      wpIdx: 0,
      dwell: 0,
      finishedAt: null,
      place: 0,
      target: null,
      roamTimer: 0,
      factor: 0.74 + i * 0.045,
    };
    riders.push(r);
  }

  function assignPath(r, toX, toZ, lane = 4.3) {
    const wb = buildWaypoints(r.x, r.z, toX, toZ, lane);
    r.wps = wb.wps;
    r.wpIdx = 0;
    r.route = wb.route;
  }

  function placeRival(r, ix, iz, heading, speed = 0) {
    r.x = nodeX(ix) + Math.sin(heading) * 0;
    r.z = nodeZ(iz);
    r.heading = heading;
    r.speed = speed;
    r.lean = 0;
    r.dwell = 0;
  }

  let orderActive = false;
  let orderPickup = null;
  let orderDrop = null;
  let finishedCount = 0;
  let onRiderFinish = null;

  function startOrder(pickup, drop, playerTop, playerX, playerZ) {
    orderActive = true;
    orderPickup = pickup;
    orderDrop = drop;
    finishedCount = 0;
    const pNodeIx = clamp(Math.round(playerX / PITCH + (GRID - 1) / 2), 0, GRID - 1);
    const pNodeIz = clamp(Math.round(playerZ / PITCH + (GRID - 1) / 2), 0, GRID - 1);
    // 플레이어 주변 1~2블록 떨어진 교차로에 라이더 배치
    const cands = [];
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const ix = pNodeIx + dx,
          iz = pNodeIz + dz;
        if (ix < 0 || ix >= GRID || iz < 0 || iz >= GRID) continue;
        const dd = Math.abs(dx) + Math.abs(dz);
        if (dd >= 1 && dd <= 3) cands.push({ ix, iz });
      }
    }
    // 섞기
    for (let i = cands.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [cands[i], cands[j]] = [cands[j], cands[i]];
    }
    riders.forEach((r, i) => {
      const c = cands[i % cands.length] || { ix: pNodeIx, iz: pNodeIz };
      r.cruise = clamp(playerTop * r.factor, 7.5, 38);
      // 픽업지 방향
      let hx = Math.atan2(pickup.x - nodeX(c.ix), pickup.z - nodeZ(c.iz));
      // 가장 가까운 축 방향으로 스냅
      const sx = Math.sin(hx),
        sz = Math.cos(hx);
      r.heading = Math.abs(sx) > Math.abs(sz) ? (sx > 0 ? Math.PI / 2 : -Math.PI / 2) : sz > 0 ? 0 : Math.PI;
      r.x = nodeX(c.ix) + Math.sin(r.heading) * 2;
      r.z = nodeZ(c.iz) + Math.cos(r.heading) * 2;
      r.speed = 3;
      r.lean = 0;
      r.phase = 'toPickup';
      r.finishedAt = null;
      r.place = 0;
      r.dwell = 0;
      r.target = pickup;
      assignPath(r, pickup.x, pickup.z);
    });
  }

  function endOrder() {
    orderActive = false;
    riders.forEach((r) => {
      if (r.phase !== 'roam') {
        r.phase = 'roam';
        r.roamTimer = 0.5 + rnd() * 2;
        r.target = null;
      }
    });
  }

  function riderArrive(r, t) {
    if (r.phase === 'toPickup') {
      r.phase = 'pickup';
      r.dwell = 1.1;
      r.speed = 0;
      r.target = orderPickup;
    } else if (r.phase === 'toDrop') {
      r.phase = 'done';
      r.speed = 0;
      r.finishedAt = t;
      if (orderActive && !r.place) {
        r.place = ++finishedCount;
        if (onRiderFinish) onRiderFinish(r, r.place);
      }
      r.dwell = 3.5;
    } else if (r.phase === 'roam') {
      r.phase = 'roam';
      r.roamTimer = 0.3 + rnd() * 1.5;
      r.wps = [];
    }
  }

  const _rpos = { x: 0, z: 0 };

  function updateRiders(dt, t) {
    for (const r of riders) {
      // 로밍 타깃 선택
      if (r.phase === 'roam') {
        if (!r.wps || r.wps.length === 0) {
          r.roamTimer -= dt;
          r.speed = Math.max(0, r.speed - 8 * dt);
          if (r.roamTimer <= 0) {
            const ix = Math.floor(rnd() * GRID),
              iz = Math.floor(rnd() * GRID);
            r.cruise = 6.5;
            assignPath(r, nodeX(ix), nodeZ(iz), 4.6);
          }
        }
      } else if (r.phase === 'pickup') {
        r.dwell -= dt;
        r.speed = Math.max(0, r.speed - 12 * dt);
        if (r.dwell <= 0) {
          r.phase = 'toDrop';
          r.target = orderDrop;
          r.cruise = clamp(r.cruise, 7.5, 38);
          assignPath(r, orderDrop.x, orderDrop.z);
        }
      } else if (r.phase === 'done') {
        r.dwell -= dt;
        r.speed = Math.max(0, r.speed - 12 * dt);
        if (r.dwell <= 0) {
          r.phase = 'roam';
          r.roamTimer = 0.4 + rnd() * 1.5;
          r.wps = [];
          r.target = null;
        }
      }

      if (r.wps && r.wps.length > 0 && r.phase !== 'pickup' && r.phase !== 'done') {
        let wp = r.wps[Math.min(r.wpIdx, r.wps.length - 1)];
        let dx = wp.x - r.x,
          dz = wp.z - r.z;
        let dWp = Math.hypot(dx, dz);
        const arriveR = wp.final ? 3.2 : 2.6;
        while (dWp < arriveR && r.wpIdx < r.wps.length - 1) {
          r.wpIdx++;
          wp = r.wps[r.wpIdx];
          dx = wp.x - r.x;
          dz = wp.z - r.z;
          dWp = Math.hypot(dx, dz);
        }
        if (r.wpIdx >= r.wps.length - 1 && dWp < arriveR) {
          riderArrive(r, t);
          continue;
        }
        const desired = Math.atan2(dx, dz);
        const diff = angleDiff(r.heading, desired);
        const turnStep = clamp(diff, -3.3 * dt, 3.3 * dt);
        r.heading += turnStep;
        // 목표 속도
        let lim = r.cruise * clamp(1 - Math.abs(diff) * 1.05, 0.22, 1);
        // 최종 접근 감속
        if (wp.final) lim = Math.min(lim, Math.max(0.8, dWp * 0.85));
        // 신호등
        if (wp.node && !wp.final) {
          const st = signalStates[interIdx(wp.node.ix, wp.node.iz)];
          const light = st[wp.axis];
          const distNode = Math.hypot(nodeX(wp.node.ix) - r.x, nodeZ(wp.node.iz) - r.z);
          const gap = distNode - STOP_LINE - 1.0;
          if (gap > -0.5 && (light === 'red' || (light === 'yellow' && gap > 5))) {
            lim = Math.min(lim, Math.max(0, (gap - 0.6) * 0.8));
          }
        }
        // 가속/감속
        if (r.speed < lim) r.speed = Math.min(lim, r.speed + 5.2 * dt);
        else r.speed = Math.max(lim, r.speed - 10.5 * dt);
        r.x += Math.sin(r.heading) * r.speed * dt;
        r.z += Math.cos(r.heading) * r.speed * dt;
        const leanT = -clamp(diff * 1.5, -1, 1) * 0.44 * (0.35 + 0.65 * Math.min(1, r.speed / Math.max(4, r.cruise)));
        r.lean = damp(r.lean, leanT, 7, dt);
      } else {
        r.lean = damp(r.lean, 0, 7, dt);
      }

      // 모델 반영
      r.model.root.position.set(r.x, 0, r.z);
      r.model.root.rotation.y = r.heading;
      r.model.lean.rotation.z = r.lean;
      r.pos = r.pos || { x: 0, z: 0 };
      r.pos.x = r.x;
      r.pos.z = r.z;
    }
  }

  // ── 자동차 AI 업데이트 ──────────────────────────────────────────
  const _pos = { x: 0, z: 0, fx: 0, fz: 0 };
  function carPos(c, out) {
    const d = DIRS[c.dir];
    const r = rightOf(d);
    const nx = nodeX(c.curIx),
      nz = nodeZ(c.curIz);
    const k = clamp(c.dist / 12, 0, 1);
    const s = k * k * (3 - 2 * k);
    const lat = c.latFrom + (c.laneOffset - c.latFrom) * s;
    out.x = nx + d.x * c.dist + r.x * lat;
    out.z = nz + d.z * c.dist + r.z * lat;
    out.fx = d.x;
    out.fz = d.z;
  }

  function updateCars(dt, player) {
    for (const c of cars) {
      const d = DIRS[c.dir];
      const r = rightOf(d);
      const nIx = c.curIx + d.x,
        nIz = c.curIz + d.z;
      const toEnd = PITCH - c.dist;
      const gapStop = toEnd - STOP_LINE;
      let lim = c.maxSpeed;
      // 신호등
      const st = lights(nIx, nIz);
      if (st) {
        const axis = d.x !== 0 ? 'ew' : 'ns';
        const light = st[axis];
        if (gapStop > -0.4) {
          if (light === 'red' || (light === 'yellow' && gapStop > 6)) {
            lim = Math.min(lim, Math.max(0, (gapStop - 1.1) * 0.85));
          }
        }
      }
      // 앞차 / 플레이어 추돌 방지
      carPos(c, _pos);
      for (const o of cars) {
        if (o === c) continue;
        const op = o.pos;
        const rx = op.x - _pos.x,
          rz = op.z - _pos.z;
        const ahead = rx * d.x + rz * d.z;
        if (ahead <= 0 || ahead > 17) continue;
        const side = rx * r.x + rz * r.z;
        if (Math.abs(side) > 1.9) continue;
        const gap = ahead - (c.L / 2 + o.L / 2 + 2.4);
        if (gap < 12) lim = Math.min(lim, Math.max(0, gap * 1.05));
      }
      if (player) {
        const rx = player.x - _pos.x,
          rz = player.z - _pos.z;
        const ahead = rx * d.x + rz * d.z;
        const side = rx * r.x + rz * r.z;
        if (ahead > 0 && ahead < 14 && Math.abs(side) < 2.1) {
          lim = Math.min(lim, Math.max(0, (ahead - c.L / 2 - 3.2) * 1.0));
        }
      }
      c.targetSpeed = lim;
      if (c.speed < lim) c.speed = Math.min(lim, c.speed + 4.6 * dt);
      else c.speed = Math.max(lim, c.speed - 10.5 * dt);
      if (c.speed < 0.05 && lim < 0.05) c.speed = 0;
      c.braking = lim < c.speed - 0.35 || (c.speed < 0.4 && lim < 0.8);

      c.dist += c.speed * dt;
      if (c.dist >= PITCH) {
        // 다음 교차로 통과 → 새 방향 선택
        const nIx2 = nIx,
          nIz2 = nIz;
        c.dist -= PITCH;
        const opts = [];
        // 직진
        if (nIx2 + d.x >= 0 && nIx2 + d.x < GRID && nIz2 + d.z >= 0 && nIz2 + d.z < GRID)
          opts.push({ dir: c.dir, w: 0.68 });
        const rightD = (c.dir + 1) % 4; // dir 인덱스: 0:+x, 1:+z, 2:-x, 3:-z → +1 = 시계방향(우회전)
        const leftD = (c.dir + 3) % 4;
        for (const [nd, w] of [
          [rightD, 0.16],
          [leftD, 0.16],
        ]) {
          const dd = DIRS[nd];
          if (nIx2 + dd.x >= 0 && nIx2 + dd.x < GRID && nIz2 + dd.z >= 0 && nIz2 + dd.z < GRID) opts.push({ dir: nd, w });
        }
        let pick = c.dir;
        if (opts.length === 0) {
          pick = (c.dir + 2) % 4;
        } else {
          const total = opts.reduce((a, b) => a + b.w, 0);
          let rv = rnd() * total;
          for (const o of opts) {
            rv -= o.w;
            if (rv <= 0) {
              pick = o.dir;
              break;
            }
          }
        }
        const dNew = DIRS[pick];
        const rNew = rightOf(dNew);
        const oldLatWorld = { x: r.x * c.laneOffset, z: r.z * c.laneOffset };
        const wasStraight = pick === c.dir;
        c.latFrom = oldLatWorld.x * rNew.x + oldLatWorld.z * rNew.z;
        c.dir = pick;
        c.curIx = nIx2;
        c.curIz = nIz2;
        if (wasStraight) {
          // 가끔 차선 변경
          if (rnd() < 0.16) {
            const other = c.laneOffset === LANES[0] ? LANES[1] : LANES[0];
            c.latFrom = c.laneOffset; // 같은 방향이므로 그대로
            c.laneOffset = other;
          }
        }
      }
      carPos(c, _pos);
      c.pos.x = _pos.x;
      c.pos.z = _pos.z;
      c.pos.fx = _pos.fx;
      c.pos.fz = _pos.fz;
      const yaw = Math.atan2(d.x, d.z);
      c.rotY = angleDamp(c.rotY, yaw, 7, dt);
      c.group.position.set(_pos.x, 0.02, _pos.z);
      c.group.rotation.y = c.rotY;
      c.brakeMesh.visible = c.braking;
    }
  }

  // ── 동적 데칼: 그림자(인스턴스) + 젖은 노면 꼬리/헤드라이트 웅덩이 ──
  const blobTex = makeBlobTex();
  const shadowMat = new THREE.MeshBasicMaterial({
    map: blobTex,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const nShadow = cars.length + riders.length;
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
  // 꼬리 스트립은 streak 텍스처, 헤드 웅덩이는 glow 텍스처 → 텍스처 2개는 한 재질에 담을 수 없어
  // 꼬리 스트립은 안쪽이 밝은 glow로 근사하고, 길쭉한 사각형에 uv를 그대로 사용한다.
  const decals = new THREE.Mesh(decalGeo, decalMat);
  decals.frustumCulled = false;
  decals.renderOrder = 2;
  group.add(decals);

  let curPreset = PRESETS.rain;

  function setQuad(qi, nearL, nearR, farR, farL, r, g, b) {
    const o = qi * 18;
    const cols = [farL, farR, nearR, farL, nearR, nearL];
    const cr = [r, r, r, r, r, r];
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
    // 그림자
    let si = 0;
    for (const c of cars) {
      dummy.rotation.order = 'YXZ';
      dummy.rotation.set(-Math.PI / 2, c.rotY, 0);
      dummy.scale.set(c.W + 0.8, c.L + 1.0, 1);
      dummy.position.set(c.pos.x, 0.05, c.pos.z);
      dummy.updateMatrix();
      shadows.setMatrixAt(si++, dummy.matrix);
    }
    for (const r of riders) {
      dummy.rotation.order = 'YXZ';
      dummy.rotation.set(-Math.PI / 2, r.heading, 0);
      dummy.scale.set(1.0, 2.3, 1);
      dummy.position.set(r.x, 0.05, r.z);
      dummy.updateMatrix();
      shadows.setMatrixAt(si++, dummy.matrix);
    }
    shadows.instanceMatrix.needsUpdate = true;

    // 젖은 꼬리 스트립 + 헤드라이트 웅덩이
    const wetAmt = curPreset.wet;
    const headAmt = curPreset.headPool;
    decals.visible = wetAmt > 0.03 || headAmt > 0.03;
    if (!decals.visible) return;
    let q = 0;
    for (const c of cars) {
      const fx = c.pos.fx,
        fz = c.pos.fz;
      const rx = -fz,
        rz = fx;
      const hw = c.W * 0.42;
      // 꼬리 스트립 (뒤쪽으로 깔림)
      const rearD = c.L / 2 + 0.5;
      const len = 5.5 + c.L * 0.9;
      const nx = c.pos.x - fx * rearD,
        nz = c.pos.z - fz * rearD;
      const fxp = nx - fx * len,
        fzp = nz - fz * len;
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
      // 헤드라이트 웅덩이 (앞쪽)
      const frontD = c.L / 2 + 0.2;
      const hlen = 11;
      const hx0 = c.pos.x + fx * frontD,
        hz0 = c.pos.z + fz * frontD;
      const hx1 = hx0 + fx * hlen,
        hz1 = hz0 + fz * hlen;
      const hhw0 = c.W * 0.48,
        hhw1 = c.W * 0.85;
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

  let simTime = 0;
  function update(dt, t, playerPos) {
    simTime += dt;
    updateSignals(simTime, false);
    updateCars(dt, playerPos);
    updateRiders(dt, simTime);
    updateDecals();
  }

  function getRiders() {
    return riders.map((r) => ({ x: r.x, z: r.z, color: r.colorCss, name: r.name, phase: r.phase, place: r.place }));
  }

  // 초기 로밍 경로
  riders.forEach((r) => {
    const ix = Math.floor(rnd() * GRID),
      iz = Math.floor(rnd() * GRID);
    r.x = nodeX(ix);
    r.z = nodeZ(iz);
    r.phase = 'roam';
    r.roamTimer = 0.2 + rnd() * 2;
    r.cruise = 6.5;
  });
  // 초기 신호 상태 적용
  updateSignals(0, true);

  return {
    group,
    cars,
    riders,
    lights,
    getRiders,
    startOrder,
    endOrder,
    applyPreset,
    update,
    get finishedCount() {
      return finishedCount;
    },
    set onRiderFinish(fn) {
      onRiderFinish = fn;
    },
    get onRiderFinish() {
      return onRiderFinish;
    },
    mats,
  };
}

import THREE from './three.js';
import { paint, mergeGeos } from './util.js';
import { VEHICLES } from './config.js';

// 공용 단위 지오메트리 (복제 후 변형해서 사용)
const UNIT = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 10),
  cyl6: new THREE.CylinderGeometry(1, 1, 1, 6),
  sph: new THREE.SphereGeometry(1, 12, 9),
  sphLo: new THREE.SphereGeometry(1, 8, 6),
  torusBike: new THREE.TorusGeometry(1, 0.095, 6, 18),
  torusMoto: new THREE.TorusGeometry(1, 0.3, 8, 18),
  wheelCar: new THREE.CylinderGeometry(1, 1, 1, 14),
  disc: new THREE.CylinderGeometry(1, 1, 1, 16),
};

export function createModelMaterials() {
  return {
    lit: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.64, metalness: 0.16, envMapIntensity: 0.85, emissive: 0x161a22, emissiveIntensity: 0 }),
    part: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.62, envMapIntensity: 1.25 }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    brake: new THREE.MeshBasicMaterial({ color: 0xff2020, toneMapped: false }),
    glass: new THREE.MeshStandardMaterial({ color: 0x0d1320, roughness: 0.04, metalness: 0.95, envMapIntensity: 1.9 }),
  };
}

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

function addColorAttr(g, color) {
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

// 두 점을 잇는 원기둥(막대) 지오메트리
function stickGeo(p0, p1, r, color) {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = dir.length();
  const g = UNIT.cyl.index ? UNIT.cyl.toNonIndexed() : UNIT.cyl.clone();
  const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), dir.clone().normalize());
  const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
  const m = new THREE.Matrix4().compose(mid, q, V3(r, len, r));
  g.applyMatrix4(m);
  return addColorAttr(g, color);
}

// 파츠 수집기: 재질 버킷별로 모아 병합 → 드로우콜 최소화
class Rig {
  constructor() {
    this.lit = [];
    this.glow = [];
    this.glass = [];
  }
  add(geo, color, t) {
    this.lit.push(paint(geo, color, t));
  }
  addGlow(geo, color, t) {
    this.glow.push(paint(geo, color, t));
  }
  addGlass(geo, t) {
    this.glass.push(paint(geo, 0xffffff, t));
  }
  stick(p0, p1, r, color) {
    this.lit.push(stickGeo(p0, p1, r, color));
  }
  build(mats) {
    const grp = new THREE.Group();
    if (this.lit.length) grp.add(new THREE.Mesh(mergeGeos(this.lit), mats.lit));
    if (this.glow.length) grp.add(new THREE.Mesh(mergeGeos(this.glow), mats.glow));
    if (this.glass.length) grp.add(new THREE.Mesh(mergeGeos(this.glass), mats.glass));
    return grp;
  }
  disposeBuckets() {
    this.lit = [];
    this.glow = [];
    this.glass = [];
  }
}

const C = {
  tire: 0x0b0c10,
  rim: 0x8f95a0,
  chrome: 0xc4c9d2,
  dark: 0x171a22,
  seat: 0x121318,
  pants: 0x1d222e,
  shoe: 0x0e0f14,
  visor: 0x090b11,
  lightW: 0xfff1c4,
  lightR: 0xff1a1a,
  white: 0xe8eaee,
};

// 바퀴는 통짜로 병합하지 않고 별도 메시로 만들어 굴러가는 회전을 보여 준다
function recordWheel(defs, z, R, thin, x = 0) {
  defs.push({ z, R, thin, x });
}
function buildWheelMeshes(defs, mats) {
  return defs.map((d) => {
    const { z, R, thin, x } = d;
    const parts = [];
    const tube = thin ? 0.08 : 0.2;
    const main = R / (1 + tube);
    // 타이어
    const tire = new THREE.TorusGeometry(main, main * tube, 7, 22);
    tire.rotateY(Math.PI / 2);
    parts.push(paint(tire, C.tire));
    if (thin) {
      // 자전거: 얇은 림 링 + 가는 스포크 5쌍 + 허브
      const rim = new THREE.TorusGeometry(main * 0.86, main * 0.04, 5, 20);
      rim.rotateY(Math.PI / 2);
      parts.push(paint(rim, C.rim));
      for (let k = 0; k < 5; k++) {
        parts.push(paint(new THREE.BoxGeometry(0.008, main * 1.72, 0.008), C.chrome, { rx: (k * Math.PI) / 5 }));
      }
      const hub = new THREE.CylinderGeometry(main * 0.12, main * 0.12, 0.07, 8);
      hub.rotateZ(Math.PI / 2);
      parts.push(paint(hub, C.chrome));
    } else {
      // 오토바이: 림 디스크 + 굵은 스포크 5개 + 브레이크 디스크
      const rim = new THREE.CylinderGeometry(main * 0.56, main * 0.56, 0.07, 14);
      rim.rotateZ(Math.PI / 2);
      parts.push(paint(rim, C.rim));
      const disc = new THREE.CylinderGeometry(main * 0.78, main * 0.78, 0.012, 14);
      disc.rotateZ(Math.PI / 2);
      parts.push(paint(disc, 0x5a6068, { x: 0.045 }));
      for (let k = 0; k < 5; k++) {
        parts.push(paint(new THREE.BoxGeometry(0.05, main * 1.55, 0.05), C.dark, { rx: (k * Math.PI) / 5 }));
      }
      const hub = new THREE.CylinderGeometry(main * 0.17, main * 0.17, 0.1, 8);
      hub.rotateZ(Math.PI / 2);
      parts.push(paint(hub, C.chrome));
    }
    const mesh = new THREE.Mesh(mergeGeos(parts), mats.lit);
    mesh.position.set(x, R, z);
    mesh.userData.r = R;
    mesh.frustumCulled = false;
    return mesh;
  });
}

// 라이더(사람) 부품 — 앉은 자세 파라미터로 조립
function addRider(rig, pal, P) {
  const { hip, shoulderY, shoulderZ, head, gripL, gripR, kneeY, kneeZ, footY, footZ, kneeX, torsoRx, leanArm, fullFace } = P;
  const torsoLen = (shoulderY - hip.y) / Math.max(0.5, Math.cos(torsoRx));
  const midY = (hip.y + shoulderY) / 2;
  const midZ = (hip.z + shoulderZ) / 2;
  // 몸통(자켓): 둥근 원통 + 어깨·골반 돔
  rig.add(UNIT.cyl, pal.jacket, { x: 0, y: midY, z: midZ, sx: 0.205, sy: torsoLen + 0.06, sz: 0.158, rx: torsoRx });
  rig.add(UNIT.sphLo, pal.jacket, { x: 0, y: shoulderY - 0.035, z: shoulderZ, sx: 0.252, sy: 0.152, sz: 0.188, rx: torsoRx });
  rig.add(UNIT.sphLo, pal.jacket, { x: 0, y: hip.y - 0.02, z: hip.z + 0.02, sx: 0.215, sy: 0.16, sz: 0.185 });
  // 가슴·등 반사 스트립 (배달 자켓)
  rig.add(UNIT.box, C.white, { x: 0, y: shoulderY - 0.17, z: shoulderZ + 0.153, sx: 0.3, sy: 0.045, sz: 0.02, rx: torsoRx });
  rig.add(UNIT.box, C.white, { x: 0, y: shoulderY - 0.19, z: shoulderZ - 0.153, sx: 0.32, sy: 0.05, sz: 0.02, rx: torsoRx });
  // 배달 가방 멜빵
  for (const side of [-1, 1]) {
    rig.add(UNIT.box, C.dark, { x: side * 0.115, y: shoulderY - 0.19, z: shoulderZ + 0.15, sx: 0.05, sy: 0.38, sz: 0.022, rx: torsoRx });
    rig.add(UNIT.box, C.dark, { x: side * 0.115, y: shoulderY - 0.17, z: shoulderZ - 0.16, sx: 0.05, sy: 0.4, sz: 0.022, rx: torsoRx });
  }
  // 지퍼 라인
  rig.add(UNIT.box, 0x0b0d12, { x: 0, y: midY, z: midZ + 0.158, sx: 0.014, sy: torsoLen * 0.88, sz: 0.02, rx: torsoRx });
  // 어깨 → 손
  for (const side of [-1, 1]) {
    const sx = side * 0.215;
    const sh = V3(sx, shoulderY - 0.05, shoulderZ);
    const grip = side < 0 ? gripL : gripR;
    const elbow = V3(
      (sh.x + grip.x) / 2 + side * 0.09,
      (sh.y + grip.y) / 2 - 0.05 + leanArm * 0.05,
      (sh.z + grip.z) / 2 + 0.02
    );
    rig.add(UNIT.sphLo, pal.jacket, { x: sh.x, y: sh.y, z: sh.z, sx: 0.095, sy: 0.09, sz: 0.095 });
    rig.stick(sh, elbow, 0.064, pal.jacket);
    rig.add(UNIT.sphLo, pal.jacket, { x: elbow.x, y: elbow.y, z: elbow.z, sx: 0.062, sy: 0.062, sz: 0.062 });
    rig.stick(elbow, grip, 0.05, pal.jacket);
    rig.add(UNIT.sphLo, C.dark, { x: grip.x, y: grip.y, z: grip.z, sx: 0.064, sy: 0.058, sz: 0.075 });
  }
  // 다리
  for (const side of [-1, 1]) {
    const hp = V3(side * 0.115, hip.y - 0.04, hip.z + 0.04);
    const kn = V3(side * kneeX, kneeY, kneeZ);
    const ft = V3(side * kneeX, footY, footZ);
    rig.add(UNIT.sphLo, C.pants, { x: hp.x, y: hp.y, z: hp.z, sx: 0.095, sy: 0.1, sz: 0.095 });
    rig.stick(hp, kn, 0.078, C.pants);
    rig.add(UNIT.sphLo, C.dark, { x: kn.x, y: kn.y, z: kn.z, sx: 0.075, sy: 0.075, sz: 0.08 });
    rig.stick(kn, ft, 0.062, C.pants);
    rig.add(UNIT.box, C.shoe, { x: ft.x, y: footY - 0.02, z: footZ + 0.06, sx: 0.1, sy: 0.085, sz: 0.25 });
  }
  // 목
  rig.stick(V3(0, shoulderY, shoulderZ), V3(0, head.y - 0.11, head.z), 0.058, C.dark);
  // 헬멧
  rig.add(UNIT.sph, pal.helmet, { x: 0, y: head.y, z: head.z, sx: 0.162, sy: 0.158, sz: 0.185 });
  // 바이저 (유광 반사 유리) + 검은 테두리
  rig.addGlass(UNIT.sphLo, { x: 0, y: head.y, z: head.z + 0.07, sx: 0.148, sy: 0.082, sz: 0.128 });
  rig.add(UNIT.box, C.dark, { x: 0, y: head.y - 0.022, z: head.z + 0.152, sx: 0.232, sy: 0.048, sz: 0.03 });
  // 풀페이스 헬멧 턱 가드 (오토바이)
  if (fullFace) rig.add(UNIT.box, pal.helmet, { x: 0, y: head.y - 0.112, z: head.z + 0.112, sx: 0.2, sy: 0.085, sz: 0.13 });
  // 헬멧 포인트 스트라이프 · 뒤 반사 패치
  rig.add(UNIT.box, pal.accent ?? C.dark, { x: 0, y: head.y + 0.09, z: head.z - 0.02, sx: 0.065, sy: 0.045, sz: 0.3 });
  rig.add(UNIT.box, C.white, { x: 0, y: head.y + 0.02, z: head.z - 0.165, sx: 0.11, sy: 0.05, sz: 0.03 });
}

// 배달통 (뚜껑·반사띠·스트랩·로고 패치·모서리 범퍼)
function addDeliveryBox(rig, pal, x, y, z, w, h, d, lampDefs) {
  rig.add(UNIT.box, pal.box, { x, y, z, sx: w, sy: h, sz: d });
  // 뚜껑 테두리
  rig.add(UNIT.box, pal.accent ?? 0x111111, { x, y: y + h / 2 + 0.025, z, sx: w + 0.03, sy: 0.055, sz: d + 0.03 });
  // 뚜껑 위 고정 스트랩 2줄
  rig.add(UNIT.box, C.dark, { x: x - w * 0.24, y: y + h / 2 + 0.058, z, sx: 0.045, sy: 0.02, sz: d + 0.02 });
  rig.add(UNIT.box, C.dark, { x: x + w * 0.24, y: y + h / 2 + 0.058, z, sx: 0.045, sy: 0.02, sz: d + 0.02 });
  // 뒤쪽 반사 스트립 + 옆면 스트라이프
  rig.add(UNIT.box, C.white, { x, y: y + 0.02, z: z - d / 2 - 0.008, sx: w * 0.86, sy: 0.06, sz: 0.02 });
  rig.add(UNIT.box, pal.accent ?? 0x111111, { x: x + w / 2 + 0.008, y, z, sx: 0.02, sy: h * 0.34, sz: d * 0.8 });
  rig.add(UNIT.box, pal.accent ?? 0x111111, { x: x - w / 2 - 0.008, y, z, sx: 0.02, sy: h * 0.34, sz: d * 0.8 });
  // 측면 로고 패치
  rig.add(UNIT.box, C.white, { x: x + w / 2 + 0.016, y: y + h * 0.16, z, sx: 0.02, sy: h * 0.2, sz: d * 0.42 });
  rig.add(UNIT.box, C.white, { x: x - w / 2 - 0.016, y: y + h * 0.16, z, sx: 0.02, sy: h * 0.2, sz: d * 0.42 });
  // 모서리 범퍼
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      rig.add(UNIT.box, C.dark, { x: x + sx * (w / 2 - 0.02), y: y + h / 2 - 0.03, z: z + sz * (d / 2 - 0.02), sx: 0.06, sy: 0.07, sz: 0.06 });
    }
  }
  // 후미 반사 스트립(기본 은은한 발광)
  rig.addGlow(UNIT.box, C.lightR, { x, y: y - h / 2 + 0.05, z: z - d / 2 - 0.02, sx: 0.16, sy: 0.055, sz: 0.03 });
  if (lampDefs) lampDefs.push({ x, y: y - h / 2 + 0.05, z: z - d / 2 - 0.04, w });
}

function addMirrors(rig, x, y, z, color, wide = 0.3) {
  for (const s of [-1, 1]) {
    rig.stick(V3(s * x, y, z), V3(s * (x + wide * 0.45), y + 0.17, z + 0.02), 0.012, C.dark);
    rig.add(UNIT.box, C.dark, { x: s * (x + wide * 0.5), y: y + 0.21, z: z + 0.02, sx: 0.16, sy: 0.09, sz: 0.025 });
    rig.add(UNIT.box, color, { x: s * (x + wide * 0.5), y: y + 0.21, z: z - 0.005, sx: 0.13, sy: 0.065, sz: 0.02 });
  }
}

// ── 탈것별 라이더 모델 ────────────────────────────────────────────
export function buildRiderModel(mats, vehicleId, pal, bikeColor, cockpitTex) {
  const rig = new Rig();
  const root = new THREE.Group(); // 월드 배치용
  const lean = new THREE.Group(); // 코너링 기울기
  root.add(lean);
  const wheelDefs = [];
  const lampDefs = [];

  let eye = { y: 1.58, z: 0.1 };
  let barY = 1.0,
    barZ = 0.42;

  if (vehicleId === 'pixie' || vehicleId === 'ebike') {
    const eb = vehicleId === 'ebike';
    const R = eb ? 0.35 : 0.335;
    const tube = eb ? 0.04 : 0.028;
    recordWheel(wheelDefs, -0.52, R, true);
    recordWheel(wheelDefs, 0.55, R, true);
    const col = eb ? 0xcfd6de : bikeColor;
    // 프레임
    rig.stick(V3(0, 0.32, -0.1), V3(0, 0.94, -0.2), tube, col); // 시트튜브
    rig.stick(V3(0, 0.92, -0.19), V3(0, 0.98, 0.34), tube, col); // 탑튜브
    rig.stick(V3(0, 0.96, 0.36), V3(0, 0.32, -0.08), tube, col); // 다운튜브
    rig.stick(V3(0, 0.84, -0.2), V3(0, R, -0.52), tube * 0.8, col); // 시트스테이
    rig.stick(V3(0, 0.32, -0.1), V3(0, R, -0.52), tube * 0.8, col); // 체인스테이
    rig.stick(V3(-0.05, 0.98, 0.36), V3(-0.05, R, 0.55), tube * 0.8, C.chrome);
    rig.stick(V3(0.05, 0.98, 0.36), V3(0.05, R, 0.55), tube * 0.8, C.chrome);
    rig.add(UNIT.box, col, { x: 0, y: 0.99, z: 0.36, sx: 0.06, sy: 0.14, sz: 0.07 });
    // 핸들바(드롭)
    rig.stick(V3(-0.25, 1.0, 0.41), V3(0.25, 1.0, 0.41), 0.02, C.dark);
    rig.stick(V3(-0.25, 1.0, 0.41), V3(-0.25, 0.9, 0.49), 0.02, C.dark);
    rig.stick(V3(0.25, 1.0, 0.41), V3(0.25, 0.9, 0.49), 0.02, C.dark);
    rig.stick(V3(0, 0.98, 0.37), V3(0, 1.0, 0.42), 0.022, C.dark);
    // 안장
    rig.add(UNIT.box, C.seat, { x: 0, y: 0.98, z: -0.24, sx: 0.14, sy: 0.05, sz: 0.27 });
    // 크랭크
    rig.add(UNIT.disc, C.dark, { x: 0.06, y: 0.32, z: -0.1, rz: Math.PI / 2, sx: 0.1, sy: 0.03, sz: 0.1 });
    rig.add(UNIT.box, C.dark, { x: 0, y: 0.32, z: -0.1, sx: 0.2, sy: 0.035, sz: 0.04 });
    // 전기자전거 배터리 팩
    if (eb) {
      rig.add(UNIT.box, 0x232833, { x: 0, y: 0.6, z: 0.15, sx: 0.13, sy: 0.14, sz: 0.42, rx: 0.98 });
      rig.add(UNIT.box, 0x3ddc84, { x: 0.068, y: 0.6, z: 0.15, sx: 0.02, sy: 0.06, sz: 0.3, rx: 0.98 });
      // 헤드라이트
      rig.addGlow(UNIT.box, C.lightW, { x: 0, y: 0.9, z: 0.52, sx: 0.075, sy: 0.075, sz: 0.05 });
      // 리어 랙
      rig.add(UNIT.box, C.dark, { x: 0, y: 0.8, z: -0.53, sx: 0.2, sy: 0.03, sz: 0.4 });
    }
    // 배달 가방 / 통
    addDeliveryBox(rig, pal, 0, eb ? 1.06 : 1.03, -0.54, eb ? 0.46 : 0.42, eb ? 0.46 : 0.42, 0.4, lampDefs);
    // 라이더
    addRider(rig, pal, {
      hip: V3(0, 1.06, -0.22),
      shoulderY: 1.5,
      shoulderZ: 0.0,
      head: V3(0, 1.69, 0.1),
      gripL: V3(-0.25, 1.0, 0.44),
      gripR: V3(0.25, 1.0, 0.44),
      kneeY: 0.72,
      kneeZ: 0.08,
      footY: 0.34,
      footZ: -0.08,
      kneeX: 0.13,
      torsoRx: 0.62,
      leanArm: 1,
    });
    eye = { y: 1.6, z: -0.14 };
    barY = 1.0;
    barZ = 0.42;
  } else if (vehicleId === 'cub') {
    const R = 0.29;
    recordWheel(wheelDefs, -0.6, R, false);
    recordWheel(wheelDefs, 0.62, R, false);
    rig.add(UNIT.box, bikeColor, { x: 0, y: 0.52, z: 0.02, sx: 0.17, sy: 0.16, sz: 0.62 }); // 스텝스루 프레임
    rig.add(UNIT.box, bikeColor, { x: 0, y: 0.72, z: 0.36, sx: 0.44, sy: 0.66, sz: 0.07, rx: -0.22 }); // 레그실드
    rig.add(UNIT.box, bikeColor, { x: 0, y: 0.6, z: 0.62, sx: 0.14, sy: 0.09, sz: 0.5 }); // 앞 펜더
    rig.add(UNIT.box, bikeColor, { x: 0, y: 0.6, z: -0.6, sx: 0.14, sy: 0.09, sz: 0.48 }); // 뒤 펜더
    rig.add(UNIT.box, C.dark, { x: 0, y: 0.35, z: 0.08, sx: 0.28, sy: 0.3, sz: 0.36 }); // 엔진
    rig.stick(V3(0.16, 0.3, 0.1), V3(0.16, 0.34, -0.42), 0.05, C.chrome); // 배기통
    rig.stick(V3(-0.09, 0.95, 0.44), V3(-0.09, R, 0.62), 0.035, C.chrome);
    rig.stick(V3(0.09, 0.95, 0.44), V3(0.09, R, 0.62), 0.035, C.chrome);
    rig.add(UNIT.box, C.seat, { x: 0, y: 0.84, z: -0.24, sx: 0.3, sy: 0.11, sz: 0.56 });
    // 둥근 헤드라이트
    rig.add(UNIT.box, bikeColor, { x: 0, y: 1.0, z: 0.44, sx: 0.2, sy: 0.22, sz: 0.14 });
    rig.addGlow(UNIT.cyl, C.lightW, { x: 0, y: 1.0, z: 0.52, rx: Math.PI / 2, sx: 0.095, sy: 0.05, sz: 0.095 });
    // 핸들바 + 미러
    rig.stick(V3(-0.32, 1.08, 0.32), V3(0.32, 1.08, 0.32), 0.028, C.dark);
    addMirrors(rig, 0.31, 1.08, 0.31, C.dark);
    rig.add(UNIT.box, C.dark, { x: 0, y: 1.1, z: 0.38, sx: 0.14, sy: 0.06, sz: 0.1 });
    addDeliveryBox(rig, pal, 0, 1.15, -0.76, 0.48, 0.46, 0.46, lampDefs);
    rig.add(UNIT.box, C.dark, { x: 0, y: 0.88, z: -0.72, sx: 0.24, sy: 0.03, sz: 0.48 });
    addRider(rig, pal, {
      hip: V3(0, 0.98, -0.24),
      shoulderY: 1.42,
      shoulderZ: -0.12,
      head: V3(0, 1.61, -0.08),
      gripL: V3(-0.31, 1.09, 0.32),
      gripR: V3(0.31, 1.09, 0.32),
      kneeY: 0.76,
      kneeZ: 0.12,
      footY: 0.44,
      footZ: 0.12,
      kneeX: 0.19,
      torsoRx: 0.22,
      leanArm: 0,
      fullFace: true,
    });
    eye = { y: 1.57, z: -0.18 };
    barY = 1.08;
    barZ = 0.32;
  } else {
    // 스쿠터 계열: pcx / nmax / sport
    const sport = vehicleId === 'sport';
    const big = vehicleId === 'nmax';
    const R = sport ? 0.31 : big ? 0.29 : 0.27;
    const wb = sport ? 0.7 : big ? 0.68 : 0.64;
    recordWheel(wheelDefs, -wb, R, false);
    recordWheel(wheelDefs, wb + 0.02, R, false);
    if (sport) {
      // 슈퍼스포츠 풀페어링
      rig.add(UNIT.box, bikeColor, { x: 0, y: 0.86, z: 0.56, sx: 0.42, sy: 0.42, sz: 0.5, rx: 0.32 }); // 노즈
      rig.add(UNIT.box, bikeColor, { x: -0.2, y: 0.64, z: 0.12, sx: 0.07, sy: 0.44, sz: 0.86 }); // 사이드
      rig.add(UNIT.box, bikeColor, { x: 0.2, y: 0.64, z: 0.12, sx: 0.07, sy: 0.44, sz: 0.86 });
      rig.add(UNIT.box, C.dark, { x: 0, y: 0.36, z: 0.12, sx: 0.32, sy: 0.2, sz: 0.56 }); // 언더
      rig.add(UNIT.box, bikeColor, { x: 0, y: 0.94, z: 0.0, sx: 0.38, sy: 0.26, sz: 0.52 }); // 연료탱크
      rig.add(UNIT.box, bikeColor, { x: 0, y: 0.98, z: -0.52, sx: 0.28, sy: 0.17, sz: 0.52, rx: -0.2 }); // 테일
      rig.add(UNIT.box, C.seat, { x: 0, y: 1.0, z: -0.3, sx: 0.3, sy: 0.08, sz: 0.42 });
      rig.addGlass(UNIT.box, { x: 0, y: 1.13, z: 0.64, sx: 0.3, sy: 0.26, sz: 0.04, rx: 0.38 });
      rig.addGlow(UNIT.box, C.lightW, { x: -0.11, y: 0.86, z: 0.8, sx: 0.12, sy: 0.07, sz: 0.05 });
      rig.addGlow(UNIT.box, C.lightW, { x: 0.11, y: 0.86, z: 0.8, sx: 0.12, sy: 0.07, sz: 0.05 });
      rig.stick(V3(-0.3, 0.99, 0.44), V3(0.3, 0.99, 0.44), 0.028, C.dark);
      addMirrors(rig, 0.3, 1.0, 0.46, C.dark, 0.22);
      rig.stick(V3(0.2, 0.42, 0.1), V3(0.2, 0.56, -0.48), 0.055, C.chrome);
      addDeliveryBox(rig, pal, 0, 1.18, -0.8, 0.48, 0.44, 0.44, lampDefs);
      rig.add(UNIT.box, C.dark, { x: 0, y: 1.02, z: -0.74, sx: 0.26, sy: 0.03, sz: 0.54 });
      addRider(rig, pal, {
        hip: V3(0, 1.08, -0.32),
        shoulderY: 1.42,
        shoulderZ: 0.08,
        head: V3(0, 1.54, 0.3),
        gripL: V3(-0.3, 1.0, 0.44),
        gripR: V3(0.3, 1.0, 0.44),
        kneeY: 0.82,
        kneeZ: 0.14,
        footY: 0.5,
        footZ: -0.16,
        kneeX: 0.2,
        torsoRx: 0.92,
        leanArm: 1,
        fullFace: true,
      });
      eye = { y: 1.46, z: 0.02 };
      barY = 0.99;
      barZ = 0.44;
    } else {
      const s = big ? 1.06 : 1.0;
      // 스쿠터 차체
      rig.add(UNIT.box, C.dark, { x: 0, y: 0.32, z: 0.1, sx: 0.36 * s, sy: 0.09, sz: 0.56 }); // 플로어보드
      rig.add(UNIT.box, bikeColor, { x: 0, y: 0.74 * s, z: 0.44, sx: 0.46 * s, sy: 0.74 * s, sz: 0.32 * s, rx: -0.18 }); // 프론트 카울
      rig.add(UNIT.box, bikeColor, { x: 0, y: 0.6 * s, z: 0.66, sx: 0.16, sy: 0.1, sz: 0.5 }); // 앞 펜더
      rig.add(UNIT.box, bikeColor, { x: 0, y: 0.6, z: -0.46, sx: 0.46 * s, sy: 0.44, sz: 0.74 }); // 리어 바디
      rig.add(UNIT.box, C.seat, { x: 0, y: 0.87, z: -0.28, sx: 0.36, sy: 0.13, sz: 0.8 }); // 시트
      rig.addGlass(UNIT.box, { x: 0, y: (big ? 1.3 : 1.22), z: 0.5, sx: 0.4 * s, sy: big ? 0.42 : 0.32, sz: 0.035, rx: -0.36 }); // 윈드스크린
      rig.addGlow(UNIT.box, C.lightW, { x: 0, y: 0.95, z: 0.6, sx: 0.3, sy: 0.1, sz: 0.05 }); // 헤드라이트
      if (big) rig.addGlow(UNIT.box, C.lightW, { x: 0, y: 0.82, z: 0.615, sx: 0.12, sy: 0.05, sz: 0.04 });
      rig.add(UNIT.box, bikeColor, { x: 0, y: 1.06, z: 0.34, sx: 0.52, sy: 0.15, sz: 0.18 }); // 핸들바 커버
      rig.stick(V3(-0.33, 1.06, 0.34), V3(0.33, 1.06, 0.34), 0.028, C.dark);
      addMirrors(rig, 0.32, 1.07, 0.33, C.dark);
      rig.stick(V3(0.2, 0.3, 0.1), V3(0.2, 0.34, -0.56), 0.05, C.chrome); // 배기통
      rig.stick(V3(-0.08, 0.94, 0.46), V3(-0.08, R, wb + 0.02), 0.04, C.chrome);
      rig.stick(V3(0.08, 0.94, 0.46), V3(0.08, R, wb + 0.02), 0.04, C.chrome);
      addDeliveryBox(rig, pal, 0, big ? 1.2 : 1.14, big ? -0.86 : -0.82, big ? 0.54 : 0.5, big ? 0.5 : 0.46, big ? 0.5 : 0.46, lampDefs);
      addRider(rig, pal, {
        hip: V3(0, 1.0, -0.28),
        shoulderY: 1.46 * s,
        shoulderZ: -0.14,
        head: V3(0, 1.66 * s, -0.1),
        gripL: V3(-0.32, 1.08, 0.34),
        gripR: V3(0.32, 1.08, 0.34),
        kneeY: 0.78,
        kneeZ: 0.1,
        footY: 0.42,
        footZ: 0.16,
        kneeX: 0.19,
        torsoRx: 0.22,
        leanArm: 0,
        fullFace: true,
      });
      eye = { y: 1.6 * s, z: -0.2 };
      barY = 1.06;
      barZ = 0.34;
    }
  }

  const body = rig.build(mats);
  lean.add(body);

  // 굴러가는 바퀴 (별도 메시)
  const wheelsGroup = new THREE.Group();
  const wheels = buildWheelMeshes(wheelDefs, mats);
  wheels.forEach((w) => wheelsGroup.add(w));
  lean.add(wheelsGroup);

  // 브레이크등 (제동 시 밝아짐)
  const brakeMat = mats.brake.clone();
  brakeMat.color.setRGB(0.3, 0.02, 0.02);
  const brakeLamps = [];
  for (const lp of lampDefs) {
    const lg = new THREE.BoxGeometry(lp.w * 0.66, 0.075, 0.035);
    const lm = new THREE.Mesh(lg, brakeMat);
    lm.position.set(lp.x, lp.y, lp.z);
    lm.frustumCulled = false;
    lean.add(lm);
    brakeLamps.push(lm);
  }

  // ── 1인칭 콕핏 (핸들바 · 미러 · 계기판 · 핸들 폰) ────────────────
  const cockpit = new THREE.Group();
  cockpit.visible = false;
  cockpit.position.set(0, 0.03, 0.24);
  const crig = new Rig();
  crig.stick(V3(-0.25, barY, barZ), V3(0.25, barY, barZ), 0.028, C.dark);
  for (const s of [-1, 1]) {
    crig.stick(V3(s * 0.17, barY, barZ), V3(s * 0.27, barY, barZ), 0.04, 0x0d0e12);
    crig.stick(V3(s * 0.15, barY - 0.02, barZ + 0.07), V3(s * 0.27, barY - 0.01, barZ + 0.02), 0.013, C.chrome);
    crig.stick(V3(s * 0.23, barY + 0.02, barZ + 0.02), V3(s * 0.31, barY + 0.17, barZ + 0.03), 0.013, C.dark);
    crig.add(UNIT.box, C.dark, { x: s * 0.32, y: barY + 0.21, z: barZ + 0.035, sx: 0.17, sy: 0.095, sz: 0.03, ry: s * 0.3 });
    crig.addGlass(UNIT.box, { x: s * 0.32, y: barY + 0.21, z: barZ + 0.018, sx: 0.14, sy: 0.07, sz: 0.02, ry: s * 0.3 });
  }
  // 계기판 하우징
  crig.add(UNIT.box, C.dark, { x: 0, y: barY + 0.21, z: barZ - 0.03, sx: 0.25, sy: 0.125, sz: 0.05, rx: -0.42, ry: Math.PI, order: 'YXZ' });
  // 핸들 폰 거치대 (오른쪽)
  crig.add(UNIT.box, C.dark, { x: -0.17, y: barY + 0.02, z: barZ + 0.02, sx: 0.045, sy: 0.055, sz: 0.055 });
  crig.add(UNIT.box, 0x0b0c10, { x: -0.175, y: barY + 0.15, z: barZ + 0.045, sx: 0.125, sy: 0.205, sz: 0.02, rx: -0.34, ry: Math.PI + 0.2, order: 'YXZ' });
  const cGroup = crig.build(mats);
  cockpit.add(cGroup);

  const makeScreen = (tex, w, h, x, y, z, rx, ry) => {
    const m = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    m.userData.screen = true;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, 0, 'YXZ');
    return mesh;
  };
  if (cockpitTex) {
    cockpit.add(makeScreen(cockpitTex.dash, 0.225, 0.102, 0, barY + 0.2215, barZ - 0.055, -0.42, Math.PI));
    cockpit.add(makeScreen(cockpitTex.phone, 0.112, 0.185, -0.177, barY + 0.1545, barZ + 0.033, -0.34, Math.PI + 0.2));
  }
  lean.add(cockpit);

  root.traverse((o) => {
    if (o.isMesh) {
      o.frustumCulled = false;
    }
  });

  return {
    root,
    lean,
    body,
    cockpit,
    wheels,
    wheelsGroup,
    brakeMat,
    eye,
    info: { top: VEHICLES.find((v) => v.id === vehicleId), name: vehicleId },
  };
}

// ── 자동차 키트 (차종별 공용 지오메트리) ──────────────────────────
function buildCarGeometry(type) {
  const paintG = [];
  const partG = [];
  const glowG = [];
  const brakeG = [];
  const P = (g, c, t) => paintG.push(paint(g, c, t));
  const D = (g, c, t) => partG.push(paint(g, c, t));
  const G = (c, t) => glowG.push(paint(UNIT.box, c, t));
  let W, L, H;

  const wheel = (x, z, R, w = 0.24) => {
    D(UNIT.wheelCar, C.tire, { x, y: R, z, rz: Math.PI / 2, sx: R, sy: w, sz: R });
    D(UNIT.wheelCar, C.rim, { x: x + Math.sign(x) * 0.01, y: R, z, rz: Math.PI / 2, sx: R * 0.58, sy: w + 0.02, sz: R * 0.58 });
  };
  const head = (x, y, z, sx = 0.34, sz = 0.05) => G(0xfff3cc, { x, y, z, sx, sy: 0.1, sz });
  const tail = (x, y, z, sx = 0.36, sz = 0.05) => G(0xff2020, { x, y, z, sx, sy: 0.09, sz });

  if (type === 'sedan' || type === 'taxi') {
    W = 1.84;
    L = 4.6;
    H = 1.45;
    P(UNIT.box, 0xffffff, { x: 0, y: 0.62, z: 0, sx: 1.84, sy: 0.5, sz: 4.6 }); // 하부 바디
    P(UNIT.box, 0xffffff, { x: 0, y: 0.92, z: 1.35, sx: 1.74, sy: 0.16, sz: 1.8, rx: 0.04 }); // 보닛
    P(UNIT.box, 0xffffff, { x: 0, y: 0.95, z: -1.75, sx: 1.74, sy: 0.18, sz: 1.0 });
    // 캐빈: 유리 + 지붕
    paintG.push(paint(UNIT.box, 0x0a0e17, { x: 0, y: 1.14, z: -0.12, sx: 1.62, sy: 0.44, sz: 2.35, rx: 0.02 }));
    P(UNIT.box, 0xffffff, { x: 0, y: 1.385, z: -0.14, sx: 1.54, sy: 0.07, sz: 1.95 });
    // 기둥
    for (const sx of [-0.79, 0.79]) {
      P(UNIT.box, 0xffffff, { x: sx, y: 1.16, z: 0.98, sx: 0.07, sy: 0.5, sz: 0.1, rx: -0.5 });
      P(UNIT.box, 0xffffff, { x: sx, y: 1.16, z: -1.22, sx: 0.08, sy: 0.5, sz: 0.12, rx: 0.42 });
      P(UNIT.box, 0xffffff, { x: sx, y: 1.16, z: -0.15, sx: 0.06, sy: 0.48, sz: 0.1 });
    }
    D(UNIT.box, C.dark, { x: 0, y: 0.42, z: 2.31, sx: 1.8, sy: 0.22, sz: 0.12 });
    D(UNIT.box, C.dark, { x: 0, y: 0.42, z: -2.31, sx: 1.8, sy: 0.22, sz: 0.12 });
    D(UNIT.box, C.dark, { x: 0, y: 0.66, z: 2.3, sx: 0.9, sy: 0.16, sz: 0.04 }); // 그릴
    wheel(-0.84, 1.38, 0.32);
    wheel(0.84, 1.38, 0.32);
    wheel(-0.84, -1.36, 0.32);
    wheel(0.84, -1.36, 0.32);
    head(-0.62, 0.74, 2.3, 0.36);
    head(0.62, 0.74, 2.3, 0.36);
    tail(-0.62, 0.78, -2.3, 0.4);
    tail(0.62, 0.78, -2.3, 0.4);
    brakeG.push(paint(UNIT.box, 0xffffff, { x: -0.62, y: 0.78, z: -2.34, sx: 0.42, sy: 0.11, sz: 0.03 }));
    brakeG.push(paint(UNIT.box, 0xffffff, { x: 0.62, y: 0.78, z: -2.34, sx: 0.42, sy: 0.11, sz: 0.03 }));
    if (type === 'taxi') {
      G(0xffe14d, { x: 0, y: 1.52, z: -0.1, sx: 0.46, sy: 0.17, sz: 0.24 });
    }
  } else if (type === 'suv') {
    W = 1.94;
    L = 4.78;
    H = 1.78;
    P(UNIT.box, 0xffffff, { x: 0, y: 0.78, z: 0, sx: 1.94, sy: 0.72, sz: 4.78 });
    P(UNIT.box, 0xffffff, { x: 0, y: 1.0, z: 1.5, sx: 1.84, sy: 0.2, sz: 1.5, rx: 0.04 });
    paintG.push(paint(UNIT.box, 0x0a0e17, { x: 0, y: 1.42, z: -0.3, sx: 1.74, sy: 0.56, sz: 2.7 }));
    P(UNIT.box, 0xffffff, { x: 0, y: 1.72, z: -0.32, sx: 1.68, sy: 0.08, sz: 2.5 });
    for (const sx of [-0.85, 0.85]) {
      P(UNIT.box, 0xffffff, { x: sx, y: 1.42, z: 1.02, sx: 0.08, sy: 0.58, sz: 0.12, rx: -0.42 });
      P(UNIT.box, 0xffffff, { x: sx, y: 1.42, z: -1.62, sx: 0.09, sy: 0.58, sz: 0.14, rx: 0.3 });
    }
    D(UNIT.box, C.dark, { x: 0, y: 0.46, z: 2.4, sx: 1.9, sy: 0.3, sz: 0.14 });
    D(UNIT.box, C.dark, { x: 0, y: 0.46, z: -2.4, sx: 1.9, sy: 0.3, sz: 0.14 });
    D(UNIT.box, C.dark, { x: 0, y: 0.84, z: 2.4, sx: 1.1, sy: 0.22, sz: 0.04 });
    wheel(-0.88, 1.46, 0.37, 0.26);
    wheel(0.88, 1.46, 0.37, 0.26);
    wheel(-0.88, -1.46, 0.37, 0.26);
    wheel(0.88, -1.46, 0.37, 0.26);
    head(-0.66, 0.9, 2.39, 0.38);
    head(0.66, 0.9, 2.39, 0.38);
    tail(-0.66, 0.95, -2.39, 0.42);
    tail(0.66, 0.95, -2.39, 0.42);
    brakeG.push(paint(UNIT.box, 0xffffff, { x: -0.66, y: 0.95, z: -2.43, sx: 0.44, sy: 0.12, sz: 0.03 }));
    brakeG.push(paint(UNIT.box, 0xffffff, { x: 0.66, y: 0.95, z: -2.43, sx: 0.44, sy: 0.12, sz: 0.03 }));
  } else if (type === 'van') {
    W = 2.02;
    L = 5.1;
    H = 2.05;
    P(UNIT.box, 0xffffff, { x: 0, y: 1.05, z: -0.1, sx: 2.02, sy: 1.5, sz: 4.6 });
    P(UNIT.box, 0xffffff, { x: 0, y: 1.3, z: 2.05, sx: 1.94, sy: 0.9, sz: 0.8, rx: 0.16 });
    paintG.push(paint(UNIT.box, 0x0a0e17, { x: 0, y: 1.58, z: 2.28, sx: 1.8, sy: 0.56, sz: 0.12, rx: 0.2 }));
    paintG.push(paint(UNIT.box, 0x0a0e17, { x: -1.015, y: 1.55, z: 0.7, sx: 0.03, sy: 0.46, sz: 2.3 }));
    paintG.push(paint(UNIT.box, 0x0a0e17, { x: 1.015, y: 1.55, z: 0.7, sx: 0.03, sy: 0.46, sz: 2.3 }));
    D(UNIT.box, C.dark, { x: 0, y: 0.42, z: 2.55, sx: 1.96, sy: 0.26, sz: 0.12 });
    D(UNIT.box, C.dark, { x: 0, y: 0.42, z: -2.5, sx: 1.96, sy: 0.26, sz: 0.12 });
    wheel(-0.92, 1.62, 0.35, 0.26);
    wheel(0.92, 1.62, 0.35, 0.26);
    wheel(-0.92, -1.6, 0.35, 0.26);
    wheel(0.92, -1.6, 0.35, 0.26);
    head(-0.68, 0.86, 2.53, 0.36);
    head(0.68, 0.86, 2.53, 0.36);
    tail(-0.8, 1.2, -2.42, 0.26, 0.04);
    tail(0.8, 1.2, -2.42, 0.26, 0.04);
    brakeG.push(paint(UNIT.box, 0xffffff, { x: -0.8, y: 1.2, z: -2.46, sx: 0.28, sy: 0.3, sz: 0.03 }));
    brakeG.push(paint(UNIT.box, 0xffffff, { x: 0.8, y: 1.2, z: -2.46, sx: 0.28, sy: 0.3, sz: 0.03 }));
  } else {
    // truck (탑차)
    W = 2.16;
    L = 5.6;
    H = 2.95;
    P(UNIT.box, 0xffffff, { x: 0, y: 1.3, z: 1.95, sx: 2.02, sy: 1.62, sz: 1.72 }); // 캡
    paintG.push(paint(UNIT.box, 0x0a0e17, { x: 0, y: 1.64, z: 2.78, sx: 1.86, sy: 0.56, sz: 0.1, rx: 0.14 }));
    paintG.push(paint(UNIT.box, 0x0a0e17, { x: -1.02, y: 1.62, z: 2.1, sx: 0.03, sy: 0.46, sz: 0.9 }));
    paintG.push(paint(UNIT.box, 0x0a0e17, { x: 1.02, y: 1.62, z: 2.1, sx: 0.03, sy: 0.46, sz: 0.9 }));
    // 화물칸 (흰색 탑차)
    D(UNIT.box, 0xf0f1f3, { x: 0, y: 1.78, z: -0.95, sx: 2.16, sy: 2.24, sz: 3.5 });
    D(UNIT.box, 0xc9ccd2, { x: 0, y: 1.78, z: -2.71, sx: 1.9, sy: 1.7, sz: 0.03 });
    D(UNIT.box, C.dark, { x: 0, y: 0.6, z: 0.4, sx: 2.0, sy: 0.22, sz: 3.4 }); // 섀시
    D(UNIT.box, C.dark, { x: 0, y: 0.44, z: 2.82, sx: 2.0, sy: 0.28, sz: 0.14 });
    wheel(-0.95, 2.0, 0.38, 0.28);
    wheel(0.95, 2.0, 0.38, 0.28);
    wheel(-0.95, -1.75, 0.38, 0.28);
    wheel(0.95, -1.75, 0.38, 0.28);
    head(-0.7, 0.86, 2.81, 0.36);
    head(0.7, 0.86, 2.81, 0.36);
    tail(-0.8, 0.62, -2.72, 0.3, 0.04);
    tail(0.8, 0.62, -2.72, 0.3, 0.04);
    brakeG.push(paint(UNIT.box, 0xffffff, { x: -0.8, y: 0.62, z: -2.76, sx: 0.32, sy: 0.14, sz: 0.03 }));
    brakeG.push(paint(UNIT.box, 0xffffff, { x: 0.8, y: 0.62, z: -2.76, sx: 0.32, sy: 0.14, sz: 0.03 }));
  }

  return {
    type,
    paint: mergeGeos(paintG),
    part: mergeGeos(partG),
    glow: mergeGeos(glowG),
    brake: mergeGeos(brakeG),
    W,
    L,
    H,
  };
}

export function createCarKits() {
  const kits = {};
  for (const t of ['sedan', 'taxi', 'suv', 'van', 'truck']) kits[t] = buildCarGeometry(t);
  return kits;
}

export function makeCar(kits, mats, type, colorHex) {
  const kit = kits[type];
  const group = new THREE.Group();
  const paintMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    vertexColors: true,
    roughness: 0.3,
    metalness: 0.55,
    envMapIntensity: 1.2,
  });
  const paintMesh = new THREE.Mesh(kit.paint, paintMat);
  const partMesh = new THREE.Mesh(kit.part, mats.part);
  const glowMesh = new THREE.Mesh(kit.glow, mats.glow);
  const brakeMesh = new THREE.Mesh(kit.brake, mats.brake);
  brakeMesh.visible = false;
  group.add(paintMesh, partMesh, glowMesh, brakeMesh);
  return { group, brakeMesh, paintMat, dims: { W: kit.W, L: kit.L, H: kit.H } };
}

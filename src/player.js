import THREE from './three.js';
import { VEHICLES, PLAYER_PALETTE } from './config.js';
import { clamp, damp, makeCanvas, canvasTexture } from './util.js';
import { buildRiderModel } from './models.js';
import { makeBlobTex, makeStreakTex, KFONT } from './textures.js';

export function createPlayer(scene, world, traffic, mats, phoneCanvas, nav) {
  const glowTex = world.glowTex;
  const streakTex = makeStreakTex();
  const blobTex = makeBlobTex();
  const root = new THREE.Group();
  root.name = 'player';
  scene.add(root);

  // 라이더를 비추는 자체 조명 (밤에도 실루엣이 살도록)
  const selfLight = new THREE.PointLight(0xffe9c8, 0, 26, 2);
  selfLight.position.set(0, 3.4, 0.7);
  root.add(selfLight);

  // 바닥 그림자
  const shadowMat = new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false, fog: false });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(1.15, 2.4, 1);
  shadow.position.y = 0.052;
  shadow.renderOrder = 2;
  root.add(shadow);

  // 후미등 젖은 노면 스트립
  let streakGeo = new THREE.PlaneGeometry(0.7, 2.6);
  streakGeo.rotateX(-Math.PI / 2);
  {
    const uv = streakGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  }
  const streakMat = new THREE.MeshBasicMaterial({
    map: streakTex,
    color: 0xff2a20,
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  });
  const rearStreak = new THREE.Mesh(streakGeo, streakMat);
  rearStreak.position.set(0, 0.036, -2.15);
  rearStreak.renderOrder = 2;
  root.add(rearStreak);

  // 헤드라이트 노면 웅덩이
  const headGeo = new THREE.PlaneGeometry(5.6, 15);
  headGeo.rotateX(-Math.PI / 2);
  const headMat2 = new THREE.MeshBasicMaterial({
    map: glowTex,
    color: 0xfff0d0,
    transparent: true,
    opacity: 0.4,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  });
  const headPool = new THREE.Mesh(headGeo, headMat2);
  headPool.position.set(0, 0.048, 9.2);
  headPool.renderOrder = 2;
  root.add(headPool);

  // 계기판 캔버스
  const dash = makeCanvas(256, 112);
  const dashTex = canvasTexture(dash.c, { aniso: 2 });
  let phoneTex = null;
  if (phoneCanvas) {
    phoneTex = new THREE.CanvasTexture(phoneCanvas);
    phoneTex.colorSpace = THREE.SRGBColorSpace;
    phoneTex.needsUpdate = true;
  }

  const s = {
    x: -71.95,
    z: -66,
    heading: 0,
    speed: 0,
    lean: 0,
    steerSm: 0,
    energy: 100,
    vehicle: 0,
    shake: 0,
    bob: 0,
    odometer: 0,
  };

  let model = null;
  let firstPerson = false;
  let lastDashKey = '';
  let wallCd = 0;
  let bumpCd = 0;
  let angryCd = 0; // 경적 반응? 미사용
  // fuelPaused: 배차 OFF(자유 주행)일 때 true를 돌려주면 연료가 전혀 줄지 않는다
  const callbacks = { onViolation: null, onCrash: null, onBump: null, fuelPaused: null };
  let zone = -1;

  function disposeModel() {
    if (!model) return;
    root.remove(model.root);
    model.root.traverse((o) => {
      if (o.isMesh) {
        if (o.geometry) o.geometry.dispose();
        if (o.material && o.material.userData && o.material.userData.screen) o.material.dispose();
      }
    });
    model = null;
  }

  function setVehicle(i) {
    s.vehicle = clamp(i, 0, VEHICLES.length - 1);
    disposeModel();
    const v = VEHICLES[s.vehicle];
    model = buildRiderModel(mats, v.id, PLAYER_PALETTE, v.color, { dash: dashTex, phone: phoneTex || dashTex });
    model.body.visible = !firstPerson;
    model.cockpit.visible = firstPerson;
    if (model.wheelsGroup) model.wheelsGroup.visible = !firstPerson;
    model.root.position.set(s.x, 0, s.z);
    model.root.rotation.y = s.heading;
    root.add(model.root);
    lastDashKey = '';
    brakeGlow = 0.25;
  }

  function setFirstPerson(fp) {
    firstPerson = fp;
    if (model) {
      model.body.visible = !fp;
      model.cockpit.visible = fp;
      if (model.wheelsGroup) model.wheelsGroup.visible = !fp;
    }
  }

  let brakeGlow = 0.25;
  let braking = false;
  let baseStreakOpacity = 0.3;

  function applyPreset(p) {
    headMat2.opacity = p.headPool * 0.6;
    headMat2.visible = p.headPool > 0.02;
    headMat2.color.setRGB(1.0, 0.92, 0.76);
    baseStreakOpacity = clamp(p.wet * 0.42, 0, 0.46);
    streakMat.opacity = baseStreakOpacity;
    streakMat.visible = p.wet > 0.02;
    mats.glow.color.setScalar(p.riderGlow);
    selfLight.intensity = p.id === 'day' ? 0 : p.id === 'dusk' ? 11 : 20;
  }

  function reset(x, z, heading = 0) {
    s.x = x;
    s.z = z;
    s.heading = heading;
    s.speed = 0;
    s.lean = 0;
    s.steerSm = 0;
    s.energy = 100;
    zone = -1;
    if (nav && nav.signalGates) {
      for (const g of nav.signalGates) {
        g.armed = true;
        g.prevU = null;
      }
    }
    braking = false;
    syncModel(0);
  }

  function drawDash() {
    const kmh = Math.round(s.speed * 3.6);
    const v = VEHICLES[s.vehicle];
    const e = Math.round(s.energy / 5) * 5;
    const fuelFree = !!(callbacks.fuelPaused && callbacks.fuelPaused());
    const key = kmh + '|' + e + '|' + s.vehicle + '|' + (fuelFree ? 'f' : '');
    if (key === lastDashKey) return;
    lastDashKey = key;
    const g = dash.g;
    const W = 256,
      H = 112;
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#070b14';
    g.fillRect(0, 0, W, H);
    g.strokeStyle = '#22314a';
    g.lineWidth = 5;
    g.strokeRect(2.5, 2.5, W - 5, H - 5);
    // 좌상단 차량명
    g.fillStyle = '#7fd8ff';
    g.font = `800 19px ${KFONT}`;
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillText(v.name, 14, 12);
    // 속도
    g.fillStyle = kmh > 0 ? '#ffffff' : '#8b97ad';
    g.font = `900 ${kmh >= 100 ? 58 : 66}px ${KFONT}`;
    g.textAlign = 'right';
    g.textBaseline = 'alphabetic';
    g.fillText(String(kmh), 172, 86);
    g.fillStyle = '#8fd0ff';
    g.font = `800 17px ${KFONT}`;
    g.textAlign = 'left';
    g.fillText('km/h', 178, 84);
    // 에너지 바
    const bw = 228,
      bh = 9,
      bx = 14,
      by = 96;
    g.fillStyle = '#1a2333';
    g.fillRect(bx, by, bw, bh);
    const ratio = fuelFree ? 1 : clamp(s.energy / 100, 0, 1);
    g.fillStyle = ratio < 0.2 ? '#ff4d4d' : v.energy.drain === 0 || fuelFree ? '#38e1ff' : ratio < 0.5 ? '#ffc400' : '#2ee68a';
    g.fillRect(bx, by, bw * ratio, bh);
    g.fillStyle = '#9fb0c8';
    g.font = `700 13px ${KFONT}`;
    g.textAlign = 'left';
    g.fillText(v.energy.label, bx, by - 16 + 14);
    g.textAlign = 'right';
    g.fillText(fuelFree && v.energy.drain > 0 ? '무료' : Math.round(s.energy) + '%', bx + bw, by - 16 + 14);
    dashTex.needsUpdate = true;
  }

  function syncModel(dt) {
    root.position.set(s.x, 0, s.z);
    root.rotation.y = s.heading;
    if (model) {
      model.root.position.set(0, 0, 0);
      model.root.rotation.y = 0;
      // 코너링 기울기 + 미세한 차체 흔들림
      model.lean.rotation.z = s.lean;
      model.lean.rotation.x = Math.sin(s.odometer * 6.5) * 0.004 * Math.min(1, s.speed / 6);
      // 바퀴 회전
      if (model.wheels && dt > 0) {
        const d = (s.speed * dt) / 1;
        for (const w of model.wheels) w.rotation.x += d / (w.userData.r || 0.3);
      }
      // 브레이크등: 제동 중에만 강하게 발광
      const target = braking ? 1.0 : 0.22;
      brakeGlow = damp(brakeGlow, target, braking ? 20 : 7, dt || 0.016);
      if (model.brakeMat) {
        const g = (world.preset && world.preset.riderGlow) || 1;
        const b = brakeGlow * g;
        model.brakeMat.color.setRGB(Math.min(1.4, 0.22 + b * 1.05), 0.02 + b * 0.07, 0.02 + b * 0.05);
      }
      if (streakMat) streakMat.opacity = baseStreakOpacity * (braking ? 1.5 : 1);
    }
  }

  function hitWall(nx, nz, hard) {
    s.x = nx;
    s.z = nz;
    if (hard) {
      if (wallCd <= 0) {
        wallCd = 0.45;
        s.speed *= 0.45;
        s.shake = Math.min(1, s.shake + 0.35);
        if (callbacks.onBump) callbacks.onBump();
      } else s.speed *= 0.9;
    }
  }

  function physicsStep(dt, input, t) {
    const v = VEHICLES[s.vehicle];
    // 배차 OFF(자유 주행): 연료 소모 로직 진입 자체를 막고, 연료 부족 저출력/정지도 발동하지 않는다
    const fuelOff = !!(callbacks.fuelPaused && callbacks.fuelPaused());
    const lowPower = s.energy <= 0.01 && v.energy.drain > 0 && !fuelOff;
    const top = lowPower ? v.top * 0.55 : v.top;
    const throttle = clamp(input.throttle, 0, 1);
    const brake = clamp(input.brake, 0, 1);
    const steer = clamp(input.steer, -1, 1);

    // 가속 / 브레이크 / 저항
    if (throttle > 0) {
      if (s.speed < top) s.speed += v.accel * throttle * (1 - s.speed / top) * dt;
    }
    if (brake > 0) s.speed = Math.max(0, s.speed - (v.brake || 17) * brake * dt);
    braking = brake > 0.05 && s.speed > 0.15;
    const dragK = throttle > 0 ? 0.06 : 1.0;
    s.speed = Math.max(0, s.speed - (1.3 + s.speed * 0.1) * dragK * dt);
    if (s.speed > top) s.speed = Math.max(top, s.speed - 9 * dt);

    // 에너지 소모 — 배차 OFF 중에는 전혀 소모하지 않는다
    if (!fuelOff && v.energy.drain > 0 && throttle > 0) {
      s.energy = Math.max(0, s.energy - v.energy.drain * (0.25 + 0.75 * Math.min(1, s.speed / v.top)) * throttle * dt);
    }

    // 조향
    s.steerSm = damp(s.steerSm, steer, 12, dt);
    const spdFactor = 1 - 0.5 * Math.min(1, s.speed / v.top);
    const grip = 0.32 + 0.68 * Math.min(1, s.speed / 2.2);
    const turnRate = v.turn * spdFactor * grip;
    s.heading -= s.steerSm * turnRate * dt;
    // 기울기 (오른쪽 조향 = +
    const leanT = s.steerSm * (0.3 + 0.7 * Math.min(1, s.speed / v.top)) * v.maxLean;
    s.lean = damp(s.lean, leanT, 8, dt);
    s.bob = (Math.sin(t * 9) * 0.012 + Math.sin(t * 23) * 0.006) * Math.min(1, s.speed / v.top);

    // 이동
    const fx = Math.sin(s.heading),
      fz = Math.cos(s.heading);
    const dx = fx * s.speed * dt;
    const dz = fz * s.speed * dt;
    s.x += dx;
    s.z += dz;
    s.odometer += Math.hypot(dx, dz);

    // 실제 건물(OSM 풋프린트) 충돌
    const R = 0.6;
    const col = world.collideCircle(s.x, s.z, R);
    if (col) {
      s.x = col.x;
      s.z = col.z;
      const hard = s.speed > 2.5 && wallCd <= 0;
      if (hard) {
        wallCd = 0.45;
        s.speed *= 0.45;
        s.shake = Math.min(1, s.shake + 0.35);
        if (callbacks.onBump) callbacks.onBump();
      } else s.speed *= 0.9;
    }
    // 월드 경계
    const rct = world.rect;
    const lim = R;
    if (s.x < rct[0] + lim) hitWall(rct[0] + lim, s.z, s.speed > 2.5 && wallCd <= 0);
    if (s.x > rct[1] - lim) hitWall(rct[1] - lim, s.z, s.speed > 2.5 && wallCd <= 0);
    if (s.z < rct[2] + lim) hitWall(s.x, rct[2] + lim, s.speed > 2.5 && wallCd <= 0);
    if (s.z > rct[3] - lim) hitWall(s.x, rct[3] - lim, s.speed > 2.5 && wallCd <= 0);

    // 자동차 충돌
    for (const c of traffic.cars) {
      const p = c.pos;
      const rx = s.x - p.x,
        rz = s.z - p.z;
      if (Math.abs(rx) > 4.5 || Math.abs(rz) > 4.5) continue;
      const ax = -p.fz,
        az = p.fx;
      const lx = rx * p.fx + rz * p.fz;
      const lz = rx * ax + rz * az;
      const hx = c.L / 2,
        hz = c.W / 2;
      const cx = clamp(lx, -hx, hx);
      const cz = clamp(lz, -hz, hz);
      const ddx = lx - cx,
        ddz = lz - cz;
      const dist = Math.hypot(ddx, ddz);
      if (dist < R + 0.1) {
        let nxL, nzL;
        if (dist > 0.001) {
          nxL = ddx / dist;
          nzL = ddz / dist;
        } else {
          nxL = lx >= 0 ? 1 : -1;
          nzL = 0;
        }
        const wnx = nxL * p.fx + nzL * ax;
        const wnz = nxL * p.fz + nzL * az;
        const pen = R + 0.1 - dist;
        s.x += wnx * (pen + 0.05);
        s.z += wnz * (pen + 0.05);
        if (!c._hitAt || t - c._hitAt > 1.3) {
          c._hitAt = t;
          s.speed *= 0.2;
          s.x += wnx * 0.8;
          s.z += wnz * 0.8;
          s.shake = Math.min(1, s.shake + 0.9);
          if (callbacks.onCrash) callbacks.onCrash(c);
        } else {
          s.speed *= 0.6;
        }
      }
    }

    // ── 신호 위반 판정: 정지선 게이트를 바깥→안쪽으로 통과하는 순간만 판정 ──
    // 3D 신호등(traffic.updateSignals)과 완전히 같은 시계·상태·축 그룹(signalState/signalGroup)을 쓴다.
    // 초록·노랑은 통과 허용, 이미 정지선을 넘어선 상태에서 빨간불로 바뀌는 경우는 위반 아님,
    // 빨간불일 때 정지선을 실제로 넘어 진입한 경우에만 게이트당 1회 위반.
    if (nav && traffic && nav.signalGates) {
      const gates = nav.signalGates;
      for (let i = 0; i < gates.length; i++) {
        const g = gates[i];
        const dxg = s.x - g.x, dzg = s.z - g.z;
        const reach = g.halfW + 14;
        if (dxg * dxg + dzg * dzg > reach * reach) {
          g.armed = true;
          g.prevU = null;
          continue;
        }
        const u = dxg * g.tx + dzg * g.tz; // + = 정지선을 넘어 교차로 쪽
        const v = dxg * -g.tz + dzg * g.tx; // 진행 방향 기준 좌우 오프셋
        const inLane = Math.abs(v) <= g.halfW;
        const pu = g.prevU;
        if (!g.armed) {
          // 정지선 뒤로 돌아가거나 접근로 폭을 벗어나면 재장전
          if (u < -0.8 && Math.abs(v) <= g.halfW + 1.5) {
            g.armed = true;
            g.prevU = u;
          } else {
            g.prevU = u;
          }
          continue;
        }
        g.prevU = u;
        if (pu !== null && pu <= 0 && u > 0 && inLane && s.speed > 0.8) {
          g.armed = false;
          const st = traffic.signalState(g.n);
          if (st) {
            const light = g.group === 0 ? st.g0 : st.g1;
            if (light === 'red') {
              if (callbacks.onViolation) callbacks.onViolation(g.n);
            }
          }
        }
      }
    } else if (nav) {
      // 게이트 정보가 없는 경우(구버전 호환): 기존 구역 방식 폴백
      let inZone = -1;
      for (let i = 0; i < nav.signals.length; i++) {
        const sg = nav.signals[i];
        const ddx = s.x - sg.x, ddz = s.z - sg.z;
        if (ddx * ddx + ddz * ddz < sg.r * sg.r) {
          inZone = sg.n;
          break;
        }
      }
      if (inZone !== -1) {
        if (zone !== inZone) {
          zone = inZone;
          const sig = nav.signalByNode.get(inZone);
          const st = nav.signalState(inZone, t);
          if (sig && st) {
            const g = nav.signalGroup(sig, fx, fz);
            const light = g === 0 ? st.g0 : st.g1;
            if (light === 'red' && s.speed > 1.5) {
              if (callbacks.onViolation) callbacks.onViolation(inZone);
            }
          }
        }
      } else {
        zone = -1;
      }
    }

    if (wallCd > 0) wallCd -= dt;
    if (bumpCd > 0) bumpCd -= dt;
  }

  function update(dt, input, t) {
    // 서브스텝으로 안정적인 물리
    const steps = Math.max(1, Math.ceil(dt / 0.02));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) physicsStep(h, input, t);
    s.shake = Math.max(0, s.shake - dt * 2.6);
    syncModel(dt);
    drawDash();
  }

  function refill() {
    const v = VEHICLES[s.vehicle];
    const consumed = 100 - s.energy;
    const cost = Math.round(consumed * v.energy.cost);
    s.energy = 100;
    return Math.round(cost);
  }

  setVehicle(0);

  return {
    state: s,
    root,
    callbacks,
    setVehicle,
    setFirstPerson,
    applyPreset,
    reset,
    update,
    refill,
    get vehicle() {
      return VEHICLES[s.vehicle];
    },
    get model() {
      return model;
    },
    get phoneTex() {
      return phoneTex;
    },
    get isFirstPerson() {
      return firstPerson;
    },
  };
}

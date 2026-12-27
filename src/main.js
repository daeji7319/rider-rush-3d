import THREE from './three.js';
import { clamp, damp } from './util.js';
import { buildWorld } from './world.js';
import { createTraffic } from './traffic.js';
import { createPlayer } from './player.js';
import { createGame } from './game.js';
import { createNav } from './nav.js';
import { GameAudio } from './audio.js';
import { PRESET_ORDER } from './config.js';

const $ = (id) => document.getElementById(id);
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

function showFatal(msg) {
  const f = $('fatal');
  const m = $('fatalMsg');
  if (m) m.textContent = msg;
  if (f) f.classList.remove('hidden');
}

window.__showFatal = showFatal;

async function boot() {
  const loaderMsg = $('loaderMsg');
  const setLoader = (t) => {
    if (loaderMsg) loaderMsg.textContent = t;
  };

  const canvas = $('gl');
  const isCoarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: false,
    });
    if (!renderer.getContext()) throw new Error('no-webgl-context');
  } catch (err) {
    showFatal('이 브라우저에서 WebGL을 시작할 수 없습니다. Safari 또는 Chrome 최신 버전으로 열어 주세요.');
    return;
  }
  const basePR = Math.min(window.devicePixelRatio || 1, 2);
  let pixelRatio = basePR;
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 2800);
  camera.position.set(3.6, 4.2, 150);

  setLoader('진주 실제 지도를 불러오는 중…');
  await nextFrame();
  let mapData;
  try {
    const res = await fetch('./src/data/jinju-map.json');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    mapData = await res.json();
  } catch (err) {
    showFatal('지도 데이터를 불러오지 못했습니다: ' + (err && err.message ? err.message : err));
    return;
  }
  const nav = createNav(mapData);
  const st0 = mapData.meta.start;
  camera.position.set(st0.x - Math.sin(st0.heading) * 5, 4.2, st0.z - Math.cos(st0.heading) * 5);

  setLoader('진주 도시를 건설하는 중…');
  await nextFrame();

  const world = buildWorld(scene, renderer, mapData, nav);
  setLoader('차량을 배치하는 중…');
  await nextFrame();

  const traffic = createTraffic(scene, world, nav);
  const phoneCanvas = $('phoneCanvas');
  const player = createPlayer(scene, world, traffic, traffic.mats, phoneCanvas, nav);
  const audio = new GameAudio();
  const game = createGame({ player, traffic, world, audio, nav });

  // ── 입력 ───────────────────────────────────────────────────────
  const input = { steer: 0, throttle: 0, brake: 0 };
  const touch = { left: false, right: false, gas: false, brake: false };
  const keys = new Set();

  function bindHold(id, onDown, onUp) {
    const el = $(id);
    if (!el) return;
    let activeId = null;
    const down = (e) => {
      e.preventDefault();
      if (activeId !== null) return;
      activeId = e.pointerId;
      try {
        el.setPointerCapture(e.pointerId);
      } catch (_) {}
      el.classList.add('down');
      onDown();
    };
    const up = (e) => {
      if (activeId !== e.pointerId) return;
      activeId = null;
      el.classList.remove('down');
      onUp();
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  bindHold(
    'steerL',
    () => (touch.left = true),
    () => (touch.left = false)
  );
  bindHold(
    'steerR',
    () => (touch.right = true),
    () => (touch.right = false)
  );
  bindHold(
    'btnGas',
    () => (touch.gas = true),
    () => (touch.gas = false)
  );
  bindHold(
    'btnBrake',
    () => (touch.brake = true),
    () => (touch.brake = false)
  );

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const c = e.code;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(c)) e.preventDefault();
    keys.add(c);
    if (c === 'KeyC') toggleCamera();
    else if (c === 'KeyH') horn();
    else if (c === 'KeyE') game.acceptOffer();
    else if (c === 'KeyM') game.toggleMute();
    else if (c === 'KeyG') {
      if (game.phase === 'title') return;
      if (game.paused && game.phase !== 'receipt') game.closeGarage();
      else game.openGarage();
    } else if (c === 'Escape') {
      if (game.phase === 'receipt') game.nextOrder();
      else if (game.paused) game.closeGarage();
    } else if (c === 'Digit1') game.setPreset(PRESET_ORDER[0]);
    else if (c === 'Digit2') game.setPreset(PRESET_ORDER[1]);
    else if (c === 'Digit3') game.setPreset(PRESET_ORDER[2]);
    else if (c === 'Digit4') game.setPreset(PRESET_ORDER[3]);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => {
    keys.clear();
    touch.left = touch.right = touch.gas = touch.brake = false;
    document.querySelectorAll('.ctl.down').forEach((b) => b.classList.remove('down'));
  });
  document.addEventListener('contextmenu', (e) => {
    if (game.phase !== 'title') e.preventDefault();
  });

  function pollInput() {
    const left = touch.left || keys.has('ArrowLeft') || keys.has('KeyA');
    const right = touch.right || keys.has('ArrowRight') || keys.has('KeyD');
    const gas = touch.gas || keys.has('ArrowUp') || keys.has('KeyW');
    const brake = touch.brake || keys.has('ArrowDown') || keys.has('KeyS') || keys.has('Space');
    input.steer = (right ? 1 : 0) - (left ? 1 : 0);
    input.throttle = gas ? 1 : 0;
    input.brake = brake ? 1 : 0;
  }

  function horn() {
    if (game.phase === 'title' || game.paused) return;
    audio.init();
    audio.resume();
    audio.horn();
  }

  // ── 카메라 ─────────────────────────────────────────────────────
  const cam = { mode: game.save.camera === 'first' ? 'first' : 'third', pos: new THREE.Vector3(), fov: 62, init: false };

  function setCamButton() {
    const l = $('camBtnLabel');
    const b = $('btnCam');
    const hud = $('hud');
    if (l) l.textContent = cam.mode === 'third' ? '3인칭' : '1인칭';
    if (b) b.classList.toggle('first', cam.mode === 'first');
    if (hud) hud.classList.toggle('fp', cam.mode === 'first');
    document.body.classList.toggle('fp', cam.mode === 'first');
  }
  function toggleCamera() {
    if (game.phase === 'title') return;
    cam.mode = cam.mode === 'third' ? 'first' : 'third';
    game.save.camera = cam.mode;
    game.persist();
    player.setFirstPerson(cam.mode === 'first');
    cam.init = false;
    setCamButton();
    audio.click();
  }
  $('btnCam').addEventListener('click', (e) => {
    e.preventDefault();
    toggleCamera();
  });
  $('btnHorn').addEventListener('click', (e) => {
    e.preventDefault();
    horn();
  });

  // ── 미니맵 ─────────────────────────────────────────────────────
  let phoneDpr = 1;
  function resizePhone() {
    const r = phoneCanvas.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return;
    phoneDpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(r.width * phoneDpr);
    const h = Math.round(r.height * phoneDpr);
    if (phoneCanvas.width !== w || phoneCanvas.height !== h) {
      phoneCanvas.width = w;
      phoneCanvas.height = h;
    }
  }
  function drawPhoneMinimap() {
    const r = phoneCanvas.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return;
    if (phoneCanvas.width !== Math.round(r.width * phoneDpr) || phoneCanvas.height !== Math.round(r.height * phoneDpr)) resizePhone();
    const ctx = phoneCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.setTransform(phoneDpr, 0, 0, phoneDpr, 0, 0);
    const st = game.getNavState();
    nav.drawMinimap(ctx, r.width, r.height, st);
    if (player.phoneTex) player.phoneTex.needsUpdate = true;
  }

  // ── 리사이즈 ───────────────────────────────────────────────────
  function onResize() {
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    camera.updateProjectionMatrix();
    resizePhone();
  }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => setTimeout(onResize, 200));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);

  // ── 시작 버튼 ──────────────────────────────────────────────────
  $('btnStart').addEventListener('click', () => {
    audio.init();
    audio.resume();
    $('start').classList.add('hidden');
    $('hud').classList.remove('hidden');
    game.start();
    player.setFirstPerson(cam.mode === 'first');
    cam.init = false;
    resizePhone();
    setTimeout(resizePhone, 60);
  });

  $('btnRetry').addEventListener('click', () => location.reload());

  // ── 카메라 업데이트 ────────────────────────────────────────────
  function updateCamera(dt, t) {
    const s = player.state;
    const v = player.vehicle;
    const ratio = clamp(s.speed / v.top, 0, 1.3);
    const fx = Math.sin(s.heading),
      fz = Math.cos(s.heading);
    const rx = fz, rz = -fx; // 오른쪽 벡터
    const vibK = Math.min(1, s.speed / 10);
    if (cam.mode === 'third') {
      const wantDist = 5.05 + Math.min(3.1, s.speed * 0.068);
      // 코너링: 카메라가 바깥쪽으로 살짝 쏠리며 지연 추적 (속도가 높을수록 더 늦게 따라붙음)
      const sway = -s.lean * 1.15;
      // 카메라가 건물·상점 벽 안으로 들어가지 않도록 플레이어 뒤쪽을 훑어 거리 단축
      let dist = wantDist;
      for (let i = 1; i <= 6; i++) {
        const dd = (wantDist * i) / 6;
        const cx = s.x - fx * dd + rx * sway * (dd / wantDist);
        const cz = s.z - fz * dd + rz * sway * (dd / wantDist);
        if (world.collideCircle(cx, cz, 0.45)) {
          dist = Math.max(1.25, (wantDist * (i - 1)) / 6);
          break;
        }
      }
      const tx = s.x - fx * dist + rx * sway * (dist / wantDist);
      const tz = s.z - fz * dist + rz * sway * (dist / wantDist);
      const ty = 2.5 + Math.min(1.05, s.speed * 0.022) + s.bob * 0.9;
      if (!cam.init) {
        cam.pos.set(tx, ty, tz);
        cam.fov = 62;
        cam.init = true;
      }
      const kRate = 8.6 - 2.8 * Math.min(1, ratio * 0.85);
      const k = 1 - Math.exp(-dt * kRate);
      cam.pos.x += (tx - cam.pos.x) * k;
      cam.pos.y += (ty - cam.pos.y) * k;
      cam.pos.z += (tz - cam.pos.z) * k;
      // 순간이동·벽 충돌 시 카메라가 벽 안에 남지 않게 보정
      const fix = world.collideCircle(cam.pos.x, cam.pos.z, 0.4);
      if (fix) { cam.pos.x = fix.x; cam.pos.z = fix.z; }
      camera.position.copy(cam.pos);
      // 주행 노면 진동 (속도 비례 미세 흔들림)
      const vibration = vibK * 0.016;
      camera.position.x += Math.sin(t * 37.0) * vibration * 0.6 + (Math.random() - 0.5) * vibration;
      camera.position.y += Math.sin(t * 29.0) * vibration * 0.85 + (Math.random() - 0.5) * vibration;
      if (s.shake > 0.001) {
        camera.position.x += (Math.random() - 0.5) * s.shake * 0.55;
        camera.position.y += (Math.random() - 0.5) * s.shake * 0.4;
      }
      camera.up.set(0, 1, 0);
      camera.lookAt(s.x + fx * 8.2 + rx * sway * 0.35, 1.32, s.z + fz * 8.2 + rz * sway * 0.35);
      camera.rotateZ(-s.lean * 0.26);
      const targetFov = 60 + Math.min(1, ratio) * 14 + Math.min(s.speed, 50) * 0.22 + clamp(ratio - 1, 0, 0.3) * 18;
      cam.fov = damp(cam.fov, targetFov, 4, dt);
    } else {
      const eye = player.model ? player.model.eye : { y: 1.6, z: 0.05 };
      const px = s.x + fx * eye.z;
      const pz = s.z + fz * eye.z;
      const py = eye.y + s.bob * 2.4;
      camera.position.set(px, py, pz);
      const vibration = vibK * 0.009;
      camera.position.x += Math.sin(t * 41.0) * vibration * 0.5;
      camera.position.y += Math.sin(t * 33.0) * vibration;
      if (s.shake > 0.001) {
        camera.position.x += (Math.random() - 0.5) * s.shake * 0.22;
        camera.position.y += (Math.random() - 0.5) * s.shake * 0.16;
      }
      camera.up.set(0, 1, 0);
      camera.lookAt(px + fx * 14, py - 0.45, pz + fz * 14);
      camera.rotateZ(-s.lean * 0.78);
      const targetFov = 72 + Math.min(1, ratio) * 10 + Math.min(s.speed, 50) * 0.12;
      cam.fov = damp(cam.fov, targetFov, 4, dt);
      cam.init = false;
    }
    if (Math.abs(camera.fov - cam.fov) > 0.02) {
      camera.fov = cam.fov;
      camera.updateProjectionMatrix();
    }
  }

  // 타이틀: 영천강 교량(또는 최장 간선도로) 위를 미끄러지듯 주행
  const flyEdge = (() => {
    let best = null;
    for (const e of nav.edges) {
      if (e.bridge && (!best || e.len > best.len)) best = e;
    }
    return best || nav.edges.reduce((a, b) => (b.len > a.len ? b : a));
  })();
  const flyLane = flyEdge.lane.laneCenter;
  function updateFlythrough(t) {
    const speed = 12;
    const oneWay = Math.max(6, flyEdge.len / speed);
    const u = (t % (oneWay * 2)) / oneWay;
    const k = u < 1 ? u : 2 - u;
    const s = clamp(k * flyEdge.len, 0, flyEdge.len - 0.5);
    const p = nav.sampleEdge(flyEdge.i, s, 1);
    const ahead = nav.sampleEdge(flyEdge.i, Math.min(s + 14, flyEdge.len), 1);
    const rx = -p.dz, rz = p.dx;
    camera.position.set(p.x + rx * flyLane, 4.25 + Math.sin(t * 0.55) * 0.16, p.z + rz * flyLane);
    camera.up.set(0, 1, 0);
    camera.lookAt(ahead.x + rx * flyLane, 2.3, ahead.z + rz * flyLane);
    camera.rotateZ(Math.sin(t * 0.3) * 0.02);
    if (Math.abs(camera.fov - 62) > 0.05) {
      camera.fov = 62;
      camera.updateProjectionMatrix();
    }
  }

  // ── 메인 루프 ──────────────────────────────────────────────────
  let last = performance.now();
  let ambientT = 0;
  let started = false;
  let frame = 0;
  let fpsAvg = 60;
  let lowFpsTime = 0;
  let quality = 0;

  function loop(now) {
    requestAnimationFrame(loop);
    let dt = (now - last) / 1000;
    last = now;
    if (!(dt > 0)) dt = 0.016;
    if (dt > 0.06) dt = 0.06;
    ambientT += dt;
    frame++;

    pollInput();
    const phase = game.phase;

    if (phase === 'title') {
      game.tick(dt, input);
      traffic.update(dt, ambientT, null);
      updateFlythrough(ambientT);
      world.update(dt, ambientT, camera, null);
      audio.updateEngine(0, 0, false);
    } else {
      if (!started) started = true;
      const s = player.state;
      // 신호등·차량을 먼저 갱신해야 이번 프레임 플레이어 판정과 3D 신호등 색이 같은 시계를 쓴다
      traffic.update(game.paused ? 0 : dt, ambientT, { x: s.x, z: s.z });
      game.tick(dt, input);
      world.update(dt, ambientT, camera, s);
      updateCamera(dt, ambientT);
      const v = player.vehicle;
      audio.updateEngine(clamp(s.speed / v.top, 0, 1.2), input.throttle, !game.paused);
      if (frame % 2 === 0) drawPhoneMinimap();
    }

    renderer.render(scene, camera);

    // 자동 품질 조정 (저프레임 지속 시 해상도 단계 하향)
    fpsAvg = fpsAvg * 0.95 + (1 / Math.max(dt, 0.001)) * 0.05;
    if (fpsAvg < 34) lowFpsTime += dt;
    else lowFpsTime = Math.max(0, lowFpsTime - dt * 0.5);
    if (lowFpsTime > 3.5 && quality < 2) {
      quality++;
      lowFpsTime = 0;
      pixelRatio = quality === 1 ? Math.min(basePR, 1.4) : 1;
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(window.innerWidth, window.innerHeight, false);
    }
  }

  // 첫 프레임 렌더 후 로더 숨김
  game.setPreset(game.state.preset);
  setCamButton();
  resizePhone();
  await new Promise((r) => requestAnimationFrame(r));
  renderer.render(scene, camera);
  $('loader').classList.add('hidden');
  window.__riderRush = { game, player, traffic, world, renderer, scene, camera, audio, input, THREE, nav };
  window.__riderRush.mapData = mapData;
  window.__riderRushReady = true;
  last = performance.now();
  requestAnimationFrame(loop);
}

boot().catch((err) => {
  console.error(err);
  showFatal('게임을 불러오는 중 문제가 발생했습니다: ' + (err && err.message ? err.message : err));
});

export {};

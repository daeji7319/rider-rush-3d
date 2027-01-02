import THREE from './three.js';
import { clamp, damp } from './util.js';
import { createTraffic } from './traffic.js';
import { createPlayer } from './player.js';
import { createGame } from './game.js';
import { createNav, fmtDist } from './nav.js';
import { GameAudio } from './audio.js';
import { PRESET_ORDER } from './config.js';
import { createStreamer, chunkKeyAt, CHUNK } from './stream.js';

const $ = (id) => document.getElementById(id);
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

function showFatal(msg) {
  const f = $('fatal');
  const m = $('fatalMsg');
  if (m) m.textContent = msg;
  if (f) f.classList.remove('hidden');
}

window.__showFatal = showFatal;

function ptsOf(flat) {
  const out = [];
  for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}
function ptsObj(flat) {
  const out = [];
  for (let i = 0; i < flat.length; i += 2) out.push({ x: flat[i], z: flat[i + 1] });
  return out;
}
function bboxOf(pts) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of pts) {
    if (p[0] < x0) x0 = p[0];
    if (p[0] > x1) x1 = p[0];
    if (p[1] < z0) z0 = p[1];
    if (p[1] > z1) z1 = p[1];
  }
  return [x0, x1, z0, z1];
}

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
      antialias: !isCoarse, // 터치 기기(모바일)는 MSAA 부담을 덜기 위해 끔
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
  // 고해상도 기기(폰 DPR 2~3)에서 픽셀 수가 4~9배로 뛰지 않도록 상한을 낮게 잡는다
  const basePR = Math.min(window.devicePixelRatio || 1, isCoarse ? 1.0 : 1.25);
  let pixelRatio = basePR;
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // 그림자 맵은 매 프레임 다시 그리지 않고 3프레임마다(≈20Hz)만 갱신한다
  renderer.shadowMap.autoUpdate = false;

  const scene = new THREE.Scene();
  // WebGL 컨텍스트 유실 시 복구를 허용(브라우저가 자동 복원할 수 있게 preventDefault)
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    try { if (typeof toast === 'function') toast('그래픽을 복구하는 중…', '', 2500); } catch (_) {}
  });
  canvas.addEventListener('webglcontextrestored', () => {
    try { renderer.resetState && renderer.resetState(); } catch (_) {}
  });
  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / Math.max(1, window.innerHeight), 0.3, 6200);
  camera.position.set(3.6, 4.2, 150);

  // ── 전역 지도 개요 + 전역 도로 그래프(진주↔하동 단일 좌표계) ──────────
  setLoader('진주·하동 실제 지도를 불러오는 중…');
  await nextFrame();
  let ov = null, navRaw = null;
  try {
    const [ro, rn] = await Promise.all([fetch('./src/data/world-overview.json'), fetch('./src/data/world-nav.json')]);
    if (!ro.ok) throw new Error('overview HTTP ' + ro.status);
    if (!rn.ok) throw new Error('nav HTTP ' + rn.status);
    ov = await ro.json();
    navRaw = await rn.json();
  } catch (err) {
    showFatal('지도 데이터를 불러오지 못했습니다: ' + (err && err.message ? err.message : err));
    return;
  }
  // 압축 배열 → 객체
  const navNodes = [];
  for (let i = 0; i < navRaw.nodes.length; i += 2) navNodes.push({ x: navRaw.nodes[i], z: navRaw.nodes[i + 1] });
  const navEdges = navRaw.edges.map((a) => ({
    a: a[0], b: a[1], len: a[2], name: a[3], cls: a[4], oneway: a[5], bridge: a[6], w: a[7], pts: ptsOf(a[8]),
  }));
  const navSignals = navRaw.signals.map((a) => ({ n: a[0], ax: [a[1], a[2]], r: a[3], off: a[4], osm: a[5] }));
  const ovWaterPolys = ov.water.map((a) => ({ kind: a[0], name: a[1], poly: ptsOf(a[2]) }));
  const nav = createNav({ nodes: navNodes, edges: navEdges, signals: navSignals, water: ovWaterPolys });
  window.__navInput = { nodes: navNodes.length, edges: navEdges.length, signals: navSignals.length };

  // 문서·출처 표기
  {
    document.title = '라이더 러쉬 — 진주·하동 연속 지도 3D 배달';
    const mc = $('mapCredit');
    if (mc) mc.textContent = '진주·하동 실제 지도 · © OpenStreetMap contributors';
    document.querySelectorAll('.map-credit-inline').forEach((e) => { e.textContent = '진주·하동 실제 지도 · © OpenStreetMap contributors'; });
    const bmt = document.querySelector('#bigmap .modal-title');
    if (bmt) bmt.textContent = '진주·하동 지도';
    const sr = $('startRegion');
    if (sr) sr.textContent = '진주 ↔ 하동 연속 지도';
  }

  // ── 연속 월드 스트리머(코어 환경 월드 + 3km 공간 청크 스트리밍) ─────────
  setLoader('진주 도시를 건설하는 중…');
  await nextFrame();
  const streamer = createStreamer({ scene, renderer, nav, ov });
  const st0 = ov.start;
  camera.position.set(st0.x - Math.sin(st0.heading) * 5, 4.2, st0.z - Math.cos(st0.heading) * 5);

  setLoader('충무공동·혁신도시 주변을 불러오는 중…');
  await nextFrame();
  await streamer.ensureArea(st0.x, st0.z, 11); // 로딩 화면 동안에는 11ms 예산으로 조금 더 빠르게

  setLoader('차량을 배치하는 중…');
  await nextFrame();
  const traffic = createTraffic(scene, streamer, nav);
  const phoneCanvas = $('phoneCanvas');
  const player = createPlayer(scene, streamer, traffic, traffic.mats, phoneCanvas, nav);
  const audio = new GameAudio();
  const game = createGame({ player, traffic, world: streamer, audio, nav });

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
  bindHold('steerL', () => (touch.left = true), () => (touch.left = false));
  bindHold('steerR', () => (touch.right = true), () => (touch.right = false));
  bindHold('btnGas', () => (touch.gas = true), () => (touch.gas = false));
  bindHold('btnBrake', () => (touch.brake = true), () => (touch.brake = false));

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const c = e.code;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(c)) e.preventDefault();
    keys.add(c);
    if (game.state.mapOpen) {
      if (c === 'Escape' || c === 'KeyM') closeBigMap();
      return;
    }
    if (c === 'KeyC') toggleCamera();
    else if (c === 'KeyH') horn();
    else if (c === 'KeyE') game.acceptOffer();
    else if (c === 'KeyM') openBigMap();
    else if (c === 'KeyB') game.toggleMute();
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

  // ══════════════════════════════════════════════════════════════
  //  확대 지도 (진주↔하동 전역 — 하나로 이어진 연속 지도)
  // ══════════════════════════════════════════════════════════════
  const bmModal = $('bigmap');
  const bmStage = $('bigmapStage');
  const bmCanvas = $('bigmapCanvas');
  const bmInfo = $('bmPinInfo');
  const bmSub = $('bigmapSub');
  const bmClear = $('bmClearPin');
  const bmNavPin = $('bmNavPin');
  const bmTeleport = $('bmTeleport');
  // 지도 경계 = 전역 월드 경계(도로·건물 전체를 감싸는 단일 좌표계)
  const BM_RECT = ov.bounds;
  const BM_X0 = BM_RECT[0], BM_X1 = BM_RECT[1], BM_Z0 = BM_RECT[2], BM_Z1 = BM_RECT[3];
  const BM_W = BM_X1 - BM_X0, BM_H = BM_Z1 - BM_Z0;
  const BM_CX = (BM_X0 + BM_X1) / 2, BM_CZ = (BM_Z0 + BM_Z1) / 2;
  let bmOpen = false;
  let bmLastW = 0, bmLastH = 0, bmDpr = 1;
  const bmView = { scale: 0, cx: 0, cz: 0, minS: 0.01, maxS: 0.7, minFit: 0.01 };
  let bmPin = null;
  const bmPointers = new Map();
  let bmDrag = null;
  let bmPinch = null;
  let bmIgnoreTap = false;

  // 개요 도형 준비(평면 배열 → 점 배열 + 바운딩박스)
  const ovWater = ov.water.map((a) => { const poly = ptsOf(a[2]); return { kind: a[0], name: a[1], poly, b: bboxOf(poly) }; });
  const ovWw = ov.waterways.map((a) => { const pts = ptsOf(a[3]); return { kind: a[0], name: a[1], w: a[2], pts, b: bboxOf(pts) }; });
  const ovGreen = ov.green.map((a) => { const poly = ptsOf(a[1]); return { kind: a[0], poly, b: bboxOf(poly) }; });
  const bmPlaces = ov.places.map((a) => ({ name: a[0], x: a[1], z: a[2], prio: a[3], kind: a[4] }));
  const bmLabels = ov.labels.map((a) => ({ name: a[0], x: a[1], z: a[2], prio: a[3], kind: a[4] }));
  const bmLandmarks = ov.landmarks.map((a) => ({ name: a[0], x: a[1], z: a[2], prio: a[3], hot: !!a[4] }));

  // 빠른 지역 점프(지도 이동용 — 페이지 전환 없음)
  const JUMP_DEFS = [
    { g: '진주', items: [
      { n: '혁신도시', x: st0.x, z: st0.z },
      { n: '원도심', place: '진주시' },
      { n: '가좌', label: '경상국립대학교 가좌캠퍼스' },
      { n: '정촌', place: '정촌면' },
      { n: '금산', place: '금산면' },
      { n: '명석', place: '명석면' },
      { n: '문산', place: '문산읍' },
    ] },
    { g: '하동', items: [
      { n: '곤명', place: '곤명면' },
      { n: '북천', place: '북천면' },
      { n: '횡천', place: '횡천면' },
      { n: '진교', place: '진교면' },
      { n: '하동읍', x: -36244, z: 12415 }, // 하동읍내 중심(상가 밀집지)
      { n: '악양', place: '악양면' },
      { n: '화개', place: '화개면' },
    ] },
  ];
  const jumpPoints = [];
  for (const grp of JUMP_DEFS) {
    grp.resolved = [];
    for (const it of grp.items) {
      let x = it.x, z = it.z;
      if (it.place) {
        const p = bmPlaces.find((q) => q.name === it.place);
        if (p) { x = p.x; z = p.z; }
      } else if (it.label) {
        const l = bmLabels.find((q) => q.name === it.label) || bmPlaces.find((q) => q.name.includes(it.label.slice(0, 2)));
        if (l) { x = l.x; z = l.z; }
      }
      if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
      grp.resolved.push({ n: it.n, x, z });
      jumpPoints.push({ n: it.n, x, z });
    }
  }

  // 오프스크린 광역 베이스 지도(멀리서 볼 때 빠른 블릿용) — 4096px 폭
  const bmBase = document.createElement('canvas');
  let bmBaseReady = false;
  let bmBaseS = 0;
  function roadColor(cls) {
    if (cls === 'motorway' || cls === 'motorway_link') return '#d7953a';
    if (cls === 'trunk' || cls === 'trunk_link') return '#e0b055';
    if (cls === 'primary' || cls === 'primary_link') return '#a9c8f5';
    if (cls === 'secondary' || cls === 'secondary_link') return '#6d88bb';
    if (cls === 'tertiary' || cls === 'tertiary_link') return '#5d79ab';
    return '#4a6090';
  }
  function roadRank(cls) {
    if (cls === 'motorway' || cls === 'motorway_link') return 5;
    if (cls === 'trunk' || cls === 'trunk_link') return 4;
    if (cls === 'primary' || cls === 'primary_link') return 3;
    if (cls === 'secondary' || cls === 'secondary_link') return 2;
    if (cls === 'tertiary' || cls === 'tertiary_link') return 1;
    return 0;
  }
  const vectorThreshold = () => bmBaseS * 1.18;

  function buildBigMapBase() {
    if (bmBaseReady) return;
    const W = 4096;
    const H = Math.max(2, Math.round(W * (BM_H / BM_W)));
    bmBase.width = W;
    bmBase.height = H;
    const s = W / BM_W;
    bmBaseS = s;
    const g = bmBase.getContext('2d', { willReadFrequently: true });
    const X = (x) => (x - BM_X0) * s;
    const Z = (z) => (z - BM_Z0) * s;
    g.fillStyle = '#08101f';
    g.fillRect(0, 0, W, H);
    // 녹지
    for (const gr of ovGreen) {
      const p = gr.poly;
      g.fillStyle = '#102b22';
      g.beginPath();
      g.moveTo(X(p[0][0]), Z(p[0][1]));
      for (let i = 1; i < p.length; i++) g.lineTo(X(p[i][0]), Z(p[i][1]));
      g.closePath();
      g.fill();
    }
    // 물
    for (const w of ovWater) {
      const p = w.poly;
      g.fillStyle = '#103765';
      g.beginPath();
      g.moveTo(X(p[0][0]), Z(p[0][1]));
      for (let i = 1; i < p.length; i++) g.lineTo(X(p[i][0]), Z(p[i][1]));
      g.closePath();
      g.fill();
    }
    g.lineJoin = 'round';
    g.lineCap = 'round';
    for (const wl of ovWw) {
      const p = wl.pts;
      g.strokeStyle = '#0e2f56';
      g.lineWidth = Math.max(0.5, (wl.kind === 'river' ? 14 : 5) * s);
      g.beginPath();
      g.moveTo(X(p[0][0]), Z(p[0][1]));
      for (let i = 1; i < p.length; i++) g.lineTo(X(p[i][0]), Z(p[i][1]));
      g.stroke();
    }
    // 도로: 케이스 → 등급별 노면
    const edges = nav.edges;
    g.strokeStyle = '#040912';
    for (const e of edges) {
      const pts = e.pts;
      g.lineWidth = Math.max(1.1, (e.w + 5) * s);
      g.beginPath();
      g.moveTo(X(pts[0][0]), Z(pts[0][1]));
      for (let i = 1; i < pts.length; i++) g.lineTo(X(pts[i][0]), Z(pts[i][1]));
      g.stroke();
    }
    for (let rank = 0; rank <= 5; rank++) {
      for (const e of edges) {
        if (roadRank(e.cls) !== rank) continue;
        const pts = e.pts;
        g.strokeStyle = roadColor(e.cls);
        const boost = rank >= 4 ? 1.9 : rank === 3 ? 1.55 : rank === 2 ? 1.15 : 0.95;
        g.lineWidth = Math.max(rank >= 3 ? 0.95 : 0.6, e.w * s * boost);
        g.beginPath();
        g.moveTo(X(pts[0][0]), Z(pts[0][1]));
        for (let i = 1; i < pts.length; i++) g.lineTo(X(pts[i][0]), Z(pts[i][1]));
        g.stroke();
      }
    }
    bmBaseReady = true;
  }

  function bmRoundRect(g, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + rr, y);
    g.lineTo(x + w - rr, y);
    g.quadraticCurveTo(x + w, y, x + w, y + rr);
    g.lineTo(x + w, y + h - rr);
    g.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    g.lineTo(x + rr, y + h);
    g.quadraticCurveTo(x, y + h, x, y + h - rr);
    g.lineTo(x, y + rr);
    g.quadraticCurveTo(x, y, x + rr, y);
    g.closePath();
  }

  function bmResize() {
    const r = bmStage.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    bmLastW = r.width;
    bmLastH = r.height;
    bmDpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(r.width * bmDpr), h = Math.round(r.height * bmDpr);
    if (bmCanvas.width !== w || bmCanvas.height !== h) {
      bmCanvas.width = w;
      bmCanvas.height = h;
    }
    bmView.minS = Math.min(r.width / BM_W, r.height / BM_H) * 0.94;
    bmView.minFit = bmView.minS;
    bmView.maxS = Math.max(0.72, bmView.minS * 44);
    if (!(bmView.scale > 0)) {
      bmView.scale = bmView.minS;
      bmView.cx = BM_CX;
      bmView.cz = BM_CZ;
    }
    bmView.scale = clamp(bmView.scale, bmView.minS, bmView.maxS);
  }
  function bmFit() {
    bmBuildBaseLazy();
    const r = bmStage.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    bmView.minS = Math.min(r.width / BM_W, r.height / BM_H) * 0.94;
    bmView.scale = bmView.minS;
    bmView.cx = BM_CX;
    bmView.cz = BM_CZ;
  }
  function bmBuildBaseLazy() {
    if (!bmBaseReady) buildBigMapBase();
  }
  const bmSX = (x) => bmLastW / 2 + (x - bmView.cx) * bmView.scale;
  const bmSY = (z) => bmLastH / 2 + (z - bmView.cz) * bmView.scale;
  function bmWorldAt(sx, sy) {
    return { x: (sx - bmLastW / 2) / bmView.scale + bmView.cx, z: (sy - bmLastH / 2) / bmView.scale + bmView.cz };
  }
  function bmZoomAt(sx, sy, factor) {
    const old = bmView.scale;
    const ns = clamp(old * factor, bmView.minS, bmView.maxS);
    if (ns === old) return;
    const wx = (sx - bmLastW / 2) / old + bmView.cx;
    const wz = (sy - bmLastH / 2) / old + bmView.cz;
    bmView.scale = ns;
    bmView.cx = clamp(wx - (sx - bmLastW / 2) / ns, BM_X0, BM_X1);
    bmView.cz = clamp(wz - (sy - bmLastH / 2) / ns, BM_Z0, BM_Z1);
  }

  function bmDrawPolyline(g, poly, casing, width, color, dash) {
    if (!poly || poly.length < 2) return;
    g.save();
    g.lineJoin = 'round';
    g.lineCap = 'round';
    if (dash) g.setLineDash(dash);
    const trace = () => {
      g.beginPath();
      g.moveTo(bmSX(poly[0].x), bmSY(poly[0].z));
      for (let i = 1; i < poly.length; i++) g.lineTo(bmSX(poly[i].x), bmSY(poly[i].z));
    };
    if (casing) {
      g.strokeStyle = casing;
      g.lineWidth = width + 3.4;
      trace();
      g.stroke();
    }
    g.strokeStyle = color;
    g.lineWidth = width;
    trace();
    g.stroke();
    g.restore();
  }

  function bmDrawVector(g) {
    // 현재 뷰에 들어오는 물·녹지·도로만 벡터로 그린다(청크 버킷으로 컬링)
    const sc = bmView.scale;
    const vx0 = bmView.cx - bmLastW / 2 / sc, vx1 = bmView.cx + bmLastW / 2 / sc;
    const vz0 = bmView.cz - bmLastH / 2 / sc, vz1 = bmView.cz + bmLastH / 2 / sc;
    const inView = (b) => !(b[1] < vx0 || b[0] > vx1 || b[3] < vz0 || b[2] > vz1);
    const X = bmSX, Y = bmSY;
    for (const gr of ovGreen) {
      if (!inView(gr.b)) continue;
      const p = gr.poly;
      g.fillStyle = '#102b22';
      g.beginPath();
      g.moveTo(X(p[0][0]), Y(p[0][1]));
      for (let i = 1; i < p.length; i++) g.lineTo(X(p[i][0]), Y(p[i][1]));
      g.closePath();
      g.fill();
    }
    for (const w of ovWater) {
      if (!inView(w.b)) continue;
      const p = w.poly;
      g.fillStyle = '#103765';
      g.beginPath();
      g.moveTo(X(p[0][0]), Y(p[0][1]));
      for (let i = 1; i < p.length; i++) g.lineTo(X(p[i][0]), Y(p[i][1]));
      g.closePath();
      g.fill();
    }
    g.lineJoin = 'round';
    g.lineCap = 'round';
    for (const wl of ovWw) {
      if (!inView(wl.b)) continue;
      const p = wl.pts;
      g.strokeStyle = '#14406f';
      g.lineWidth = Math.max(1.2, (wl.kind === 'river' ? 16 : 6) * sc);
      g.beginPath();
      g.moveTo(X(p[0][0]), Y(p[0][1]));
      for (let i = 1; i < p.length; i++) g.lineTo(X(p[i][0]), Y(p[i][1]));
      g.stroke();
    }
    // 이 뷰에 걸치는 청크 버킷의 도로
    const gx0 = Math.floor(vx0 / CHUNK), gx1 = Math.floor(vx1 / CHUNK);
    const gz0 = Math.floor(vz0 / CHUNK), gz1 = Math.floor(vz1 / CHUNK);
    const list = [];
    const byCh = nav.edgesByChunk;
    if (byCh) {
      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gz = gz0; gz <= gz1; gz++) {
          const arr = byCh.get(gx + '_' + gz);
          if (!arr) continue;
          for (const gi of arr) {
            const e = nav.edges[gi];
            if (e.maxX < vx0 - 20 || e.minX > vx1 + 20 || e.maxZ < vz0 - 20 || e.minZ > vz1 + 20) continue;
            list.push(e);
          }
        }
      }
    }
    // 케이스
    g.strokeStyle = '#050b15';
    for (const e of list) {
      const pts = e.pts;
      g.lineWidth = Math.max(2.0, (e.w + 3.5) * sc);
      g.beginPath();
      g.moveTo(X(pts[0][0]), Y(pts[0][1]));
      for (let i = 1; i < pts.length; i++) g.lineTo(X(pts[i][0]), Y(pts[i][1]));
      g.stroke();
    }
    // 노면 (중요 간선이 위로 오게)
    for (let rank = 0; rank <= 5; rank++) {
      for (const e of list) {
        if (roadRank(e.cls) !== rank) continue;
        const pts = e.pts;
        g.strokeStyle = roadColor(e.cls);
        g.lineWidth = Math.max(rank >= 3 ? 1.5 : 1.1, e.w * sc * (rank >= 3 ? 0.9 : 0.8));
        g.beginPath();
        g.moveTo(X(pts[0][0]), Y(pts[0][1]));
        for (let i = 1; i < pts.length; i++) g.lineTo(X(pts[i][0]), Y(pts[i][1]));
        g.stroke();
      }
    }
  }

  function drawBigMap() {
    if (!bmOpen || bmLastW < 10 || bmLastH < 10) return;
    bmBuildBaseLazy();
    const g = bmCanvas.getContext('2d', { willReadFrequently: true });
    if (!g) return;
    g.setTransform(bmDpr, 0, 0, bmDpr, 0, 0);
    g.clearRect(0, 0, bmLastW, bmLastH);
    g.fillStyle = '#08101f';
    g.fillRect(0, 0, bmLastW, bmLastH);
    const sc = bmView.scale;
    if (sc < vectorThreshold()) {
      // 광역: 미리 그린 고해상 베이스 지도 블릿 (한 장으로 이어진 지도)
      const x0 = bmSX(BM_X0), y0 = bmSY(BM_Z0);
      g.imageSmoothingEnabled = true;
      g.drawImage(bmBase, 0, 0, bmBase.width, bmBase.height, x0, y0, BM_W * sc, BM_H * sc);
      // 축소 상태에서도 간선도로(국도 2·19호선, 남해고속도로 등)가 또렷이 이어져 보이도록 굵은 실선 오버레이
      if (sc < 0.06) {
        const vx0 = bmView.cx - bmLastW / 2 / sc - 200, vx1 = bmView.cx + bmLastW / 2 / sc + 200;
        const vz0 = bmView.cz - bmLastH / 2 / sc - 200, vz1 = bmView.cz + bmLastH / 2 / sc + 200;
        g.lineJoin = 'round';
        g.lineCap = 'round';
        const ovW = [0.62, 0.75, 1.0, 1.75, 1.9, 2.1];
        for (let rank = 1; rank <= 5; rank++) {
          g.globalAlpha = rank <= 1 ? 0.78 : 1;
          for (const e of nav.edges) {
            if (roadRank(e.cls) !== rank) continue;
            if (e.maxX < vx0 || e.minX > vx1 || e.maxZ < vz0 || e.minZ > vz1) continue;
            const pts = e.pts;
            g.strokeStyle = roadColor(e.cls);
            g.lineWidth = Math.max(ovW[rank], e.w * sc * 1.25);
            g.beginPath();
            g.moveTo(bmSX(pts[0][0]), bmSY(pts[0][1]));
            for (let i = 1; i < pts.length; i++) g.lineTo(bmSX(pts[i][0]), bmSY(pts[i][1]));
            g.stroke();
          }
        }
        g.globalAlpha = 1;
      }
    } else {
      bmDrawVector(g);
    }

    const ms = game.getMapState();
    // 핀 경로(배달 경로 없을 때) · 픽업/배달 경로
    if (!ms.orderRoute && ms.pinRoute) bmDrawPolyline(g, ms.pinRoute, '#2a1d05', Math.max(2.6, 4.0), '#ffd166', null);
    if (ms.orderRoute) bmDrawPolyline(g, ms.orderRoute, '#072430', 4.0, '#38e1ff', null);

    const occupied = [];
    const overlaps = (r) => occupied.some((o) => !(r.x + r.w < o.x - 4 || r.x > o.x + o.w + 4 || r.y + r.h < o.y - 4 || r.y > o.y + o.h + 4));
    const inBounds = (r) => r.x >= 3 && r.y >= 3 && r.x + r.w <= bmLastW - 3 && r.y + r.h <= bmLastH - 3;

    // ── 라벨: 확대 정도에 따라 지명 → 랜드마크 → 세부 POI ──
    const cand = [];
    for (const p of bmPlaces) {
      if (p.prio === 1) cand.push({ name: p.name, x: p.x, z: p.z, prio: 1, cls: 'place-city' });
      else cand.push({ name: p.name, x: p.x, z: p.z, prio: 4, cls: 'place-town' });
    }
    for (const lm of bmLandmarks) {
      if (lm.prio === 1 && sc >= 0.035) cand.push({ name: lm.name, x: lm.x, z: lm.z, prio: 2, cls: lm.hot ? 'lm-hot' : 'lm' });
      else if (lm.prio === 2 && sc >= 0.07) cand.push({ name: lm.name, x: lm.x, z: lm.z, prio: 6, cls: 'lm' });
      else if (lm.prio === 3 && sc >= 0.12) cand.push({ name: lm.name, x: lm.x, z: lm.z, prio: 8, cls: 'lm' });
    }
    if (sc >= 0.085) {
      const named = cand.map((c) => ({ name: c.name, x: c.x, z: c.z }));
      for (const l of bmLabels) {
        if (named.some((c) => c.name === l.name && Math.hypot(c.x - l.x, c.z - l.z) < 220)) continue;
        cand.push({ name: l.name, x: l.x, z: l.z, prio: 10 + (l.prio || 2), cls: l.kind === 'water' ? 'water' : 'poi' });
      }
    }
    cand.sort((a, b) => a.prio - b.prio);
    g.textBaseline = 'middle';
    const dotPts = [];
    for (const c of cand) {
      const sx = bmSX(c.x), sy = bmSY(c.z);
      if (sx < -80 || sx > bmLastW + 80 || sy < -60 || sy > bmLastH + 60) continue;
      const big = c.cls === 'place-city' || c.cls === 'lm-hot';
      const size = c.cls === 'place-city' ? 13 : c.cls === 'place-town' ? 11.5 : 11.5;
      g.font = `800 ${size}px 'Pretendard Variable', Pretendard, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif`;
      const tw = g.measureText(c.name).width;
      const w = Math.ceil(tw) + 15, h = big ? 23 : 21;
      const cands = [
        { x: sx - w / 2, y: sy - h - 8 },
        { x: sx - w / 2, y: sy + 8 },
        { x: sx + 9, y: sy - h / 2 },
        { x: sx - w - 9, y: sy - h / 2 },
        { x: sx - w / 2, y: sy - h - 30 },
        { x: sx - w / 2, y: sy + 30 },
      ];
      let pick = null;
      for (const cc of cands) {
        const rr = { x: cc.x, y: cc.y, w, h };
        if (inBounds(rr) && !overlaps(rr)) { pick = rr; break; }
      }
      if (!pick) {
        if (c.prio <= 2) {
          const cc = cands.find((q) => inBounds({ x: q.x, y: q.y, w, h }));
          pick = cc ? { x: cc.x, y: cc.y, w, h } : null;
        }
        if (!pick) continue;
      }
      occupied.push(pick);
      if (c.cls !== 'place-city' && c.cls !== 'lm-hot') dotPts.push({ x: sx, y: sy });
      bmRoundRect(g, pick.x, pick.y, pick.w, pick.h, 7);
      g.fillStyle = c.cls === 'lm-hot' ? 'rgba(54, 38, 8, 0.93)' : c.cls === 'place-city' ? 'rgba(12, 26, 48, 0.94)' : 'rgba(7, 13, 26, 0.88)';
      g.fill();
      g.lineWidth = 1.2;
      g.strokeStyle = c.cls === 'lm-hot' ? 'rgba(255, 209, 102, 0.78)' : c.cls === 'place-city' ? 'rgba(140, 190, 255, 0.7)' : c.cls === 'place-town' ? 'rgba(150, 210, 190, 0.5)' : 'rgba(160, 190, 230, 0.36)';
      g.stroke();
      g.fillStyle = c.cls === 'lm-hot' ? '#ffe2a0' : c.cls === 'place-city' ? '#cfe6ff' : c.cls === 'place-town' ? '#d6f3e6' : c.cls === 'water' ? '#9fd0ff' : '#f0f6ff';
      g.fillText(c.name, pick.x + 8, pick.y + pick.h / 2 + 0.5);
    }
    // 라벨에 붙지 않은 지명·랜드마크 점
    g.fillStyle = '#dce9fb';
    for (const d of dotPts) {
      g.beginPath();
      g.arc(d.x, d.y, 2.6, 0, 6.283);
      g.fill();
    }

    // 픽업·배달 마커 (둘 다 표시)
    const drawStop = (p, color, kind, isTarget) => {
      const sx = bmSX(p.x), sy = bmSY(p.z);
      const r = isTarget ? 10 : 8;
      g.beginPath();
      g.arc(sx, sy, r + (isTarget ? 4 : 2), 0, 6.283);
      g.fillStyle = kind === 'pickup' ? 'rgba(255,176,32,0.16)' : 'rgba(46,230,138,0.16)';
      g.fill();
      g.beginPath();
      g.arc(sx, sy, r, 0, 6.283);
      g.fillStyle = color;
      g.fill();
      g.lineWidth = 2.2;
      g.strokeStyle = '#08101f';
      g.stroke();
      g.fillStyle = '#08101f';
      if (kind === 'pickup') g.fillRect(sx - 3.4, sy - 3.4, 6.8, 6.8);
      else {
        g.beginPath();
        g.moveTo(sx, sy - 4.5);
        g.lineTo(sx + 4.2, sy + 3.4);
        g.lineTo(sx - 4.2, sy + 3.4);
        g.closePath();
        g.fill();
      }
    };
    if (ms.shop) drawStop(ms.shop, '#ffb020', 'pickup', ms.targetKind === 'pickup');
    if (ms.drop) drawStop(ms.drop, '#2ee68a', 'drop', ms.targetKind === 'drop');
    if (ms.shop) {
      for (const [p, txt, col] of [[ms.shop, '픽업 · ' + ms.shop.name, '#ffcf70'], [ms.drop, '배달 · ' + (ms.drop ? ms.drop.name : ''), '#8df0c0']]) {
        if (!p) continue;
        g.font = "800 11px 'Pretendard Variable', Pretendard, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif";
        const text = txt.length > 22 ? txt.slice(0, 21) + '…' : txt;
        const w = Math.ceil(g.measureText(text).width) + 14, h = 20;
        const sx = bmSX(p.x), sy = bmSY(p.z);
        const rr = { x: clamp(sx - w / 2, 4, bmLastW - w - 4), y: sy + 14, w, h };
        if (!overlaps(rr) && inBounds(rr)) {
          occupied.push(rr);
          bmRoundRect(g, rr.x, rr.y, rr.w, rr.h, 6);
          g.fillStyle = 'rgba(7, 13, 26, 0.9)';
          g.fill();
          g.strokeStyle = col;
          g.lineWidth = 1;
          g.stroke();
          g.fillStyle = col;
          g.fillText(text, rr.x + 7, rr.y + rr.h / 2 + 0.5);
        }
      }
    }

    // 핀 마커
    if (bmPin) {
      const sx = bmSX(bmPin.x), sy = bmSY(bmPin.z);
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.55)';
      g.shadowBlur = 6;
      g.shadowOffsetY = 2;
      bmRoundRect(g, sx - 1.8, sy - 30, 3.6, 18, 1.8);
      g.fillStyle = '#ff6675';
      g.fill();
      g.beginPath();
      g.arc(sx, sy - 31, 8.5, 0, 6.283);
      g.fillStyle = '#ff6675';
      g.fill();
      g.lineWidth = 2.2;
      g.strokeStyle = '#ffffff';
      g.stroke();
      g.beginPath();
      g.arc(sx, sy - 31, 3.0, 0, 6.283);
      g.fillStyle = '#fff';
      g.fill();
      g.restore();
    }

    // 현재 내 위치 (화살표 방향 = 진행 방향)
    {
      const sx = bmSX(ms.px), sy = bmSY(ms.pz);
      g.save();
      g.translate(sx, sy);
      g.beginPath();
      g.arc(0, 0, 12, 0, 6.283);
      g.fillStyle = 'rgba(56, 225, 255, 0.18)';
      g.fill();
      g.strokeStyle = 'rgba(56, 225, 255, 0.6)';
      g.lineWidth = 1.6;
      g.stroke();
      g.rotate(Math.PI - (ms.heading || 0));
      g.beginPath();
      g.moveTo(0, -8.5);
      g.lineTo(6, 6.5);
      g.lineTo(0, 3.4);
      g.lineTo(-6, 6.5);
      g.closePath();
      g.fillStyle = '#ffffff';
      g.fill();
      g.lineWidth = 1.8;
      g.strokeStyle = '#0b1020';
      g.stroke();
      g.restore();
    }

    // 축척 바 + 출처
    {
      const targets = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
      let pick = targets[0];
      for (const t of targets) {
        const px = t * sc;
        if (px <= 130) pick = t;
        if (px >= 55 && px <= 130) { pick = t; break; }
      }
      const bw = pick * sc;
      const bx = bmLastW - bw - 14, by = bmLastH - 27;
      g.strokeStyle = 'rgba(235, 243, 255, 0.85)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(bx, by - 4);
      g.lineTo(bx, by + 1);
      g.lineTo(bx + bw, by + 1);
      g.lineTo(bx + bw, by - 4);
      g.stroke();
      g.font = "800 10px 'Pretendard Variable', Pretendard, 'Apple SD Gothic Neo', sans-serif";
      g.textAlign = 'right';
      g.fillStyle = 'rgba(235, 243, 255, 0.88)';
      g.fillText(pick >= 1000 ? pick / 1000 + 'km' : pick + 'm', bmLastW - 12, by - 10);
      g.font = "600 9px 'Pretendard Variable', Pretendard, 'Apple SD Gothic Neo', sans-serif";
      g.fillStyle = 'rgba(170, 190, 218, 0.72)';
      g.fillText('© OpenStreetMap contributors', bmLastW - 10, bmLastH - 8);
      g.textAlign = 'left';
    }
  }

  function bmUpdateUI() {
    if (!bmOpen) return;
    const ms = game.getMapState();
    const activeOrder = !!ms.shop;
    const hasPin = !!bmPin;
    if (!hasPin) {
      bmInfo.textContent = activeOrder
        ? '지도를 눌러 위치를 찍을 수 있습니다 · 배달 중에는 현재 배달 목적지가 우선입니다'
        : '아직 핀이 없습니다 — 지도를 눌러 원하는 위치에 핀을 꽂으세요';
    } else {
      const d = Math.hypot(bmPin.x - ms.px, bmPin.z - ms.pz);
      const rd = Number.isFinite(bmPin.roadDist) ? ` · 도로까지 ${Math.round(bmPin.roadDist)}m` : '';
      bmInfo.innerHTML = `<b>${escHtml(bmPin.road || '도로')}</b> 인근${rd} · 좌표 (${Math.round(bmPin.x)}, ${Math.round(bmPin.z)}) · 내 위치에서 ${fmtDist(d)}`;
    }
    if (bmSub) {
      const km = (b) => Math.round((b[1] - b[0] + b[3] - b[2]) / 1000);
      bmSub.textContent = activeOrder
        ? (ms.dispatchEnabled ? '배달 중 · 배차 받기 ON · 지도를 눌러 위치를 찍을 수 있습니다' : '배달 중 · 배차 안받기 OFF · 지도를 눌러 위치를 찍을 수 있습니다')
        : (ms.dispatchEnabled ? '진주~하동 연속 지도 · 배차 받기 ON · 눌러서 핀 · 드래그 이동 · 휠/핀치 확대' : '진주~하동 연속 지도 · 배차 안받기 OFF · 눌러서 핀 · 드래그 이동 · 휠/핀치 확대');
    }
    bmClear.disabled = !hasPin && !game.state.pin;
    bmNavPin.disabled = !hasPin || activeOrder;
    bmNavPin.textContent = activeOrder ? '배달 중 (목적지 고정)' : '내비 목적지로 설정';
    bmTeleport.disabled = !hasPin || ms.phase !== 'wait' || activeOrder;
    bmTeleport.title = ms.phase === 'wait' && !activeOrder ? '핀 위치로 바로 이동합니다' : '자유 주행(배차 대기) 중에만 이동할 수 있습니다';
  }

  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function bmPlacePinAt(sx, sy) {
    const w = bmWorldAt(sx, sy);
    if (w.x < BM_X0 || w.x > BM_X1 || w.z < BM_Z0 || w.z > BM_Z1) return;
    const snap = nav.nearestOnGraph(w.x, w.z);
    if (!snap) return;
    const edge = nav.edges[snap.e];
    bmPin = {
      x: snap.x, z: snap.z, rawX: w.x, rawZ: w.z,
      e: snap.e, da: snap.da, road: (edge && edge.name) || '도로', roadDist: snap.dist,
    };
    bmUpdateUI();
    drawBigMap();
  }

  function bmPointerLocal(e) {
    const r = bmCanvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  bmCanvas.addEventListener('pointerdown', (e) => {
    if (!bmOpen) return;
    e.preventDefault();
    try { bmCanvas.setPointerCapture(e.pointerId); } catch (_) {}
    const p = bmPointerLocal(e);
    bmPointers.set(e.pointerId, p);
    if (bmPointers.size === 1) {
      bmDrag = { id: e.pointerId, sx: p.x, sy: p.y, cx: bmView.cx, cz: bmView.cz, moved: false, t0: performance.now() };
      bmPinch = null;
      bmIgnoreTap = false;
    } else if (bmPointers.size === 2) {
      const pts = [...bmPointers.values()];
      bmPinch = { d: Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)), scale: bmView.scale };
      if (bmDrag) bmDrag.moved = true;
      bmIgnoreTap = true;
    }
  });
  bmCanvas.addEventListener('pointermove', (e) => {
    if (!bmOpen || !bmPointers.has(e.pointerId)) return;
    e.preventDefault();
    const p = bmPointerLocal(e);
    bmPointers.set(e.pointerId, p);
    if (bmPointers.size === 2 && bmPinch) {
      const pts = [...bmPointers.values()];
      const d = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
      const mx = (pts[0].x + pts[1].x) / 2, my = (pts[0].y + pts[1].y) / 2;
      const old = bmView.scale;
      const ns = clamp(bmPinch.scale * (d / bmPinch.d), bmView.minS, bmView.maxS);
      const wx = (mx - bmLastW / 2) / old + bmView.cx;
      const wz = (my - bmLastH / 2) / old + bmView.cz;
      bmView.scale = ns;
      bmView.cx = clamp(wx - (mx - bmLastW / 2) / ns, BM_X0, BM_X1);
      bmView.cz = clamp(wz - (my - bmLastH / 2) / ns, BM_Z0, BM_Z1);
      bmIgnoreTap = true;
      drawBigMap();
    } else if (bmPointers.size === 1 && bmDrag && bmDrag.id === e.pointerId) {
      const dx = p.x - bmDrag.sx, dy = p.y - bmDrag.sy;
      if (Math.hypot(dx, dy) > 6) bmDrag.moved = true;
      if (bmDrag.moved) {
        bmView.cx = clamp(bmDrag.cx - dx / bmView.scale, BM_X0, BM_X1);
        bmView.cz = clamp(bmDrag.cz - dy / bmView.scale, BM_Z0, BM_Z1);
        drawBigMap();
      }
    }
  });
  const bmEndPointer = (e) => {
    if (!bmPointers.has(e.pointerId)) return;
    const p = bmPointers.get(e.pointerId);
    bmPointers.delete(e.pointerId);
    if (bmDrag && bmDrag.id === e.pointerId) {
      const isTap = !bmDrag.moved && !bmIgnoreTap && bmPointers.size === 0 && performance.now() - bmDrag.t0 < 650;
      bmDrag = null;
      if (isTap && bmOpen) bmPlacePinAt(p.x, p.y);
    }
    if (bmPointers.size === 0) {
      bmPinch = null;
      bmDrag = null;
      bmIgnoreTap = false;
    } else if (bmPointers.size === 1 && bmPinch) {
      bmPinch = null;
      bmIgnoreTap = true;
    }
  };
  bmCanvas.addEventListener('pointerup', bmEndPointer);
  bmCanvas.addEventListener('pointercancel', bmEndPointer);
  bmCanvas.addEventListener('contextlost', (e) => e.preventDefault());
  bmCanvas.addEventListener('contextrestored', () => {
    bmBaseReady = false;
    if (bmOpen) { buildBigMapBase(); drawBigMap(); }
  });
  bmCanvas.addEventListener('wheel', (e) => {
    if (!bmOpen) return;
    e.preventDefault();
    const p = bmPointerLocal(e);
    bmZoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015));
    drawBigMap();
  }, { passive: false });
  bmCanvas.addEventListener('dblclick', (e) => {
    if (!bmOpen) return;
    const p = bmPointerLocal(e);
    bmZoomAt(p.x, p.y, 1.7);
    drawBigMap();
  });

  function buildRegionBar() {
    const wrap = $('bmRegionChips');
    if (!wrap) return;
    wrap.innerHTML = '';
    for (const grp of JUMP_DEFS) {
      if (!grp.resolved.length) continue;
      const g = document.createElement('div');
      g.className = 'bm-rgroup';
      const t = document.createElement('span');
      t.className = 'bm-rgroup-name';
      t.textContent = grp.g;
      g.appendChild(t);
      for (const it of grp.resolved) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'bm-rchip';
        b.dataset.jump = it.n;
        b.textContent = it.n;
        b.title = it.n + ' 지역으로 지도 이동';
        b.addEventListener('click', () => jumpMapTo(it.x, it.z, it.n));
        g.appendChild(b);
      }
      wrap.appendChild(g);
    }
    updateJumpCurrent();
  }
  function updateJumpCurrent() {
    if (!bmOpen) return;
    const s = player.state;
    let best = null, bd = 3200;
    for (const jp of jumpPoints) {
      const d = Math.hypot(jp.x - s.x, jp.z - s.z);
      if (d < bd) { bd = d; best = jp.n; }
    }
    document.querySelectorAll('.bm-rchip').forEach((b) => b.classList.toggle('current', b.dataset.jump === best));
  }
  function jumpMapTo(x, z, name) {
    bmView.cx = clamp(x, BM_X0, BM_X1);
    bmView.cz = clamp(z, BM_Z0, BM_Z1);
    bmView.scale = clamp(Math.max(bmView.scale, bmView.minS * 13), bmView.minS, bmView.maxS);
    document.querySelectorAll('.bm-rchip').forEach((b) => b.classList.toggle('current', b.dataset.jump === name));
    drawBigMap();
  }

  function openBigMap() {
    if (game.state.mapOpen || bmOpen) return;
    if (!game.setMapOpen(true)) return;
    bmOpen = true;
    bmModal.classList.remove('hidden');
    bmResize();
    bmFit();
    const ms = game.getMapState();
    bmPin = ms.pin ? { ...ms.pin } : null;
    bmUpdateUI();
    updateJumpCurrent();
    requestAnimationFrame(() => { if (bmOpen) { bmResize(); bmFit(); drawBigMap(); } });
  }
  function closeBigMap() {
    if (!bmOpen) return;
    bmOpen = false;
    bmPointers.clear();
    bmDrag = null;
    bmPinch = null;
    game.setMapOpen(false);
    bmModal.classList.add('hidden');
  }

  $('btnMap').addEventListener('click', (e) => { e.preventDefault(); openBigMap(); });
  $('phoneExpand').addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openBigMap(); });
  $('phone').addEventListener('click', (e) => { e.preventDefault(); if (game.phase !== 'title') openBigMap(); });
  $('btnBigmapClose').addEventListener('click', (e) => { e.preventDefault(); closeBigMap(); });
  $('bmZoomIn').addEventListener('click', () => { bmZoomAt(bmLastW / 2, bmLastH / 2, 1.5); drawBigMap(); });
  $('bmZoomOut').addEventListener('click', () => { bmZoomAt(bmLastW / 2, bmLastH / 2, 1 / 1.5); drawBigMap(); });
  $('bmFit').addEventListener('click', () => { bmFit(); drawBigMap(); });
  $('bmLocate').addEventListener('click', () => {
    const ms = game.getMapState();
    bmView.scale = clamp(Math.max(bmView.scale, bmView.minS * 14), bmView.minS, bmView.maxS);
    bmView.cx = clamp(ms.px, BM_X0, BM_X1);
    bmView.cz = clamp(ms.pz, BM_Z0, BM_Z1);
    drawBigMap();
  });
  buildRegionBar();
  bmClear.addEventListener('click', () => {
    bmPin = null;
    if (game.state.pin) game.clearNavigationPin();
    bmUpdateUI();
    drawBigMap();
  });
  bmNavPin.addEventListener('click', () => {
    if (!bmPin) return;
    if (game.setNavigationPin(bmPin)) closeBigMap();
  });
  // 여기로 이동: 대상 청크가 로드된 뒤 안전하게 도로 위에 스냅 배치
  bmTeleport.addEventListener('click', async () => {
    if (!bmPin) return;
    if (game.phase !== 'wait' || game.state.order) return;
    if (!game.setNavigationPin(bmPin, true)) return;
    const pin = { ...bmPin };
    bmTeleport.disabled = true;
    const oldTxt = bmTeleport.textContent;
    bmTeleport.textContent = '이동 준비 중…';
    setLoader('이동할 지역을 불러오는 중…');
    $('loader').classList.remove('hidden');
    try {
      await streamer.ensureArea(pin.x, pin.z);
    } catch (err) { /* 청크 로드 실패 시에도 현재 위치에서 재시도 가능 */ }
    $('loader').classList.add('hidden');
    bmTeleport.textContent = oldTxt;
    const ok = game.teleportToPin();
    game.clearNavigationPin(true);
    bmPin = null;
    if (ok) {
      cam.init = false;
      streamer.updatePlayer(pin.x, pin.z);
      closeBigMap();
    } else {
      bmUpdateUI();
      drawBigMap();
    }
  });
  game.state.onTeleport = () => { cam.init = false; };
  if (window.ResizeObserver) {
    const bro = new ResizeObserver(() => {
      if (!bmOpen) return;
      bmResize();
      drawBigMap();
    });
    bro.observe(bmStage);
  }

  // ── 리사이즈 ───────────────────────────────────────────────────
  function onResize() {
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    camera.updateProjectionMatrix();
    resizePhone();
    if (bmOpen) { bmResize(); drawBigMap(); }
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
    const rx = fz, rz = -fx;
    const vibK = Math.min(1, s.speed / 10);
    if (cam.mode === 'third') {
      const wantDist = 5.05 + Math.min(3.1, s.speed * 0.068);
      const sway = -s.lean * 1.15;
      let dist = wantDist;
      for (let i = 1; i <= 6; i++) {
        const dd = (wantDist * i) / 6;
        const cx = s.x - fx * dd + rx * sway * (dd / wantDist);
        const cz = s.z - fz * dd + rz * sway * (dd / wantDist);
        if (streamer.collideCircle(cx, cz, 0.45)) {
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
      const fix = streamer.collideCircle(cam.pos.x, cam.pos.z, 0.4);
      if (fix) { cam.pos.x = fix.x; cam.pos.z = fix.z; }
      camera.position.copy(cam.pos);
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

  // 타이틀: 충무공동(혁신도시) 안의 가장 긴 교량 위를 미끄러지듯 주행
  const flyEdge = (() => {
    const hub = nav.edges.filter((e) => e.minX >= -3600 && e.maxX <= 2400 && e.minZ >= -3200 && e.maxZ <= 3400);
    const bridges = hub.filter((e) => e.bridge);
    const pool = bridges.length ? bridges : hub;
    let best = null;
    for (const e of pool) if (!best || e.len > best.len) best = e;
    return best || nav.edges[0];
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
  let lastMiniAt = -1e9;

  function loop(now) {
    requestAnimationFrame(loop);
    const shadowsOn = !!(streamer.preset && streamer.preset.shadows);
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
      streamer.flushDispose();
      streamer.pump(6);
      streamer.update(dt, ambientT, camera, null);
      audio.updateEngine(0, 0, false);
    } else {
      if (!started) started = true;
      const s = player.state;
      traffic.update(game.paused ? 0 : dt, ambientT, { x: s.x, z: s.z });
      game.tick(dt, input);
      streamer.updatePlayer(s.x, s.z);
      streamer.flushDispose();
      streamer.pump(5); // 프레임당 5ms 예산으로 청크를 점진 건설 (히치 제거)
      streamer.update(dt, ambientT, camera, s);
      updateCamera(dt, ambientT);
      const v = player.vehicle;
      audio.updateEngine(clamp(s.speed / v.top, 0, 1.2), input.throttle, !game.paused);
      // 미니맵(2D canvas): 매 프레임 전체 재드로잉 대신 약 11fps(90ms)로 쓰로틀
      if (!game.state.mapOpen && now - lastMiniAt > 90) {
        lastMiniAt = now;
        drawPhoneMinimap();
      }
    }

    if (!game.state.mapOpen) {
      // 그림자 맵은 3프레임마다만 갱신 (그림자가 켜진 프리셋에서만)
      if (frame % 3 === 0 && shadowsOn) renderer.shadowMap.needsUpdate = true;
      renderer.render(scene, camera);
    }

    // (품질 자동 강하는 캔버스 재할당이 일부 환경에서 WebGL 컨텍스트 유실을 유발해 사용하지 않는다)
    fpsAvg = fpsAvg * 0.95 + (1 / Math.max(dt, 0.001)) * 0.05;
  }

  game.setPreset(game.state.preset);
  setCamButton();
  resizePhone();
  await new Promise((r) => requestAnimationFrame(r));
  renderer.render(scene, camera);
  $('loader').classList.add('hidden');
  window.__riderRush = { game, player, traffic, world: streamer, renderer, scene, camera, audio, input, THREE, nav, ov, overview: ov, streamer, chunkKeyAt };
  window.__riderRushReady = true;
  last = performance.now();
  requestAnimationFrame(loop);
}

boot().catch((err) => {
  console.error(err);
  showFatal('게임을 불러오는 중 문제가 발생했습니다: ' + (err && err.message ? err.message : err));
});

export {};

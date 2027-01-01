import THREE from './three.js';
import { clamp, damp } from './util.js';
import { buildWorld } from './world.js';
import { createTraffic } from './traffic.js';
import { createPlayer } from './player.js';
import { createGame } from './game.js';
import { createNav, fmtDist } from './nav.js';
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
  // ── 권역(region) 선택: ?r=<id> (기본 hub = 충무공동·혁신도시) ─────────
  //  · 진주 전역 + 하동군을 권역별 JSON(src/data/regions/<id>.json)으로 나눠 두고,
  //    지금 고른 권역 파일 하나만 내려받아 3D 씬에 올린다 (모바일 메모리·로딩 보호).
  const qs = new URLSearchParams(location.search);
  let regionId = String(qs.get('r') || 'hub').trim() || 'hub';
  let regionIndex = null;
  try {
    const ri = await fetch('./src/data/regions/index.json');
    if (ri.ok) regionIndex = await ri.json();
  } catch (err) { /* 개요를 못 읽어도 권역 본문으로 진행 */ }
  const regionList = regionIndex && Array.isArray(regionIndex.regions) ? regionIndex.regions : [];
  if (regionList.length && !regionList.some((r) => r.id === regionId)) regionId = 'hub';
  let mapData = null;
  let loadedRegionId = regionId;
  {
    const info = regionList.find((r) => r.id === regionId);
    setLoader((info ? info.name + ' 권역' : '진주') + ' 실제 지도를 불러오는 중…');
    await nextFrame();
    try {
      let res = await fetch('./src/data/regions/' + encodeURIComponent(regionId) + '.json');
      if (!res.ok && regionId !== 'hub') {
        loadedRegionId = 'hub';
        res = await fetch('./src/data/regions/hub.json');
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      mapData = await res.json();
    } catch (err) {
      showFatal('지도 데이터를 불러오지 못했습니다: ' + (err && err.message ? err.message : err));
      return;
    }
  }
  const regionInfo = regionList.find((r) => r.id === loadedRegionId) || {
    id: loadedRegionId, group: mapData.meta.group || 'jinju', name: mapData.meta.name || '진주', sub: mapData.meta.sub || '',
  };
  // 탭 제목·지도 출처·시작 화면에 현재 권역 표시
  {
    const creditTxt = regionInfo.name + ' 실제 지도 · © OpenStreetMap contributors';
    document.title = '라이더 러쉬 — ' + regionInfo.name + ' 3D 배달';
    const mc = $('mapCredit');
    if (mc) mc.textContent = creditTxt;
    document.querySelectorAll('.map-credit-inline').forEach((e) => { e.textContent = creditTxt; });
    const bmt = document.querySelector('#bigmap .modal-title');
    if (bmt) bmt.textContent = regionInfo.name + ' 지도';
    const sr = $('startRegion');
    if (sr) sr.textContent = regionInfo.name;
    const ss = document.querySelector('.start-sub');
    if (ss) ss.textContent = regionInfo.sub || '비 오는 진주, 오늘도 안전 배달';
  }
  // 큰 권역에서도 원경 산등성이까지 보이도록 카메라 원거리 평면을 권역 크기에 맞춘다
  {
    const rr = mapData.meta.rect;
    const needFar = Math.hypot(rr[1] - rr[0], rr[3] - rr[2]) / 2 + 2600;
    if (needFar > camera.far) {
      camera.far = needFar;
      camera.updateProjectionMatrix();
    }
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
    if (game.state.mapOpen) {
      if (c === 'Escape' || c === 'KeyM') closeBigMap();
      return;
    }
    if (c === 'KeyC') toggleCamera();
    else if (c === 'KeyH') horn();
    else if (c === 'KeyE') game.acceptOffer();
    else if (c === 'KeyM') openBigMap(); // 지도 확대 (음소거는 B키/상단 버튼)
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

  // ── 확대 지도 (전체 진주 도로망 · 랜드마크 · 핀 지정) ──────────
  const bmModal = $('bigmap');
  const bmStage = $('bigmapStage');
  const bmCanvas = $('bigmapCanvas');
  const bmInfo = $('bmPinInfo');
  const bmSub = $('bigmapSub');
  const bmClear = $('bmClearPin');
  const bmNavPin = $('bmNavPin');
  const bmTeleport = $('bmTeleport');
  const BM_BASE = 1800;
  // 확대 지도 경계는 권역 데이터의 meta.rect 에서 그대로 가져온다 (권역마다 크기·중심이 다름)
  const BM_RECT = mapData.meta.rect;
  const BM_X0 = BM_RECT[0], BM_X1 = BM_RECT[1], BM_Z0 = BM_RECT[2], BM_Z1 = BM_RECT[3];
  const BM_W = BM_X1 - BM_X0, BM_H = BM_Z1 - BM_Z0;
  const BM_CX = (BM_X0 + BM_X1) / 2, BM_CZ = (BM_Z0 + BM_Z1) / 2;
  const BMS = BM_BASE / Math.max(BM_W, BM_H);
  const bmBase = document.createElement('canvas');
  bmBase.width = Math.max(2, Math.round(BM_W * BMS));
  bmBase.height = Math.max(2, Math.round(BM_H * BMS));
  let bmBaseReady = false;
  let bmOpen = false;
  let bmLastW = 0, bmLastH = 0, bmDpr = 1;
  const bmView = { scale: 0, cx: 0, cz: 0, minS: 0.05, maxS: 0.7 };
  let bmPin = null;
  const bmPointers = new Map();
  let bmDrag = null;
  let bmPinch = null;
  let bmIgnoreTap = false;

  // 확대 지도 라벨 (실제 랜드마크 좌표 — OSM/구현 기준)
  const BM_LANDMARKS = [
    { name: '진주화평교회', x: -911.4, z: 260.6, prio: 1, hot: true },
    { name: '진주종합경기장', x: -925.5, z: -545.0, prio: 1 },
    { name: '롯데몰 진주점', x: -544.7, z: -237.2, prio: 1 },
    { name: 'LH 한국토지주택공사', x: 58, z: -30, prio: 1 },
    { name: '진양고등학교', x: 652, z: 249, prio: 1 },
    { name: '한국남동발전', x: -15, z: -265, prio: 2 },
    { name: '한국산업기술시험원', x: 38, z: 270, prio: 2 },
    { name: '중소벤처기업진흥공단', x: -681, z: -250, prio: 2 },
    { name: '충무공동 행정복지센터', x: 402, z: 355, prio: 2 },
    { name: '복합혁신센터', x: -1044, z: -101, prio: 2 },
    { name: '국토안전관리원', x: 158, z: -196, prio: 3 },
    { name: '국방기술품질원', x: -817, z: -250, prio: 3 },
    { name: '한국승강기안전공단', x: -928, z: 21, prio: 3 },
  ];

  // 확대 지도 라벨 — hub(기본 권역)은 기존 13개 랜드마크 좌표 그대로, 다른 권역은 해당 권역의 실제 OSM POI/하천 이름
  const BM_LABELS = mapData.meta.id === 'hub' || !mapData.meta.id
    ? BM_LANDMARKS
    : (mapData.meta.mapLabels || []).map((l) => ({ name: l.n, x: l.x, z: l.z, prio: l.prio || 2, hot: false }));

  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ── 권역 전환 · 전체 광역 지도 ────────────────────────────────────
  //  · 권역 본문(수 MB)은 지금 고른 권역 하나만 내려받고, 전환은 ?r=<id> 로 그 권역만 새로 로드한다.
  //  · [전체 권역 지도] 는 index.json 의 권역 사각형 + 요약 도로망만으로 그리는 광역 뷰(가볍다).
  const bmMode = { overview: false };
  const ov = { ready: false, base: document.createElement('canvas'), x0: 0, x1: 0, z0: 0, z1: 0, hits: [] };
  const bmOvBtn = $('bmOverview');

  function regionHref(id) {
    return location.pathname + '?r=' + encodeURIComponent(id);
  }
  function switchRegion(id) {
    if (!id) return;
    if (id === loadedRegionId) { bmMode.overview = false; bmUpdateUI(); drawBigMap(); return; }
    // 같은 출처의 권역 파일만 허용
    if (regionList.length && !regionList.some((r) => r.id === id)) return;
    setLoader((regionList.find((r) => r.id === id) || {}).name + ' 권역으로 이동 중…');
    $('loader').classList.remove('hidden');
    location.href = regionHref(id);
  }

  function buildRegionBar() {
    const wrap = $('bmRegionChips');
    if (!wrap) return;
    wrap.innerHTML = '';
    if (!regionList.length) { wrap.style.display = 'none'; if (bmOvBtn) bmOvBtn.style.display = 'none'; return; }
    const groups = [['jinju', '진주시'], ['hadong', '하동군']];
    const seen = new Set();
    const put = (gid, glabel) => {
      const regs = regionList.filter((r) => (r.group || 'jinju') === gid);
      if (!regs.length) return;
      const g = document.createElement('div');
      g.className = 'bm-rgroup';
      const t = document.createElement('span');
      t.className = 'bm-rgroup-name';
      t.textContent = glabel;
      g.appendChild(t);
      for (const r of regs) {
        seen.add(r.id);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'bm-rchip' + (r.id === loadedRegionId ? ' current' : '');
        b.dataset.region = r.id;
        b.textContent = r.name;
        b.title = (r.sub || r.name) + ' · ' + (r.stats ? r.stats.buildings.toLocaleString() + '동' : '');
        b.addEventListener('click', () => switchRegion(r.id));
        g.appendChild(b);
      }
      wrap.appendChild(g);
    };
    for (const [gid, glabel] of groups) put(gid, glabel);
    const rest = regionList.filter((r) => !seen.has(r.id));
    if (rest.length) {
      const g = document.createElement('div');
      g.className = 'bm-rgroup';
      for (const r of rest) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'bm-rchip' + (r.id === loadedRegionId ? ' current' : '');
        b.dataset.region = r.id;
        b.textContent = r.name;
        b.addEventListener('click', () => switchRegion(r.id));
        g.appendChild(b);
      }
      wrap.appendChild(g);
    }
  }

  function buildOverviewBase() {
    if (ov.ready) return;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const r of regionList) {
      const b = r.rectG;
      x0 = Math.min(x0, b[0]); x1 = Math.max(x1, b[1]); z0 = Math.min(z0, b[2]); z1 = Math.max(z1, b[3]);
    }
    if (!isFinite(x0)) return;
    const padM = 600;
    ov.x0 = x0 - padM; ov.x1 = x1 + padM; ov.z0 = z0 - padM; ov.z1 = z1 + padM;
    const spanX = ov.x1 - ov.x0, spanZ = ov.z1 - ov.z0;
    const S = 1400 / Math.max(spanX, spanZ); // px per meter (오프스크린 기준)
    const W = Math.max(2, Math.round(spanX * S)), H = Math.max(2, Math.round(spanZ * S));
    ov.base.width = W; ov.base.height = H;
    ov.S = S;
    const g = ov.base.getContext('2d', { willReadFrequently: true });
    const X = (gx) => (gx - ov.x0) * S, Z = (gz) => (gz - ov.z0) * S;
    g.fillStyle = '#08101f';
    g.fillRect(0, 0, W, H);
    // 권역 사각형 배경
    for (const r of regionList) {
      const b = r.rectG;
      g.fillStyle = r.id === loadedRegionId ? 'rgba(44, 88, 128, 0.42)' : (r.group === 'hadong' ? 'rgba(36, 62, 78, 0.42)' : 'rgba(34, 54, 92, 0.42)');
      g.fillRect(X(b[0]), Z(b[2]), (b[1] - b[0]) * S, (b[3] - b[2]) * S);
    }
    // 권역별 요약 도로망
    g.lineJoin = 'round'; g.lineCap = 'round';
    for (const r of regionList) {
      const roads = (r.overview && r.overview.roads) || [];
      for (const pass of [0, 1]) {
        for (const rd of roads) {
          const major = rd.c >= 1;
          if (pass === 0 ? !major : major) continue;
          const pts = rd.p;
          if (!pts || pts.length < 2) continue;
          g.strokeStyle = pass === 0 ? '#7d93bd' : '#3c4f74';
          g.lineWidth = pass === 0 ? 2.0 : 1.0;
          g.beginPath();
          g.moveTo(X(pts[0][0]), Z(pts[0][1]));
          for (let i = 1; i < pts.length; i++) g.lineTo(X(pts[i][0]), Z(pts[i][1]));
          g.stroke();
        }
      }
    }
    // 권역 테두리
    for (const r of regionList) {
      const b = r.rectG;
      g.strokeStyle = r.id === loadedRegionId ? '#ffd166' : 'rgba(140, 170, 215, 0.55)';
      g.lineWidth = r.id === loadedRegionId ? 3.5 : 1.5;
      g.strokeRect(X(b[0]) + 1, Z(b[2]) + 1, (b[1] - b[0]) * S - 2, (b[3] - b[2]) * S - 2);
    }
    ov.ready = true;
  }

  function drawOverview() {
    const g = bmCanvas.getContext('2d', { willReadFrequently: true });
    if (!g) return;
    g.setTransform(bmDpr, 0, 0, bmDpr, 0, 0);
    g.fillStyle = '#070e1b';
    g.fillRect(0, 0, bmLastW, bmLastH);
    ov.hits = [];
    if (!regionList.length) return;
    buildOverviewBase();
    if (!ov.ready) return;
    const spanX = ov.x1 - ov.x0, spanZ = ov.z1 - ov.z0;
    const sc = Math.min(bmLastW / spanX, bmLastH / spanZ) * 0.96;
    const ox = (bmLastW - spanX * sc) / 2, oy = (bmLastH - spanZ * sc) / 2;
    const sx = (gx) => ox + (gx - ov.x0) * sc, sz = (gz) => oy + (gz - ov.z0) * sc;
    g.imageSmoothingEnabled = true;
    g.drawImage(ov.base, 0, 0, ov.base.width, ov.base.height, ox, oy, spanX * sc, spanZ * sc);
    // 권역 사각형(누를 수 있는 영역) + 현재 권역 테두리
    for (const r of regionList) {
      const b = r.rectG;
      const rx = sx(b[0]), rz = sz(b[2]), rw = (b[1] - b[0]) * sc, rh = (b[3] - b[2]) * sc;
      ov.hits.push({ id: r.id, x: rx, y: rz, w: rw, h: rh });
      if (r.id === loadedRegionId) {
        g.strokeStyle = '#ffd166';
        g.lineWidth = 2.4;
        g.strokeRect(rx + 1, rz + 1, rw - 2, rh - 2);
      }
    }
    // 권역 이름 라벨: 겹치지 않는 자리(안쪽 가운데 → 위 → 아래 → 좌 → 우 → 모서리)를 골라 배치
    const placed = [];
    const overlaps = (rr) => placed.some((o) => !(rr.x + rr.w + 3 < o.x || rr.x > o.x + o.w + 3 || rr.y + rr.h + 3 < o.y || rr.y > o.y + o.h + 3));
    const inB = (rr) => rr.x >= 4 && rr.y >= 4 && rr.x + rr.w <= bmLastW - 4 && rr.y + rr.h <= bmLastH - 4;
    const order = regionList.slice().sort((a, b) => (a.id === loadedRegionId ? -1 : 0) - (b.id === loadedRegionId ? -1 : 0));
    g.textBaseline = 'middle';
    for (const r of order) {
      const b = r.rectG;
      const rx = sx(b[0]), rz = sz(b[2]), rw = (b[1] - b[0]) * sc, rh = (b[3] - b[2]) * sc;
      const cx = rx + rw / 2, cz = rz + rh / 2;
      const cur = r.id === loadedRegionId;
      const txt = r.name;
      const narrow = rw < 150;
      g.font = (narrow ? "800 10.5px " : "800 12px ") + "'Pretendard Variable', Pretendard, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif";
      const tw = g.measureText(txt).width;
      const w = Math.ceil(tw) + 13, h = narrow ? 19 : 22;
      const cands = [
        { x: cx - w / 2, y: cz - h / 2 },
        { x: cx - w / 2, y: rz - h - 3 },
        { x: cx - w / 2, y: rz + rh + 3 },
        { x: rx + rw + 4, y: cz - h / 2 },
        { x: rx - w - 4, y: cz - h / 2 },
        { x: cx - w / 2, y: rz + rh - h - 3 },
        { x: cx - w / 2, y: rz + 3 },
        { x: rx + rw - w - 3, y: cz - h / 2 },
        { x: rx + 3, y: cz - h / 2 },
      ];
      let pick = null;
      for (const c of cands) {
        const rr = { x: c.x, y: c.y, w, h };
        if (inB(rr) && !overlaps(rr)) { pick = rr; break; }
      }
      if (!pick && cur) {
        const c = cands.find((cc) => inB({ x: cc.x, y: cc.y, w, h }));
        if (c) pick = { x: c.x, y: c.y, w, h };
      }
      if (!pick) continue;
      placed.push(pick);
      if (pick.x < rx || pick.x + pick.w > rx + rw || pick.y < rz || pick.y + pick.h > rz + rh) {
        ov.hits.push({ id: r.id, x: pick.x, y: pick.y, w: pick.w, h: pick.h }); // 사각형 밖으로 나간 라벨도 누를 수 있게
      }
      bmRoundRect(g, pick.x, pick.y, pick.w, pick.h, 7);
      g.fillStyle = cur ? 'rgba(54, 38, 8, 0.94)' : 'rgba(7, 13, 26, 0.88)';
      g.fill();
      g.lineWidth = 1.2;
      g.strokeStyle = cur ? 'rgba(255, 209, 102, 0.9)' : 'rgba(150, 180, 225, 0.42)';
      g.stroke();
      g.fillStyle = cur ? '#ffe2a0' : '#e6eefc';
      g.fillText(txt, pick.x + 6.5, pick.y + h / 2 + 0.5);
    }
    // 안내 문구 (좌상단)
    {
      g.font = "700 11.5px 'Pretendard Variable', Pretendard, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif";
      const msg = '권역을 누르면 그 지역으로 이동 · 현재 ' + regionInfo.name;
      const mw = Math.ceil(g.measureText(msg).width) + 18;
      bmRoundRect(g, 10, 10, mw, 24, 7);
      g.fillStyle = 'rgba(7, 13, 26, 0.86)';
      g.fill();
      g.fillStyle = 'rgba(220, 233, 252, 0.92)';
      g.fillText(msg, 19, 22.5);
    }
    g.textAlign = 'right';
    g.fillStyle = 'rgba(170, 190, 218, 0.72)';
    g.font = "600 9px 'Pretendard Variable', Pretendard, 'Apple SD Gothic Neo', sans-serif";
    g.fillText('© OpenStreetMap contributors', bmLastW - 10, bmLastH - 8);
    g.textAlign = 'left';
  }

  function overviewHit(sx, sy) {
    for (const h of ov.hits) {
      if (sx >= h.x && sx <= h.x + h.w && sy >= h.y && sy <= h.y + h.h) return h.id;
    }
    return null;
  }

  function buildBigMapBase() {
    if (bmBaseReady) return;
    // willReadFrequently: CPU 백킹 스토어로 유지해 WebGL 컨텍스트 리셋과 무관하게 지도가 사라지지 않게 한다
    const g = bmBase.getContext('2d', { willReadFrequently: true });
    const s = BMS;
    const X = (x) => (x - BM_X0) * s;
    const Z = (z) => (z - BM_Z0) * s;
    const polyPath = (poly) => {
      g.beginPath();
      g.moveTo(X(poly[0][0]), Z(poly[0][1]));
      for (let i = 1; i < poly.length; i++) g.lineTo(X(poly[i][0]), Z(poly[i][1]));
      g.closePath();
    };
    g.fillStyle = '#091222';
    g.fillRect(0, 0, bmBase.width, bmBase.height);
    // 녹지
    for (const gr of mapData.green) {
      if (!gr.poly || gr.poly.length < 3) continue;
      g.fillStyle = gr.kind === 'park' ? '#133528' : '#102b22';
      polyPath(gr.poly);
      g.fill();
    }
    // 물길
    for (const w of mapData.water) {
      if (!w.poly || w.poly.length < 3) continue;
      g.fillStyle = w.kind === 'river' ? '#103765' : '#0e2f56';
      polyPath(w.poly);
      g.fill();
    }
    // 건물 외곽
    g.fillStyle = '#1b2942';
    g.strokeStyle = 'rgba(92, 122, 164, 0.28)';
    g.lineWidth = 0.7;
    for (const b of mapData.buildings) {
      const poly = b.poly;
      if (!poly || poly.length < 3) continue;
      polyPath(poly);
      g.fill();
      if (b.area > 180) g.stroke();
    }
    // 도로: 케이스 → 노면 (실제 등급별 폭)
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.strokeStyle = '#060c17';
    for (const e of mapData.edges) {
      const pts = e.pts;
      g.lineWidth = (e.w + 3.2) * s;
      g.beginPath();
      g.moveTo(X(pts[0][0]), Z(pts[0][1]));
      for (let i = 1; i < pts.length; i++) g.lineTo(X(pts[i][0]), Z(pts[i][1]));
      g.stroke();
    }
    for (const e of mapData.edges) {
      const pts = e.pts;
      const cls = e.cls || 'residential';
      g.strokeStyle = cls === 'secondary' || cls === 'secondary_link' ? '#5e78a8'
        : cls === 'tertiary' || cls === 'tertiary_link' ? '#506896'
        : cls === 'residential' || cls === 'living_street' || cls === 'unclassified' ? '#3d5179' : '#465b86';
      g.lineWidth = Math.max(1.0, e.w * s);
      g.beginPath();
      g.moveTo(X(pts[0][0]), Z(pts[0][1]));
      for (let i = 1; i < pts.length; i++) g.lineTo(X(pts[i][0]), Z(pts[i][1]));
      g.stroke();
    }
    bmBaseReady = true;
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
    bmView.maxS = bmView.minS * 16;
    if (!(bmView.scale > 0)) {
      bmView.scale = bmView.minS;
      bmView.cx = BM_CX;
      bmView.cz = BM_CZ;
    }
    bmView.scale = clamp(bmView.scale, bmView.minS, bmView.maxS);
  }
  function bmFit() {
    const r = bmStage.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    bmView.scale = Math.min(r.width / BM_W, r.height / BM_H) * 0.94;
    bmView.cx = BM_CX;
    bmView.cz = BM_CZ;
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
      trace(); g.stroke();
    }
    g.strokeStyle = color;
    g.lineWidth = width;
    trace(); g.stroke();
    g.restore();
  }

  function drawBigMap() {
    if (!bmOpen || bmLastW < 10 || bmLastH < 10) return;
    if (bmMode.overview) { drawOverview(); return; }
    buildBigMapBase();
    const g = bmCanvas.getContext('2d', { willReadFrequently: true });
    if (!g) return;
    g.setTransform(bmDpr, 0, 0, bmDpr, 0, 0);
    g.clearRect(0, 0, bmLastW, bmLastH);
    g.fillStyle = '#08101f';
    g.fillRect(0, 0, bmLastW, bmLastH);
    // 정적 베이스 지도
    const x0 = bmSX(BM_X0), y0 = bmSY(BM_Z0), spanW = BM_W * bmView.scale, spanH = BM_H * bmView.scale;
    g.imageSmoothingEnabled = true;
    g.drawImage(bmBase, 0, 0, bmBase.width, bmBase.height, x0, y0, spanW, spanH);

    const ms = game.getMapState();
    // 핀 경로(있다면) — 배달 경로가 없을 때만
    if (!ms.orderRoute && ms.pinRoute) bmDrawPolyline(g, ms.pinRoute, '#2a1d05', 4.0, '#ffd166', null);
    // 픽업·배달 경로
    if (ms.orderRoute) bmDrawPolyline(g, ms.orderRoute, '#072430', 4.0, '#38e1ff', null);

    const occupied = [];
    const overlaps = (r) => occupied.some((o) => !(r.x + r.w < o.x - 4 || r.x > o.x + o.w + 4 || r.y + r.h < o.y - 4 || r.y > o.y + o.h + 4));
    const inBounds = (r) => r.x >= 3 && r.y >= 3 && r.x + r.w <= bmLastW - 3 && r.y + r.h <= bmLastH - 3;

    // 랜드마크 점 + 라벨
    g.font = "800 11.5px 'Pretendard Variable', Pretendard, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif";
    g.textBaseline = 'middle';
    const dots = [];
    for (const lm of BM_LABELS) {
      const sx = bmSX(lm.x), sy = bmSY(lm.z);
      if (sx < -60 || sx > bmLastW + 60 || sy < -60 || sy > bmLastH + 60) continue;
      dots.push({ lm, sx, sy });
      g.beginPath();
      g.arc(sx, sy, lm.hot ? 4.4 : 3.6, 0, 6.283);
      g.fillStyle = lm.hot ? '#ffd166' : '#dce9fb';
      g.fill();
      g.lineWidth = 1.6;
      g.strokeStyle = '#08101f';
      g.stroke();
    }
    const labels = dots.slice().sort((a, b) => a.lm.prio - b.lm.prio || a.sx - b.sx);
    for (const d of labels) {
      const text = d.lm.name;
      const tw = g.measureText(text).width;
      const w = Math.ceil(tw) + 16, h = 21;
      const cands = [
        { x: d.sx - w / 2, y: d.sy - h - 8 },
        { x: d.sx - w / 2, y: d.sy + 8 },
        { x: d.sx + 10, y: d.sy - h / 2 },
        { x: d.sx - w - 10, y: d.sy - h / 2 },
        { x: d.sx - w / 2, y: d.sy - h - 30 },
      ];
      let pick = null;
      for (const c of cands) {
        const rr = { x: c.x, y: c.y, w, h };
        if (inBounds(rr) && !overlaps(rr)) { pick = rr; break; }
      }
      if (!pick) {
        if (d.lm.prio <= 1) {
          // 핵심 랜드마크는 겹쳐도 자리를 비켜서라도 이름을 보여준다
          const c = cands.find((cc) => inBounds({ x: cc.x, y: cc.y, w, h }));
          pick = c ? { x: c.x, y: c.y, w, h } : null;
        }
        if (!pick) continue;
      }
      occupied.push(pick);
      bmRoundRect(g, pick.x, pick.y, pick.w, pick.h, 7);
      g.fillStyle = d.lm.hot ? 'rgba(54, 38, 8, 0.93)' : 'rgba(7, 13, 26, 0.88)';
      g.fill();
      g.lineWidth = 1.2;
      g.strokeStyle = d.lm.hot ? 'rgba(255, 209, 102, 0.75)' : 'rgba(160, 190, 230, 0.36)';
      g.stroke();
      g.fillStyle = d.lm.hot ? '#ffe2a0' : '#f0f6ff';
      g.fillText(text, pick.x + 8, pick.y + pick.h / 2 + 0.5);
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
        g.closePath(); g.fill();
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
          g.fillStyle = 'rgba(7, 13, 26, 0.9)'; g.fill();
          g.strokeStyle = col; g.lineWidth = 1; g.stroke();
          g.fillStyle = col; g.fillText(text, rr.x + 7, rr.y + rr.h / 2 + 0.5);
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
      g.fillStyle = '#ff6675'; g.fill();
      g.beginPath();
      g.arc(sx, sy - 31, 8.5, 0, 6.283);
      g.fillStyle = '#ff6675'; g.fill();
      g.lineWidth = 2.2; g.strokeStyle = '#ffffff'; g.stroke();
      g.beginPath();
      g.arc(sx, sy - 31, 3.0, 0, 6.283);
      g.fillStyle = '#fff'; g.fill();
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
      const targets = [50, 100, 200, 500, 1000, 2000];
      let pick = targets[0];
      for (const t of targets) {
        const px = t * bmView.scale;
        if (px <= 130) pick = t;
        if (px >= 55 && px <= 130) { pick = t; break; }
      }
      const bw = pick * bmView.scale;
      const bx = bmLastW - bw - 14, by = bmLastH - 27;
      g.strokeStyle = 'rgba(235, 243, 255, 0.85)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(bx, by - 4); g.lineTo(bx, by + 1); g.lineTo(bx + bw, by + 1); g.lineTo(bx + bw, by - 4);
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
      bmSub.textContent = bmMode.overview
        ? `전체 권역 지도 (진주 ${regionList.filter((r) => (r.group || 'jinju') === 'jinju').length} + 하동 ${regionList.filter((r) => r.group === 'hadong').length}개 권역) · 권역을 누르면 그 지역으로 이동 · 현재 ${regionInfo.name}`
        : (activeOrder
          ? (ms.dispatchEnabled ? '배달 중 · 배차 받기 ON · 지도를 눌러 위치를 찍을 수 있습니다' : '배달 중 · 배차 안받기 OFF · 지도를 눌러 위치를 찍을 수 있습니다')
          : (ms.dispatchEnabled ? '배차 받기 ON · 지도를 눌러 핀을 꽂으세요 · 드래그 이동 · 휠/핀치 확대' : '배차 안받기 OFF · 지도를 눌러 핀을 꽂으세요 · 드래그 이동 · 휠/핀치 확대'));
    }
    if (bmOvBtn) {
      bmOvBtn.classList.toggle('active', bmMode.overview);
      bmOvBtn.textContent = bmMode.overview ? '현재 권역 지도' : '전체 권역 지도';
      bmOvBtn.setAttribute('aria-pressed', bmMode.overview ? 'true' : 'false');
    }
    bmModal.classList.toggle('ov-mode', bmMode.overview);
    if (bmMode.overview) {
      bmInfo.textContent = '전체 권역 지도 — 권역 이름을 누르면 그 권역을 불러옵니다 (권역 파일은 이동할 때 하나만 내려받습니다)';
      bmClear.disabled = !hasPin && !game.state.pin;
      bmNavPin.disabled = true;
      bmTeleport.disabled = true;
      return;
    }
    bmClear.disabled = !hasPin && !game.state.pin;
    bmNavPin.disabled = !hasPin || activeOrder;
    bmNavPin.textContent = activeOrder ? '배달 중 (목적지 고정)' : '내비 목적지로 설정';
    bmTeleport.disabled = !hasPin || ms.phase !== 'wait' || activeOrder;
    bmTeleport.title = ms.phase === 'wait' && !activeOrder ? '핀 위치로 바로 이동합니다' : '자유 주행(배차 대기) 중에만 이동할 수 있습니다';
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
    if (bmMode.overview) {
      // 광역 뷰: 끌기·확대 없이 누른 권역으로 이동
      bmPointers.set(e.pointerId, p);
      bmDrag = { id: e.pointerId, sx: p.x, sy: p.y, cx: bmView.cx, cz: bmView.cz, moved: false, t0: performance.now(), ov: true };
      return;
    }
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
    if (bmMode.overview) return;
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
      const wasOv = bmDrag.ov;
      bmDrag = null;
      if (isTap && bmOpen) {
        if (wasOv || bmMode.overview) {
          const rid = overviewHit(p.x, p.y);
          if (rid) switchRegion(rid);
        } else bmPlacePinAt(p.x, p.y);
      }
    }
    if (bmPointers.size === 0) {
      bmPinch = null;
      bmDrag = null;
      bmIgnoreTap = false;
    } else if (bmPointers.size === 1 && bmPinch) {
      // 핀치 후 한 손가락만 남으면 그 손가락으로 다시 패닝하지 않고 들어올릴 때까지 무시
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
    if (!bmOpen || bmMode.overview) return;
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

  function openBigMap() {
    if (game.state.mapOpen || bmOpen) return;
    if (!game.setMapOpen(true)) return;
    bmOpen = true;
    bmMode.overview = false;
    bmModal.classList.remove('hidden');
    bmResize();
    bmFit();
    const ms = game.getMapState();
    bmPin = ms.pin ? { ...ms.pin } : null;
    bmUpdateUI();
    requestAnimationFrame(() => { if (bmOpen) { bmResize(); drawBigMap(); } });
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
  function toggleBigMap() {
    if (bmOpen) closeBigMap();
    else openBigMap();
  }

  $('btnMap').addEventListener('click', (e) => { e.preventDefault(); openBigMap(); });
  $('phoneExpand').addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openBigMap(); });
  $('phone').addEventListener('click', (e) => { e.preventDefault(); if (game.phase !== 'title') openBigMap(); });
  $('btnBigmapClose').addEventListener('click', (e) => { e.preventDefault(); closeBigMap(); });
  $('bmZoomIn').addEventListener('click', () => { if (bmMode.overview) return; bmZoomAt(bmLastW / 2, bmLastH / 2, 1.4); drawBigMap(); });
  $('bmZoomOut').addEventListener('click', () => { if (bmMode.overview) return; bmZoomAt(bmLastW / 2, bmLastH / 2, 1 / 1.4); drawBigMap(); });
  $('bmFit').addEventListener('click', () => { if (bmMode.overview) { bmMode.overview = false; bmUpdateUI(); } bmFit(); drawBigMap(); });
  $('bmLocate').addEventListener('click', () => {
    if (bmMode.overview) { bmMode.overview = false; bmUpdateUI(); }
    const ms = game.getMapState();
    bmView.scale = clamp(Math.max(bmView.scale, bmView.minS * 2.8), bmView.minS, bmView.maxS);
    bmView.cx = clamp(ms.px, BM_X0, BM_X1);
    bmView.cz = clamp(ms.pz, BM_Z0, BM_Z1);
    drawBigMap();
  });
  if (bmOvBtn) {
    bmOvBtn.addEventListener('click', () => {
      if (!regionList.length) return;
      bmMode.overview = !bmMode.overview;
      bmUpdateUI();
      drawBigMap();
    });
  }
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
  bmTeleport.addEventListener('click', () => {
    if (!bmPin) return;
    if (game.phase !== 'wait' || game.state.order) return;
    if (game.setNavigationPin(bmPin, true)) {
      const ok = game.teleportToPin();
      game.clearNavigationPin(true);
      bmPin = null;
      if (ok) { cam.init = false; closeBigMap(); }
      else { bmUpdateUI(); drawBigMap(); }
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
      // 확대 지도는 열기·이동·확대·핀 조작·리사이즈 때만 다시 그린다 (열려 있는 동안 게임은 정지)
      if (!game.state.mapOpen && frame % 2 === 0) drawPhoneMinimap();
    }

    // 확대 지도가 화면을 덮고 있는 동안은 3D를 다시 그리지 않는다 (배터리·GPU 절약, 2D 지도 렌더링 안정)
    if (!game.state.mapOpen) renderer.render(scene, camera);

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

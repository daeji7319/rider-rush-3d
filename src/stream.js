// ── 연속 월드 스트리머 ──────────────────────────────────────────────
//  · 전역 도로 그래프(world-nav)는 단일 좌표계로 통째로 유지(길찾기·신호·미니맵·교통).
//  · 3D 지오메트리는 3km×3km 공간 청크(chunks/<gx>_<gz>.json)로 라이더 주변만 실시간 로드/언로드.
//  · 청크 월드는 buildWorld(..., {mode:'chunk'}) 로 만들고, 멀어지면 geometry·전용 텍스처를 dispose 한다.
//  · 전역 공유 텍스처/재질은 world.js 의 sharedAsset 캐시에 남아 청크 전환 때 다시 만들지 않는다.
import { buildWorld, isSharedMaterial } from './world.js';
import { sampleOnEdge, pointOnEdge, edgePolyBetweenObj, nearestOnEdgeList } from './nav.js';
import { makePoiSignAtlas, makeDongAtlas } from './textures.js';
import { PRESETS } from './config.js';

export const CHUNK = 3000;
const HUB_RECT = [-3600, 2400, -3200, 3400];

export function chunkKeyAt(x, z) {
  return Math.floor(x / CHUNK) + '_' + Math.floor(z / CHUNK);
}

function ptsOf(flat) {
  const out = [];
  for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}

// 청크 로컬 그래프 뷰 — 이 청크가 소유한 도로만 그리고, 경계 교차로의 이웃 청크 도로는 '유령 엣지'(음수 인덱스)로 참조
export function makeLocalNav(nav, edgeIds) {
  const edges = new Array(edgeIds.length);
  const localOf = new Map();
  for (let li = 0; li < edgeIds.length; li++) {
    const gi = edgeIds[li];
    localOf.set(gi, li);
    const ge = nav.edges[gi];
    edges[li] = { ...ge, gi, i: li };
  }
  const ghostEdges = [];
  const ghostOf = new Map();
  const adj = [];
  const touched = new Set();
  for (const e of edges) {
    touched.add(e.a);
    touched.add(e.b);
  }
  for (const node of touched) {
    const arr = [];
    for (const a of nav.adj[node] || []) {
      let le;
      if (localOf.has(a.e)) le = localOf.get(a.e);
      else {
        let g = ghostOf.get(a.e);
        if (g === undefined) {
          g = -(ghostEdges.length + 1);
          ghostOf.set(a.e, g);
          ghostEdges.push(nav.edges[a.e]);
        }
        le = g;
      }
      arr.push({ e: le, to: a.to, dir: a.dir, len: a.len });
    }
    adj[node] = arr;
  }
  const signals = [];
  for (const s of nav.signals) {
    if (touched.has(s.n)) signals.push(s);
  }
  return {
    edges,
    ghostEdges,
    adj,
    nodes: nav.nodes,
    signals,
    signalByNode: new Map(signals.map((s) => [s.n, s])),
    pointAt: pointOnEdge,
    sampleEdge: (ei, dist, dir = 1) => sampleOnEdge(edges[ei], dist, dir),
    edgePolyBetween: edgePolyBetweenObj,
    nearestOnGraph: (x, z) => nearestOnEdgeList(edges, x, z),
  };
}

export function createStreamer({ scene, renderer, nav, ov }) {
  const CH = ov.chunk || CHUNK;
  const bounds = ov.bounds;
  // 청크 색인: key → [gx,gz,bldCount,roadCount,bytes]
  const chunkSet = new Map();
  for (const c of ov.chunks) chunkSet.set(c[0] + '_' + c[1], c);

  // 전역 엣지 → 소유 청크 버킷 (엣지는 청크 경계에서 잘려 있으므로 중간점이 항상 소유 청크 안)
  const edgesByChunk = new Map();
  for (let i = 0; i < nav.edges.length; i++) {
    const e = nav.edges[i];
    const p = pointOnEdge(e, e.len / 2);
    const k = Math.floor(p[0] / CH) + '_' + Math.floor(p[1] / CH);
    let l = edgesByChunk.get(k);
    if (!l) edgesByChunk.set(k, (l = []));
    l.push(i);
  }
  nav.edgesByChunk = edgesByChunk;

  // ── 코어(환경) 월드: 하늘·태양·조명·지면·산등성이·비 담당 ──
  const coreMap = {
    meta: { id: '__core', rect: bounds, start: ov.start, attribution: ov.attribution, mapLabels: [] },
    buildings: [], shops: [], drops: [], signs: [], water: [], waterways: [], green: [], pois: [],
  };
  const coreNav = {
    edges: [], ghostEdges: [], adj: [], nodes: nav.nodes, signals: [], signalByNode: new Map(),
    pointAt: pointOnEdge, sampleEdge: () => null, edgePolyBetween: edgePolyBetweenObj, nearestOnGraph: () => null,
  };
  const core = buildWorld(scene, renderer, coreMap, coreNav, { mode: 'core' });

  let currentPresetId = 'rain';
  const loaded = new Map(); // key → entry
  const dataCache = new Map(); // key → chunk json (LRU)
  const fetching = new Map(); // key → Promise
  let buildQueue = [];
  let desired = new Set();
  let lastPcx = 1e9, lastPcz = 1e9;
  let lastDesiredCheck = -1e9;
  let totalBuilt = 0, totalDisposed = 0;
  const fetchErrors = [];

  function chunkRectOf(key) {
    const i = key.indexOf('_');
    const gx = Number(key.slice(0, i)), gz = Number(key.slice(i + 1));
    return [gx * CH, (gx + 1) * CH, gz * CH, (gz + 1) * CH];
  }
  function distToRect(x, z, r) {
    const dx = x < r[0] ? r[0] - x : x > r[1] ? x - r[1] : 0;
    const dz = z < r[2] ? r[2] - z : z > r[3] ? z - r[3] : 0;
    return Math.hypot(dx, dz);
  }

  function inflate(data) {
    const gx = data.gx, gz = data.gz;
    const x0 = gx * CH, x1 = x0 + CH, z0 = gz * CH, z1 = z0 + CH;
    const isHub = x0 < HUB_RECT[1] && x1 > HUB_RECT[0] && z0 < HUB_RECT[3] && z1 > HUB_RECT[2];
    const buildings = (data.b || []).map((a) => ({
      id: a[0], name: a[1], kind: a[2], h: a[3], area: a[4], cx: a[5], cz: a[6], poly: ptsOf(a[7]),
    }));
    const map = {
      meta: { id: isHub ? 'hubchunk' : 'chunk', rect: [x0, x1, z0, z1], start: ov.start, mapLabels: [], attribution: ov.attribution },
      buildings,
      shops: data.s || [],
      drops: data.d || [],
      signs: data.g || [],
      pois: [],
      water: (data.w || []).map((a) => ({ kind: a[0], name: a[1], poly: ptsOf(a[2]) })),
      waterways: (data.ww || []).map((a) => ({ kind: a[0], name: a[1], w: a[2], pts: ptsOf(a[3]) })),
      green: (data.gr || []).map((a) => ({ kind: a[0], name: a[1], poly: ptsOf(a[2]) })),
    };
    return { map, rect: [x0, x1, z0, z1] };
  }

  function buildChunk(key) {
    if (loaded.has(key)) return;
    const data = dataCache.get(key);
    if (!data) return;
    const { map, rect } = inflate(data);
    const edgeIds = edgesByChunk.get(key) || [];
    const localNav = makeLocalNav(nav, edgeIds);
    const assets = new Map();
    const signNames = data.sn || [];
    const dongNumbers = data.dn || [];
    assets.set('poiAtlas', makePoiSignAtlas(signNames));
    assets.set('dongAtlas', makeDongAtlas(dongNumbers));
    const t0 = performance.now();
    const world = buildWorld(scene, renderer, map, localNav, {
      mode: 'chunk', chunkKey: key, assets, signNames, dongNumbers,
      extraScope: (x, z) => chunkKeyAt(x, z) === key,
    });
    world.applyPreset(currentPresetId);
    const entry = {
      key, gx: data.gx, gz: data.gz, rect, world, localNav, assets, edgeIds,
      shops: map.shops, drops: map.drops, buildings: map.buildings,
      buildMs: performance.now() - t0,
    };
    loaded.set(key, entry);
    totalBuilt++;
    return entry;
  }

  const pendingDispose = [];
  function disposeEntry(en) {
    scene.remove(en.world.group);
    const disposedMats = new Set();
    en.world.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) {
        if (isSharedMaterial(m) || disposedMats.has(m)) continue;
        disposedMats.add(m);
        m.dispose();
      }
    });
    for (const v of en.assets.values()) {
      if (v && v.tex && v.tex.dispose) v.tex.dispose();
      else if (v && v.isMaterial) v.dispose();
    }
    en.assets.clear();
    en.world.group.clear();
    totalDisposed++;
  }
  // defer=true: 씬에서 즉시 떼어내되 GPU 자원 해제는 다음 프레임 시작(이전 프레임 표시 완료 후)에 수행
  function disposeChunk(key, defer = false) {
    const en = loaded.get(key);
    if (!en) return;
    loaded.delete(key);
    scene.remove(en.world.group);
    if (defer) pendingDispose.push(en);
    else disposeEntry(en);
  }
  function flushDispose() {
    if (!pendingDispose.length) return;
    const list = pendingDispose.splice(0, pendingDispose.length);
    for (const en of list) disposeEntry(en);
  }

  function trimCache() {
    const MAX = 40;
    while (dataCache.size > MAX) {
      let removed = false;
      for (const k of dataCache.keys()) {
        if (k === lastPcx + '_' + lastPcz || desired.has(k) || loaded.has(k)) continue;
        dataCache.delete(k);
        removed = true;
        break;
      }
      if (!removed) break;
    }
  }

  function fetchChunk(key) {
    if (dataCache.has(key)) return Promise.resolve(dataCache.get(key));
    if (fetching.has(key)) return fetching.get(key);
    const p = fetch('./src/data/chunks/' + key + '.json')
      .then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then((d) => {
        dataCache.set(key, d);
        fetching.delete(key);
        trimCache();
        if (desired.has(key) && !loaded.has(key) && !buildQueue.includes(key)) buildQueue.push(key);
        return d;
      })
      .catch((err) => {
        fetching.delete(key);
        fetchErrors.push(key + ': ' + (err && err.message ? err.message : err));
        return null;
      });
    fetching.set(key, p);
    return p;
  }

  function pruneQueue() {
    buildQueue = buildQueue.filter((k) => desired.has(k) && !loaded.has(k));
  }

  // 라이더 위치 기준 로드/언로드 대상 갱신
  function updateDesired(px, pz) {
    const pcx = Math.floor(px / CH), pcz = Math.floor(pz / CH);
    lastPcx = pcx; lastPcz = pcz;
    const want = new Set();
    for (const key of chunkSet.keys()) {
      const i = key.indexOf('_');
      const gx = Number(key.slice(0, i)), gz = Number(key.slice(i + 1));
      const dx = Math.abs(gx - pcx), dz = Math.abs(gz - pcz);
      if (dx <= 1 && dz <= 1) { want.add(key); continue; }
      if (dx <= 2 && dz <= 2) {
        if (distToRect(px, pz, chunkRectOf(key)) < 560) want.add(key); // 진행 방향 미리 로드
      }
    }
    desired = want;
    for (const key of want) {
      if (loaded.has(key)) continue;
      if (dataCache.has(key)) {
        if (!buildQueue.includes(key)) buildQueue.push(key);
      } else if (!fetching.has(key)) fetchChunk(key);
    }
    pruneQueue();
    // 멀어진 청크 언로드
    for (const key of [...loaded.keys()]) {
      if (want.has(key)) continue;
      const i = key.indexOf('_');
      const gx = Number(key.slice(0, i)), gz = Number(key.slice(i + 1));
      const dx = Math.abs(gx - pcx), dz = Math.abs(gz - pcz);
      let drop = dx > 2 || dz > 2;
      if (!drop) drop = distToRect(px, pz, chunkRectOf(key)) > 950;
      if (drop) disposeChunk(key, true);
    }
  }

  function updatePlayer(px, pz) {
    const pcx = Math.floor(px / CH), pcz = Math.floor(pz / CH);
    const now = performance.now();
    if (pcx !== lastPcx || pcz !== lastPcz || now - lastDesiredCheck > 600) {
      lastDesiredCheck = now;
      updateDesired(px, pz);
    }
  }

  // 한 프레임에 최대 1개 청크만 빌드(메인스레드 히치 최소화)
  function pump() {
    if (!buildQueue.length) return false;
    const key = buildQueue.shift();
    if (!desired.has(key) || loaded.has(key)) return false;
    if (!dataCache.has(key)) { fetchChunk(key); return false; }
    buildChunk(key);
    return true;
  }

  // 지정 위치 주변 3×3 청크를 확실히 로드(초기 진입·장거리 여기로 이동용)
  async function ensureArea(x, z) {
    const pcx = Math.floor(x / CH), pcz = Math.floor(z / CH);
    const keys = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const k = pcx + dx + '_' + (pcz + dz);
        if (chunkSet.has(k)) keys.push(k);
      }
    }
    // 대상에서 먼 청크를 먼저 정리해 새 청크를 짓는 동안의 메모리 피크를 막는다
    for (const key of [...loaded.keys()]) {
      if (keys.includes(key)) continue;
      const i = key.indexOf('_');
      const gx = Number(key.slice(0, i)), gz = Number(key.slice(i + 1));
      if (Math.abs(gx - pcx) > 1 || Math.abs(gz - pcz) > 1) disposeChunk(key, false);
    }
    await Promise.all(keys.map((k) => fetchChunk(k)));
    for (const k of keys) {
      if (!loaded.has(k) && dataCache.has(k)) buildChunk(k);
    }
    updateDesired(x, z);
    return keys.filter((k) => loaded.has(k));
  }

  async function ensureChunkAt(x, z) {
    const k = chunkKeyAt(x, z);
    if (loaded.has(k)) return true;
    if (!chunkSet.has(k)) return false;
    await fetchChunk(k);
    if (dataCache.has(k) && !loaded.has(k)) buildChunk(k);
    return loaded.has(k);
  }

  const api = {
    core, nav, ov, loaded, chunkKeyAt, ensureArea, ensureChunkAt,
    get rect() { return bounds; },
    get start() { return ov.start; },
    get preset() { return core.preset; },
    get glowTex() { return core.glowTex; },
    get attribution() { return ov.attribution; },
    get group() { return core.group; },
    get shops() {
      const out = [];
      for (const en of loaded.values()) for (const s of en.shops) out.push(s);
      return out;
    },
    get drops() {
      const out = [];
      for (const en of loaded.values()) for (const d of en.drops) out.push(d);
      return out;
    },
    applyPreset(id) {
      currentPresetId = id;
      let p = core.applyPreset(id);
      for (const en of loaded.values()) p = en.world.applyPreset(id);
      return p;
    },
    setTarget(kind, poi) {
      for (const en of loaded.values()) en.world.setTarget(null, null);
      if (!kind || !poi) return;
      const en = loaded.get(chunkKeyAt(poi.x, poi.z));
      if (en) en.world.setTarget(kind, poi);
    },
    collideCircle(x, z, R) {
      let cx = x, cz = z, hit = false;
      for (const en of loaded.values()) {
        const r = en.rect;
        if (cx < r[0] - R - 2 || cx > r[1] + R + 2 || cz < r[2] - R - 2 || cz > r[3] + R + 2) continue;
        const res = en.world.collideCircle(cx, cz, R);
        if (res) { cx = res.x; cz = res.z; hit = true; }
      }
      return hit ? { x: cx, z: cz } : null;
    },
    update(dt, t, camera, focus) {
      core.update(dt, t, camera, focus);
      for (const en of loaded.values()) en.world.update(dt, t, camera, focus);
    },
    landmarkCheck() {
      let any = false, min = Infinity, bad = 0, vertices = 0, probes = 0, worst = null;
      for (const en of loaded.values()) {
        const c = en.world.landmarkCheck && en.world.landmarkCheck();
        if (!c) continue;
        any = true;
        if (c.min < min) { min = c.min; worst = c.worst; }
        bad += c.bad; vertices += c.vertices; probes += c.probes;
      }
      return any ? { min: +min.toFixed(2), worst, bad, vertices, probes } : null;
    },
    get landmarkTriangles() {
      let s = 0;
      for (const en of loaded.values()) s += en.world.landmarkTriangles || 0;
      return s;
    },
    updatePlayer, pump, flushDispose, updateDesired, disposeChunk, fetchChunk,
    stats() {
      return {
        loaded: [...loaded.keys()],
        loadedCount: loaded.size,
        queued: buildQueue.length,
        fetching: [...fetching.keys()],
        totalBuilt, totalDisposed,
        cached: dataCache.size,
        errors: fetchErrors.slice(),
        builds: [...loaded.values()].map((en) => ({ key: en.key, b: en.buildings.length, e: en.edgeIds.length, ms: Math.round(en.buildMs) })),
      };
    },
  };
  return api;
}

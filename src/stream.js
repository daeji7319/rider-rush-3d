// ── 연속 월드 스트리머 ──────────────────────────────────────────────
//  · 전역 도로 그래프(world-nav)는 단일 좌표계로 통째로 유지(길찾기·신호·미니맵·교통).
//  · 3D 지오메트리는 3km×3km 공간 청크(chunks/<gx>_<gz>.json)로 라이더 주변만 실시간 로드/언로드.
//  · 청크 건설(buildWorldGen)은 제너레이터로 잘라 프레임마다 4~6ms 예산만 진행한다 → 프레임 히치 제거.
//  · 안개 가시거리(core.cutoff) 밖의 청크는 아예 로드하지 않고, 불러온 청크도 안개 너머면 시각 그룹을 숨긴다.
//  · 경계 왕복 시 재건설 비용을 줄이기 위해 최근 청크(최대 2개)는 GPU 자원째 LRU 캐시에 남긴다.
//  · 전역 공유 텍스처/재질은 world.js 의 sharedAsset 캐시에 남아 청크 전환 때 다시 만들지 않는다.
import { buildWorld, buildWorldGen, isSharedMaterial } from './world.js';
import { sampleOnEdge, pointOnEdge, edgePolyBetweenObj, nearestOnEdgeList } from './nav.js';
import { makePoiSignAtlas, makeDongAtlas } from './textures.js';
import { PRESETS } from './config.js';

export const CHUNK = 3000;
const HUB_RECT = [-3600, 2400, -3200, 3400];
const ENTRY_CACHE_MAX = 2; // 경계 왕복 대비 유지하는 완성 청크 수
const DISPOSE_PER_FRAME = 2; // 프레임당 유휴 처리할 GPU 해제 수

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
  const entryCache = new Map(); // key → 완성 청크(씬에서만 뺀 상태) — LRU
  const dataCache = new Map(); // key → chunk json (LRU)
  const fetching = new Map(); // key → Promise
  let loadQueue = []; // 빌드 대기 키 (가까운 순)
  let job = null; // 진행 중인 제너레이터 빌드
  let desired = new Set();
  let lastPcx = 1e9, lastPcz = 1e9, lastPx = 0, lastPz = 0;
  let lastDesiredCheck = -1e9;
  let totalBuilt = 0, totalDisposed = 0, totalAborted = 0;
  const fetchErrors = [];
  const waiters = [];
  let ensuring = false; // ensureArea(초기 진입·여기로 이동) 진행 중 — 루프의 updatePlayer가 대상을 덮어쓰지 않게
  const pendingDispose = [];
  let lastVisX = 1e9, lastVisZ = 1e9, lastCut = -1;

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
  // 불러오는 범위 = 안개 가시거리(core.cutoff) + 여유. 이보다 먼 청크는 로드하지도 않는다.
  function range() {
    return core.cutoff + 170;
  }
  function wantKeysAt(x, z) {
    const R = range();
    const out = [];
    for (const key of chunkSet.keys()) {
      const r = chunkRectOf(key);
      // 청크는 3km — rect 거리만으로 걸러내고(AABB) 실제로는 가까운 순으로 큐 정렬
      const d = distToRect(x, z, r);
      if (d <= R) out.push({ key, d });
    }
    out.sort((a, b) => a.d - b.d);
    return out.map((o) => o.key);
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

  // ── 청크 하나를 제너레이터 잡으로 시작 (몇 프레임에 걸쳐 조금씩 완성) ──
  function startJob(key) {
    const tStart = performance.now();
    const data = dataCache.get(key);
    if (!data) return false;
    const { map, rect } = inflate(data);
    const edgeIds = edgesByChunk.get(key) || [];
    const localNav = makeLocalNav(nav, edgeIds);
    const assets = new Map();
    const signNames = data.sn || [];
    const dongNumbers = data.dn || [];
    assets.set('poiAtlas', makePoiSignAtlas(signNames));
    assets.set('dongAtlas', makeDongAtlas(dongNumbers));
    const j = { key, data, map, rect, localNav, assets, edgeIds, group: null, gen: null, world: null, t0: performance.now(), slices: 0, cpuMs: performance.now() - tStart, maxSlice: 0 };
    j.gen = buildWorldGen(scene, renderer, map, localNav, {
      mode: 'chunk', chunkKey: key, assets, signNames, dongNumbers,
      extraScope: (x, z) => chunkKeyAt(x, z) === key,
      onGroup: (g) => { j.group = g; },
    });
    job = j;
    return true;
  }

  function releaseGroup(group, assets) {
    if (!group) return;
    scene.remove(group);
    const disposedMats = new Set();
    group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) {
        if (isSharedMaterial(m) || disposedMats.has(m)) continue;
        disposedMats.add(m);
        m.dispose();
      }
    });
    if (assets) {
      for (const v of assets.values()) {
        if (v && v.tex && v.tex.dispose) v.tex.dispose();
        else if (v && v.isMaterial) v.dispose();
      }
      assets.clear();
    }
    group.clear();
  }

  function abortJob() {
    if (!job) return;
    const j = job;
    job = null;
    try { j.gen.return(); } catch (e) {}
    releaseGroup(j.group, j.assets);
    totalAborted++;
  }

  function disposeEntry(en) {
    releaseGroup(en.world.group, en.assets);
    totalDisposed++;
  }

  // 씬에서만 떼어내고 GPU 자원은 유지 (LRU) — 경계 왕복 시 재빌드 없이 되살린다
  function stashEntry(key) {
    const en = loaded.get(key);
    if (!en) return;
    loaded.delete(key);
    scene.remove(en.world.group);
    entryCache.set(key, en);
    while (entryCache.size > ENTRY_CACHE_MAX) {
      const oldest = entryCache.keys().next().value;
      const victim = entryCache.get(oldest);
      entryCache.delete(oldest);
      disposeEntry(victim);
    }
  }
  function restoreEntry(key) {
    const en = entryCache.get(key);
    if (!en) return false;
    entryCache.delete(key);
    en.world.applyPreset(currentPresetId);
    scene.add(en.world.group);
    loaded.set(key, en);
    return true;
  }
  // defer=true: 씬에서 즉시 떼어내되 GPU 자원 해제는 다음 프레임 유휴 구간에 나눠 수행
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
    const list = pendingDispose.splice(0, Math.min(DISPOSE_PER_FRAME, pendingDispose.length));
    for (const en of list) disposeEntry(en);
  }

  function trimCache() {
    const MAX = 48;
    while (dataCache.size > MAX) {
      let removed = false;
      for (const k of dataCache.keys()) {
        if (desired.has(k) || loaded.has(k) || (job && job.key === k)) continue;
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
        if (desired.has(key) && !loaded.has(key) && !(job && job.key === key) && !loadQueue.includes(key)) {
          loadQueue.push(key);
          sortQueue();
        }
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

  function sortQueue() {
    if (loadQueue.length < 2) return;
    loadQueue.sort((a, b) => distToRect(lastPx, lastPz, chunkRectOf(a)) - distToRect(lastPx, lastPz, chunkRectOf(b)));
  }
  function pruneQueue() {
    loadQueue = loadQueue.filter((k) => desired.has(k) && !loaded.has(k) && !(job && job.key === k));
  }

  // 라이더 위치 기준 로드/언로드 대상 갱신 (안개 가시거리 기반)
  function updateDesired(px, pz) {
    lastPx = px; lastPz = pz;
    const pcx = Math.floor(px / CH), pcz = Math.floor(pz / CH);
    lastPcx = pcx; lastPcz = pcz;
    const want = new Set(wantKeysAt(px, pz));
    desired = want;
    // 진행 중인 잡이 더 이상 필요 없으면 즉시 중단(부분 메시 정리)
    if (job && !want.has(job.key)) abortJob();
    for (const key of want) {
      if (loaded.has(key)) continue;
      if (entryCache.has(key)) { restoreEntry(key); continue; }
      if (dataCache.has(key)) {
        if (!loadQueue.includes(key) && !(job && job.key === key)) loadQueue.push(key);
      } else if (!fetching.has(key)) fetchChunk(key);
    }
    sortQueue();
    pruneQueue();
    const dropAt = range() + 280;
    // 안개 밖으로 멀어진 청크: 먼저 LRU 캐시로, 캐시가 넘치거나 너무 멀면 GPU 해제
    for (const key of [...loaded.keys()]) {
      if (want.has(key)) continue;
      const d = distToRect(px, pz, chunkRectOf(key));
      if (d > dropAt) stashEntry(key);
    }
    for (const key of [...entryCache.keys()]) {
      if (want.has(key)) continue;
      if (distToRect(px, pz, chunkRectOf(key)) > dropAt + 900) {
        const en = entryCache.get(key);
        entryCache.delete(key);
        disposeEntry(en);
      }
    }
  }
  function updatePlayer(px, pz) {
    if (ensuring) return; // 지정 지역을 불러오는 동안에는 그 지역을 유지
    const pcx = Math.floor(px / CH), pcz = Math.floor(pz / CH);
    const now = performance.now();
    if (pcx !== lastPcx || pcz !== lastPcz || now - lastDesiredCheck > 600) {
      lastDesiredCheck = now;
      updateDesired(px, pz);
    }
  }

  function resolveWaiters() {
    for (let i = waiters.length - 1; i >= 0; i--) {
      const w = waiters[i];
      if (w.keys.every((k) => loaded.has(k))) {
        waiters.splice(i, 1);
        w.resolve();
      }
    }
  }

  // 프레임 예산(budgetMs)만큼만 빌드 진행 — 한 프레임에 4~6ms를 넘기지 않는다
  function pump(budgetMs = 5) {
    if (!job && !loadQueue.length) return false;
    const t0 = performance.now();
    let did = false;
    while (performance.now() - t0 < budgetMs) {
      if (!job) {
        // 큐에서 가장 가까운(그리고 원하는) 청크 선택
        let key = null;
        while (loadQueue.length) {
          const k = loadQueue.shift();
          if (!desired.has(k) || loaded.has(k)) continue;
          if (!dataCache.has(k)) { fetchChunk(k); continue; }
          key = k;
          break;
        }
        if (!key) break;
        if (entryCache.has(key)) { restoreEntry(key); resolveWaiters(); continue; }
        if (!startJob(key)) break;
      }
      const s0 = performance.now();
      const r = job.gen.next();
      const sl = performance.now() - s0;
      job.slices++;
      job.cpuMs += sl;
      if (sl > job.maxSlice) job.maxSlice = sl;
      did = true;
      if (r.done) {
        const j = job;
        job = null;
        const world = r.value;
        world.applyPreset(currentPresetId);
        const entry = {
          key: j.key, gx: j.data.gx, gz: j.data.gz, rect: j.rect, world, localNav: j.localNav, assets: j.assets, edgeIds: j.edgeIds,
          shops: j.map.shops, drops: j.map.drops, buildings: j.map.buildings, buildMs: j.cpuMs, maxSlice: j.maxSlice, slices: j.slices,
        };
        loaded.set(j.key, entry);
        totalBuilt++;
        resolveWaiters();
      }
      // 한 슬라이스가 예산을 넘겼으면 이번 프레임은 여기서 멈추고 렌더로 넘어간다
      if (performance.now() - s0 > budgetMs * 0.6) break;
    }
    return did;
  }

  // 지정 위치 주변 청크(안개 가시거리 내)를 확실히 로드 — 초기 진입·장거리 여기로 이동용.
  //  프레임마다 예산 단위로만 빌드하므로 UI가 얼지 않는다.
  async function ensureArea(x, z, budgetMs = 8) {
    ensuring = true;
    try {
      return await ensureAreaInner(x, z, budgetMs);
    } finally {
      ensuring = false;
    }
  }
  async function ensureAreaInner(x, z, budgetMs = 8) {
    const keys = wantKeysAt(x, z);
    // 대상과 무관하게 멀어진 청크 정리(캐시 → 한도 초과 시 해제)
    for (const key of [...loaded.keys()]) {
      if (keys.includes(key)) continue;
      if (distToRect(x, z, chunkRectOf(key)) > range() + 280) stashEntry(key);
    }
    for (const key of [...entryCache.keys()]) {
      if (keys.includes(key)) continue;
      const en = entryCache.get(key);
      entryCache.delete(key);
      disposeEntry(en);
    }
    if (job && !keys.includes(job.key)) abortJob();
    await Promise.all(keys.map((k) => fetchChunk(k)));
    for (const k of keys) {
      if (loaded.has(k)) continue;
      if (entryCache.has(k)) { restoreEntry(k); continue; }
      if (dataCache.has(k) && !loadQueue.includes(k) && !(job && job.key === k)) loadQueue.push(k);
    }
    lastPx = x; lastPz = z;
    desired = new Set(keys);
    sortQueue();
    while (keys.some((k) => !loaded.has(k))) {
      if (!job && !loadQueue.length) break;
      pump(budgetMs);
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    }
    updateDesired(x, z);
    return keys.filter((k) => loaded.has(k));
  }

  async function ensureChunkAt(x, z, budgetMs = 8) {
    const k = chunkKeyAt(x, z);
    if (loaded.has(k)) return true;
    if (!chunkSet.has(k)) return false;
    const keys = await ensureArea(x, z, budgetMs);
    return keys.includes(k);
  }

  const api = {
    core, nav, ov, loaded, chunkKeyAt, ensureArea, ensureChunkAt, pump, flushDispose, updateDesired,
    get rect() { return bounds; },
    get start() { return ov.start; },
    get preset() { return core.preset; },
    get glowTex() { return core.glowTex; },
    get attribution() { return ov.attribution; },
    get group() { return core.group; },
    get cutoff() { return core.cutoff; },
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
      for (const en of entryCache.values()) en.world.applyPreset(id);
      lastCut = -1; // 가시거리 재계산 강제
      if (lastPx || lastPz) updateDesired(lastPx, lastPz);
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
      // 안개 가시거리 밖으로 완전히 벗어난 청크는 시각 그룹 자체를 숨긴다
      const cp = camera.position;
      const cut = core.cutoff * 1.04;
      if (lastCut !== core.cutoff || Math.abs(cp.x - lastVisX) > 6 || Math.abs(cp.z - lastVisZ) > 6) {
        lastCut = core.cutoff;
        lastVisX = cp.x;
        lastVisZ = cp.z;
        for (const en of loaded.values()) en.world.group.visible = distToRect(cp.x, cp.z, en.rect) <= cut;
      }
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
    updatePlayer, flushDispose, updateDesired, disposeChunk, fetchChunk,
    stats() {
      let tilesTotal = 0, tilesShown = 0;
      for (const en of loaded.values()) {
        const ts = en.world.tileStats;
        if (ts) { tilesTotal += ts.total; tilesShown += ts.shown; }
      }
      return {
        loaded: [...loaded.keys()],
        loadedCount: loaded.size,
        cached: entryCache.size,
        cacheKeys: [...entryCache.keys()],
        queued: loadQueue.length,
        job: job ? { key: job.key, slices: job.slices, cpuMs: Math.round(job.cpuMs), maxSlice: Math.round(job.maxSlice) } : null,
        fetching: [...fetching.keys()],
        totalBuilt, totalDisposed, totalAborted,
        dataCached: dataCache.size,
        errors: fetchErrors.slice(),
        cutoff: Math.round(core.cutoff),
        range: Math.round(range()),
        tilesTotal, tilesShown,
        builds: [...loaded.values()].map((en) => ({ key: en.key, b: en.buildings.length, e: en.edgeIds.length, ms: Math.round(en.buildMs), maxSlice: Math.round(en.maxSlice || 0), slices: en.slices || 0 })),
      };
    },
  };
  return api;
}

import { clamp, angleDiff, laneSpec } from './util.js';

// ── 신호 주기 (축 A 초록 → A 노랑 → 전체 빨강 → 축 B 초록 → B 노랑 → 전체 빨강) ──
const CYC = { aG: 9.5, aY: 2.2, all1: 0.7, bG: 9.5, bY: 2.2, all2: 0.7 };
const CYCL = CYC.aG + CYC.aY + CYC.all1 + CYC.bG + CYC.bY + CYC.all2;

const CLS_FACTOR = {
  secondary: 0.95,
  secondary_link: 0.98,
  tertiary: 0.97,
  tertiary_link: 1.0,
  unclassified: 1.03,
  residential: 1.06,
  living_street: 1.12,
};

export const TURN_LABEL = { left: '좌회전', right: '우회전', straight: '직진', arrive: '목적지' };

export function fmtDist(m) {
  if (m >= 1000) return (m / 1000).toFixed(1) + 'km';
  return Math.max(0, Math.round(m / 10) * 10) + 'm';
}

function polyLength(poly) {
  let L = 0;
  for (let i = 1; i < poly.length; i++) L += Math.hypot(poly[i].x - poly[i - 1].x, poly[i].z - poly[i - 1].z);
  return L;
}


// ── 엣지 객체 단위 기하 헬퍼 (전역 그래프·청크 로컬 뷰 공용) ───────────────
export function pointOnEdge(e, d) {
  d = clamp(d, 0, e.len);
  let lo = 0, hi = e.cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (e.cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const t = (d - e.cum[lo]) / Math.max(1e-6, e.cum[hi] - e.cum[lo]);
  const p0 = e.pts[lo], p1 = e.pts[hi];
  return [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t];
}

// dir=+1: a→b 방향으로 distance(s) 지점, dir=-1: b→a 방향
export function sampleOnEdge(e, dist, dir = 1) {
  const s = dist;
  const d = dir > 0 ? clamp(s, 0, e.len) : clamp(e.len - s, 0, e.len);
  let lo = 0, hi = e.cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (e.cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const t = (d - e.cum[lo]) / Math.max(1e-6, e.cum[hi] - e.cum[lo]);
  const p0 = e.pts[lo], p1 = e.pts[hi];
  const x = p0[0] + (p1[0] - p0[0]) * t;
  const z = p0[1] + (p1[1] - p0[1]) * t;
  let dx = p1[0] - p0[0], dz = p1[1] - p0[1];
  const L = Math.hypot(dx, dz) || 1;
  dx /= L; dz /= L;
  if (dir < 0) { dx = -dx; dz = -dz; }
  return { x, z, dx, dz, heading: Math.atan2(dx, dz) };
}

export function edgePolyBetweenObj(e, d0, d1) {
  const out = [pointOnEdge(e, d0)];
  if (d0 <= d1) {
    for (let k = 0; k < e.pts.length; k++) {
      if (e.cum[k] > d0 + 0.08 && e.cum[k] < d1 - 0.08) out.push(e.pts[k]);
    }
  } else {
    for (let k = e.pts.length - 1; k >= 0; k--) {
      if (e.cum[k] < d0 - 0.08 && e.cum[k] > d1 + 0.08) out.push(e.pts[k]);
    }
  }
  out.push(pointOnEdge(e, d1));
  return out;
}

export function nearestOnEdgeList(edgeList, x, z) {
  let best = null;
  for (const e of edgeList) {
    if (best) {
      const bx = x < e.minX ? e.minX - x : x > e.maxX ? x - e.maxX : 0;
      const bz = z < e.minZ ? e.minZ - z : z > e.maxZ ? z - e.maxZ : 0;
      if (bx * bx + bz * bz >= best.dist * best.dist) continue;
    }
    const pts = e.pts;
    for (let k = 0; k < pts.length - 1; k++) {
      const ax = pts[k][0], az = pts[k][1];
      const dx = pts[k + 1][0] - ax, dz = pts[k + 1][1] - az;
      const L2 = dx * dx + dz * dz;
      let t = L2 > 1e-9 ? ((x - ax) * dx + (z - az) * dz) / L2 : 0;
      t = clamp(t, 0, 1);
      const px = ax + dx * t, pz = az + dz * t;
      const dd = Math.hypot(x - px, z - pz);
      if (!best || dd < best.dist) {
        best = {
          e: e.i, seg: k, t, x: px, z: pz, dist: dd,
          da: e.cum[k] + (e.cum[k + 1] - e.cum[k]) * t,
        };
      }
    }
  }
  return best;
}

const COL = {
  bg: '#060b16',
  water: '#0f2544',
  roadMinor: '#3a4c70',
  roadMajor: '#54699a',
  roadSecondary: '#5f76a8',
  roadCase: '#16223a',
  routeCase: 'rgba(255,255,255,0.95)',
  route: '#38e1ff',
  green: '#2ee68a',
  yellow: '#ffc400',
  red: '#ff3b3b',
};

export function createNav(map) {
  // ── 노드 · 엣지 그래프 ─────────────────────────────────────────
  const nodes = map.nodes.map((n, i) => ({ i, x: n.x, z: n.z }));
  const edges = map.edges.map((e, i) => {
    const pts = e.pts;
    const cum = [0];
    for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (const p of pts) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minZ) minZ = p[1];
      if (p[1] > maxZ) maxZ = p[1];
    }
    return {
      ...e,
      i,
      pts,
      cum,
      len: cum[cum.length - 1],
      minX, maxX, minZ, maxZ,
      cx: (minX + maxX) / 2,
      cz: (minZ + maxZ) / 2,
      rad: Math.hypot(maxX - minX, maxZ - minZ) / 2,
    };
  });
  // ── 차선 규격 부착 (도로 폭 + 진짜 일방통행 여부) ────────────────
  {
    const key = (e) => e.a + '>' + e.b;
    const owSet = new Set(edges.filter((e) => e.oneway).map(key));
    for (const e of edges) {
      // 반대 방향 일방통행 도로가 같은 자리에 겹쳐 왕복으로 쓰이는 구간은 왕복 취급
      e.oneWay = !!e.oneway && !owSet.has(e.b + '>' + e.a);
      e.lane = laneSpec(e.w, e.oneWay);
    }
  }
  const adj = nodes.map(() => []);
  for (const e of edges) {
    adj[e.a].push({ e: e.i, to: e.b, dir: 1, len: e.len });
    adj[e.b].push({ e: e.i, to: e.a, dir: -1, len: e.len });
  }

  // ── 신호등 ─────────────────────────────────────────────────────
  const signals = map.signals.map((s, k) => {
    const n = nodes[s.n];
    return { idx: k, n: s.n, x: n.x, z: n.z, ax: s.ax, r: s.r, off: s.off, osm: s.osm };
  });
  const signalByNode = new Map();
  for (const s of signals) signalByNode.set(s.n, s);

  function signalState(nodeIdx, t) {
    const sig = signalByNode.get(nodeIdx);
    if (!sig) return null;
    const lt = (((t + sig.off) % CYCL) + CYCL) % CYCL;
    if (lt < CYC.aG) return { g0: 'green', g1: 'red' };
    if (lt < CYC.aG + CYC.aY) return { g0: 'yellow', g1: 'red' };
    if (lt < CYC.aG + CYC.aY + CYC.all1) return { g0: 'red', g1: 'red' };
    const t2 = lt - (CYC.aG + CYC.aY + CYC.all1);
    if (t2 < CYC.bG) return { g0: 'red', g1: 'green' };
    if (t2 < CYC.bG + CYC.bY) return { g0: 'red', g1: 'yellow' };
    return { g0: 'red', g1: 'red' };
  }
  function signalGroup(sig, fx, fz) {
    const [ax, az] = sig.ax;
    const d0 = Math.abs(fx * ax + fz * az);
    const d1 = Math.abs(-fx * az + fz * ax);
    return d0 >= d1 ? 0 : 1;
  }
  function signalLight(sig, t, fx, fz) {
    const st = signalState(sig.n, t);
    if (!st) return 'green';
    return signalGroup(sig, fx, fz) === 0 ? st.g0 : st.g1;
  }

  // ── 정지선 게이트 (신호 위반 판정의 단일 기준) ──────────────────
  // 3D 신호등 헤드·노면 정지선(world.js)과 완전히 같은 접근 방향·정지선 위치·축 그룹을 쓴다.
  // 게이트는 각 접근로의 정지선 지점(sig.r + 1.1m)을 가로지르는 선분이다.
  const signalGates = [];
  for (const sig of signals) {
    const seenDir = [];
    for (const a of adj[sig.n]) {
      const e = edges[a.e];
      if (e.oneWay && a.dir === 1) continue; // 일방통행 출구 쪽엔 진입 정지선이 없음 (world.js와 동일)
      const out = edgePolyBetween(e, a.dir === 1 ? 0 : e.len, a.dir === 1 ? Math.min(6, e.len) : Math.max(0, e.len - 6));
      let dx = out[out.length - 1][0] - out[0][0], dz = out[out.length - 1][1] - out[0][1];
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl; dz /= dl;
      const tx = -dx, tz = -dz; // 교차로로 들어오는 진행 방향
      const ang = Math.atan2(tx, tz);
      if (seenDir.some((v) => Math.abs(Math.atan2(Math.sin(v - ang), Math.cos(v - ang))) < 0.5)) continue;
      seenDir.push(ang);
      const stopD = sig.r + 1.1;
      signalGates.push({
        n: sig.n,
        tx, tz,
        x: sig.x - tx * stopD,
        z: sig.z - tz * stopD,
        halfW: e.w / 2 + 0.6,
        group: signalGroup(sig, tx, tz),
        armed: true,
        prevU: null,
      });
    }
  }

  // ── 엣지 위 위치 샘플링 (엣지 객체 헬퍼 바인딩) ──────────────────
  const pointAt = pointOnEdge;
  function sampleEdge(ei, dist, dir = 1) {
    return sampleOnEdge(edges[ei], dist, dir);
  }
  function edgePolyBetween(e, d0, d1) {
    return edgePolyBetweenObj(e, d0, d1);
  }

  // ── 가장 가까운 도로 위의 점 ───────────────────────────────────
  function nearestOnGraph(x, z) {
    return nearestOnEdgeList(edges, x, z);
  }

  // ── 엣지 방향 벡터 ─────────────────────────────────────────────
  // 노드에서 밖으로 나가는 방향 (a→b 면 +1)
  function outDirAt(e, nodeIdx) {
    const pts = e.pts;
    let dx, dz;
    if (e.a === nodeIdx) {
      dx = pts[1][0] - pts[0][0]; dz = pts[1][1] - pts[0][1];
    } else {
      const n = pts.length;
      dx = pts[n - 2][0] - pts[n - 1][0]; dz = pts[n - 2][1] - pts[n - 1][1];
    }
    const L = Math.hypot(dx, dz) || 1;
    return [dx / L, dz / L];
  }

  function turnCost(angle) {
    if (angle < 0.32) return 0;
    if (angle < 0.9) return 4;
    if (angle < 2.0) return 12;
    return 42;
  }

  // ── Dijkstra 경로 탐색 (실제 도로 그래프) ──────────────────────
  function buildRoute(fromX, fromZ, toX, toZ) {
    const st = nearestOnGraph(fromX, fromZ);
    const gl = nearestOnGraph(toX, toZ);
    const se = edges[st.e];
    const ge = edges[gl.e];

    if (st.e === gl.e) {
      const poly = edgePolyBetween(se, st.da, gl.da).map((p) => ({ x: p[0], z: p[1] }));
      return { poly: cleanPoly(poly), length: polyLength(cleanPoly(poly)), start: st, goal: gl };
    }

    const NKEY = 100000;
    const dist = new Map();
    const prev = new Map();
    const heap = [];
    const push = (cost, node, inEdge) => {
      heap.push([cost, node, inEdge]);
      let k = heap.length - 1;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (heap[p][0] <= heap[k][0]) break;
        [heap[p], heap[k]] = [heap[k], heap[p]];
        k = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let k = 0;
        for (;;) {
          const l = k * 2 + 1, r = l + 1;
          let m = k;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === k) break;
          [heap[m], heap[k]] = [heap[k], heap[m]];
          k = m;
        }
      }
      return top;
    };
    const keyOf = (node, inEdge) => node * NKEY + inEdge;

    // 시작 엣지의 양 끝 노드로
    push(st.da, se.a, se.i);
    dist.set(keyOf(se.a, se.i), st.da);
    push(se.len - st.da, se.b, se.i);
    dist.set(keyOf(se.b, se.i), se.len - st.da);

    let bestGoal = 1e18;
    let goalKey = -1, goalViaEdge = -1, goalNode = -1;

    while (heap.length) {
      const [cost, node, inEdge] = pop();
      const key = keyOf(node, inEdge);
      if (cost > (dist.get(key) ?? 1e18) + 1e-6) continue;
      if (cost > bestGoal) continue;
      const inE = edges[inEdge];
      const outIn = outDirAt(inE, node);
      const dInX = -outIn[0], dInZ = -outIn[1];

      // 목표 엣지의 끝점에 도착했는가?
      if (ge.a === node) {
        const dOut = outDirAt(ge, node);
        const ang = Math.acos(clamp(dInX * dOut[0] + dInZ * dOut[1], -1, 1));
        const total = cost + turnCost(ang) + gl.da;
        if (total < bestGoal) {
          bestGoal = total; goalKey = key; goalViaEdge = ge.i; goalNode = node;
        }
      }
      if (ge.b === node) {
        const dOut = outDirAt(ge, node);
        const ang = Math.acos(clamp(dInX * dOut[0] + dInZ * dOut[1], -1, 1));
        const total = cost + turnCost(ang) + (ge.len - gl.da);
        if (total < bestGoal) {
          bestGoal = total; goalKey = key; goalViaEdge = ge.i; goalNode = node;
        }
      }

      for (const a of adj[node]) {
        if (a.e === inEdge) continue;
        const e2 = edges[a.e];
        const dOut = outDirAt(e2, node);
        const ang = Math.acos(clamp(dInX * dOut[0] + dInZ * dOut[1], -1, 1));
        const w = CLS_FACTOR[e2.cls] ?? 1;
        const nc = cost + e2.len * w + turnCost(ang);
        const nk = keyOf(a.to, a.e);
        if (nc < (dist.get(nk) ?? 1e18) - 1e-6 && nc < bestGoal) {
          dist.set(nk, nc);
          prev.set(nk, key);
          push(nc, a.to, a.e);
        }
      }
    }

    if (goalKey < 0) {
      // 실패 시 직선 폴백 (거의 발생하지 않음)
      const poly = [{ x: st.x, z: st.z }, { x: gl.x, z: gl.z }];
      return { poly, length: polyLength(poly), start: st, goal: gl };
    }

    // 상태 역추적: states[0] = (startNode, se.i) ... states[last] = (goalNode, ?)
    const chain = [];
    let k = goalKey;
    let guard = 0;
    while (k !== undefined && k !== -1 && guard++ < 5000) {
      const node = Math.floor(k / NKEY);
      const inEdge = k % NKEY;
      chain.push({ node, inEdge });
      if (dist.get(k) === st.da && inEdge === se.i && node === se.a) break;
      if (dist.get(k) === se.len - st.da && inEdge === se.i && node === se.b) break;
      k = prev.get(k);
    }
    chain.reverse();

    // 폴리라인 조립
    const poly = [];
    const pushPt = (x, z) => {
      const last = poly[poly.length - 1];
      if (!last || Math.hypot(last.x - x, last.z - z) > 0.25) poly.push({ x, z });
    };
    pushPt(st.x, st.z);
    const firstNode = chain[0].node;
    const firstDist = firstNode === se.a ? 0 : se.len;
    for (const p of edgePolyBetween(se, st.da, firstDist)) pushPt(p[0], p[1]);
    for (let i = 1; i < chain.length; i++) {
      const e = edges[chain[i].inEdge];
      const fromNode = chain[i - 1].node;
      const toNode = chain[i].node;
      const d0 = fromNode === e.a ? 0 : e.len;
      const d1 = toNode === e.a ? 0 : e.len;
      for (const p of edgePolyBetween(e, d0, d1)) pushPt(p[0], p[1]);
    }
    const gFrom = goalNode === ge.a ? 0 : ge.len;
    for (const p of edgePolyBetween(ge, gFrom, gl.da)) pushPt(p[0], p[1]);

    return { poly, length: polyLength(poly), start: st, goal: gl };
  }

  function cleanPoly(poly) {
    const out = [];
    for (const p of poly) {
      const l = out[out.length - 1];
      if (!l || Math.hypot(l.x - p.x, l.z - p.z) > 0.25) out.push(p);
    }
    return out;
  }

  // 진행도 추적 + 다음 안내 (구 폴리라인 로직 유지)
  function routeProgress(route, px, pz, hint = 0) {
    const poly = route.poly;
    const n = poly.length;
    if (n < 2) return { segIdx: 0, turn: 'arrive', dist: 0, remaining: 0, t: 0 };
    const segLen = [];
    const segT = [];
    const segD = [];
    for (let i = 0; i < n - 1; i++) {
      const ax = poly[i].x, az = poly[i].z;
      const vx = poly[i + 1].x - ax, vz = poly[i + 1].z - az;
      const L = Math.hypot(vx, vz) || 1e-6;
      let t = ((px - ax) * vx + (pz - az) * vz) / (L * L);
      t = clamp(t, 0, 1);
      const d = Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
      segLen.push(L); segT.push(t); segD.push(d);
    }
    let bestI = clamp(hint, 0, n - 2);
    let bestD = segD[bestI];
    let bestT = segT[bestI];
    for (let i = bestI + 1; i < n - 1; i++) {
      if (segD[i] < bestD - 0.5 || (bestD < 6 && segD[i] < 6 && segT[i] > 0.05)) {
        bestI = i; bestD = segD[i]; bestT = segT[i];
      }
      if (segD[i] > 25) break;
    }
    let remaining = (1 - bestT) * segLen[bestI];
    for (let i = bestI + 1; i < n - 1; i++) remaining += segLen[i];
    if (bestI === n - 2) return { segIdx: bestI, turn: 'arrive', dist: remaining, remaining, t: bestT };
    let acc = (1 - bestT) * segLen[bestI];
    let turn = 'straight';
    let dist = remaining;
    for (let j = bestI; j < n - 2; j++) {
      if (j > bestI) acc += segLen[j];
      const h1 = Math.atan2(poly[j + 1].x - poly[j].x, poly[j + 1].z - poly[j].z);
      const h2 = Math.atan2(poly[j + 2].x - poly[j + 1].x, poly[j + 2].z - poly[j + 1].z);
      const ang = angleDiff(h1, h2);
      if (Math.abs(ang) > 0.5) {
        turn = ang > 0 ? 'left' : 'right';
        dist = acc;
        break;
      }
      dist = acc + (j + 1 < n - 1 ? segLen[j + 1] : 0);
    }
    return { segIdx: bestI, turn, dist, remaining, t: bestT };
  }

  // ── 폰 거치대 미니맵 (헤딩 업) ─────────────────────────────────
  function drawMinimap(ctx, W, H, s) {
    const scale0 = Math.min(W, H * 0.62);
    const range = 78 + Math.min(72, (s.speed || 0) * 2.0);
    const scale = scale0 / range;

    ctx.save();
    ctx.fillStyle = COL.bg;
    ctx.fillRect(0, 0, W, H);

    const cy = H * 0.6;
    const cosH = Math.cos(s.heading || 0);
    const sinH = Math.sin(s.heading || 0);
    const a = -scale * cosH;
    const b = -scale * sinH;
    const c = scale * sinH;
    const d = -scale * cosH;
    const e = W / 2 - (a * s.px + c * s.pz);
    const f = cy - (b * s.px + d * s.pz);

    ctx.save();
    ctx.setTransform(ctx.getTransform().multiply(new DOMMatrix([a, b, c, d, e, f])));

    const cull = range + 110;
    const near = (x, z, r) => Math.abs(x - s.px) < cull + r && Math.abs(z - s.pz) < cull + r;

    // 물길
    ctx.fillStyle = COL.water;
    for (const w of waterMeta) {
      if (!near(w.cx, w.cz, w.rad)) continue;
      const poly = w.poly;
      ctx.beginPath();
      ctx.moveTo(poly[0][0], poly[0][1]);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
      ctx.closePath();
      ctx.fill();
    }

    // 도로 (케이스 → 노면 2패스)
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = COL.roadCase;
    for (const ed of edges) {
      if (!near(ed.cx, ed.cz, ed.rad)) continue;
      const pts = ed.pts;
      ctx.lineWidth = (ed.w + 2.2) / scale;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    }
    for (const ed of edges) {
      if (!near(ed.cx, ed.cz, ed.rad)) continue;
      const pts = ed.pts;
      ctx.strokeStyle = ed.cls === 'secondary' || ed.cls === 'secondary_link' ? COL.roadSecondary : ed.cls === 'tertiary' || ed.cls === 'tertiary_link' ? COL.roadMajor : COL.roadMinor;
      ctx.lineWidth = ed.w / scale;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    }

    // 경로
    if (s.route && s.route.length > 1) {
      ctx.beginPath();
      ctx.moveTo(s.route[0].x, s.route[0].z);
      for (let i = 1; i < s.route.length; i++) ctx.lineTo(s.route[i].x, s.route[i].z);
      ctx.strokeStyle = COL.routeCase;
      ctx.lineWidth = 8 / scale;
      ctx.stroke();
      ctx.strokeStyle = COL.route;
      ctx.lineWidth = 4.6 / scale;
      ctx.stroke();
    }

    // 신호등 (교차로 축별 점 2개)
    if (s.signalState) {
      for (const sig of signals) {
        if (!near(sig.x, sig.z, 10)) continue;
        const st = s.signalState(sig.n);
        if (!st) continue;
        const px = -sig.ax[1], pz = sig.ax[0];
        const r = 3.0 / scale;
        ctx.fillStyle = COL[st.g0];
        ctx.beginPath();
        ctx.arc(sig.x + px * 3.2, sig.z + pz * 3.2, r, 0, 6.283);
        ctx.fill();
        ctx.fillStyle = COL[st.g1];
        ctx.beginPath();
        ctx.arc(sig.x - px * 3.2, sig.z - pz * 3.2, r, 0, 6.283);
        ctx.fill();
      }
    }

    // 목적지 마커
    let markerScreen = null;
    if (s.target) {
      const isShop = s.target.kind === 'pickup';
      const isPin = s.target.kind === 'pin';
      const col = isPin ? '#ff6675' : isShop ? '#ffb020' : '#2ee68a';
      const pulse = 0.5 + 0.5 * Math.sin((s.time || 0) * 5);
      ctx.strokeStyle = col;
      ctx.lineWidth = 2 / scale;
      ctx.globalAlpha = 0.75 - pulse * 0.5;
      ctx.beginPath();
      ctx.arc(s.target.x, s.target.z, (7 + pulse * 7) / scale, 0, 6.283);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = col;
      ctx.strokeStyle = '#0b1020';
      ctx.lineWidth = 2 / scale;
      ctx.beginPath();
      ctx.arc(s.target.x, s.target.z, 8.5 / scale, 0, 6.283);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#0b1020';
      if (isPin) {
        ctx.beginPath();
        ctx.arc(s.target.x, s.target.z, 3.0 / scale, 0, 6.283);
        ctx.fill();
      } else if (isShop) ctx.fillRect(s.target.x - 2.6 / scale, s.target.z - 2.6 / scale, 5.2 / scale, 5.2 / scale);
      else {
        ctx.beginPath();
        ctx.moveTo(s.target.x, s.target.z - 3.6 / scale);
        ctx.lineTo(s.target.x + 3.4 / scale, s.target.z + 2.6 / scale);
        ctx.lineTo(s.target.x - 3.4 / scale, s.target.z + 2.6 / scale);
        ctx.closePath();
        ctx.fill();
      }
      markerScreen = {
        sx: a * s.target.x + c * s.target.z + e,
        sy: b * s.target.x + d * s.target.z + f,
        col,
      };
    }
    ctx.restore();

    // 화면 밖 목적지 → 가장자리 화살표
    if (markerScreen) {
      const m = 12;
      if (markerScreen.sx < m || markerScreen.sx > W - m || markerScreen.sy < m || markerScreen.sy > H - m) {
        const cx = W / 2;
        const cyy = cy;
        const dx = markerScreen.sx - cx;
        const dy = markerScreen.sy - cyy;
        const ang = Math.atan2(dy, dx);
        const tx = dx !== 0 ? (W / 2 - m) / Math.abs(dx) : 1e9;
        const ty = dy !== 0 ? (H / 2 - m) / Math.abs(dy) : 1e9;
        const tt = Math.min(tx, ty, 1);
        const ex = cx + dx * tt;
        const ey = cyy + dy * tt;
        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(ang);
        ctx.fillStyle = markerScreen.col;
        ctx.strokeStyle = '#0b1020';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(9, 0);
        ctx.lineTo(-6, -6.5);
        ctx.lineTo(-2, 0);
        ctx.lineTo(-6, 6.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // 플레이어 화살표
    ctx.save();
    ctx.translate(W / 2, cy);
    ctx.fillStyle = 'rgba(56,225,255,0.13)';
    ctx.beginPath();
    ctx.moveTo(0, -2);
    ctx.arc(0, 0, 34, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#0b1020';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(7, 7);
    ctx.lineTo(0, 3.5);
    ctx.lineTo(-7, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // 상단 페이드
    const grd = ctx.createLinearGradient(0, 0, 0, 26);
    grd.addColorStop(0, 'rgba(8,14,28,0.92)');
    grd.addColorStop(1, 'rgba(8,14,28,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, W, 26);
    ctx.restore();
  }

  // 미니맵용 물 폴리곤 메타 (월드 좌표)
  const mapPolyMeta = (list, key = 'poly') =>
    list.map((w) => {
      const poly = w[key];
      let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
      for (const p of poly) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minZ) minZ = p[1];
        if (p[1] > maxZ) maxZ = p[1];
      }
      return { ...w, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, rad: Math.hypot(maxX - minX, maxZ - minZ) / 2 };
    });
  const waterMeta = mapPolyMeta(map.water);

  return {
    map,
    nodes,
    edges,
    adj,
    signals,
    signalByNode,
    signalGates,
    waterMeta,
    signalState,
    signalGroup,
    signalLight,
    sampleEdge,
    pointAt,
    edgePolyBetween,
    nearestOnGraph,
    buildRoute,
    routeProgress,
    drawMinimap,
    CLS_FACTOR,
  };
}

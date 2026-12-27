import { GRID, HALF, PITCH, BLOCKS, BLOCK_HALF, nodeX, nodeZ, blockX, blockZ } from './config.js';
import { angleDiff, clamp } from './util.js';

const inBounds = (ix, iz) => ix >= 0 && ix < GRID && iz >= 0 && iz < GRID;

export function nearestNode(x, z) {
  const ix = clamp(Math.round(x / PITCH + HALF), 0, GRID - 1);
  const iz = clamp(Math.round(z / PITCH + HALF), 0, GRID - 1);
  const dx = x - nodeX(ix);
  const dz = z - nodeZ(iz);
  return { ix, iz, d: Math.hypot(dx, dz) };
}

const DX = [1, 0, -1, 0];
const DZ = [0, 1, 0, -1];
const OPP = [2, 3, 0, 1];

// (노드, 진입방향) 상태 다익스트라 — 직진 선호, 유턴 강한 페널티
export function findRoute(start, goal) {
  const S = GRID * GRID * 4;
  const dist = new Float32Array(S).fill(1e9);
  const prev = new Int32Array(S).fill(-1);
  const done = new Uint8Array(S);
  const sIdx = (ix, iz, d) => (iz * GRID + ix) * 4 + d;
  const heap = [];
  const push = (i, c) => {
    heap.push([c, i]);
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
        let l = k * 2 + 1,
          r = l + 1,
          m = k;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  for (let d = 0; d < 4; d++) {
    dist[sIdx(start.ix, start.iz, d)] = 0;
    push(sIdx(start.ix, start.iz, d), 0);
  }
  let best = 1e9;
  let bestState = -1;
  while (heap.length) {
    const [c, st] = pop();
    if (done[st] || c > dist[st] + 1e-6) continue;
    done[st] = 1;
    const dIn = st & 3;
    const nIdx = st >> 2;
    const ix = nIdx % GRID;
    const iz = Math.floor(nIdx / GRID);
    if (ix === goal.ix && iz === goal.iz) {
      if (c < best) {
        best = c;
        bestState = st;
      }
      continue;
    }
    for (let dOut = 0; dOut < 4; dOut++) {
      const nx = ix + DX[dOut];
      const nz = iz + DZ[dOut];
      if (!inBounds(nx, nz)) continue;
      let step = 1;
      if (dOut !== dIn) step += OPP[dOut] === dIn ? 2.6 : 0.38;
      const ns = sIdx(nx, nz, dOut);
      const nc = c + step;
      if (nc < dist[ns]) {
        dist[ns] = nc;
        prev[ns] = st;
        push(ns, nc);
      }
    }
  }
  if (bestState < 0) return [{ ix: start.ix, iz: start.iz }];
  const nodes = [];
  let cur = bestState;
  while (cur >= 0) {
    const nIdx = cur >> 2;
    nodes.push({ ix: nIdx % GRID, iz: Math.floor(nIdx / GRID) });
    cur = prev[cur];
  }
  nodes.reverse();
  // 중복 제거 (시작 노드의 4방향 상태가 겹침)
  const out = [nodes[0]];
  for (let i = 1; i < nodes.length; i++) {
    const p = out[out.length - 1];
    if (p.ix !== nodes[i].ix || p.iz !== nodes[i].iz) out.push(nodes[i]);
  }
  return out;
}

// 출발 위치 → 목표 지점까지의 도로 경로 (폴리라인)
export function buildRoute(fromX, fromZ, toX, toZ) {
  const a = nearestNode(fromX, fromZ);
  const b = nearestNode(toX, toZ);
  const nodes = findRoute(a, b);
  const poly = [{ x: fromX, z: fromZ }];
  for (const n of nodes) poly.push({ x: nodeX(n.ix), z: nodeZ(n.iz) });
  poly.push({ x: toX, z: toZ });
  // 같은 점 제거
  const clean = [poly[0]];
  for (let i = 1; i < poly.length; i++) {
    const p = clean[clean.length - 1];
    if (Math.hypot(poly[i].x - p.x, poly[i].z - p.z) > 0.5) clean.push(poly[i]);
  }
  return { nodes, poly: clean, length: polyLength(clean) };
}

export function polyLength(poly) {
  let L = 0;
  for (let i = 1; i < poly.length; i++) L += Math.hypot(poly[i].x - poly[i - 1].x, poly[i].z - poly[i - 1].z);
  return L;
}

// 경쟁 라이더용 코너 웨이포인트 (차로 우측 오프셋 + 코너 회전 궤적)
export function buildWaypoints(fromX, fromZ, toX, toZ, lane = 4.3) {
  const route = buildRoute(fromX, fromZ, toX, toZ);
  const nodes = route.nodes;
  const wps = [];
  for (let k = 0; k < nodes.length - 1; k++) {
    const A = nodes[k];
    const B = nodes[k + 1];
    const dx = Math.sign(B.ix - A.ix);
    const dz = Math.sign(B.iz - A.iz);
    const rx = -dz;
    const rz = dx;
    const bx = nodeX(B.ix);
    const bz = nodeZ(B.iz);
    const axis = dx !== 0 ? 'ew' : 'ns';
    if (k === nodes.length - 2) {
      wps.push({ x: bx + rx * lane, z: bz + rz * lane, node: { ix: B.ix, iz: B.iz }, axis });
    } else {
      const C = nodes[k + 2];
      const d2x = Math.sign(C.ix - B.ix);
      const d2z = Math.sign(C.iz - B.iz);
      let cx = bx + rx * lane;
      let cz = bz + rz * lane;
      if (d2x === dx && d2z === dz) {
        // 직진
      } else if (d2x === rx && d2z === rz) {
        // 우회전 — 교차로 진입 전에 꺾음
        cx -= dx * lane;
        cz -= dz * lane;
      } else {
        // 좌회전 — 교차로 반대편에서 꺾음
        cx += dx * lane;
        cz += dz * lane;
      }
      wps.push({ x: cx, z: cz, node: { ix: B.ix, iz: B.iz }, axis });
    }
  }
  wps.push({ x: toX, z: toZ, node: null, axis: null, final: true });
  return { route, wps };
}

// 진행도 추적 + 다음 안내 (턴 종류·남은 거리·총 남은 거리)
export function routeProgress(route, px, pz, hint = 0) {
  const poly = route.poly;
  const n = poly.length;
  if (n < 2) return { segIdx: 0, turn: 'arrive', dist: 0, remaining: 0, t: 0 };
  const segLen = [];
  const segT = [];
  const segD = [];
  for (let i = 0; i < n - 1; i++) {
    const ax = poly[i].x,
      az = poly[i].z;
    const vx = poly[i + 1].x - ax,
      vz = poly[i + 1].z - az;
    const L = Math.hypot(vx, vz) || 1e-6;
    let t = ((px - ax) * vx + (pz - az) * vz) / (L * L);
    t = clamp(t, 0, 1);
    const d = Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
    segLen.push(L);
    segT.push(t);
    segD.push(d);
  }
  let bestI = clamp(hint, 0, n - 2);
  let bestD = segD[bestI];
  let bestT = segT[bestI];
  for (let i = bestI + 1; i < n - 1; i++) {
    if (segD[i] < bestD - 0.5 || (bestD < 6 && segD[i] < 6 && segT[i] > 0.05)) {
      bestI = i;
      bestD = segD[i];
      bestT = segT[i];
    }
    if (segD[i] > 25) break;
  }
  let remaining = (1 - bestT) * segLen[bestI];
  for (let i = bestI + 1; i < n - 1; i++) remaining += segLen[i];
  if (bestI === n - 2) return { segIdx: bestI, turn: 'arrive', dist: remaining, remaining, t: bestT };
  // 다음 실제 회전(또는 도착)까지 남은 거리
  let acc = (1 - bestT) * segLen[bestI];
  let turn = 'straight';
  let dist = remaining;
  for (let j = bestI; j < n - 2; j++) {
    if (j > bestI) acc += segLen[j];
    const h1 = Math.atan2(poly[j + 1].x - poly[j].x, poly[j + 1].z - poly[j].z);
    const h2 = Math.atan2(poly[j + 2].x - poly[j + 1].x, poly[j + 2].z - poly[j + 1].z);
    const ang = angleDiff(h1, h2);
    if (Math.abs(ang) > 0.45) {
      turn = ang > 0 ? 'left' : 'right';
      dist = acc;
      break;
    }
    dist = acc + (j + 1 < n - 1 ? segLen[j + 1] : 0);
  }
  return { segIdx: bestI, turn, dist, remaining, t: bestT };
}

export function fmtDist(m) {
  if (m >= 1000) return (m / 1000).toFixed(1) + 'km';
  return Math.max(0, Math.round(m / 10) * 10) + 'm';
}

export const TURN_LABEL = { left: '좌회전', right: '우회전', straight: '직진', arrive: '목적지' };

// ── 폰 거치대 미니맵 (헤딩 업, 네이버/카카오맵 스타일) ───────────
const COL = {
  bg: '#060b16',
  road: '#3c4f75',
  roadEdge: '#536a96',
  block: '#0b1424',
  blockEdge: '#213350',
  routeCase: 'rgba(255,255,255,0.95)',
  route: '#38e1ff',
  green: '#2ee68a',
  yellow: '#ffc400',
  red: '#ff3b3b',
};

export function drawMinimap(ctx, W, H, s) {
  // W,H: 캔버스 CSS 크기(px). ctx는 dpr 스케일이 적용된 상태여야 함.
  const scale0 = Math.min(W, H * 0.62);
  const range = 84 + Math.min(66, (s.speed || 0) * 2.2);
  const scale = scale0 / range; // px per meter

  ctx.save();
  // 배경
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
  // 도로 바탕
  ctx.fillStyle = COL.road;
  ctx.fillRect(-220, -220, 440, 440);

  // 블록
  ctx.fillStyle = COL.block;
  ctx.strokeStyle = COL.blockEdge;
  ctx.lineWidth = 1.4 / scale;
  const bh = BLOCK_HALF;
  for (let bz = 0; bz < BLOCKS; bz++) {
    for (let bx = 0; bx < BLOCKS; bx++) {
      const x = blockX(bx) - bh;
      const z = blockZ(bz) - bh;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, z, bh * 2, bh * 2, 3 / scale);
      else ctx.rect(x, z, bh * 2, bh * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  // 차선 중심선 (옅게)
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 1 / scale;
  ctx.setLineDash([6, 7]);
  for (let i = 0; i < GRID; i++) {
    ctx.beginPath();
    ctx.moveTo(-218, nodeZ(i));
    ctx.lineTo(218, nodeZ(i));
    ctx.moveTo(nodeX(i), -218);
    ctx.lineTo(nodeX(i), 218);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // 경로
  if (s.route && s.route.length > 1) {
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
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

  // 신호등 점 (세로축 | 가로축 두 점)
  if (s.lights) {
    for (let iz = 0; iz < GRID; iz++) {
      for (let ix = 0; ix < GRID; ix++) {
        // 화면 밖은 건너뜀
        const wxp = nodeX(ix);
        const wzp = nodeZ(iz);
        const ddx = wxp - s.px;
        const ddz = wzp - s.pz;
        if (ddx * ddx + ddz * ddz > 170 * 170) continue;
        const st = s.lights(ix, iz);
        if (!st) continue;
        const r = 2.9 / scale;
        ctx.fillStyle = COL[st.ns];
        ctx.beginPath();
        ctx.arc(wxp - 3.8, wzp, r, 0, 6.283);
        ctx.fill();
        ctx.fillStyle = COL[st.ew];
        ctx.beginPath();
        ctx.arc(wxp + 3.8, wzp, r, 0, 6.283);
        ctx.fill();
      }
    }
  }

  // 경쟁 라이더
  if (s.riders) {
    for (const r of s.riders) {
      const ddx = r.x - s.px;
      const ddz = r.z - s.pz;
      if (ddx * ddx + ddz * ddz > 200 * 200) continue;
      ctx.fillStyle = r.color;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4 / scale;
      ctx.beginPath();
      ctx.arc(r.x, r.z, 4.8 / scale, 0, 6.283);
      ctx.fill();
      ctx.stroke();
    }
  }

  // 목적지 마커
  let markerScreen = null;
  if (s.target) {
    const dx = s.target.x - s.px;
    const dz = s.target.z - s.pz;
    const isShop = s.target.kind === 'pickup';
    const col = isShop ? '#ffb020' : '#2ee68a';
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
    // 안쪽 아이콘(가게: 네모 / 집: 삼각)
    ctx.fillStyle = '#0b1020';
    if (isShop) ctx.fillRect(s.target.x - 2.6 / scale, s.target.z - 2.6 / scale, 5.2 / scale, 5.2 / scale);
    else {
      ctx.beginPath();
      ctx.moveTo(s.target.x, s.target.z - 3.6 / scale);
      ctx.lineTo(s.target.x + 3.4 / scale, s.target.z + 2.6 / scale);
      ctx.lineTo(s.target.x - 3.4 / scale, s.target.z + 2.6 / scale);
      ctx.closePath();
      ctx.fill();
    }
    // 화면 좌표로 변환해 두기 (화면 밖이면 가장자리 화살표)
    const sx = a * s.target.x + c * s.target.z + e;
    const sy = b * s.target.x + d * s.target.z + f;
    markerScreen = { sx, sy, col };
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
      // 경계 상자와의 교점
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

  // 플레이어 화살표 (항상 중앙, 위쪽 = 전방)
  ctx.save();
  ctx.translate(W / 2, cy);
  // 시야 부채꼴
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

  // 상단 페이드 (가독성)
  const grd = ctx.createLinearGradient(0, 0, 0, 26);
  grd.addColorStop(0, 'rgba(8,14,28,0.92)');
  grd.addColorStop(1, 'rgba(8,14,28,0)');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, W, 26);
  ctx.restore();
}

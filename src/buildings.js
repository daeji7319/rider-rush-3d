import THREE from './three.js';

// 건물 지오메트리 헬퍼 — world.js 의 GeoBatch / SurfBatch 와 함께 사용
const UPV = [0, 1, 0];
const DOWN = [0, -1, 0];

export function polySignedArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1];
    const xj = poly[j][0], zj = poly[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// 폴리곤 안쪽으로 d 만큼 밀어 넣은 셋백 폴리곤 (실패 시 null)
export function polyInset(poly, d) {
  const n = poly.length;
  if (n < 3 || n > 24) return null;
  const area = polySignedArea(poly);
  const sgn = area > 0 ? 1 : -1;
  const normals = [];
  const dirs = [];
  for (let i = 0; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    const dx = q[0] - p[0], dz = q[1] - p[1];
    const L = Math.hypot(dx, dz);
    if (L < 1e-4) return null;
    dirs.push([dx / L, dz / L]);
    // outward = sgn*(dz, -dx)/L  →  inward = (-sgn*dz, sgn*dx)/L
    normals.push([(-sgn * dz) / L, (sgn * dx) / L]);
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const j = (i + n - 1) % n;
    const u1 = dirs[j], u2 = dirs[i];
    const a1 = [poly[j][0] + normals[j][0] * d, poly[j][1] + normals[j][1] * d];
    const b1 = [poly[i][0] + normals[i][0] * d, poly[i][1] + normals[i][1] * d];
    const den = u1[0] * u2[1] - u1[1] * u2[0];
    if (Math.abs(den) < 1e-6) {
      out.push([(a1[0] + b1[0]) / 2, (a1[1] + b1[1]) / 2]);
    } else {
      const t = ((b1[0] - a1[0]) * u2[1] - (b1[1] - a1[1]) * u2[0]) / den;
      out.push([a1[0] + u1[0] * t, a1[1] + u1[1] * t]);
    }
  }
  // 유효성 검사
  let a2 = 0;
  for (let i = 0; i < n; i++) {
    const p = out[i], q = out[(i + 1) % n];
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.6) return null;
    a2 += p[0] * q[1] - q[0] * p[1];
    if (!pointInPoly(p[0], p[1], poly)) return null;
  }
  a2 = Math.abs(a2) / 2;
  if (a2 < Math.abs(area) * 0.52) return null;
  return out;
}

export function makeEdges(poly) {
  const n = poly.length;
  const area = polySignedArea(poly);
  const sgn = area > 0 ? 1 : -1;
  const edges = [];
  let perim = 0;
  for (let i = 0; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    const dx = q[0] - p[0], dz = q[1] - p[1];
    const L = Math.hypot(dx, dz);
    if (L < 0.2) continue;
    edges.push({ i, p, q, L, nx: (sgn * dz) / L, nz: (-sgn * dx) / L, cum: perim });
    perim += L;
  }
  return { edges, sgn, area: Math.abs(area) };
}

// 벽면 사각형 (UV 지정) — p→q, 외향 법선 n, 높이 y0..y1, 바깥으로 off
export function addWallQuad(batch, p, q, nx, nz, y0, y1, off, uv, color) {
  const ax = p[0] + nx * off, az = p[1] + nz * off;
  const bx = q[0] + nx * off, bz = q[1] + nz * off;
  const n = [nx, 0, nz];
  const c = color instanceof THREE.Color ? color : new THREE.Color(color);
  batch.quad(
    [ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az],
    n, n, n, n,
    [uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]],
    c
  );
}

// 바닥 평면 사각형 (normal +Y)
export function addFlatRect(batch, cx, cz, tx, tz, nx, nz, w, d, y, color) {
  const P = (su, sv) => [cx + tx * su * w * 0.5 + nx * sv * d * 0.5, y, cz + tz * su * w * 0.5 + nz * sv * d * 0.5];
  const c = color instanceof THREE.Color ? color : new THREE.Color(color);
  // 윗면(+Y)이 앞면이 되도록 시계 반대 방향으로 넘김
  batch.quad(P(-1, -1), P(-1, 1), P(1, 1), P(1, -1), UPV, UPV, UPV, UPV, [0, 0], [1, 0], [1, 1], [0, 1], c);
}

// 평면 사각형을 임의 회전으로 (p00 기준 아님, 중심·축 기준) — UV 직접 지정용
export function addFlatRectUV(batch, cx, cz, tx, tz, nx, nz, w, d, y, uv, color) {
  const P = (su, sv) => [cx + tx * su * w * 0.5 + nx * sv * d * 0.5, y, cz + tz * su * w * 0.5 + nz * sv * d * 0.5];
  const c = color instanceof THREE.Color ? color : new THREE.Color(color);
  batch.quad(
    P(-1, -1), P(-1, 1), P(1, 1), P(1, -1),
    UPV, UPV, UPV, UPV,
    [uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]],
    c
  );
}

// 직육면체 (로컬 축 t=폭, n=깊이), 중심 (cx,cz), y0..y1
export function addPrism(batch, cx, cz, tx, tz, nx, nz, w, d, y0, y1, cSide, cTop, cFront, cBottom) {
  const P = (su, sv, y) => [cx + tx * su * w * 0.5 + nx * sv * d * 0.5, y, cz + tz * su * w * 0.5 + nz * sv * d * 0.5];
  const cs = cSide instanceof THREE.Color ? cSide : new THREE.Color(cSide);
  const ct = cTop instanceof THREE.Color ? cTop : cs;
  const cf = cFront instanceof THREE.Color ? cFront : cs;
  const nP = [nx, 0, nz], nN = [-nx, 0, -nz], nT = [tx, 0, tz], nL = [-tx, 0, -tz];
  // +n 면 / -n 면
  batch.quad(P(-1, 1, y0), P(1, 1, y0), P(1, 1, y1), P(-1, 1, y1), nP, nP, nP, nP, [0, 0], [1, 0], [1, 1], [0, 1], cf);
  batch.quad(P(1, -1, y0), P(-1, -1, y0), P(-1, -1, y1), P(1, -1, y1), nN, nN, nN, nN, [0, 0], [1, 0], [1, 1], [0, 1], cf);
  // +t 면 / -t 면
  batch.quad(P(1, -1, y0), P(1, 1, y0), P(1, 1, y1), P(1, -1, y1), nT, nT, nT, nT, [0, 0], [1, 0], [1, 1], [0, 1], cs);
  batch.quad(P(-1, 1, y0), P(-1, -1, y0), P(-1, -1, y1), P(-1, 1, y1), nL, nL, nL, nL, [0, 0], [1, 0], [1, 1], [0, 1], cs);
  // 윗면
  batch.quad(P(-1, -1, y1), P(-1, 1, y1), P(1, 1, y1), P(1, -1, y1), UPV, UPV, UPV, UPV, [0, 0], [1, 0], [1, 1], [0, 1], ct);
  if (cBottom) {
    const cb = cBottom instanceof THREE.Color ? cBottom : new THREE.Color(cBottom);
    batch.quad(P(-1, -1, y0), P(1, -1, y0), P(1, 1, y0), P(-1, 1, y0), DOWN, DOWN, DOWN, DOWN, [0, 0], [1, 0], [1, 1], [0, 1], cb);
  }
}

// 건물 모서리에서 바깥으로 돌출한 수평 코니스(몰딩) 띠 — 면별 호출
export function addCorniceEdge(batch, ed, y0, y1, proj, cSide, cTop, cBot) {
  const px = ed.p[0], pz = ed.p[1], qx = ed.q[0], qz = ed.q[1];
  const L = ed.L;
  if (L < 0.4) return;
  const tx = (qx - px) / L, tz = (qz - pz) / L;
  const nx = ed.nx, nz = ed.nz;
  const ext = Math.min(proj * 0.96, L * 0.45);
  const ax = px - tx * ext, az = pz - tz * ext;
  const bx = qx + tx * ext, bz = qz + tz * ext;
  const oa = [ax + nx * proj, az + nz * proj];
  const ob = [bx + nx * proj, bz + nz * proj];
  const s = cSide instanceof THREE.Color ? cSide : new THREE.Color(cSide);
  const t = cTop instanceof THREE.Color ? cTop : new THREE.Color(cTop ?? cSide);
  const btm = cBot instanceof THREE.Color ? cBot : new THREE.Color(cBot ?? cSide);
  const n = [nx, 0, nz];
  // 바깥 수직면
  batch.quad([oa[0], y0, oa[1]], [ob[0], y0, ob[1]], [ob[0], y1, ob[1]], [oa[0], y1, oa[1]], n, n, n, n, [0, 0], [1, 0], [1, 1], [0, 1], s);
  // 윗면 (벽→바깥)
  batch.quad([ax, y1, az], [bx, y1, bz], [ob[0], y1, ob[1]], [oa[0], y1, oa[1]], UPV, UPV, UPV, UPV, [0, 0], [1, 0], [1, 1], [0, 1], t);
  // 아랫면
  batch.quad([ax, y0, az], [oa[0], y0, oa[1]], [ob[0], y0, ob[1]], [bx, y0, bz], DOWN, DOWN, DOWN, DOWN, [0, 0], [1, 0], [1, 1], [0, 1], btm);
}

// 폴리곤 전체 둘레 코니스
export function addCorniceRing(batch, edges, y0, y1, proj, cSide, cTop, cBot) {
  for (const ed of edges) addCorniceEdge(batch, ed, y0, y1, proj, cSide, cTop, cBot);
}

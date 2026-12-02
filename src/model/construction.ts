import { arcPointAt, circleFrom3, closestOnLine, intersectInPlane, lineLineClosest, offsetInPlane, type PlaneFrame } from '../geom/lines';
import { addScaled, dist, norm, round3, sub, type V3 } from '../geom/vec';
import { uid } from './defaults';
import type { Construction } from './types';

/** 輔助物件的建立、變換與幾何運算（純函式，可單元測試） */

export const cPoint = (p: V3): Construction => ({ id: uid('k'), kind: 'point', a: round3(p) });
export const cLine = (a: V3, b: V3): Construction => ({ id: uid('k'), kind: 'line', a: round3(a), b: round3(b) });
export const cCircle = (center: V3, radius: number, normal: V3): Construction => ({ id: uid('k'), kind: 'circle', a: round3(center), radius: Math.round(radius * 100) / 100, normal: norm(normal) });

/** 三點輔助圓；共線回 null */
export function cCircle3(p1: V3, p2: V3, p3: V3): Construction | null {
  const c = circleFrom3(p1, p2, p3);
  return c ? cCircle(c.center, c.radius, c.normal) : null;
}

/** 套用點變換（移動、旋轉、鏡射）；copy 時產生新 id */
export function transformConstruction(c: Construction, fn: (p: V3) => V3, copy = false): Construction {
  const n: Construction = { ...c, a: round3(fn(c.a)), b: c.b && round3(fn(c.b)) };
  if (c.normal) n.normal = norm(sub(fn(addScaled(c.a, c.normal, 1000)), fn(c.a)));
  if (copy) n.id = uid('k');
  return n;
}

/** 線上 n 等分點（不含兩端） */
export function divisionPoints(a: V3, b: V3, n: number): V3[] {
  const out: V3[] = [];
  for (let i = 1; i < n; i++) out.push(round3(addScaled(a, sub(b, a), i / n)));
  return out;
}

/** 從 from 端沿線每隔 step 一點（不含起點，不超過線長） */
export function pointsAlong(from: V3, to: V3, step: number): V3[] {
  const L = dist(from, to);
  if (!(step > 0) || L <= 0) return [];
  const d = norm(sub(to, from));
  const out: V3[] = [];
  for (let s = step; s < L - 1e-6; s += step) out.push(round3(addScaled(from, d, s)));
  return out;
}

/** 線的延伸點：從端點 end（a 或 b）往外延伸 distance */
export function extensionPoint(a: V3, b: V3, end: 'a' | 'b', distance: number): V3 {
  const [p, q] = end === 'a' ? [a, b] : [b, a];
  return round3(addScaled(p, norm(sub(p, q)), distance));
}

/** 點投影到直線（可落在延長線上） */
export function projectPoint(p: V3, a: V3, b: V3): V3 {
  return round3(closestOnLine(p, a, b).p);
}

/** 平行線：在工作平面內往 side 點所在那側偏移 distance */
export function parallelLine(a: V3, b: V3, distance: number, side: V3, normal: V3): [V3, V3] {
  const [l1a, l1b] = offsetInPlane(a, b, distance, normal);
  const [l2a, l2b] = offsetInPlane(a, b, -distance, normal);
  const mid1 = addScaled(l1a, sub(l1b, l1a), 0.5);
  const mid2 = addScaled(l2a, sub(l2b, l2a), 0.5);
  return dist(mid1, side) <= dist(mid2, side) ? [round3(l1a), round3(l1b)] : [round3(l2a), round3(l2b)];
}

/** 垂直線：通過 p、垂直於線 ab，終點為 p 在 ab 上的垂足；p 在線上時改在工作平面內往兩側各延伸 len/2 */
export function perpendicularLine(a: V3, b: V3, p: V3, normal: V3, len = 2000): [V3, V3] {
  const foot = closestOnLine(p, a, b).p;
  if (dist(foot, p) > 1) return [round3(p), round3(foot)];
  const [o] = offsetInPlane(p, addScaled(p, norm(sub(b, a)), 1), 1, normal);
  const side = norm(sub(o, p));
  return [round3(addScaled(p, side, -len / 2)), round3(addScaled(p, side, len / 2))];
}

/** 兩線交點：3D 真正相交（< 1 mm）用 3D 結果，否則用工作平面投影的交點 */
export function lineIntersection(a: V3, b: V3, c: V3, d: V3, plane: PlaneFrame): V3 | null {
  const r = lineLineClosest(a, b, c, d);
  if (r && r.dist < 1) return round3(r.p);
  const q = intersectInPlane(a, b, c, d, plane);
  return q ? round3(q.p) : null;
}

/** 輔助物件可供鎖點的線段（圓離散成 64 段） */
export function constructionSegments(c: Construction): [V3, V3][] {
  if (c.kind === 'line' && c.b) return [[c.a, c.b]];
  if (c.kind === 'circle' && c.radius && c.normal) {
    const pts = circlePts(c);
    const out: [V3, V3][] = [];
    for (let i = 1; i < pts.length; i++) out.push([pts[i - 1], pts[i]]);
    return out;
  }
  return [];
}

/** 圓的四分點（鎖點用） */
export function circleQuadrants(c: Construction): V3[] {
  if (c.kind !== 'circle' || !c.radius || !c.normal) return [];
  const pts = circlePts(c, 4);
  return pts.slice(0, 4);
}

function circlePts(c: Construction, n = 64): V3[] {
  const nn = c.normal!;
  const u0: V3 = Math.abs(nn[2]) < 0.9 ? [nn[1], -nn[0], 0] : [0, nn[2], -nn[1]];
  const u = norm(u0);
  const arc = { center: c.a, radius: c.radius!, normal: nn, u, v: norm(crossV(nn, u)), sweep: 2 * Math.PI };
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) out.push(arcPointAt(arc, (i / n) * 2 * Math.PI));
  return out;
}

function crossV(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

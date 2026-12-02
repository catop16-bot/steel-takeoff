import { gridToWorld, worldToGrid } from '../geom/grid';
import { add, closestT, cross, dist, dot, lerp, norm, round3, scale, sub, type V3 } from '../geom/vec';
import { arcFrom3, arcPointAt } from '../geom/lines';
import { uid } from './defaults';
import type { Grid, Member } from './types';

export type PointFn = (p: V3) => V3;

/** 套用點變換到構件（起訖點與鋼板頂點）；mirror 時左右對調 */
export function transformMember(m: Member, fn: PointFn, opts: { copy?: boolean; mirror?: boolean } = {}): Member {
  const n: Member = {
    ...m,
    start: round3(fn(m.start)),
    end: round3(fn(m.end)),
    points: m.points?.map((p) => round3(fn(p))),
    path: m.path?.map((p) => round3(fn(p))),
    arc: m.arc && round3(fn(m.arc)),
  };
  if (opts.mirror) {
    n.pos = { ...m.pos, plane: m.pos.plane === 'left' ? 'right' : m.pos.plane === 'right' ? 'left' : 'middle', planeOffset: -m.pos.planeOffset };
    // 鋼板頂點順序反轉以保持法向
    if (n.points) n.points = [...n.points].reverse();
  }
  if (opts.copy) {
    n.id = uid('m');
    n.mark = undefined;
  }
  return n;
}

export const translate =
  (d: V3): PointFn =>
  (p) =>
    add(p, d);

/** 以通過 a、b 且垂直於 normal 平面的鏡射面 */
export function mirrorFn(a: V3, b: V3, planeNormal: V3): PointFn {
  const dir = norm(sub(b, a));
  const n = norm(cross(dir, planeNormal));
  return (p) => {
    const d = dot(sub(p, a), n);
    return sub(p, scale(n, 2 * d));
  };
}

/** 繞通過 c、方向 axis 的軸旋轉 deg 度 */
export function rotateFn(c: V3, axis: V3, deg: number): PointFn {
  const k = norm(axis);
  const a = (deg * Math.PI) / 180;
  const cs = Math.cos(a);
  const sn = Math.sin(a);
  return (p) => {
    const v = sub(p, c);
    const kv = cross(k, v);
    const kd = dot(k, v);
    return add(c, [v[0] * cs + kv[0] * sn + k[0] * kd * (1 - cs), v[1] * cs + kv[1] * sn + k[1] * kd * (1 - cs), v[2] * cs + kv[2] * sn + k[2] * kd * (1 - cs)]);
  };
}

/** 在 p（投影到軸線）處把構件分成兩支；折梁在最近的那段上切，曲梁沿弧切 */
export function splitMember(m: Member, p: V3): [Member, Member] | null {
  if (m.points?.length) return null;
  if (m.arc) return splitArc(m, p);
  if (m.path?.length) return splitPoly(m, p);
  const t = closestT(p, m.start, m.end);
  const L = dist(m.start, m.end);
  if (t * L < 10 || (1 - t) * L < 10) return null;
  const q = round3(lerp(m.start, m.end, t));
  const zero = { dx: 0, dy: 0, dz: 0 };
  const a: Member = { ...m, id: uid('m'), end: q, offEnd: zero, endRef: undefined, mark: undefined };
  const b: Member = { ...m, id: uid('m'), start: q, offStart: zero, startRef: undefined, mark: undefined };
  return [a, b];
}

export interface DupGroup {
  kind: 'same' | 'overlap';
  ids: string[];
  desc: string;
}

/**
 * 重複構件：同類型、同斷面、端點相同（不分方向）＝重複；
 * 同一直線上部分重疊＝重疊。兩者都會造成重複算量。
 */
export function findDuplicates(members: Member[], tol = 5): DupGroup[] {
  const lin = members.filter((m) => !m.points?.length);
  const groups: DupGroup[] = [];
  const byEnds = new Map<string, Member[]>();
  for (const m of lin) {
    const k = `${m.type}|${m.profile}|${pathKey(m, tol)}`;
    let arr = byEnds.get(k);
    if (!arr) byEnds.set(k, (arr = []));
    arr.push(m);
  }
  const inSame = new Set<string>();
  for (const arr of byEnds.values()) {
    if (arr.length < 2) continue;
    groups.push({ kind: 'same', ids: arr.map((m) => m.id), desc: `${arr.length} 支 ${arr[0].profile} 完全重疊` });
    for (const m of arr) inSame.add(m.id);
  }
  // 部分重疊：同類型、共線、範圍重疊超過 50 mm（只檢查直線構件）
  const rest = lin.filter((m) => !inSame.has(m.id) && !m.path?.length && !m.arc);
  const bucket = new Map<string, Member[]>();
  for (const m of rest) {
    const d = norm(sub(m.end, m.start));
    const s = d[0] < 0 || (d[0] === 0 && (d[1] < 0 || (d[1] === 0 && d[2] < 0))) ? scale(d, -1) : d;
    const k = `${m.type}|${s.map((v) => Math.round(v * 200)).join(',')}`;
    let arr = bucket.get(k);
    if (!arr) bucket.set(k, (arr = []));
    arr.push(m);
  }
  for (const arr of bucket.values()) {
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        const a = arr[i];
        const b = arr[j];
        const d = norm(sub(a.end, a.start));
        // b 的兩端到 a 直線的距離
        const off = (p: V3) => {
          const v = sub(p, a.start);
          return dist(v, scale(d, dot(v, d)));
        };
        if (off(b.start) > tol || off(b.end) > tol) continue;
        const ta = [0, dot(sub(a.end, a.start), d)];
        const tb = [dot(sub(b.start, a.start), d), dot(sub(b.end, a.start), d)].sort((x, y) => x - y);
        const ov = Math.min(ta[1], tb[1]) - Math.max(ta[0], tb[0]);
        if (ov > 50) groups.push({ kind: 'overlap', ids: [a.id, b.id], desc: `${a.profile} 與 ${b.profile} 重疊 ${Math.round(ov)} mm` });
      }
    }
  }
  return groups;
}

/**
 * 磁性軸線：構件端點落在舊軸線上的，跟著同標籤的新軸線移動；
 * 軸線原點、旋轉改變時，落在軸線上的點一起轉換。不在任何軸線上的點不動。
 */
export function magneticGridUpdate(members: Member[], old: Grid, next: Grid, tol = 1): Member[] {
  const moved: Member[] = [];
  const mapPoint = (p: V3): V3 | null => {
    const [u, v] = worldToGrid(old, p);
    const xi = old.xs.find((a) => Math.abs(a.offset - u) <= tol);
    const yi = old.ys.find((a) => Math.abs(a.offset - v) <= tol);
    if (!xi && !yi) return null;
    const nx = xi ? next.xs.find((a) => a.label === xi.label) : undefined;
    const ny = yi ? next.ys.find((a) => a.label === yi.label) : undefined;
    const nu = xi && nx ? nx.offset : u;
    const nv = yi && ny ? ny.offset : v;
    const q = gridToWorld(next, nu, nv, p[2]);
    return dist(q, p) > 0.01 ? round3(q) : null;
  };
  for (const m of members) {
    const s = mapPoint(m.start);
    const e = mapPoint(m.end);
    const pts = m.points?.map((p) => mapPoint(p) ?? p);
    const ptsChanged = m.points?.some((p, i) => pts![i] !== p);
    const path = m.path?.map((p) => mapPoint(p) ?? p);
    const pathChanged = m.path?.some((p, i) => path![i] !== p);
    // 曲梁弧上點：本身在軸線上就跟著軸線；否則兩端同位移時一起平移
    let arc = m.arc;
    if (m.arc) {
      const a = mapPoint(m.arc);
      if (a) arc = a;
      else if (s && e) {
        const ds = sub(s, m.start);
        const de = sub(e, m.end);
        if (dist(ds, de) < 0.01) arc = round3(add(m.arc, ds));
      }
    }
    if (!s && !e && !ptsChanged && !pathChanged && arc === m.arc) continue;
    moved.push({ ...m, start: s ?? m.start, end: e ?? m.end, points: pts, path, arc });
  }
  return moved;
}

const ZERO = { dx: 0, dy: 0, dz: 0 };

/** 依頂點產生直線或折梁（頂點 ≥ 3 才有 path） */
function fromPoints(m: Member, pts: V3[], keepStartOff: boolean, keepEndOff: boolean): Member {
  return {
    ...m,
    id: uid('m'),
    start: pts[0],
    end: pts[pts.length - 1],
    path: pts.length > 2 ? pts.slice(1, -1) : undefined,
    offStart: keepStartOff ? m.offStart : ZERO,
    offEnd: keepEndOff ? m.offEnd : ZERO,
    startRef: keepStartOff ? m.startRef : undefined,
    endRef: keepEndOff ? m.endRef : undefined,
    mark: undefined,
  };
}

function splitPoly(m: Member, p: V3): [Member, Member] | null {
  const pts = [m.start, ...(m.path ?? []), m.end];
  let bi = -1;
  let bt = 0;
  let bd = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const t = closestT(p, pts[i - 1], pts[i]);
    const d = dist(p, lerp(pts[i - 1], pts[i], t));
    if (d < bd) {
      bd = d;
      bi = i;
      bt = t;
    }
  }
  const q = round3(lerp(pts[bi - 1], pts[bi], bt));
  const a = [...pts.slice(0, bi), q].filter((x, i, arr) => i === 0 || dist(x, arr[i - 1]) >= 10);
  const b = [q, ...pts.slice(bi)].filter((x, i, arr) => i === 0 || dist(x, arr[i - 1]) >= 10);
  if (a.length < 2 || b.length < 2) return null;
  return [fromPoints(m, a, true, false), fromPoints(m, b, false, true)];
}

function splitArc(m: Member, p: V3): [Member, Member] | null {
  const arc = arcFrom3(m.start, m.arc!, m.end);
  if (!arc) return null;
  const d = sub(p, arc.center);
  let th = Math.atan2(dot(d, arc.v), dot(d, arc.u));
  if (th < 0) th += 2 * Math.PI;
  if (th * arc.radius < 10 || (arc.sweep - th) * arc.radius < 10 || th > arc.sweep) return null;
  const q = round3(arcPointAt(arc, th));
  const a: Member = { ...m, id: uid('m'), end: q, arc: round3(arcPointAt(arc, th / 2)), offEnd: ZERO, endRef: undefined, mark: undefined };
  const b: Member = { ...m, id: uid('m'), start: q, arc: round3(arcPointAt(arc, (th + arc.sweep) / 2)), offStart: ZERO, startRef: undefined, mark: undefined };
  return [a, b];
}

/** 構件參考線的方向無關鍵（判斷完全重複用） */
function pathKey(m: Member, tol: number): string {
  const pts = m.arc ? [m.start, m.arc, m.end] : [m.start, ...(m.path ?? []), m.end];
  const k = (q: V3) => q.map((v) => Math.round(v / tol)).join(',');
  const f = pts.map(k).join('|');
  const r = [...pts].reverse().map(k).join('|');
  return (m.arc ? 'A' : '') + (f < r ? f : r);
}

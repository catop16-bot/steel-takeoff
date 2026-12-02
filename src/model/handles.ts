import { levelAt, levelBelow } from '../geom/grid';
import { arcFrom3, arcPointAt } from '../geom/lines';
import { add, dist, lerp, round3, sub, type V3 } from '../geom/vec';
import type { Construction, Level, Member } from './types';

/**
 * 直接修改的把手（Tekla direct modification）：選取物件後顯示，拖曳即修改。
 *  構件：起點、終點、中點（整支移動）、折梁折點、曲梁弧上點、鋼板頂點。
 *  輔助物件：點、線兩端、線中點（整條移動）、圓心（整個移動）、半徑點。
 */

export type HandleAt = 'start' | 'end' | 'mid' | 'v' | 'arc' | 'pv' | 'a' | 'b' | 'c' | 'r';

export interface HandleRef {
  id: string;
  kind: 'member' | 'construction';
  at: HandleAt;
  /** 折梁折點、鋼板頂點的索引 */
  i?: number;
}

export interface Handle {
  ref: HandleRef;
  p: V3;
  /** 顯示樣式：起點黃、終點洋紅、中點藍、折點白 */
  style: 'start' | 'end' | 'mid' | 'vertex';
}

/** 折線長度一半處 */
function halfway(pts: V3[]): V3 {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1], pts[i]);
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = dist(pts[i - 1], pts[i]);
    if (acc + l >= total / 2 && l > 0) return lerp(pts[i - 1], pts[i], (total / 2 - acc) / l);
    acc += l;
  }
  return pts[0];
}

export function memberHandles(m: Member): Handle[] {
  const id = m.id;
  const H = (at: HandleAt, p: V3, style: Handle['style'], i?: number): Handle => ({ ref: { id, kind: 'member', at, i }, p, style });
  if (m.points?.length) return m.points.map((p, i) => H('pv', p, i === 0 ? 'start' : 'vertex', i));
  const out = [H('start', m.start, 'start'), H('end', m.end, 'end')];
  if (m.path?.length) {
    m.path.forEach((p, i) => out.push(H('v', p, 'vertex', i)));
    out.push(H('mid', halfway([m.start, ...m.path, m.end]), 'mid'));
  } else if (m.arc) {
    out.push(H('arc', m.arc, 'vertex'));
    const a = arcFrom3(m.start, m.arc, m.end);
    if (a) out.push(H('mid', arcPointAt(a, a.sweep / 4), 'mid'));
  } else out.push(H('mid', lerp(m.start, m.end, 0.5), 'mid'));
  return out;
}

export function constructionHandles(c: Construction): Handle[] {
  const id = c.id;
  const H = (at: HandleAt, p: V3, style: Handle['style']): Handle => ({ ref: { id, kind: 'construction', at }, p, style });
  if (c.kind === 'point') return [H('a', c.a, 'vertex')];
  if (c.kind === 'line' && c.b) return [H('a', c.a, 'start'), H('b', c.b, 'end'), H('mid', lerp(c.a, c.b, 0.5), 'mid')];
  if (c.kind === 'circle' && c.radius && c.normal) {
    const n = c.normal;
    const u0: V3 = Math.abs(n[2]) < 0.9 ? [n[1], -n[0], 0] : [0, n[2], -n[1]];
    const l = Math.hypot(...u0);
    return [H('c', c.a, 'mid'), H('r', [c.a[0] + (u0[0] / l) * c.radius, c.a[1] + (u0[1] / l) * c.radius, c.a[2] + (u0[2] / l) * c.radius], 'vertex')];
  }
  return [];
}

/** 起終點移動後更新樓層參照（磁性高程、報表樓層） */
function relevel(m: Member, levels: Level[]): Member {
  const zTop = Math.max(m.start[2], m.end[2]);
  const zBot = Math.min(m.start[2], m.end[2]);
  const lvl = m.type === 'brace' || m.type === 'column' ? levelBelow(levels, zBot) : (levelAt(levels, zTop, 1) ?? levelBelow(levels, zTop));
  return {
    ...m,
    levelId: lvl?.id ?? m.levelId,
    startRef: { ...m.startRef, levelId: levelAt(levels, m.start[2], 1)?.id },
    endRef: { ...m.endRef, levelId: levelAt(levels, m.end[2], 1)?.id },
  };
}

/** 把手移到 target 後的構件；不合理（長度為 0）時回傳 null */
export function applyMemberHandle(m: Member, ref: HandleRef, target: V3, levels: Level[]): Member | null {
  const t = round3(target);
  let n: Member;
  switch (ref.at) {
    case 'start':
      n = { ...m, start: t };
      break;
    case 'end':
      n = { ...m, end: t };
      break;
    case 'v': {
      if (!m.path || ref.i === undefined) return null;
      const path = [...m.path];
      path[ref.i] = t;
      n = { ...m, path };
      break;
    }
    case 'arc':
      n = { ...m, arc: t };
      break;
    case 'pv': {
      if (!m.points || ref.i === undefined) return null;
      const points = [...m.points];
      points[ref.i] = t;
      n = { ...m, points, start: points[0], end: points[1] ?? m.end };
      break;
    }
    case 'mid': {
      const h = memberHandles(m).find((x) => x.ref.at === 'mid');
      if (!h) return null;
      const d = sub(t, h.p);
      const mv = (p: V3) => round3(add(p, d));
      n = { ...m, start: mv(m.start), end: mv(m.end), path: m.path?.map(mv), arc: m.arc && mv(m.arc), points: m.points?.map(mv) };
      break;
    }
    default:
      return null;
  }
  if (!n.points?.length && dist(n.start, n.end) < 1 && !n.path?.length) return null;
  if (n.arc && !arcFrom3(n.start, n.arc, n.end)) return null;
  return relevel(n, levels);
}

export function applyConstructionHandle(c: Construction, ref: HandleRef, target: V3): Construction | null {
  const t = round3(target);
  switch (ref.at) {
    case 'a':
      return c.kind === 'line' && c.b && dist(t, c.b) < 1 ? null : { ...c, a: t };
    case 'b':
      return c.b && dist(t, c.a) < 1 ? null : { ...c, b: t };
    case 'mid': {
      if (!c.b) return null;
      const d = sub(t, lerp(c.a, c.b, 0.5));
      return { ...c, a: round3(add(c.a, d)), b: round3(add(c.b, d)) };
    }
    case 'c':
      return { ...c, a: t };
    case 'r': {
      const r = dist(t, c.a);
      return r < 1 ? null : { ...c, radius: Math.round(r * 100) / 100 };
    }
    default:
      return null;
  }
}

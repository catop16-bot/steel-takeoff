import { closestOnLine, intersectInPlane, lineLineClosest, linePlane, type PlaneFrame } from '../geom/lines';
import { dist, dot, norm, sub, type V3 } from '../geom/vec';
import { applyMemberHandle } from './handles';
import type { Level, Member } from './types';

/**
 * 修改指令的純函式：延伸／修剪、切齊端部（Tekla Fit part end）、合併構件。
 * 都回傳新的構件（或錯誤說明），由呼叫端 commit，方便單元測試。
 */

const ZERO = { dx: 0, dy: 0, dz: 0 };

/** 折梁要改起點時用第一段、改終點時用最後一段；直線就是起終點 */
function endSegment(m: Member, which: 'start' | 'end'): [V3, V3] {
  const pts = [m.start, ...(m.path ?? []), m.end];
  return which === 'start' ? [pts[0], pts[1]] : [pts[pts.length - 2], pts[pts.length - 1]];
}

/**
 * 延伸／修剪到邊界線 ab：
 * 交點在構件外 → 延伸較近的那端；交點在構件內 → 保留點選的那一側（修剪另一側）。
 * plane 有值時（平面、立面視圖）在工作平面上求交，否則 3D 求交（兩線距離需 < 5 mm）。
 */
export function extendTrimMember(m: Member, a: V3, b: V3, click: V3, plane: PlaneFrame | null, levels: Level[]): Member | string {
  if (m.arc) return '曲梁不能延伸或修剪';
  if (m.points?.length) return '鋼板不能延伸或修剪';
  const poly = !!m.path?.length;
  // 折梁：點在靠近哪一端就改哪一端
  const which0: 'start' | 'end' = poly && dist(click, m.end) < dist(click, m.start) ? 'end' : 'start';
  const [p, q] = poly ? endSegment(m, which0) : [m.start, m.end];
  let s: number;
  if (plane) {
    const r = intersectInPlane(p, q, a, b, plane);
    if (!r) return '構件與邊界平行';
    s = r.s;
  } else {
    const r = lineLineClosest(p, q, a, b);
    if (!r) return '構件與邊界平行';
    if (r.dist > 5) return '構件與邊界在 3D 中不相交（請在平面或立面視圖操作）';
    s = r.s;
  }
  const x: V3 = [p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s, p[2] + (q[2] - p[2]) * s];
  let which: 'start' | 'end';
  if (poly) which = which0;
  else if (s > 1) which = 'end';
  else if (s < 0) which = 'start';
  else which = closestOnLine(click, p, q).t < s ? 'end' : 'start';
  const n = applyMemberHandle(m, { id: m.id, kind: 'member', at: which }, x, levels);
  if (!n || dist(n.start, n.end) < 10) return '結果長度太短';
  return n;
}

/**
 * 切齊端部：切面通過 p0、法向 n；構件離切面較近的那端移到軸線與切面的交點。
 */
export function fitMemberEnd(m: Member, p0: V3, n: V3, levels: Level[]): Member | string {
  if (m.arc) return '曲梁不能切齊';
  if (m.points?.length) return '鋼板不能切齊';
  const nn = norm(n);
  const which: 'start' | 'end' = Math.abs(dot(nn, sub(m.start, p0))) <= Math.abs(dot(nn, sub(m.end, p0))) ? 'start' : 'end';
  const [p, q] = endSegment(m, which);
  const r = linePlane(p, q, p0, nn);
  if (!r) return '構件與切面平行';
  const out = applyMemberHandle(m, { id: m.id, kind: 'member', at: which }, r.p, levels);
  if (!out || dist(out.start, out.end) < 10) return '結果長度太短';
  return out;
}

/** 點 p 是否在 a→b 直線上（1 mm 內） */
const onLine = (p: V3, a: V3, b: V3) => dist(p, closestOnLine(p, a, b).p) <= 1;

/**
 * 合併相連的構件：同類型、同斷面、同材質，端點相接（1 mm）串成一條。
 * 全部共線 → 一支直線；否則 → 折梁。保留第一支的屬性與 id。
 */
export function combineMembers(ms: Member[], levels: Level[]): Member | string {
  if (ms.length < 2) return '請選取兩支以上相連的構件';
  const f = ms[0];
  for (const m of ms) {
    if (m.points?.length) return '鋼板不能合併';
    if (m.arc) return '曲梁不能合併';
    if (m.type !== f.type) return '構件類型不同，不能合併';
    if (m.profile !== f.profile) return `斷面不同（${f.profile}、${m.profile}），不能合併`;
    if (m.material.toUpperCase() !== f.material.toUpperCase()) return '材質不同，不能合併';
  }
  const pts = (m: Member, rev: boolean) => {
    const p = [m.start, ...(m.path ?? []), m.end];
    return rev ? p.reverse() : p;
  };
  let chain = pts(f, false);
  let headOff = f.offStart;
  let tailOff = f.offEnd;
  const rest = ms.slice(1);
  while (rest.length) {
    const head = chain[0];
    const tail = chain[chain.length - 1];
    const i = rest.findIndex((m) => dist(m.start, tail) <= 1 || dist(m.end, tail) <= 1 || dist(m.start, head) <= 1 || dist(m.end, head) <= 1);
    if (i < 0) return '構件沒有相連（端點需重合）';
    const m = rest.splice(i, 1)[0];
    if (dist(m.start, tail) <= 1) {
      chain = [...chain, ...pts(m, false).slice(1)];
      tailOff = m.offEnd;
    } else if (dist(m.end, tail) <= 1) {
      chain = [...chain, ...pts(m, true).slice(1)];
      tailOff = ZERO;
    } else if (dist(m.end, head) <= 1) {
      chain = [...pts(m, false).slice(0, -1), ...chain];
      headOff = m.offStart;
    } else {
      chain = [...pts(m, true).slice(0, -1), ...chain];
      headOff = ZERO;
    }
  }
  // 去掉共線的中間點
  const out: V3[] = [chain[0]];
  for (let i = 1; i < chain.length - 1; i++) if (!onLine(chain[i], out[out.length - 1], chain[i + 1])) out.push(chain[i]);
  out.push(chain[chain.length - 1]);
  if (dist(out[0], out[out.length - 1]) < 1 && out.length <= 2) return '合併後長度為 0';
  const merged: Member = {
    ...f,
    start: out[0],
    end: out[out.length - 1],
    path: out.length > 2 ? out.slice(1, -1) : undefined,
    offStart: headOff,
    offEnd: tailOff,
    mark: undefined,
  };
  return applyMemberHandle(merged, { id: f.id, kind: 'member', at: 'start' }, merged.start, levels) ?? merged;
}

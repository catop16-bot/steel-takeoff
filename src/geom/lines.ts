import { add, addScaled, cross, dist, dot, len, norm, scale, sub, type V3 } from './vec';

/**
 * 直線、平面、圓弧的幾何運算（鎖點、輔助物件、延伸／修剪、折梁曲梁共用）。
 * 「線」一律以兩點 a、b 表示，參數 t：a=0、b=1，不夾在 0~1（可延伸）。
 */

export interface PlaneFrame {
  origin: V3;
  normal: V3;
  right: V3;
  up: V3;
}

/** 點到直線（不限線段）的最近點 */
export function closestOnLine(p: V3, a: V3, b: V3): { t: number; p: V3 } {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 < 1e-12) return { t: 0, p: a };
  const t = dot(sub(p, a), ab) / l2;
  return { t, p: addScaled(a, ab, t) };
}

/** 3D 兩直線的最近點；平行時回傳 null。s 為第一條線參數、t 為第二條 */
export function lineLineClosest(a: V3, b: V3, c: V3, d: V3): { s: number; t: number; p: V3; q: V3; dist: number } | null {
  const u = sub(b, a);
  const v = sub(d, c);
  const w = sub(a, c);
  const A = dot(u, u);
  const B = dot(u, v);
  const C = dot(v, v);
  const D = dot(u, w);
  const E = dot(v, w);
  const den = A * C - B * B;
  if (A < 1e-12 || C < 1e-12 || den <= 1e-9 * A * C) return null;
  const s = (B * E - C * D) / den;
  const t = (A * E - B * D) / den;
  const p = addScaled(a, u, s);
  const q = addScaled(c, v, t);
  return { s, t, p, q, dist: dist(p, q) };
}

/** 直線與平面交點（o 為平面上一點、n 為法向）；平行時 null */
export function linePlane(a: V3, b: V3, o: V3, n: V3): { t: number; p: V3 } | null {
  const ab = sub(b, a);
  const den = dot(n, ab);
  if (Math.abs(den) < 1e-9 * Math.max(1, len(ab))) return null;
  const t = dot(n, sub(o, a)) / den;
  return { t, p: addScaled(a, ab, t) };
}

/** 點投影到平面 */
export function projectToPlane(p: V3, o: V3, n: V3): V3 {
  return addScaled(p, n, -dot(sub(p, o), n));
}

/** 平面座標（right、up） */
export function toPlane2(p: V3, f: PlaneFrame): [number, number] {
  const d = sub(p, f.origin);
  return [dot(d, f.right), dot(d, f.up)];
}

/**
 * 兩條線投影到工作平面後的交點（平面、立面視圖用）。
 * s、t 為原 3D 線的參數；回傳點取在第一條線上（保留其深度）。
 */
export function intersectInPlane(a: V3, b: V3, c: V3, d: V3, f: PlaneFrame): { s: number; t: number; p: V3 } | null {
  const [ax, ay] = toPlane2(a, f);
  const [bx, by] = toPlane2(b, f);
  const [cx, cy] = toPlane2(c, f);
  const [dx, dy] = toPlane2(d, f);
  const ux = bx - ax;
  const uy = by - ay;
  const vx = dx - cx;
  const vy = dy - cy;
  const den = ux * vy - uy * vx;
  const lu = Math.hypot(ux, uy);
  const lv = Math.hypot(vx, vy);
  if (lu < 1e-9 || lv < 1e-9 || Math.abs(den) < 1e-9 * lu * lv) return null;
  const s = ((cx - ax) * vy - (cy - ay) * vx) / den;
  const t = ((cx - ax) * uy - (cy - ay) * ux) / den;
  return { s, t, p: addScaled(a, sub(b, a), s) };
}

/** 在平面內把線平移 d（正值往 normal × 方向 的左側） */
export function offsetInPlane(a: V3, b: V3, d: number, normal: V3): [V3, V3] {
  const dir = norm(sub(b, a));
  const side = norm(cross(normal, dir));
  return [addScaled(a, side, d), addScaled(b, side, d)];
}

export interface Circle {
  center: V3;
  radius: number;
  normal: V3;
}

/** 三點決定的圓；共線時 null */
export function circleFrom3(p1: V3, p2: V3, p3: V3): Circle | null {
  const a = sub(p2, p1);
  const b = sub(p3, p1);
  const n = cross(a, b);
  const n2 = dot(n, n);
  if (n2 < 1e-9 * dot(a, a) * dot(b, b) || n2 < 1e-12) return null;
  // 外心：p1 + ((|a|² b − |b|² a) × n) / (2|n|²)
  const t = cross(sub(scale(b, dot(a, a)), scale(a, dot(b, b))), n);
  const center = add(p1, scale(t, 1 / (2 * n2)));
  return { center, radius: dist(center, p1), normal: norm(n) };
}

export interface Arc extends Circle {
  /** 圓弧平面基底：u 指向起點 */
  u: V3;
  v: V3;
  /** 從起點經過中間點到終點的轉角（弧度，>0） */
  sweep: number;
}

/** 起點、弧上一點、終點決定的圓弧；共線時 null */
export function arcFrom3(p0: V3, pm: V3, p1: V3): Arc | null {
  const c = circleFrom3(p0, pm, p1);
  if (!c) return null;
  const u = norm(sub(p0, c.center));
  const v = norm(cross(c.normal, u));
  const ang = (p: V3) => {
    const d = sub(p, c.center);
    let a = Math.atan2(dot(d, v), dot(d, u));
    if (a < 0) a += 2 * Math.PI;
    return a;
  };
  // normal 由 p0→pm→p1 的右手方向決定，因此依序角度遞增
  const sweep = ang(p1) || 2 * Math.PI;
  return { ...c, u, v, sweep };
}

/** 弧上角度 a（自起點起算）的點 */
export function arcPointAt(arc: Arc, a: number): V3 {
  return add(arc.center, add(scale(arc.u, arc.radius * Math.cos(a)), scale(arc.v, arc.radius * Math.sin(a))));
}

/** 圓弧離散成折線（含首尾原點），每段不超過 maxDeg 度；共線時回傳直線兩點 */
export function arcPoints(p0: V3, pm: V3, p1: V3, maxDeg = 5): V3[] {
  const arc = arcFrom3(p0, pm, p1);
  if (!arc) return [p0, p1];
  const n = Math.max(2, Math.min(180, Math.ceil(((arc.sweep * 180) / Math.PI) / maxDeg)));
  const pts: V3[] = [p0];
  for (let i = 1; i < n; i++) pts.push(arcPointAt(arc, (arc.sweep * i) / n));
  pts.push(p1);
  return pts;
}

export function arcLength(p0: V3, pm: V3, p1: V3): number {
  const arc = arcFrom3(p0, pm, p1);
  return arc ? arc.radius * arc.sweep : dist(p0, p1);
}

export function polylineLength(pts: V3[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]);
  return s;
}

/** 圓離散成封閉折線（首尾相同） */
export function circlePoints(c: Circle, n = 64): V3[] {
  const u0 = Math.abs(c.normal[2]) < 0.9 ? cross(c.normal, [0, 0, 1]) : cross(c.normal, [1, 0, 0]);
  const u = norm(u0);
  const v = norm(cross(c.normal, u));
  const pts: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI;
    pts.push(add(c.center, add(scale(u, c.radius * Math.cos(a)), scale(v, c.radius * Math.sin(a)))));
  }
  return pts;
}

/** 點到圓（同平面投影後）最近的圓周點 */
export function closestOnCircle(p: V3, c: Circle): V3 {
  const q = projectToPlane(p, c.center, c.normal);
  const d = sub(q, c.center);
  const l = len(d);
  if (l < 1e-9) return add(c.center, scale(norm(Math.abs(c.normal[2]) < 0.9 ? cross(c.normal, [0, 0, 1]) : cross(c.normal, [1, 0, 0])), c.radius));
  return addScaled(c.center, d, c.radius / l);
}

import { closestOnLine, intersectInPlane, lineLineClosest, type PlaneFrame } from '../geom/lines';
import { lerp, type V3 } from '../geom/vec';
import { SWITCH_OF, type SnapKind, type SnapSwitch } from '../app/snapSettings';

/**
 * 鎖點判斷核心（純函式）：輸入游標、投影函式與候選點／線，回傳鎖到的點。
 * 三層：點（13 px，最近者勝、同距離比優先序）→ 線（8 px，最近點優先於延伸線）→ 任意點。
 */

export interface PtCand {
  p: V3;
  kind: SnapKind;
  drawingId?: string;
  local?: [number, number];
}

export interface SegCand {
  a: V3;
  b: V3;
  /** 可延伸（延伸線、延長線交點、延長線垂足） */
  ext: boolean;
  drawingId?: string;
  /** 圖紙局部座標（起、終） */
  la?: [number, number];
  lb?: [number, number];
}

export interface Snap {
  p: V3;
  kind: SnapKind;
  /** 螢幕位置 */
  sx: number;
  sy: number;
  /** 延伸線導引：端點 → 鎖點 */
  guide?: [V3, V3];
  drawingId?: string;
  local?: [number, number];
}

export interface SnapQuery {
  px: number;
  py: number;
  /** 世界座標 → 螢幕 [x, y, z]；z > 1 表示在相機後方 */
  project: (p: V3) => [number, number, number];
  points: PtCand[];
  segs: SegCand[];
  /** 生效中的點類開關（已套用臨時鎖點） */
  pt: Record<SnapSwitch, boolean>;
  prev?: V3;
  plane: PlaneFrame;
  is3d: boolean;
  /** 任意點：游標射線與工作平面交點 */
  free?: () => V3 | null;
}

export const R_POINT = 13;
export const R_LINE = 8;
/** 延伸線最多延伸原長的幾倍 */
export const EXT_FACTOR = 3;
/** 參與交點計算的線段上限 */
export const INT_SEGS = 40;

export const RANK: Record<SnapKind, number> = { ref: 0, end: 0, cpt: 0, int: 1, grid: 1, cen: 2, quad: 2, perp: 2, mid: 3, geom: 3, ext: 4, near: 4, free: 5 };

interface ScreenSeg {
  seg: SegCand;
  sa: [number, number];
  sb: [number, number];
  /** 游標在螢幕線上的參數（不夾） */
  t: number;
  /** 到線段（夾在 0~1）的距離 */
  dSeg: number;
  /** 到無限延長線的距離 */
  dLine: number;
}

function screenSeg(q: SnapQuery, seg: SegCand): ScreenSeg | null {
  const pa = q.project(seg.a);
  const pb = q.project(seg.b);
  if (pa[2] > 1 || pb[2] > 1) return null;
  const dx = pb[0] - pa[0];
  const dy = pb[1] - pa[1];
  const l2 = dx * dx + dy * dy;
  if (l2 < 1) return null;
  const t = ((q.px - pa[0]) * dx + (q.py - pa[1]) * dy) / l2;
  const tc = Math.max(0, Math.min(1, t));
  const dSeg = Math.hypot(q.px - (pa[0] + dx * tc), q.py - (pa[1] + dy * tc));
  const dLine = Math.hypot(q.px - (pa[0] + dx * t), q.py - (pa[1] + dy * t));
  return { seg, sa: [pa[0], pa[1]], sb: [pb[0], pb[1]], t, dSeg, dLine };
}

/** 參數 t 是否在線段上，或（可延伸時）在延長範圍內 */
const onOrExt = (t: number, seg: SegCand, extOn: boolean) => (t >= -1e-6 && t <= 1 + 1e-6) || (extOn && seg.ext && t >= -EXT_FACTOR && t <= 1 + EXT_FACTOR);

const localAt = (s: SegCand, t: number): [number, number] | undefined =>
  s.la && s.lb ? [s.la[0] + (s.lb[0] - s.la[0]) * t, s.la[1] + (s.lb[1] - s.la[1]) * t] : undefined;

export function resolveSnap(q: SnapQuery): Snap | null {
  const on = (k: SnapKind) => q.pt[SWITCH_OF[k]];
  // 在閉包內賦值，用斷言避免 TS 把 best 收窄成 null
  let best = null as Snap | null;
  let bestD = R_POINT;
  const consider = (p: V3, kind: SnapKind, extra?: Partial<Snap>) => {
    const s = q.project(p);
    if (s[2] > 1) return;
    const d = Math.hypot(s[0] - q.px, s[1] - q.py);
    if (d < bestD - 0.5 || (best && Math.abs(d - bestD) <= 0.5 && RANK[kind] < RANK[best.kind])) {
      bestD = d;
      best = { p, kind, sx: s[0], sy: s[1], ...extra };
    }
  };

  // ---- 第一層：點 ----
  for (const c of q.points) if (on(c.kind)) consider(c.p, c.kind, c.drawingId ? { drawingId: c.drawingId, local: c.local } : undefined);

  const needLines = q.pt.int || (q.pt.perp && q.prev) || q.pt.near || q.pt.ext;
  const screen: ScreenSeg[] = [];
  if (needLines) {
    for (const seg of q.segs) {
      const s = screenSeg(q, seg);
      if (s) screen.push(s);
    }
  }

  if (q.pt.int) {
    // 游標附近的線（含可延伸線的延長線）兩兩求交
    const near = screen
      .filter((s) => s.dSeg <= R_POINT || (q.pt.ext && s.seg.ext && s.dLine <= R_POINT && onOrExt(s.t, s.seg, true)))
      .sort((a, b) => Math.min(a.dSeg, a.dLine) - Math.min(b.dSeg, b.dLine))
      .slice(0, INT_SEGS);
    for (let i = 0; i < near.length; i++) {
      for (let j = i + 1; j < near.length; j++) {
        const A = near[i].seg;
        const B = near[j].seg;
        let hit: { s: number; t: number; p: V3 } | null = null;
        if (q.is3d) {
          const r = lineLineClosest(A.a, A.b, B.a, B.b);
          if (r && r.dist < 1) hit = { s: r.s, t: r.t, p: r.p };
        } else hit = intersectInPlane(A.a, A.b, B.a, B.b, q.plane);
        if (!hit || !onOrExt(hit.s, A, q.pt.ext) || !onOrExt(hit.t, B, q.pt.ext)) continue;
        consider(hit.p, 'int', A.drawingId ? { drawingId: A.drawingId, local: localAt(A, hit.s) } : undefined);
      }
    }
  }

  if (q.pt.perp && q.prev) {
    for (const s of screen) {
      if (Math.min(s.dSeg, s.seg.ext && q.pt.ext ? s.dLine : Infinity) > R_POINT) continue;
      const f = closestOnLine(q.prev, s.seg.a, s.seg.b);
      if (!onOrExt(f.t, s.seg, q.pt.ext)) continue;
      consider(f.p, 'perp', s.seg.drawingId ? { drawingId: s.seg.drawingId, local: localAt(s.seg, f.t) } : undefined);
    }
  }
  if (best) return best;

  // ---- 第二層：線 ----
  if (q.pt.near) {
    let lb: ScreenSeg | null = null;
    for (const s of screen) if (s.dSeg < R_LINE && (!lb || s.dSeg < lb.dSeg)) lb = s;
    if (lb) {
      const t = Math.max(0, Math.min(1, lb.t));
      const sx = lb.sa[0] + (lb.sb[0] - lb.sa[0]) * t;
      const sy = lb.sa[1] + (lb.sb[1] - lb.sa[1]) * t;
      return { p: lerp(lb.seg.a, lb.seg.b, t), kind: 'near', sx, sy, drawingId: lb.seg.drawingId, local: localAt(lb.seg, t) };
    }
  }
  if (q.pt.ext) {
    let eb: ScreenSeg | null = null;
    for (const s of screen) {
      if (!s.seg.ext || (s.t >= 0 && s.t <= 1) || s.t < -EXT_FACTOR || s.t > 1 + EXT_FACTOR) continue;
      if (s.dLine < R_LINE && (!eb || s.dLine < eb.dLine)) eb = s;
    }
    if (eb) {
      const p = lerp(eb.seg.a, eb.seg.b, eb.t);
      const sx = eb.sa[0] + (eb.sb[0] - eb.sa[0]) * eb.t;
      const sy = eb.sa[1] + (eb.sb[1] - eb.sa[1]) * eb.t;
      return { p, kind: 'ext', sx, sy, guide: [eb.t < 0 ? eb.seg.a : eb.seg.b, p] };
    }
  }

  // ---- 第三層：任意點 ----
  if (q.pt.free && q.free) {
    const p = q.free();
    if (p) return { p, kind: 'free', sx: q.px, sy: q.py };
  }
  return null;
}

/** 依臨時鎖點調整生效的開關：只開那一種，並關閉任意點 */
export function effectiveSwitches(pt: Record<SnapSwitch, boolean>, once: SnapSwitch | null): Record<SnapSwitch, boolean> {
  if (!once) return pt;
  return Object.fromEntries(Object.keys(pt).map((k) => [k, k === once])) as Record<SnapSwitch, boolean>;
}

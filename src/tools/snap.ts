import { ui } from '../app/ui';
import { SNAP_LABEL, snapOnce, snapSettings, type SnapKind, type SnapSwitch } from '../app/snapSettings';
import { segIntersect } from '../drawing/snapIndex';
import { levelAt } from '../geom/grid';
import { arcFrom3, arcPointAt, type PlaneFrame } from '../geom/lines';
import { addScaled, dot, lerp, sub, type V3 } from '../geom/vec';
import { circleQuadrants, constructionSegments } from '../model/construction';
import { controlPoints, isCurved } from '../model/memberPath';
import { store } from '../model/store';
import { geometryPoints, type MemberGeom } from '../view3d/members';
import type { Pane, Viewer } from '../view3d/viewer';
import type { ViewState } from '../view3d/view';
import { effectiveSwitches, R_POINT, resolveSnap, type PtCand, type SegCand, type Snap } from './snapCore';

export { SNAP_LABEL };
export type { Snap, SnapKind };

export interface SnapOpts {
  /** 上一點（垂足、正交、相對輸入的基準） */
  prev?: V3;
  /** 只鎖模型（軸線、構件、輔助物件）或只鎖圖紙 */
  only?: 'model' | 'drawing';
}

/**
 * 找游標附近的鎖點（仿 Tekla 鎖點開關）。
 * 依「物件類」開關收集候選點與線，交給 snapCore 依「點類」開關與優先序判斷。
 * 深度「平面」時，平面、立面視圖的點一律投影到工作平面（避免在 2FL 平面點到下層柱底得到 Z=0）。
 */
export function findSnap(viewer: Viewer, pane: Pane, px: number, py: number, opts: SnapOpts = {}): Snap | null {
  const vs = pane.vs;
  if (!vs) return null;
  const st = snapSettings.peek();
  const pt = effectiveSwitches(st.pt, snapOnce.peek());
  const useModel = opts.only !== 'drawing';
  const useDrawing = opts.only !== 'model' && (st.obj.drawing || opts.only === 'drawing');
  const points: PtCand[] = [];
  const segs: SegCand[] = [];
  if (useModel) {
    const ov = pane.overlay;
    if (st.obj.grid && ov) {
      // 自訂視圖、剖切面：只鎖深度內的軸線
      const filter = vs.def.kind === 'custom' || (vs.def.clips?.length ?? 0) > 0;
      for (const n of ov.nodes) if (!filter || vs.inDepth(n)) points.push({ p: n, kind: 'grid' });
      for (const l of ov.lines) if (!filter || segInDepth(vs, l.a, l.b)) segs.push({ a: l.a, b: l.b, ext: false });
    }
    if (st.obj.member) collectMembers(viewer, vs, px, py, pt, points, segs);
    if (st.obj.construction && ui.showConstructions.peek()) collectConstructions(vs, points, segs);
  }
  if (useDrawing) collectDrawings(viewer, vs, px, py, pt, points, segs);

  const s = resolveSnap({
    px,
    py,
    project: (p) => vs.project(p),
    points,
    segs,
    pt,
    prev: opts.prev,
    plane: vs.plane,
    is3d: vs.is3d,
    free: opts.only === 'drawing' ? undefined : () => vs.rayPlane(vs.ray(px, py)),
  });
  if (!s) return null;
  let r = s.kind === 'near' || s.kind === 'ext' || s.kind === 'free' ? applyOrtho(vs.plane, s, opts.prev, vs.is3d) : s;
  if (!vs.is3d && st.depth === 'plane') {
    const { origin, normal } = vs.plane;
    const proj = (p: V3) => addScaled(p, normal, -dot(sub(p, origin), normal));
    r = { ...r, p: proj(r.p), guide: r.guide && [proj(r.guide[0]), proj(r.guide[1])] };
  }
  return r;
}

/** 線段是否有部分在視圖深度內（平面、立面視圖） */
export function segInDepth(vs: ViewState, a: V3, b: V3): boolean {
  for (const pl of vs.def.kind === '3d' ? vs.userClips : vs.allClip) {
    const n: V3 = [pl.normal.x, pl.normal.y, pl.normal.z];
    if (dot(n, a) + pl.constant < -1 && dot(n, b) + pl.constant < -1) return false;
  }
  return true;
}

function collectMembers(viewer: Viewer, vs: ViewState, px: number, py: number, pt: Record<SnapSwitch, boolean>, points: PtCand[], segs: SegCand[]) {
  const hidden = ui.hidden.peek();
  const geomNear: MemberGeom[] = [];
  for (const g of viewer.members.geoms.values()) {
    if (hidden.has(g.id) || !viewer.segmentInDepth(vs, g)) continue;
    if (g.plate) {
      const n = g.plate.length;
      for (let i = 0; i < n; i++) {
        const a = g.plate[i];
        const b = g.plate[(i + 1) % n];
        points.push({ p: a, kind: 'ref' }, { p: lerp(a, b, 0.5), kind: 'mid' });
        segs.push({ a, b, ext: true });
      }
      continue;
    }
    const m = viewer.members.memberOf(g.id);
    if (!m) continue;
    const curved = isCurved(m);
    for (const p of controlPoints(m)) if (!curved || p !== m.arc) points.push({ p, kind: 'ref' });
    if (curved) {
      const arc = arcFrom3(m.start, m.arc!, m.end);
      if (arc) points.push({ p: arc.center, kind: 'cen' }, { p: arcPointAt(arc, arc.sweep / 2), kind: 'mid' });
    }
    const path = g.path;
    for (let i = 1; i < path.length; i++) {
      if (!curved) points.push({ p: lerp(path[i - 1], path[i], 0.5), kind: 'mid' });
      segs.push({ a: path[i - 1], b: path[i], ext: !curved });
    }
    if (pt.geom && geomNear.length < 20) {
      // 幾何點只算游標附近的構件
      const a = vs.project(path[0]);
      const b = vs.project(path[path.length - 1]);
      const d = Math.min(Math.hypot(a[0] - px, a[1] - py), Math.hypot(b[0] - px, b[1] - py));
      if (d < 80) geomNear.push(g);
    }
  }
  for (const g of geomNear) {
    const m = viewer.members.memberOf(g.id);
    if (m) for (const p of geometryPoints(m)) points.push({ p, kind: 'geom' });
  }
}

function collectConstructions(vs: ViewState, points: PtCand[], segs: SegCand[]) {
  const hidden = ui.hidden.peek();
  for (const c of store.p.constructions) {
    if (hidden.has(c.id)) continue;
    if (c.kind === 'point') {
      if (vs.inDepth(c.a)) points.push({ p: c.a, kind: 'cpt' });
      continue;
    }
    if (c.kind === 'line' && c.b) {
      if (!segInDepth(vs, c.a, c.b)) continue;
      points.push({ p: c.a, kind: 'end' }, { p: c.b, kind: 'end' }, { p: lerp(c.a, c.b, 0.5), kind: 'mid' });
      segs.push({ a: c.a, b: c.b, ext: true });
      continue;
    }
    if (c.kind === 'circle') {
      if (!vs.inDepth(c.a)) continue;
      points.push({ p: c.a, kind: 'cen' });
      for (const q of circleQuadrants(c)) points.push({ p: q, kind: 'quad' });
      for (const [a, b] of constructionSegments(c)) segs.push({ a, b, ext: false });
    }
  }
}

function collectDrawings(viewer: Viewer, vs: ViewState, px: number, py: number, pt: Record<SnapSwitch, boolean>, points: PtCand[], segs: SegCand[]) {
  const ray = vs.ray(px, py);
  const wpp = vs.worldPerPixel();
  for (const it of viewer.drawings.snappable(vs)) {
    const f = it.frame!;
    const hit = vs.rayPlane(ray, { origin: f.origin, normal: f.normal, right: f.right, up: f.up });
    if (!hit) continue;
    const [lx, ly] = viewer.drawings.toLocal(it, hit);
    const r = (R_POINT * wpp) / it.ref.scale;
    const q = viewer.drawings.snapIndex(it).query(lx, ly, r);
    const id = it.ref.id;
    for (const p of q.points) {
      const kind: SnapKind = p.kind === 'cen' ? 'cen' : p.kind === 'mid' ? 'mid' : 'end';
      points.push({ p: viewer.drawings.toWorld(it, p.x, p.y), kind, drawingId: id, local: [p.x, p.y] });
    }
    if (pt.int) {
      // 圖紙線在局部座標求交，比在世界座標快
      const near = q.segs.slice(0, 120);
      for (let i = 0; i < near.length; i++) {
        for (let j = i + 1; j < near.length; j++) {
          const x = segIntersect(near[i], near[j]);
          if (x && Math.abs(x[0] - lx) <= r && Math.abs(x[1] - ly) <= r) points.push({ p: viewer.drawings.toWorld(it, x[0], x[1]), kind: 'int', drawingId: id, local: [x[0], x[1]] });
        }
      }
    }
    for (const s of q.segs) {
      segs.push({ a: viewer.drawings.toWorld(it, s[0], s[1]), b: viewer.drawings.toWorld(it, s[2], s[3]), ext: false, drawingId: id, la: [s[0], s[1]], lb: [s[2], s[3]] });
    }
  }
}

function applyOrtho(plane: PlaneFrame, s: Snap, prev: V3 | undefined, is3d: boolean): Snap {
  if (!ui.ortho.peek() || !prev) return s;
  const d = sub(s.p, prev);
  const axes = [plane.right, plane.up];
  if (is3d) axes.push([0, 0, 1]);
  let bestAx = axes[0];
  let bestV = -1;
  for (const a of axes) {
    const v = Math.abs(dot(d, a));
    if (v > bestV) {
      bestV = v;
      bestAx = a;
    }
  }
  return { ...s, p: addScaled(prev, bestAx, dot(d, bestAx)), drawingId: undefined, local: undefined, guide: undefined };
}

/** 游標附近最近的一條線（選線用：構件軸線、輔助線、軸線、圖紙線） */
export function pickLine(viewer: Viewer, pane: Pane, px: number, py: number, tol = 10): { a: V3; b: V3; source: 'member' | 'construction' | 'grid' | 'drawing'; id?: string } | null {
  const vs = pane.vs;
  if (!vs) return null;
  const hidden = ui.hidden.peek();
  let best: { a: V3; b: V3; source: 'member' | 'construction' | 'grid' | 'drawing'; id?: string } | null = null;
  let bd = tol;
  const test = (a: V3, b: V3, source: 'member' | 'construction' | 'grid' | 'drawing', id?: string) => {
    const pa = vs.project(a);
    const pb = vs.project(b);
    if (pa[2] > 1 || pb[2] > 1) return;
    const dx = pb[0] - pa[0];
    const dy = pb[1] - pa[1];
    const l2 = dx * dx + dy * dy;
    if (l2 < 1) return;
    const t = Math.max(0, Math.min(1, ((px - pa[0]) * dx + (py - pa[1]) * dy) / l2));
    const d = Math.hypot(px - (pa[0] + dx * t), py - (pa[1] + dy * t));
    if (d < bd) {
      bd = d;
      best = { a, b, source, id };
    }
  };
  for (const g of viewer.members.geoms.values()) {
    if (hidden.has(g.id) || g.plate || !viewer.segmentInDepth(vs, g)) continue;
    for (let i = 1; i < g.path.length; i++) test(g.path[i - 1], g.path[i], 'member', g.id);
  }
  if (ui.showConstructions.peek())
    for (const c of store.p.constructions) if (c.kind === 'line' && c.b && !hidden.has(c.id) && segInDepth(vs, c.a, c.b)) test(c.a, c.b, 'construction', c.id);
  for (const l of pane.overlay?.lines ?? []) test(l.a, l.b, 'grid');
  return best;
}

/** 點所在樓層 id（z 與某樓層高程相同時） */
export function levelIdAt(z: number): string | undefined {
  return levelAt(store.p.levels, z, 1)?.id;
}

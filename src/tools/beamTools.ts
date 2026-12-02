import { toast, ui, type ToolId } from '../app/ui';
import { levelAt, levelBelow } from '../geom/grid';
import { arcPoints } from '../geom/lines';
import { addScaled, cross, dist, lerp, norm, round3, sub, type V3 } from '../geom/vec';
import { newMember } from '../model/defaults';
import { store } from '../model/store';
import { MEMBER_TYPE_LABEL, type Member } from '../model/types';
import { ghostMember } from '../view3d/members';
import type { Pane, PaneEvent, Viewer } from '../view3d/viewer';
import { defaultsOf, previewPolyline, type Tool } from './base';
import { SNAP_LABEL, type Snap } from './snap';
import type { Controller } from './tools';

/** 折梁、曲梁工具：構件類型取預設屬性的 memberType */

function makePathMember(key: 'polybeam' | 'curvedbeam', pts: V3[], extra: Partial<Member>): Member {
  const d = defaultsOf(key);
  const type = d.memberType ?? 'beam';
  const levels = store.p.levels;
  const zs = pts.map((p) => p[2]);
  const zTop = Math.max(...zs);
  const zBot = Math.min(...zs);
  const lvl = type === 'brace' ? levelBelow(levels, zBot) : (levelAt(levels, zTop, 1) ?? levelBelow(levels, zTop));
  const a = pts[0];
  const b = pts[pts.length - 1];
  return newMember(type, d, round3(a), round3(b), {
    levelId: lvl?.id,
    startRef: { levelId: levelAt(levels, a[2], 1)?.id },
    endRef: { levelId: levelAt(levels, b[2], 1)?.id },
    ...extra,
  });
}

/** 去掉相鄰重複點（雙擊結束時會多點一次） */
function dedupe(pts: V3[]): V3[] {
  const out: V3[] = [];
  for (const p of pts) if (!out.length || dist(out[out.length - 1], p) >= 1) out.push(p);
  return out;
}

/** 折梁：依序點折點，Enter、右鍵或雙擊完成 */
export class PolybeamTool implements Tool {
  id: ToolId = 'polybeam';
  usesSnap = true;
  private pts: V3[] = [];
  constructor(
    private c: Controller,
    _v: Viewer,
  ) {}
  start() {
    this.pts = [];
    this.prompt();
  }
  private prompt() {
    ui.prompt.value = this.pts.length
      ? `折梁：選第 ${this.pts.length + 1} 點（可輸入長度或 @dx,dy,dz；Enter、右鍵或雙擊完成）`
      : '折梁：選起點';
  }
  base() {
    return this.pts[this.pts.length - 1];
  }
  pointer(e: PaneEvent, snap: Snap | null) {
    if (e.type === 'dbl') {
      this.finish();
      return;
    }
    if (e.type === 'move' && this.pts.length && snap) {
      const pts = dedupe([...this.pts, snap.p]);
      const objs = [previewPolyline(pts)];
      if (pts.length >= 2) {
        const g = ghostMember(makePathMember('polybeam', pts, { path: pts.slice(1, -1) }));
        if (g) objs.unshift(g);
      }
      this.c.setPreview(objs);
      ui.snapKind.value = `${SNAP_LABEL[snap.kind]}　此段 ${Math.round(dist(this.pts[this.pts.length - 1], snap.p))}`;
    }
    if (e.type === 'up' && e.button === 0 && snap) this.point(snap.p);
  }
  point(p: V3) {
    this.pts.push(p);
    this.prompt();
  }
  finish() {
    const pts = dedupe(this.pts);
    if (pts.length >= 2) {
      const m = makePathMember('polybeam', pts, pts.length > 2 ? { path: pts.slice(1, -1).map(round3) } : {});
      store.add('members', [m], `建立折梁（${MEMBER_TYPE_LABEL[m.type]} ${m.profile}，${pts.length - 1} 段）`);
    } else if (this.pts.length) toast('折梁至少要兩點');
    this.cancel();
  }
  cancel() {
    this.pts = [];
    this.c.clearPreview();
    this.prompt();
  }
}

/** 曲梁：起點 → 終點 → 弧上一點（或輸入半徑） */
export class CurvedBeamTool implements Tool {
  id: ToolId = 'curvedbeam';
  usesSnap = true;
  private pts: V3[] = [];
  private pane: Pane | null = null;
  private cursor: V3 | null = null;
  constructor(
    private c: Controller,
    _v: Viewer,
  ) {}
  start() {
    this.pts = [];
    this.prompt();
  }
  private prompt() {
    ui.prompt.value = ['曲梁：選起點', '曲梁：選終點', '曲梁：點選弧上一點，或輸入半徑後按 Enter（弧往游標那側彎）'][this.pts.length] ?? '';
  }
  base() {
    return this.pts[this.pts.length - 1];
  }
  pointer(e: PaneEvent, snap: Snap | null) {
    this.pane = e.pane;
    if (e.type === 'move' && snap) {
      this.cursor = snap.p;
      if (this.pts.length === 1) this.c.setPreview([previewPolyline([this.pts[0], snap.p])]);
      if (this.pts.length === 2) {
        const [a, b] = this.pts;
        const g = dist(snap.p, a) > 1 && dist(snap.p, b) > 1 ? ghostMember(makePathMember('curvedbeam', [a, b], { arc: snap.p })) : null;
        this.c.setPreview([...(g ? [g] : []), previewPolyline(arcPoints(a, snap.p, b, 3))]);
      }
    }
    if (e.type === 'up' && e.button === 0 && snap) this.point(snap.p);
  }
  point(p: V3) {
    if (this.pts.length < 2) {
      if (this.pts.length === 1 && dist(this.pts[0], p) < 1) return;
      this.pts.push(p);
      this.prompt();
      return;
    }
    this.make(p);
  }
  numericInput(text: string): boolean {
    if (this.pts.length !== 2) return false;
    const R = Number(text);
    const [a, b] = this.pts;
    const c = dist(a, b);
    if (!(R > 0) || R < c / 2) {
      toast(`半徑須大於弦長的一半（${Math.round(c / 2)} mm）`);
      return true;
    }
    // 弧中點：弦中點往游標那一側偏移矢高 h = R − √(R² − (c/2)²)（取小於半圓的弧）
    const normal = this.pane?.vs?.plane.normal ?? [0, 0, 1];
    let side = norm(cross(normal, sub(b, a)));
    const mid = lerp(a, b, 0.5);
    if (this.cursor && (this.cursor[0] - mid[0]) * side[0] + (this.cursor[1] - mid[1]) * side[1] + (this.cursor[2] - mid[2]) * side[2] < 0) side = [-side[0], -side[1], -side[2]];
    const h = R - Math.sqrt(R * R - (c / 2) * (c / 2));
    this.make(addScaled(mid, side, h));
    return true;
  }
  private make(arc: V3) {
    const [a, b] = this.pts;
    if (dist(arc, a) < 1 || dist(arc, b) < 1) return;
    const m = makePathMember('curvedbeam', [a, b], { arc: round3(arc) });
    store.add('members', [m], `建立曲梁（${MEMBER_TYPE_LABEL[m.type]} ${m.profile}）`);
    this.cancel();
  }
  finish() {
    this.cancel();
  }
  cancel() {
    this.pts = [];
    this.c.clearPreview();
    this.prompt();
  }
}

import * as THREE from 'three';
import { toast, ui, type ToolId } from '../app/ui';
import { closestOnLine, toPlane2 } from '../geom/lines';
import { dist, type V3 } from '../geom/vec';
import {
  cCircle,
  cCircle3,
  cLine,
  cPoint,
  divisionPoints,
  extensionPoint,
  lineIntersection,
  parallelLine,
  perpendicularLine,
  pointsAlong,
  projectPoint,
} from '../model/construction';
import { store } from '../model/store';
import type { Construction } from '../model/types';
import { COLORS } from '../view3d/colors';
import type { Pane, PaneEvent, Viewer } from '../view3d/viewer';
import { previewLine, previewPolyline, type Tool } from './base';
import { pickLine, SNAP_LABEL, type Snap } from './snap';
import type { Controller } from './tools';

/** 輔助物件指令（功能區「繪製」） */

type Line = { a: V3; b: V3 };

function add(list: Construction[], label: string) {
  if (!list.length) return;
  store.add('constructions', list, `${label}（${list.length}）`);
}

/** 被選到的線用醒目色預覽 */
function hiLine(l: Line): THREE.Object3D {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...l.a, ...l.b], 3));
  const o = new THREE.Line(g, new THREE.LineBasicMaterial({ color: COLORS.construction, depthTest: false, transparent: true, linewidth: 2 }));
  o.renderOrder = 19;
  o.frustumCulled = false;
  return o;
}

/** 共用：選線階段（游標附近的線高亮，點一下選定） */
abstract class LinePickBase implements Tool {
  abstract id: ToolId;
  protected lines: Line[] = [];
  protected pane: Pane | null = null;
  constructor(
    protected c: Controller,
    protected v: Viewer,
  ) {}
  /** 需要幾條線 */
  protected need = 1;
  /** 選線階段不用鎖點；之後由子類決定 */
  get usesSnap(): boolean {
    return this.lines.length >= this.need && this.afterLinesUseSnap();
  }
  protected afterLinesUseSnap() {
    return false;
  }
  abstract prompt(): void;
  start() {
    this.lines = [];
    this.prompt();
  }
  protected onLinePicked() {}
  protected movePicked(_e: PaneEvent, _snap: Snap | null) {}
  protected upPicked(_e: PaneEvent, _snap: Snap | null) {}
  pointer(e: PaneEvent, snap: Snap | null) {
    this.pane = e.pane;
    if (this.lines.length < this.need) {
      const l = pickLine(this.v, e.pane, e.px, e.py);
      if (e.type === 'move') this.c.setPreview([...this.lines.map(hiLine), ...(l ? [hiLine(l)] : [])]);
      if (e.type === 'up' && e.button === 0) {
        if (!l) {
          toast('請點在構件、輔助線或軸線上');
          return;
        }
        this.lines.push({ a: l.a, b: l.b });
        this.c.setPreview(this.lines.map(hiLine));
        if (this.lines.length >= this.need) this.onLinePicked();
        this.prompt();
      }
      return;
    }
    if (e.type === 'move') this.movePicked(e, snap);
    if (e.type === 'up' && e.button === 0) this.upPicked(e, snap);
  }
  /** 回到選線階段 */
  protected restart() {
    this.lines = [];
    this.c.clearPreview();
    this.prompt();
  }
  finish() {
    this.cancel();
  }
  cancel() {
    this.lines = [];
    this.c.clearPreview();
    this.prompt();
  }
}

/** 加輔助點：每點一下加一點，可輸入座標 */
export class CPointTool implements Tool {
  id: ToolId = 'cpoint';
  usesSnap = true;
  constructor(
    private c: Controller,
    _v: Viewer,
  ) {}
  start() {
    ui.prompt.value = '輔助點：點選位置（可輸入 x,y,z 或 @dx,dy,dz 後按 Enter）';
  }
  pointer(e: PaneEvent, snap: Snap | null) {
    if (e.type === 'up' && e.button === 0 && snap) this.point(snap.p);
  }
  point(p: V3) {
    add([cPoint(p)], '建立輔助點');
  }
  finish() {
    this.c.setTool('select');
  }
  cancel() {}
}

/** 兩點輔助線（可連續） */
export class CLineTool implements Tool {
  id: ToolId = 'cline';
  usesSnap = true;
  private p1: V3 | null = null;
  constructor(
    private c: Controller,
    _v: Viewer,
  ) {}
  start() {
    this.p1 = null;
    this.prompt();
  }
  private prompt() {
    ui.prompt.value = this.p1 ? '輔助線：選第二點（可輸入長度或 @dx,dy,dz）' : '輔助線：選第一點';
  }
  base() {
    return this.p1 ?? undefined;
  }
  pointer(e: PaneEvent, snap: Snap | null) {
    if (e.type === 'move' && this.p1 && snap) {
      this.c.setPreview([previewLine(this.p1, snap.p)]);
      ui.snapKind.value = `${SNAP_LABEL[snap.kind]}　長度 ${Math.round(dist(this.p1, snap.p))}`;
    }
    if (e.type === 'up' && e.button === 0 && snap) this.point(snap.p);
  }
  point(p: V3) {
    if (!this.p1) {
      this.p1 = p;
      this.prompt();
      return;
    }
    if (dist(this.p1, p) < 1) return;
    add([cLine(this.p1, p)], '建立輔助線');
    this.p1 = null;
    this.c.clearPreview();
    this.prompt();
  }
  finish() {
    this.cancel();
  }
  cancel() {
    this.p1 = null;
    this.c.clearPreview();
    this.prompt();
  }
}

/** 平行輔助線：選線 → 點一下（通過該點）或輸入距離後在要的那側點一下 */
export class CParallelTool extends LinePickBase {
  id: ToolId = 'cparallel';
  private distance: number | null = null;
  protected afterLinesUseSnap() {
    return true;
  }
  prompt() {
    ui.prompt.value = !this.lines.length
      ? '平行輔助線：選參考線（構件、輔助線或軸線）'
      : this.distance === null
        ? '平行輔助線：點選通過的點，或輸入距離後按 Enter'
        : `平行輔助線：距離 ${this.distance}，點選要放的那一側`;
  }
  protected onLinePicked() {
    this.distance = null;
  }
  numericInput(text: string): boolean {
    if (!this.lines.length) return false;
    const d = Number(text);
    if (!(d > 0)) {
      toast(`距離錯誤「${text}」`);
      return true;
    }
    this.distance = d;
    this.prompt();
    return true;
  }
  private make(p: V3): [V3, V3] | null {
    const l = this.lines[0];
    const normal = this.pane?.vs?.plane.normal ?? [0, 0, 1];
    const d = this.distance ?? dist(p, closestOnLine(p, l.a, l.b).p);
    if (d < 1) return null;
    return parallelLine(l.a, l.b, d, p, normal);
  }
  protected movePicked(_e: PaneEvent, snap: Snap | null) {
    const r = snap && this.make(snap.p);
    this.c.setPreview([...this.lines.map(hiLine), ...(r ? [previewLine(r[0], r[1])] : [])]);
  }
  protected upPicked(_e: PaneEvent, snap: Snap | null) {
    const r = snap && this.make(snap.p);
    if (!r) return;
    add([cLine(r[0], r[1])], '建立平行輔助線');
    this.distance = null;
    this.restart();
  }
  cancel() {
    this.distance = null;
    super.cancel();
  }
}

/** 垂直輔助線：選線 → 選通過點（線段從該點到垂足） */
export class CPerpTool extends LinePickBase {
  id: ToolId = 'cperp';
  protected afterLinesUseSnap() {
    return true;
  }
  prompt() {
    ui.prompt.value = this.lines.length ? '垂直輔助線：選通過的點' : '垂直輔助線：選參考線';
  }
  private make(p: V3) {
    const l = this.lines[0];
    return perpendicularLine(l.a, l.b, p, this.pane?.vs?.plane.normal ?? [0, 0, 1]);
  }
  protected movePicked(_e: PaneEvent, snap: Snap | null) {
    if (!snap) return;
    const [a, b] = this.make(snap.p);
    this.c.setPreview([...this.lines.map(hiLine), previewLine(a, b)]);
  }
  protected upPicked(_e: PaneEvent, snap: Snap | null) {
    if (!snap) return;
    const [a, b] = this.make(snap.p);
    add([cLine(a, b)], '建立垂直輔助線');
    this.restart();
  }
}

/** 輔助圓：圓心 → 半徑點（或輸入半徑） */
export class CCircleTool implements Tool {
  id: ToolId = 'ccircle';
  usesSnap = true;
  private center: V3 | null = null;
  private pane: Pane | null = null;
  constructor(
    private c: Controller,
    _v: Viewer,
  ) {}
  start() {
    this.center = null;
    this.prompt();
  }
  private prompt() {
    ui.prompt.value = this.center ? '輔助圓：點選圓上一點，或輸入半徑後按 Enter' : '輔助圓：選圓心';
  }
  base() {
    return this.center ?? undefined;
  }
  private normal(): V3 {
    return this.pane?.vs?.plane.normal ?? [0, 0, 1];
  }
  pointer(e: PaneEvent, snap: Snap | null) {
    this.pane = e.pane;
    if (e.type === 'move' && this.center && snap) {
      const r = dist(this.center, snap.p);
      if (r > 1) {
        const c = cCircle(this.center, r, this.normal());
        this.c.setPreview([previewCircle(c)]);
        ui.snapKind.value = `${SNAP_LABEL[snap.kind]}　半徑 ${Math.round(r)}`;
      }
    }
    if (e.type === 'up' && e.button === 0 && snap) this.point(snap.p);
  }
  point(p: V3) {
    if (!this.center) {
      this.center = p;
      this.prompt();
      return;
    }
    this.make(dist(this.center, p));
  }
  numericInput(text: string): boolean {
    if (!this.center) return false;
    const r = Number(text);
    if (!(r > 0)) {
      toast(`半徑錯誤「${text}」`);
      return true;
    }
    this.make(r);
    return true;
  }
  private make(r: number) {
    if (!this.center || r < 1) return;
    add([cCircle(this.center, r, this.normal())], '建立輔助圓');
    this.cancel();
  }
  finish() {
    this.cancel();
  }
  cancel() {
    this.center = null;
    this.c.clearPreview();
    this.prompt();
  }
}

/** 三點輔助圓 */
export class CCircle3Tool implements Tool {
  id: ToolId = 'ccircle3';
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
    ui.prompt.value = `三點輔助圓：選第 ${this.pts.length + 1} 點`;
  }
  base() {
    return this.pts[this.pts.length - 1];
  }
  pointer(e: PaneEvent, snap: Snap | null) {
    if (e.type === 'move' && snap && this.pts.length) {
      if (this.pts.length === 2) {
        const c = cCircle3(this.pts[0], this.pts[1], snap.p);
        this.c.setPreview(c ? [previewCircle(c)] : [previewPolyline([...this.pts, snap.p])]);
      } else this.c.setPreview([previewLine(this.pts[0], snap.p)]);
    }
    if (e.type === 'up' && e.button === 0 && snap) this.point(snap.p);
  }
  point(p: V3) {
    this.pts.push(p);
    if (this.pts.length < 3) {
      this.prompt();
      return;
    }
    const c = cCircle3(this.pts[0], this.pts[1], this.pts[2]);
    if (!c) toast('三點共線，無法定圓');
    else add([c], '建立輔助圓');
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

/** 等分點：選線 → 輸入份數 */
export class CDivideTool extends LinePickBase {
  id: ToolId = 'cdivide';
  prompt() {
    ui.prompt.value = this.lines.length ? '等分點：輸入等分份數後按 Enter（例如 3 → 2 個點）' : '等分點：選要等分的線（構件、輔助線或軸線）';
  }
  numericInput(text: string): boolean {
    if (!this.lines.length) return false;
    const n = Math.round(Number(text));
    if (!(n >= 2 && n <= 200)) {
      toast('份數須為 2～200');
      return true;
    }
    const l = this.lines[0];
    add(divisionPoints(l.a, l.b, n).map(cPoint), `建立 ${n} 等分點`);
    this.restart();
    return true;
  }
}

/** 沿線距離點：選線（點在靠近起算的那一端）→ 輸入間距 */
export class CAlongTool extends LinePickBase {
  id: ToolId = 'calong';
  private from: V3 | null = null;
  private to: V3 | null = null;
  prompt() {
    ui.prompt.value = this.lines.length ? '沿線距離點：輸入間距後按 Enter（從靠近點選處的那一端起算）' : '沿線距離點：點選線靠近起算端的位置';
  }
  pointer(e: PaneEvent, snap: Snap | null) {
    if (!this.lines.length && e.type === 'up' && e.button === 0) {
      const l = pickLine(this.v, e.pane, e.px, e.py);
      if (l) {
        const s = e.pane.vs!.project(l.a);
        const t = e.pane.vs!.project(l.b);
        const nearA = Math.hypot(s[0] - e.px, s[1] - e.py) <= Math.hypot(t[0] - e.px, t[1] - e.py);
        this.from = nearA ? l.a : l.b;
        this.to = nearA ? l.b : l.a;
      }
    }
    super.pointer(e, snap);
  }
  numericInput(text: string): boolean {
    if (!this.lines.length || !this.from || !this.to) return false;
    const step = Number(text);
    if (!(step > 0)) {
      toast(`間距錯誤「${text}」`);
      return true;
    }
    const pts = pointsAlong(this.from, this.to, step);
    if (!pts.length) toast('間距大於線長');
    add(pts.map(cPoint), `建立沿線點（間距 ${step}）`);
    this.restart();
    return true;
  }
}

/** 兩線交點 */
export class CIntTool extends LinePickBase {
  id: ToolId = 'cint';
  protected need = 2;
  prompt() {
    ui.prompt.value = `兩線交點：選第 ${this.lines.length + 1} 條線`;
  }
  protected onLinePicked() {
    const [l1, l2] = this.lines;
    const plane = this.pane?.vs?.plane ?? { origin: [0, 0, 0] as V3, normal: [0, 0, 1] as V3, right: [1, 0, 0] as V3, up: [0, 1, 0] as V3 };
    const p = lineIntersection(l1.a, l1.b, l2.a, l2.b, plane);
    if (!p) toast('兩線平行，沒有交點');
    else add([cPoint(p)], '建立交點');
    this.lines = [];
    queueMicrotask(() => this.c.clearPreview());
  }
}

/** 延伸點：選線靠近要延伸的那端 → 輸入距離（正值往外） */
export class CExtTool extends LinePickBase {
  id: ToolId = 'cext';
  private end: 'a' | 'b' = 'b';
  prompt() {
    ui.prompt.value = this.lines.length ? '延伸點：輸入延伸距離後按 Enter（正值往外、負值往內）' : '延伸點：點選線靠近要延伸那端的位置';
  }
  pointer(e: PaneEvent, snap: Snap | null) {
    if (!this.lines.length && e.type === 'up' && e.button === 0) {
      const l = pickLine(this.v, e.pane, e.px, e.py);
      if (l) {
        const [ax, ay] = toPlane2(l.a, e.pane.vs!.plane);
        const [bx, by] = toPlane2(l.b, e.pane.vs!.plane);
        const hit = e.pane.vs!.rayPlane(e.pane.vs!.ray(e.px, e.py));
        if (hit) {
          const [hx, hy] = toPlane2(hit, e.pane.vs!.plane);
          this.end = Math.hypot(hx - ax, hy - ay) <= Math.hypot(hx - bx, hy - by) ? 'a' : 'b';
        }
      }
    }
    super.pointer(e, snap);
  }
  numericInput(text: string): boolean {
    if (!this.lines.length) return false;
    const d = Number(text);
    if (!Number.isFinite(d) || d === 0) {
      toast(`距離錯誤「${text}」`);
      return true;
    }
    const l = this.lines[0];
    add([cPoint(extensionPoint(l.a, l.b, this.end, d))], '建立延伸點');
    this.restart();
    return true;
  }
}

/** 投影點：先選點 → 再選線，於線上建立垂足點 */
export class CProjTool implements Tool {
  id: ToolId = 'cproj';
  private p: V3 | null = null;
  constructor(
    private c: Controller,
    private v: Viewer,
  ) {}
  get usesSnap() {
    return !this.p;
  }
  start() {
    this.p = null;
    this.prompt();
  }
  private prompt() {
    ui.prompt.value = this.p ? '投影點：選要投影到的線' : '投影點：選要投影的點';
  }
  pointer(e: PaneEvent, snap: Snap | null) {
    if (!this.p) {
      if (e.type === 'up' && e.button === 0 && snap) {
        this.p = snap.p;
        this.prompt();
      }
      return;
    }
    const l = pickLine(this.v, e.pane, e.px, e.py);
    if (e.type === 'move') this.c.setPreview(l ? [hiLine(l), previewLine(this.p, projectPoint(this.p, l.a, l.b))] : []);
    if (e.type === 'up' && e.button === 0 && l) {
      add([cPoint(projectPoint(this.p, l.a, l.b))], '建立投影點');
      this.cancel();
    }
  }
  finish() {
    this.cancel();
  }
  cancel() {
    this.p = null;
    this.c.clearPreview();
    this.prompt();
  }
}

function previewCircle(c: Construction): THREE.Object3D {
  const pts: V3[] = [];
  const n = c.normal!;
  const u0: V3 = Math.abs(n[2]) < 0.9 ? [n[1], -n[0], 0] : [0, n[2], -n[1]];
  const ul = Math.hypot(...u0);
  const u: V3 = [u0[0] / ul, u0[1] / ul, u0[2] / ul];
  const v: V3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    pts.push([c.a[0] + c.radius! * (u[0] * Math.cos(a) + v[0] * Math.sin(a)), c.a[1] + c.radius! * (u[1] * Math.cos(a) + v[1] * Math.sin(a)), c.a[2] + c.radius! * (u[2] * Math.cos(a) + v[2] * Math.sin(a))]);
  }
  return previewPolyline(pts);
}

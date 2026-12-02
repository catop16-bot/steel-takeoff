import * as THREE from 'three';
import { effect } from '@preact/signals';
import { addScaled, dot, type V3 } from '../geom/vec';
import { store, type Change } from '../model/store';
import type { Member, Project, ViewDef } from '../model/types';
import { ui } from '../app/ui';
import { findPane, leaves } from '../model/layout';
import { COLORS } from './colors';
import { DrawingLayer } from './drawings';
import { MemberLayer, obbCorners, type MemberGeom, type OBB } from './members';
import { ConstructionLayer } from './constructions';
import { constructionSegments } from '../model/construction';
import { constructionHandles, memberHandles, type Handle } from '../model/handles';
import { buildOverlay, disposeGroup, type ViewOverlay } from './overlay';
import { ViewState, type Ray } from './view';

export interface PaneEvent {
  pane: Pane;
  type: 'down' | 'move' | 'up' | 'dbl' | 'leave';
  px: number;
  py: number;
  button: number;
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
}

export interface PointerHandler {
  onPointer(e: PaneEvent): void;
}

export class Pane {
  /** 版面樹中的窗格 id */
  id: string;
  el: HTMLElement;
  vs: ViewState | null = null;
  overlay: ViewOverlay | null = null;
  labelsEl: HTMLDivElement;
  markerEl: HTMLDivElement;
  rubberEl: HTMLDivElement;
  labelPool: HTMLDivElement[] = [];

  constructor(id: string, el: HTMLElement) {
    this.id = id;
    this.el = el;
    this.labelsEl = div('pane-labels');
    this.markerEl = div('snap-marker');
    this.rubberEl = div('rubber');
    el.append(this.labelsEl, this.rubberEl, this.markerEl);
  }
}

function div(cls: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  return d;
}

/** 射線與構件拾取結果 */
export interface Hit {
  id: string;
  t: number;
  point: V3;
}

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly members = new MemberLayer();
  readonly drawings = new DrawingLayer(() => this.requestRender());
  /** 繪製中的預覽（橡皮筋構件） */
  readonly constructions = new ConstructionLayer();
  readonly preview = new THREE.Group();
  /** 鎖點導引線（延伸線） */
  readonly guides = new THREE.Group();
  /** 選取構件的參考線與端點把手 */
  private handles = new THREE.Group();
  private light = new THREE.DirectionalLight(0xffffff, 1.6);
  private panes = new Map<string, Pane>();
  private container: HTMLElement | null = null;
  private canvas: HTMLCanvasElement;
  private resizeObs = new ResizeObserver(() => this.requestRender());
  private dirty = true;
  private views = new Map<string, ViewState>();
  handler: PointerHandler | null = null;
  private drag: { pane: Pane; mode: 'pan' | 'orbit'; x: number; y: number; pivot?: V3; moved: boolean } | null = null;
  private spaceDown = false;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'gl';
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.autoClear = false;
    this.renderer.localClippingEnabled = false;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 1.5));
    this.scene.add(this.light, this.light.target);
    this.scene.add(this.members.root, this.constructions.root, this.drawings.root, this.preview, this.handles, this.guides);

    store.subscribe((c, p) => this.onProject(c, p));
    effect(() => {
      this.members.setSelection(store.selection.value);
      this.updateHandles();
      this.requestRender();
    });
    // 輔助物件：專案、選取、顯示開關、隱藏變動時重畫
    effect(() => {
      void store.project.value;
      this.constructions.sync(store.p.constructions, store.selection.value, ui.hidden.value, ui.showConstructions.value);
      this.updateHandles();
      this.requestRender();
    });
    effect(() => {
      this.members.setMode(ui.displayMode.value);
      this.requestRender();
    });
    effect(() => {
      this.members.setHidden(ui.hidden.value);
      this.updateHandles();
      this.requestRender();
    });
    effect(() => {
      void ui.labels.value;
      this.requestRender();
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !isTyping(e)) this.spaceDown = true;
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') this.spaceDown = false;
    });
    this.loop();
  }

  /** 掛到視圖區 DOM（可重複呼叫） */
  mount(container: HTMLElement) {
    if (this.container === container) return;
    if (this.container) this.resizeObs.unobserve(this.container);
    this.container = container;
    container.prepend(this.canvas);
    this.resizeObs.observe(container);
    this.requestRender();
  }

  // ---------- 專案同步 ----------

  private onProject(changes: Change[] | 'reset', p: Project) {
    if (changes === 'reset') {
      this.members.rebuild(p);
      this.drawings.sync(p);
      for (const vs of this.views.values()) this.disposeOverlayFor(vs);
      this.views.clear();
      for (const pane of this.panes.values()) {
        pane.vs = null;
        pane.overlay = null;
      }
      this.bindPanes();
    } else if (changes.length && changes.every((c) => c.coll === 'views' && c.before && c.after && lightViewChange(c.before as ViewDef, c.after as ViewDef))) {
      // 只改剖切面、工作平面、相機：只更新那個視圖，不重建全部
      for (const c of changes) {
        if (c.coll !== 'views') continue;
        const vs = this.views.get(c.id);
        if (!vs) continue;
        const before = c.before as ViewDef;
        vs.def = c.after as ViewDef;
        if (JSON.stringify(before.workPlane) !== JSON.stringify(vs.def.workPlane)) vs.sync(p);
        else vs.syncClips();
        for (const pane of this.panes.values()) if (pane.vs === vs) this.rebuildOverlay(pane);
      }
    } else {
      const mem = changes.filter((c): c is { coll: 'members'; id: string; before?: Member; after?: Member } => c.coll === 'members');
      if (mem.length) this.members.update(mem.map((c) => ({ id: c.id, before: c.before, after: c.after })));
      const structural = changes.some((c) => c.coll === 'grids' || c.coll === 'levels' || c.coll === 'views');
      if (structural || changes.some((c) => c.coll === 'drawings')) this.drawings.sync(p);
      if (structural) {
        // 視圖定義更新
        for (const [id, vs] of this.views) {
          const def = p.views.find((v) => v.id === id);
          if (!def) {
            this.disposeOverlayFor(vs);
            this.views.delete(id);
            continue;
          }
          vs.def = def;
          vs.sync(p);
        }
        for (const pane of this.panes.values()) this.rebuildOverlay(pane);
        this.bindPanes();
      }
    }
    this.updateHandles();
    this.requestRender();
  }

  private disposeOverlayFor(vs: ViewState) {
    for (const pane of this.panes.values()) {
      if (pane.vs === vs && pane.overlay) {
        this.scene.remove(pane.overlay.group);
        disposeGroup(pane.overlay.group);
        pane.overlay = null;
      }
    }
  }

  viewState(def: ViewDef): ViewState {
    let vs = this.views.get(def.id);
    if (!vs) {
      vs = new ViewState(def, store.p);
      this.views.set(def.id, vs);
    }
    return vs;
  }

  // ---------- 窗格 ----------

  /** Preact 掛上窗格元素 */
  attachPane(id: string, el: HTMLElement) {
    const old = this.panes.get(id);
    if (old && old.el === el) return;
    if (old) this.dropPane(old);
    const pane = new Pane(id, el);
    this.panes.set(id, pane);
    this.resizeObs.observe(el);
    this.attachEvents(pane);
    this.bindPanes();
    this.requestRender();
  }

  /** Preact 卸下窗格元素（只在仍是同一個元素時移除，避免重新掛載時誤刪） */
  detachPane(id: string, el: HTMLElement | null) {
    const old = this.panes.get(id);
    if (!old || (el && old.el !== el)) return;
    this.dropPane(old);
    this.panes.delete(id);
    this.requestRender();
  }

  private dropPane(old: Pane) {
    old.labelsEl.remove();
    old.markerEl.remove();
    old.rubberEl.remove();
    this.resizeObs.unobserve(old.el);
    if (old.overlay) {
      this.scene.remove(old.overlay.group);
      disposeGroup(old.overlay.group);
      old.overlay = null;
    }
    if (this.drag?.pane === old) this.drag = null;
  }

  /** 依版面樹綁定各窗格的視圖 */
  bindPanes() {
    const p = store.p;
    const tree = ui.layout.peek();
    for (const pane of this.panes.values()) {
      const def = p.views.find((v) => v.id === findPane(tree, pane.id)?.view) ?? p.views[0];
      if (!def) continue;
      const vs = this.viewState(def);
      if (pane.vs !== vs) {
        pane.vs = vs;
        const r = pane.el.getBoundingClientRect();
        vs.setSize(r.width, r.height);
        if (!def.camera && !vs.fitted && r.width > 2) {
          vs.fit(p, this.members.bounds());
          vs.fitted = true;
        }
        this.rebuildOverlay(pane);
      }
    }
    this.requestRender();
  }

  private rebuildOverlay(pane: Pane) {
    if (pane.overlay) {
      this.scene.remove(pane.overlay.group);
      disposeGroup(pane.overlay.group);
      pane.overlay = null;
    }
    if (!pane.vs) return;
    const cs = ui.clipSel.peek();
    pane.overlay = buildOverlay(pane.vs, store.p, cs && cs.viewId === pane.vs.def.id ? cs.i : -1);
    pane.overlay.group.visible = false;
    this.scene.add(pane.overlay.group);
  }

  /** 重建顯示某個視圖（依 id）的窗格疊加層，例如剖切面選取改變時 */
  refreshViewId(viewId: string) {
    for (const pane of this.panes.values()) if (pane.vs?.def.id === viewId) this.rebuildOverlay(pane);
    this.requestRender();
  }

  /** 視圖定義在本地改了（例如拖曳剖切面中）：重算裁切並重建顯示該視圖的窗格疊加層 */
  refreshView(vs: ViewState) {
    vs.syncClips();
    for (const pane of this.panes.values()) if (pane.vs === vs) this.rebuildOverlay(pane);
    this.requestRender();
  }

  activePane(): Pane | undefined {
    return this.panes.get(ui.activePane.peek()) ?? this.allPanes()[0];
  }

  /** 依版面順序（左上到右下）列出目前掛著的窗格 */
  allPanes(): Pane[] {
    const order = leaves(ui.layout.peek()).map((l) => l.id);
    return [...this.panes.values()].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  }

  fitAll(pane = this.activePane()) {
    if (!pane?.vs) return;
    const r = pane.el.getBoundingClientRect();
    if (r.width > 2) pane.vs.setSize(r.width, r.height);
    pane.vs.fit(store.p, this.members.bounds().union(this.drawings.bounds()));
    this.requestRender();
  }

  /** Ctrl+P：平面／立面視圖切換可旋轉 */
  toggleRotatable(pane = this.activePane()) {
    const vs = pane?.vs;
    if (!vs || vs.def.kind === '3d') {
      if (vs) {
        vs.toggleOrtho();
        this.requestRender();
      }
      return;
    }
    vs.rotatable = !vs.rotatable;
    if (vs.rotatable) {
      vs.cam.pitch = vs.def.kind === 'plan' ? 55 : 20;
      vs.cam.yaw = vs.baseYaw + (vs.def.kind === 'plan' ? 0 : -25);
      vs.cam.ortho = false;
      vs.cam.distance = vs.cam.distance * 1.4;
    } else {
      vs.sync(store.p);
      vs.fit(store.p, this.members.bounds());
    }
    vs.updateCamera();
    this.requestRender();
  }

  // ---------- 事件 ----------

  private attachEvents(pane: Pane) {
    const el = pane.el;
    const pos = (e: MouseEvent) => {
      const r = el.getBoundingClientRect();
      // 同一個視圖可能同時開在大小不同的窗格，事件前先對齊這個窗格的尺寸
      const vs = pane.vs;
      if (vs && r.width > 2 && (Math.abs(vs.width - r.width) > 0.5 || Math.abs(vs.height - r.height) > 0.5)) vs.setSize(r.width, r.height);
      return [e.clientX - r.left, e.clientY - r.top] as const;
    };
    const send = (type: PaneEvent['type'], e: MouseEvent) => {
      const [px, py] = pos(e);
      this.handler?.onPointer({ pane, type, px, py, button: e.button, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey });
    };
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      if (ui.activePane.peek() !== pane.id) ui.activePane.value = pane.id;
      const [px, py] = pos(e);
      const vs = pane.vs;
      if (!vs) return;
      const wantPan = e.button === 1 || (e.button === 0 && this.spaceDown);
      const wantOrbit = e.button === 2 || (e.button === 0 && e.altKey) || (e.button === 1 && (e.ctrlKey || e.metaKey));
      if (wantOrbit && vs.is3d) {
        const hit = this.pick(pane, px, py);
        this.drag = { pane, mode: 'orbit', x: px, y: py, pivot: hit?.point, moved: false };
        el.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
      if (wantPan || (e.button === 2 && !vs.is3d)) {
        this.drag = { pane, mode: 'pan', x: px, y: py, moved: false };
        el.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
      if (e.button === 0) {
        el.setPointerCapture(e.pointerId);
        send('down', e);
      }
    });
    el.addEventListener('pointermove', (e) => {
      const [px, py] = pos(e);
      if (this.drag && this.drag.pane === pane) {
        const dx = px - this.drag.x;
        const dy = py - this.drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 2) this.drag.moved = true;
        this.drag.x = px;
        this.drag.y = py;
        if (this.drag.mode === 'pan') pane.vs?.pan(dx, dy);
        else pane.vs?.orbit(dx, dy, this.drag.pivot);
        this.requestRender();
        return;
      }
      send('move', e);
    });
    el.addEventListener('pointerup', (e) => {
      if (this.drag && this.drag.pane === pane) {
        const d = this.drag;
        this.drag = null;
        el.releasePointerCapture(e.pointerId);
        this.saveCamera(pane);
        // 右鍵沒拖曳 = 結束／中斷（同 Tekla 中鍵完成多邊形）
        if (!d.moved && e.button === 2) send('up', e);
        if (!d.moved && e.button === 1) send('up', e);
        return;
      }
      if (e.button === 0) send('up', e);
    });
    el.addEventListener('dblclick', (e) => send('dbl', e));
    el.addEventListener('pointerleave', (e) => send('leave', e));
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const vs = pane.vs;
        if (!vs) return;
        const [px, py] = pos(e);
        const scaleDelta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
        if (e.ctrlKey) {
          vs.zoomAt(px, py, Math.exp(scaleDelta * 0.01));
        } else if (ui.trackpad.peek()) {
          vs.pan(-e.deltaX, -e.deltaY);
        } else {
          const hit = vs.is3d && !vs.cam.ortho ? this.pick(pane, px, py)?.point : undefined;
          vs.zoomAt(px, py, Math.exp(Math.max(-1, Math.min(1, scaleDelta * 0.0018))), hit);
        }
        this.requestRender();
        clearTimeout((pane as any)._camTimer);
        (pane as any)._camTimer = setTimeout(() => this.saveCamera(pane), 600);
      },
      { passive: false },
    );
  }

  /** 相機位置存回視圖定義（不進 Undo） */
  private saveCamera(pane: Pane) {
    const vs = pane.vs;
    if (!vs) return;
    vs.def = { ...vs.def, camera: vs.snapshot() };
    const p = store.p;
    const i = p.views.findIndex((v) => v.id === vs.def.id);
    if (i >= 0) p.views[i] = vs.def;
  }

  // ---------- 拾取 ----------

  /** 射線在視圖深度範圍內的參數區間 */
  private depthRange(vs: ViewState, r: Ray): [number, number] {
    let lo = -Infinity;
    let hi = Infinity;
    // 3D 視圖沒有深度範圍，但剖切面仍要算
    for (const pl of vs.def.kind === '3d' ? vs.userClips : vs.allClip) {
      const n: V3 = [pl.normal.x, pl.normal.y, pl.normal.z];
      const a = dot(n, r.origin) + pl.constant;
      const b = dot(n, r.dir);
      if (Math.abs(b) < 1e-12) {
        if (a < 0) return [1, 0];
        continue;
      }
      const t = -a / b;
      if (b > 0) lo = Math.max(lo, t);
      else hi = Math.min(hi, t);
    }
    return [lo, hi];
  }

  pick(pane: Pane, px: number, py: number): Hit | null {
    const vs = pane.vs;
    if (!vs) return null;
    const r = vs.ray(px, py);
    const [lo, hi] = this.depthRange(vs, r);
    let best: Hit | null = null;
    const lineMode = ui.displayMode.peek() === 'line';
    const allow = ui.selectable.peek();
    const hidden = ui.hidden.peek();
    // 輔助物件很細，游標 6 px 內就優先選它
    const aux = allow.has('construction') ? this.pickConstruction(vs, px, py) : null;
    if (aux) return aux;
    for (const g of this.members.geoms.values()) {
      const mt = this.members.memberOf(g.id)?.type;
      if ((mt && !allow.has(mt)) || hidden.has(g.id)) continue;
      if (lineMode || g.error) {
        for (let i = 1; i < g.path.length; i++) {
          const d = this.screenDistToSegment(vs, px, py, g.path[i - 1], g.path[i]);
          if (d !== null && d.dist < 6) {
            const pt = d.point;
            const t = dot([pt[0] - r.origin[0], pt[1] - r.origin[1], pt[2] - r.origin[2]], r.dir);
            if (t >= lo - 1 && t <= hi + 1 && (!best || t < best.t)) best = { id: g.id, t, point: pt };
          }
        }
        continue;
      }
      for (const ob of g.obbs) {
        const span = rayOBBSpan(r, ob);
        if (!span) continue;
        const t0 = Math.max(span[0], lo);
        const t1 = Math.min(span[1], hi);
        if (t0 > t1 || t1 < 0) continue;
        const t = Math.max(t0, 0);
        if (!best || t < best.t) best = { id: g.id, t, point: addScaled(r.origin, r.dir, t) };
      }
    }
    return best;
  }

  /** 游標附近的輔助物件（點 7 px、線 6 px，須在視圖深度內） */
  pickConstruction(vs: ViewState, px: number, py: number): Hit | null {
    if (!ui.showConstructions.peek()) return null;
    let best: Hit | null = null;
    let bd = 7;
    for (const c of this.constructions.items.values()) {
      if (c.kind === 'point') {
        if (!vs.inDepth(c.a)) continue;
        const s = vs.project(c.a);
        if (s[2] > 1) continue;
        const d = Math.hypot(s[0] - px, s[1] - py);
        if (d < bd) {
          bd = d;
          best = { id: c.id, t: 0, point: c.a };
        }
        continue;
      }
      for (const [a, b] of constructionSegments(c)) {
        const d = this.screenDistToSegment(vs, px, py, a, b);
        if (d && d.dist < Math.min(bd, 6) && vs.inDepth(d.point)) {
          bd = d.dist;
          best = { id: c.id, t: 0, point: d.point };
        }
      }
    }
    return best;
  }

  private screenDistToSegment(vs: ViewState, px: number, py: number, a: V3, b: V3): { dist: number; point: V3 } | null {
    const pa = vs.project(a);
    const pb = vs.project(b);
    if (pa[2] > 1 || pb[2] > 1) return null;
    const dx = pb[0] - pa[0];
    const dy = pb[1] - pa[1];
    const l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((px - pa[0]) * dx + (py - pa[1]) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const sx = pa[0] + dx * t;
    const sy = pa[1] + dy * t;
    return { dist: Math.hypot(px - sx, py - sy), point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t] };
  }

  /** 框選：window=true 須整支在框內（左→右），否則相交即選（右→左） */
  boxSelect(pane: Pane, x0: number, y0: number, x1: number, y1: number, window: boolean): string[] {
    const vs = pane.vs;
    if (!vs) return [];
    const minX = Math.min(x0, x1);
    const maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1);
    const maxY = Math.max(y0, y1);
    const out: string[] = [];
    const allow = ui.selectable.peek();
    const hidden = ui.hidden.peek();
    const inBox = (pts: V3[]) => {
      let ax = Infinity;
      let bx = -Infinity;
      let ay = Infinity;
      let by = -Infinity;
      for (const p of pts) {
        const s = vs.project(p);
        if (s[2] > 1) return false;
        ax = Math.min(ax, s[0]);
        bx = Math.max(bx, s[0]);
        ay = Math.min(ay, s[1]);
        by = Math.max(by, s[1]);
      }
      return window ? ax >= minX && bx <= maxX && ay >= minY && by <= maxY : ax <= maxX && bx >= minX && ay <= maxY && by >= minY;
    };
    if (allow.has('construction') && ui.showConstructions.peek()) {
      for (const c of this.constructions.items.values()) {
        const pts = c.kind === 'point' ? [c.a] : constructionSegments(c).flat();
        if (!pts.some((p) => vs.inDepth(p))) continue;
        if (inBox(pts)) out.push(c.id);
      }
    }
    for (const g of this.members.geoms.values()) {
      const mt = this.members.memberOf(g.id)?.type;
      if ((mt && !allow.has(mt)) || hidden.has(g.id)) continue;
      if (!this.segmentInDepth(vs, g)) continue;
      const pts = ui.displayMode.peek() === 'line' || g.error ? g.path : g.obbs.flatMap(obbCorners);
      let ax = Infinity;
      let bx = -Infinity;
      let ay = Infinity;
      let by = -Infinity;
      let behind = false;
      for (const p of pts) {
        const s = vs.project(p);
        if (s[2] > 1) behind = true;
        ax = Math.min(ax, s[0]);
        bx = Math.max(bx, s[0]);
        ay = Math.min(ay, s[1]);
        by = Math.max(by, s[1]);
      }
      if (behind) continue;
      const inside = ax >= minX && bx <= maxX && ay >= minY && by <= maxY;
      const overlap = ax <= maxX && bx >= minX && ay <= maxY && by >= minY;
      if (window ? inside : overlap) out.push(g.id);
    }
    return out;
  }

  /** 構件包圍盒是否有部分在視圖深度內（兩裁切面平行，各自檢查最大值即可） */
  segmentInDepth(vs: ViewState, g: MemberGeom): boolean {
    return g.obbs.some((ob) => this.obbInDepth(vs, ob));
  }

  /** 單一包圍盒是否有部分在視圖深度內 */
  obbInDepth(vs: ViewState, g: OBB): boolean {
    for (const pl of vs.def.kind === '3d' ? vs.userClips : vs.allClip) {
      const n: V3 = [pl.normal.x, pl.normal.y, pl.normal.z];
      const ext = Math.abs(dot(n, g.axes[0])) * g.half[0] + Math.abs(dot(n, g.axes[1])) * g.half[1] + Math.abs(dot(n, g.axes[2])) * g.half[2];
      if (dot(n, g.center) + pl.constant + ext < 0) return false;
    }
    return true;
  }

  // ---------- 選取把手 ----------

  /** 目前選取物件的把手（直接修改用；選太多時不顯示） */
  selectionHandles(): Handle[] {
    const sel = store.selection.peek();
    if (!sel.size || sel.size > 300) return [];
    const hidden = ui.hidden.peek();
    const out: Handle[] = [];
    for (const id of sel) {
      if (hidden.has(id)) continue;
      const m = this.members.memberOf(id);
      if (m) {
        out.push(...memberHandles(m));
        continue;
      }
      const c = this.constructions.items.get(id);
      if (c) out.push(...constructionHandles(c));
    }
    return out;
  }

  /** 游標 8 px 內的把手（需在視圖深度內） */
  pickHandle(pane: Pane, px: number, py: number): Handle | null {
    const vs = pane.vs;
    if (!vs) return null;
    let best: Handle | null = null;
    let bd = 8;
    for (const h of this.selectionHandles()) {
      if (!vs.inDepth(h.p)) continue;
      const s = vs.project(h.p);
      if (s[2] > 1) continue;
      const d = Math.hypot(s[0] - px, s[1] - py);
      // 同距離時折點、端點優先於中點
      if (d < bd - (h.style === 'mid' ? 0.5 : 0) || (d <= bd && best?.style === 'mid' && h.style !== 'mid')) {
        bd = d;
        best = h;
      }
    }
    return best;
  }

  private updateHandles() {
    for (const c of [...this.handles.children]) {
      this.handles.remove(c);
      disposeGroup(c);
    }
    const sel = store.selection.peek();
    if (!sel.size || sel.size > 300) return;
    const line: number[] = [];
    for (const id of sel) {
      const g = this.members.geoms.get(id);
      if (!g || ui.hidden.peek().has(id)) continue;
      for (let i = 1; i < g.path.length; i++) line.push(...g.path[i - 1], ...g.path[i]);
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(line, 3));
    const l = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: COLORS.edgeSelected, depthTest: false, transparent: true }));
    l.renderOrder = 10;
    l.frustumCulled = false;
    const mk = (arr: number[], color: string, size = 9) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      const pts = new THREE.Points(g, new THREE.PointsMaterial({ color, size, sizeAttenuation: false, depthTest: false, transparent: true }));
      pts.renderOrder = 11;
      pts.frustumCulled = false;
      return pts;
    };
    const by: Record<Handle['style'], number[]> = { start: [], end: [], mid: [], vertex: [] };
    for (const h of this.selectionHandles()) by[h.style].push(...h.p);
    this.handles.add(l, mk(by.mid, '#3d7bd9', 7), mk(by.vertex, '#ffffff', 8), mk(by.start, '#f2d600'), mk(by.end, '#d63bd6'));
  }

  // ---------- 繪製 ----------

  requestRender() {
    this.dirty = true;
  }

  private loop = () => {
    requestAnimationFrame(this.loop);
    if (!this.dirty) return;
    this.dirty = false;
    this.render();
  };

  private render() {
    if (!this.container) return;
    const r = this.container.getBoundingClientRect();
    const w = Math.max(1, Math.floor(r.width));
    const h = Math.max(1, Math.floor(r.height));
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== h) this.renderer.setSize(w, h, false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    const rd = this.renderer;
    rd.setScissorTest(false);
    rd.setClearColor(0xc9d2dc, 1);
    rd.clear();
    rd.setScissorTest(true);
    for (const pane of this.panes.values()) {
      if (!pane?.vs || !pane.overlay) continue;
      const pr = pane.el.getBoundingClientRect();
      const x = pr.left - r.left;
      const y = pr.top - r.top;
      const pw = pr.width;
      const ph = pr.height;
      if (pw < 2 || ph < 2) continue;
      const vs = pane.vs;
      if (Math.abs(vs.width - pw) > 0.5 || Math.abs(vs.height - ph) > 0.5) vs.setSize(pw, ph);
      if (!vs.fitted && !vs.def.camera) {
        vs.fit(store.p, this.members.bounds());
        vs.fitted = true;
      }
      rd.setViewport(x, h - y - ph, pw, ph);
      rd.setScissor(x, h - y - ph, pw, ph);
      rd.setClearColor(vs.is3d ? COLORS.bg3d : COLORS.bgPlan, 1);
      rd.clear();
      rd.clippingPlanes = vs.allClip;
      this.drawings.setPass(vs.is3d);
      for (const p of this.panes.values()) if (p.overlay) p.overlay.group.visible = p === pane;
      // 頭燈：跟著相機方向，略偏左上
      const eye = vs.eyeDir();
      const up = vs.screenUp();
      const t = vs.cam.target;
      this.light.position.set(t[0] + (eye[0] + up[0] * 0.5) * 1e5, t[1] + (eye[1] + up[1] * 0.5) * 1e5, t[2] + (eye[2] + up[2] * 0.5 + 0.3) * 1e5);
      this.light.target.position.set(t[0], t[1], t[2]);
      this.light.target.updateMatrixWorld();
      rd.render(this.scene, vs.camera);
      this.updateLabels(pane);
    }
    rd.clippingPlanes = [];
  }

  private updateLabels(pane: Pane) {
    const vs = pane.vs!;
    const labels = pane.overlay?.labels ?? [];
    let used = 0;
    for (const l of labels) {
      const s = vs.project(l.pos);
      if (s[2] > 1 || s[0] < -40 || s[1] < -40 || s[0] > vs.width + 40 || s[1] > vs.height + 40) continue;
      let el = pane.labelPool[used];
      if (!el) {
        el = document.createElement('div');
        pane.labelsEl.appendChild(el);
        pane.labelPool[used] = el;
      }
      el.className = l.kind === 'grid' ? 'lbl-grid' : 'lbl-level';
      if (el.textContent !== l.text) el.textContent = l.text;
      el.style.transform = `translate(${s[0].toFixed(1)}px, ${s[1].toFixed(1)}px)`;
      el.style.display = '';
      used++;
    }
    // 構件標註（平面、立面視圖）：編號或斷面
    const mode = ui.labels.peek();
    if (mode !== 'none' && !vs.is3d) {
      let n = 0;
      for (const g of this.members.geoms.values()) {
        if (n >= 600) break;
        const m = this.members.memberOf(g.id);
        if (!m || ui.hidden.peek().has(g.id) || !this.segmentInDepth(vs, g)) continue;
        let pos: V3;
        if (g.plate) {
          const c = g.plate.reduce<V3>((a, p) => [a[0] + p[0], a[1] + p[1], a[2] + p[2]], [0, 0, 0]);
          pos = [c[0] / g.plate.length, c[1] / g.plate.length, c[2] / g.plate.length];
        } else pos = pathMidpoint(g.path);
        const s = vs.project(pos);
        if (s[2] > 1 || s[0] < 0 || s[1] < 0 || s[0] > vs.width || s[1] > vs.height) continue;
        const text = mode === 'mark' ? m.mark || '?' : m.profile;
        let el = pane.labelPool[used];
        if (!el) {
          el = document.createElement('div');
          pane.labelsEl.appendChild(el);
          pane.labelPool[used] = el;
        }
        el.className = 'lbl-member';
        if (el.textContent !== text) el.textContent = text;
        el.style.transform = `translate(${s[0].toFixed(1)}px, ${s[1].toFixed(1)}px)`;
        el.style.display = '';
        used++;
        n++;
      }
    }
    for (let i = used; i < pane.labelPool.length; i++) pane.labelPool[i].style.display = 'none';
  }
}

/** 射線與定向包圍盒的進出參數 */
export function rayOBBSpan(r: Ray, g: OBB): [number, number] | null {
  let tMin = -Infinity;
  let tMax = Infinity;
  const d: V3 = [g.center[0] - r.origin[0], g.center[1] - r.origin[1], g.center[2] - r.origin[2]];
  for (let i = 0; i < 3; i++) {
    const a = g.axes[i];
    const e = dot(a, d);
    const f = dot(a, r.dir);
    const h = Math.max(g.half[i], 2);
    if (Math.abs(f) > 1e-9) {
      let t1 = (e + h) / f;
      let t2 = (e - h) / f;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return null;
    } else if (-e - h > 0 || -e + h < 0) return null;
  }
  return [tMin, tMax];
}

export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

/** 折線長度一半處的點（標註位置） */
export function pathMidpoint(path: V3[]): V3 {
  if (path.length < 2) return path[0] ?? [0, 0, 0];
  let total = 0;
  for (let i = 1; i < path.length; i++) total += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1], path[i][2] - path[i - 1][2]);
  let acc = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (acc + l >= total / 2 && l > 0) {
      const t = (total / 2 - acc) / l;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }
    acc += l;
  }
  return path[path.length - 1];
}

/** 視圖定義只有剖切面、工作平面、相機不同（不必重建全部） */
export function lightViewChange(a: ViewDef, b: ViewDef): boolean {
  const strip = (v: ViewDef) => JSON.stringify({ ...v, camera: undefined, clips: undefined, workPlane: undefined });
  return strip(a) === strip(b);
}

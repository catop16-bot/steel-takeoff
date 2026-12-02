import * as THREE from 'three';
import { toast, ui, type ToolId } from '../app/ui';
import { closestOnLine } from '../geom/lines';
import { cross, dist, norm, sub, type V3 } from '../geom/vec';
import { combineMembers, extendTrimMember, fitMemberEnd } from '../model/modify';
import { selectedMembers } from '../model/selection';
import { store, type Change } from '../model/store';
import { MEMBER_TYPE_LABEL } from '../model/types';
import { COLORS } from '../view3d/colors';
import type { Pane, PaneEvent, Viewer } from '../view3d/viewer';
import { previewLine, type Tool } from './base';
import { pickLine, type Snap } from './snap';
import type { Controller } from './tools';

/** 修改指令：延伸／修剪、切齊端部、合併 */

function hiLine(a: V3, b: V3): THREE.Object3D {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b], 3));
  const o = new THREE.Line(g, new THREE.LineBasicMaterial({ color: COLORS.construction, depthTest: false, transparent: true }));
  o.renderOrder = 19;
  o.frustumCulled = false;
  return o;
}

/** 延伸／修剪：先選邊界線，再逐支點選構件（點在要保留的那一側） */
export class ExtendTool implements Tool {
  id: ToolId = 'extend';
  usesSnap = false;
  private bound: { a: V3; b: V3; id?: string } | null = null;
  constructor(
    private c: Controller,
    private v: Viewer,
  ) {}
  start() {
    this.bound = null;
    this.prompt();
  }
  private prompt() {
    ui.prompt.value = this.bound
      ? '延伸／修剪：點選要延伸或修剪的構件（修剪時點在要保留的那一側；可連續；右鍵重選邊界）'
      : '延伸／修剪：先選邊界線（構件、輔助線或軸線）';
  }
  pointer(e: PaneEvent) {
    if (!this.bound) {
      const l = pickLine(this.v, e.pane, e.px, e.py);
      if (e.type === 'move') this.c.setPreview(l ? [hiLine(l.a, l.b)] : []);
      if (e.type === 'up' && e.button === 0) {
        if (!l) return toast('請點在構件、輔助線或軸線上');
        this.bound = { a: l.a, b: l.b, id: l.id };
        this.c.setPreview([hiLine(l.a, l.b)]);
        this.prompt();
      }
      return;
    }
    if (e.type === 'move') {
      const hit = this.v.pick(e.pane, e.px, e.py);
      this.v.members.setHover(hit && hit.id !== this.bound.id ? hit.id : '');
      return;
    }
    if (e.type !== 'up' || e.button !== 0) return;
    const hit = this.v.pick(e.pane, e.px, e.py);
    const m = hit && store.p.members.find((x) => x.id === hit.id);
    if (!m || m.id === this.bound.id) return;
    const vs = e.pane.vs!;
    const click = closestOnLine(hit.point, m.start, m.end).p;
    const r = extendTrimMember(m, this.bound.a, this.bound.b, click, vs.is3d ? null : vs.plane, store.p.levels);
    if (typeof r === 'string') return toast(r);
    store.patchMembers([m.id], () => r, `延伸／修剪${MEMBER_TYPE_LABEL[m.type]}`);
  }
  finish() {
    this.cancel();
  }
  cancel() {
    this.bound = null;
    this.v.members.setHover('');
    this.c.clearPreview();
    this.prompt();
  }
}

/** 切齊端部：先選構件，在視圖點兩點定切線（切面含視線方向），各構件較近端移到切面 */
export class FitEndTool implements Tool {
  id: ToolId = 'fitend';
  usesSnap = true;
  private p1: V3 | null = null;
  private pane: Pane | null = null;
  constructor(
    private c: Controller,
    _v: Viewer,
  ) {}
  start() {
    this.p1 = null;
    this.prompt();
  }
  private prompt() {
    const n = selectedMembers().length;
    ui.prompt.value = !n ? '切齊端部：請先選取構件（可多支），再選這個工具' : this.p1 ? '切齊端部：選切線第 2 點' : `切齊端部（${n} 支）：選切線第 1 點`;
  }
  base() {
    return this.p1 ?? undefined;
  }
  /** 切面法向：在平面、立面視圖為切線 × 視線；3D 視圖為鉛直面 */
  private normal(a: V3, b: V3): V3 {
    const vs = this.pane?.vs;
    const up: V3 = !vs || vs.is3d ? [0, 0, 1] : vs.plane.normal;
    return norm(cross(sub(b, a), up));
  }
  pointer(e: PaneEvent, snap: Snap | null) {
    this.pane = e.pane;
    if (e.type === 'move' && this.p1 && snap) {
      // 預覽切線（往兩側延長顯示）
      const d = sub(snap.p, this.p1);
      const L = Math.hypot(...d) || 1;
      const k = 20000 / L;
      this.c.setPreview([previewLine([this.p1[0] - d[0] * k, this.p1[1] - d[1] * k, this.p1[2] - d[2] * k], [snap.p[0] + d[0] * k, snap.p[1] + d[1] * k, snap.p[2] + d[2] * k])]);
    }
    if (e.type === 'up' && e.button === 0 && snap) this.point(snap.p);
  }
  point(p: V3) {
    const ms = selectedMembers();
    if (!ms.length) return toast('請先選取構件');
    if (!this.p1) {
      this.p1 = p;
      this.prompt();
      return;
    }
    if (dist(this.p1, p) < 1) return;
    const n = this.normal(this.p1, p);
    const changes: Change[] = [];
    let fail = '';
    for (const m of ms) {
      const r = fitMemberEnd(m, this.p1, n, store.p.levels);
      if (typeof r === 'string') fail = r;
      else changes.push({ coll: 'members', id: m.id, before: m, after: r });
    }
    if (changes.length) store.commit(`切齊端部 ${changes.length} 支構件`, changes);
    if (fail) toast(`${ms.length - changes.length} 支未切齊：${fail}`);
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

/** 合併選取的構件（一步 Undo）：保留第一支，其餘刪除 */
export function combineSelection() {
  const ms = selectedMembers();
  const r = combineMembers(ms, store.p.levels);
  if (typeof r === 'string') return toast(r);
  const changes: Change[] = [{ coll: 'members', id: r.id, before: ms[0], after: r }, ...ms.slice(1).map((m): Change => ({ coll: 'members', id: m.id, before: m }))];
  store.commit(`合併 ${ms.length} 支構件${r.path?.length ? '為折梁' : ''}`, changes);
  store.select([r.id]);
  toast(r.path?.length ? `已合併為折梁（${r.path.length + 1} 段）` : '已合併為一支構件');
}

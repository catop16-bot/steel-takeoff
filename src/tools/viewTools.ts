import { toast, ui, type ToolId } from '../app/ui';
import { showViewIn } from '../app/panes';
import { app } from '../app/core';
import { parseProfile } from '../catalog/parse';
import { addScaled, cross, dist, dot, norm, scale, sub, type V3 } from '../geom/vec';
import { uid } from '../model/defaults';
import { selectedMembers } from '../model/selection';
import { store } from '../model/store';
import type { ClipPlane, PlaneDef, ViewDef } from '../model/types';
import { memberFrames } from '../view3d/members';
import { rayOBBSpan, type Pane, type PaneEvent, type Viewer } from '../view3d/viewer';
import { previewLine, previewPolyline, type Tool } from './base';
import type { Snap } from './snap';
import type { Controller } from './tools';

/** 視圖工具：剖切面、三點建立視圖、構件視圖、3D 工作平面 */

export const MAX_CLIPS = 6;

/** 存視圖定義（不進 Undo，會自動存檔） */
function saveView(def: ViewDef) {
  store.replaceSilent('views', [def]);
}

/** 剖切面：在 3D 視圖點構件的面建立；拖曳符號沿法向移動；雙擊符號刪除 */
export class ClipTool implements Tool {
  id: ToolId = 'clip';
  usesSnap = false;
  private drag: { pane: Pane; i: number; p0: V3; n: V3; x: number; y: number; moved: boolean } | null = null;
  constructor(
    private c: Controller,
    private v: Viewer,
  ) {}
  start() {
    this.drag = null;
    this.select(null);
    ui.prompt.value = `剖切面：點構件的面建立剖切面（點空白處則垂直視線）；拖曳橘色符號移動；點符號選取後按 Delete 刪除（或雙擊符號）；每個視圖最多 ${MAX_CLIPS} 個`;
  }
  /** 選取剖切面（換色顯示）；null 取消選取 */
  private select(s: { pane: Pane; i: number } | null) {
    const before = ui.clipSel.peek();
    const vs = s?.pane.vs;
    ui.clipSel.value = s && vs ? { viewId: vs.def.id, i: s.i } : null;
    // 重建原本與新選取的視圖疊加層
    if (before) this.v.refreshViewId(before.viewId);
    const now = ui.clipSel.peek();
    if (now && now.viewId !== before?.viewId) this.v.refreshViewId(now.viewId);
    if (ui.clipSel.peek()) ui.snapKind.value = '已選取剖切面：Delete 刪除、Esc 取消選取';
    else if (before) ui.snapKind.value = '';
  }
  /** 刪除指定視圖的第 i 個剖切面 */
  private remove(viewId: string, i: number) {
    const def = store.p.views.find((v) => v.id === viewId);
    if (!def?.clips?.[i]) return;
    ui.clipSel.value = null;
    ui.snapKind.value = '';
    saveView({ ...def, clips: def.clips.filter((_, k) => k !== i) });
    toast('已刪除剖切面');
  }
  busy() {
    return !!this.drag || !!ui.clipSel.peek();
  }
  key(k: string) {
    const s = ui.clipSel.peek();
    if ((k === 'Delete' || k === 'Backspace') && s) {
      this.remove(s.viewId, s.i);
      return true;
    }
    return false;
  }
  /** 游標附近的剖切面符號 */
  private gizmoAt(pane: Pane, px: number, py: number): number {
    const vs = pane.vs!;
    const clips = vs.def.clips ?? [];
    let best = -1;
    let bd = 18;
    clips.forEach((c, i) => {
      const s = vs.project(c.p);
      if (s[2] > 1) return;
      const d = Math.hypot(s[0] - px, s[1] - py);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  }
  pointer(e: PaneEvent) {
    const vs = e.pane.vs;
    if (!vs) return;
    const d = this.drag;
    if (e.type === 'down' && e.button === 0) {
      const i = this.gizmoAt(e.pane, e.px, e.py);
      if (i >= 0) {
        const c = vs.def.clips![i];
        this.drag = { pane: e.pane, i, p0: c.p, n: norm(c.n), x: e.px, y: e.py, moved: false };
      }
      return;
    }
    if (e.type === 'move') {
      if (d && d.pane === e.pane) {
        // 滑鼠位移投影到法向在螢幕上的方向，換算成 mm
        const s0 = vs.project(d.p0);
        const s1 = vs.project(addScaled(d.p0, d.n, 1000));
        const sx = s1[0] - s0[0];
        const sy = s1[1] - s0[1];
        const l2 = sx * sx + sy * sy;
        if (l2 < 1) return;
        const mm = (((e.px - d.x) * sx + (e.py - d.y) * sy) / l2) * 1000;
        if (Math.abs(e.px - d.x) + Math.abs(e.py - d.y) > 3) d.moved = true;
        const clips = [...(vs.def.clips ?? [])];
        clips[d.i] = { p: addScaled(d.p0, d.n, Math.round(mm)), n: d.n };
        vs.def = { ...vs.def, clips };
        this.v.refreshView(vs);
        ui.snapKind.value = `剖切面位移 ${Math.round(mm)} mm`;
      } else e.pane.el.style.cursor = this.gizmoAt(e.pane, e.px, e.py) >= 0 ? 'move' : 'crosshair';
      return;
    }
    if (e.type === 'dbl') {
      const i = this.gizmoAt(e.pane, e.px, e.py);
      if (i >= 0) this.remove(vs.def.id, i);
      return;
    }
    if (e.type !== 'up' || e.button !== 0) return;
    if (d) {
      this.drag = null;
      if (d.moved) {
        saveView(vs.def);
        this.select(null);
      } else this.select({ pane: e.pane, i: d.i });
      return;
    }
    // 有選取時，點其他地方只取消選取
    if (ui.clipSel.peek()) return this.select(null);
    const clips = vs.def.clips ?? [];
    if (clips.length >= MAX_CLIPS) return toast(`每個視圖最多 ${MAX_CLIPS} 個剖切面`);
    const clip = this.clipFromClick(e.pane, e.px, e.py);
    if (!clip) return;
    saveView({ ...vs.def, clips: [...clips, clip] });
    toast('已建立剖切面：拖曳橘色符號可移動');
  }
  /** 點到構件：取命中的包圍盒面法向（朝相機）；點空白：在工作平面上、法向朝相機 */
  private clipFromClick(pane: Pane, px: number, py: number): ClipPlane | null {
    const vs = pane.vs!;
    const eye = vs.eyeDir();
    const hit = this.v.pick(pane, px, py);
    const g = hit && this.v.members.geoms.get(hit.id);
    if (hit && g) {
      const r = vs.ray(px, py);
      let bestT = Infinity;
      let n: V3 = eye;
      for (const ob of g.obbs) {
        const span = rayOBBSpan(r, ob);
        if (!span || span[0] >= bestT) continue;
        bestT = span[0];
        const p = addScaled(r.origin, r.dir, Math.max(0, span[0]));
        const d = sub(p, ob.center);
        let k = 0;
        let kv = -1;
        for (let i = 0; i < 3; i++) {
          const v = Math.abs(dot(d, ob.axes[i])) / Math.max(ob.half[i], 1);
          if (v > kv) {
            kv = v;
            k = i;
          }
        }
        n = scale(ob.axes[k], dot(d, ob.axes[k]) >= 0 ? 1 : -1);
      }
      if (dot(n, eye) < 0) n = scale(n, -1);
      return { p: hit.point.map((x) => Math.round(x)) as V3, n };
    }
    const p = vs.rayPlane(vs.ray(px, py));
    return p ? { p: p.map((x) => Math.round(x)) as V3, n: eye } : null;
  }
  finish() {
    this.c.setTool('select');
  }
  cancel() {
    if (this.drag) {
      // 拖曳中按 Esc：恢復原位置
      const vs = this.drag.pane.vs;
      const def = vs && store.p.views.find((v) => v.id === vs.def.id);
      if (vs && def) {
        vs.def = def;
        this.v.refreshView(vs);
      }
      this.drag = null;
      return;
    }
    if (ui.clipSel.peek()) this.select(null);
  }
}

export function clearClips() {
  const pane = activePaneVs();
  if (!pane?.def.clips?.length) return toast('目前視圖沒有剖切面');
  saveView({ ...pane.def, clips: [] });
}

function activePaneVs() {
  return app.viewer?.activePane()?.vs;
}

/** 建立自訂視圖並在目前窗格開啟 */
function addCustomView(name: string, frame: PlaneDef, depthUp = 500, depthDown = 500) {
  const def: ViewDef = { id: uid('v'), name, kind: 'custom', frame, depthUp, depthDown };
  store.add('views', [def], `建立視圖 ${name}`);
  showViewIn(def.id);
  toast(`已建立視圖「${name}」，在左側視圖清單的「自訂」底下`);
}

function nextCustomName(prefix: string): string {
  const n = store.p.views.filter((v) => v.kind === 'custom' && v.name.startsWith(prefix)).length + 1;
  return `${prefix} ${n}`;
}

/** 三點定平面：p1 原點、p2 定 X 方向、p3 平面上一點；法向朝目前相機 */
function frameFrom3(p1: V3, p2: V3, p3: V3, eye: V3): PlaneDef | null {
  const right = norm(sub(p2, p1));
  let normal = norm(cross(sub(p2, p1), sub(p3, p1)));
  if (dist(p1, p2) < 1 || Math.hypot(...normal) < 0.5) return null;
  if (dot(normal, eye) < 0) normal = scale(normal, -1);
  return { origin: p1, normal, right, up: norm(cross(normal, right)) };
}

/** 三點建立視圖 / 三點設定 3D 工作平面 */
export class PlaneTool implements Tool {
  id: ToolId;
  usesSnap = true;
  private pts: V3[] = [];
  private pane: Pane | null = null;
  constructor(
    private c: Controller,
    _v: Viewer,
    private mode: 'view' | 'work',
  ) {
    this.id = mode === 'view' ? 'viewplane' : 'workplane';
  }
  start() {
    this.pts = [];
    this.prompt();
  }
  private prompt() {
    const what = this.mode === 'view' ? '三點建立視圖' : '設定工作平面（3D 視圖）';
    ui.prompt.value = `${what}：${['選原點', '選 X 方向的點', '選平面上第三點'][this.pts.length]}`;
  }
  base() {
    return this.pts[this.pts.length - 1];
  }
  pointer(e: PaneEvent, snap: Snap | null) {
    this.pane = e.pane;
    if (e.type === 'move' && snap && this.pts.length) this.c.setPreview([this.pts.length === 1 ? previewLine(this.pts[0], snap.p) : previewPolyline([...this.pts, snap.p], true)]);
    if (e.type === 'up' && e.button === 0 && snap) this.point(snap.p);
  }
  point(p: V3) {
    if (this.pts.length && dist(this.pts[this.pts.length - 1], p) < 1) return;
    this.pts.push(p);
    if (this.pts.length < 3) return this.prompt();
    const vs = (this.pane ?? app.viewer?.activePane())?.vs;
    const f = vs && frameFrom3(this.pts[0], this.pts[1], this.pts[2], vs.eyeDir());
    if (!f || !vs) toast('三點共線，無法定平面');
    else if (this.mode === 'view') addCustomView(nextCustomName('自訂視圖'), f);
    else if (vs.def.kind !== '3d') toast('工作平面只用在 3D 視圖；平面、立面視圖的工作平面就是視圖本身');
    else {
      saveView({ ...vs.def, workPlane: f });
      toast('已設定工作平面：任意點與數值輸入會落在這個平面');
    }
    this.c.clearPreview();
    this.c.setTool('select');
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

export function resetWorkPlane() {
  const vs = activePaneVs();
  if (!vs || vs.def.kind !== '3d' || !vs.def.workPlane) return toast('目前的 3D 視圖沒有自訂工作平面');
  saveView({ ...vs.def, workPlane: undefined });
}

/** 構件視圖：選取構件的正視（看腹板面）、上視（看翼板面）、端視（沿軸向） */
export function memberView(which: 'front' | 'top' | 'end') {
  const ms = selectedMembers().filter((m) => !m.points?.length);
  if (ms.length !== 1) return toast('請選取一支線形構件');
  const m = ms[0];
  const r = parseProfile(m.profile);
  const W = r.ok ? r.profile.width : 300;
  const H = r.ok ? r.profile.height : 300;
  const f = memberFrames(m, W, H)[0];
  if (!f) return toast('構件長度為 0');
  const eye = activePaneVs()?.eyeDir() ?? [1, -1, 1];
  let normal = which === 'front' ? f.w : which === 'top' ? f.u : f.x;
  if (dot(normal, eye) < 0) normal = scale(normal, -1);
  const right = which === 'end' ? f.w : f.x;
  const origin = addScaled(f.p0, f.offset, 0);
  const half = which === 'front' ? W / 2 : which === 'top' ? H / 2 : 0;
  const label = { front: '正視', top: '上視', end: '端視' }[which];
  const name = `${m.mark || m.name} ${label}`;
  const depthBack = which === 'end' ? Math.round(f.length + 500) : Math.round(half + 300);
  addCustomView(name, { origin, normal, right, up: norm(cross(normal, right)) }, Math.round(half + 300), depthBack);
}

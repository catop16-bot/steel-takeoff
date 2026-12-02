import * as THREE from 'three';
import type { ToolId } from '../app/ui';
import type { V3 } from '../geom/vec';
import { store } from '../model/store';
import type { Construction, Member, ToolKey } from '../model/types';
import { constructionSegments } from '../model/construction';
import { refSegments } from '../model/memberPath';
import { selectedConstructions, selectedMembers } from '../model/selection';

export { selectedConstructions, selectedMembers };
import { COLORS } from '../view3d/colors';
import type { Pane, PaneEvent } from '../view3d/viewer';
import type { Snap } from './snap';

/** 工具共用介面（各工具檔案實作，Controller 統一派送事件） */
export interface Tool {
  id: ToolId;
  start(): void;
  pointer(e: PaneEvent, snap: Snap | null): void;
  /** 右鍵或 Enter：完成 */
  finish(): void;
  /** Esc：中斷 */
  cancel(): void;
  /** 數值輸入產生的點 */
  point?(p: V3, pane: Pane): void;
  /** 目前的參考點（數值輸入的相對基準） */
  base?(): V3 | undefined;
  /** 限制鎖點來源 */
  snapOnly?(): 'model' | 'drawing' | undefined;
  /** 工具專用按鍵，回傳 true 表示已處理 */
  key?(k: string): boolean;
  /** 工具自行處理數值輸入（例如旋轉角度），回傳 true 表示已處理 */
  numericInput?(text: string): boolean;
  /** 目前是否接受數值輸入（預設：有 point 或 numericInput 就接受） */
  wantsNumeric?(): boolean;
  /** 進行中的操作（例如拖曳把手）；Esc 時只取消操作、不清除選取 */
  busy?(): boolean;
  /** 是否需要鎖點（可用 getter，例如拖曳把手時才開） */
  readonly usesSnap: boolean;
}


export function defaultsOf(t: ToolKey) {
  return store.p.settings.defaults[t];
}

export function previewLine(a: V3, b: V3): THREE.Object3D {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b], 3));
  const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: COLORS.preview, depthTest: false, transparent: true }));
  l.renderOrder = 20;
  l.frustumCulled = false;
  return l;
}

export function previewPolyline(pts: V3[], closed = false): THREE.Object3D {
  const arr: number[] = [];
  for (const p of pts) arr.push(...p);
  if (closed && pts.length) arr.push(...pts[0]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
  const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: COLORS.preview, depthTest: false, transparent: true }));
  l.renderOrder = 20;
  l.frustumCulled = false;
  return l;
}

export function levelZ(id: string | undefined, fallback: number): number {
  const l = store.p.levels.find((x) => x.id === id);
  return l ? l.elevation : fallback;
}


export function previewMembers(ms: Member[], fn: (p: V3) => V3, cs: Construction[] = []): THREE.Object3D {
  const arr: number[] = [];
  for (const m of ms.slice(0, 2000)) {
    if (m.points?.length) {
      for (let i = 0; i < m.points.length; i++) arr.push(...fn(m.points[i]), ...fn(m.points[(i + 1) % m.points.length]));
    } else for (const [a, b] of refSegments(m, 10)) arr.push(...fn(a), ...fn(b));
  }
  for (const c of cs.slice(0, 2000)) {
    if (c.kind === 'point') {
      const p = fn(c.a);
      arr.push(p[0] - 150, p[1], p[2], p[0] + 150, p[1], p[2], p[0], p[1] - 150, p[2], p[0], p[1] + 150, p[2]);
    } else for (const [a, b] of constructionSegments(c)) arr.push(...fn(a), ...fn(b));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
  const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: COLORS.preview, depthTest: false, transparent: true }));
  l.renderOrder = 20;
  l.frustumCulled = false;
  return l;
}

/** 選取內容（構件＋輔助物件）套用變換後的預覽線 */
export function previewSelection(fn: (p: V3) => V3): THREE.Object3D {
  return previewMembers(selectedMembers(), fn, selectedConstructions());
}

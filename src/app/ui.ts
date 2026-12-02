import { signal } from '@preact/signals';
import type { V3 } from '../geom/vec';
import type { MemberType, ToolKey } from '../model/types';
import type { DisplayMode } from '../view3d/members';
import { pane, type LayoutNode } from '../model/layout';

/** 輔助物件工具 */
export type ConstructionToolId = 'cpoint' | 'cline' | 'cparallel' | 'cperp' | 'ccircle' | 'ccircle3' | 'cdivide' | 'calong' | 'cint' | 'cext' | 'cproj';
export type ToolId = 'select' | ToolKey | 'measure' | 'align' | 'pick' | 'box' | 'move' | 'copy' | 'mirror' | 'rotate' | 'split' | 'extend' | 'fitend' | 'clip' | 'viewplane' | 'workplane' | ConstructionToolId;

/** 選取篩選的類別：構件類型＋輔助物件 */
export type Selectable = MemberType | 'construction';

export const ui = {
  /** 視圖窗格版面（可任意分割，見 model/layout.ts） */
  layout: signal<LayoutNode>(pane('')),
  /** 目前窗格 id */
  activePane: signal(''),
  /** 最大化中的窗格 id（Ctrl+Space） */
  maximized: signal<string | null>(null),
  tool: signal<ToolId>('select'),
  prompt: signal('選取構件，或從上方功能區選擇工具'),
  cursor: signal<V3 | null>(null),
  snapKind: signal(''),
  /** 兩點對位時是否一併調整比例 */
  alignScale: signal(false),
  ortho: signal(false),
  displayMode: signal<DisplayMode>('solid'),
  /** 數值輸入（選第一點後直接打數字） */
  numeric: signal(''),
  trackpad: signal(false),
  saveState: signal<'saved' | 'saving' | 'error' | ''>(''),
  toast: signal(''),
  dialog: signal<string>(''),
  /** 顯示構件標註（編號或斷面） */
  labels: signal<'none' | 'mark' | 'profile'>('none'),
  showStart: signal(true),
  /** 顯示輔助物件 */
  showConstructions: signal(true),
  /** 暫時隱藏的物件 id（構件、輔助物件；不存檔） */
  hidden: signal<ReadonlySet<string>>(new Set()),
  /** 剖切面工具中選取的剖切面（視圖 id＋索引），按 Delete 刪除 */
  clipSel: signal<{ viewId: string; i: number } | null>(null),
  /** 選取篩選：可被選取的構件類型 */
  selectable: signal<ReadonlySet<Selectable>>(new Set<Selectable>(['column', 'girder', 'beam', 'brace', 'purlin', 'plate', 'construction'])),
};

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string, ms = 2600) {
  ui.toast.value = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (ui.toast.value = ''), ms);
}

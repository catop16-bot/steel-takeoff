import { signal } from '@preact/signals';

/**
 * 鎖點分類（仿 Tekla 鎖點開關）：
 *  點類：決定鎖到哪些「點」；物件類：決定從哪些物件取點；深度：平面／自動。
 * 屬於個人偏好，存在瀏覽器 localStorage。
 */

export type SnapSwitch = 'ref' | 'geom' | 'cpt' | 'end' | 'mid' | 'cen' | 'int' | 'perp' | 'ext' | 'near' | 'free';
/** 實際鎖到的點種類（grid＝軸線交點、quad＝圓的四分點） */
export type SnapKind = SnapSwitch | 'grid' | 'quad';
export type SnapObject = 'member' | 'grid' | 'construction' | 'drawing';

export interface SnapSettings {
  pt: Record<SnapSwitch, boolean>;
  obj: Record<SnapObject, boolean>;
  /** plane：平面、立面視圖的點一律投影到工作平面；auto：保留實際深度 */
  depth: 'plane' | 'auto';
}

/** 點類開關（顯示順序） */
export const SNAP_SWITCHES: { key: SnapSwitch; label: string; tip: string }[] = [
  { key: 'ref', label: '參考點', tip: '構件參考線的端點與折點（構件把手）' },
  { key: 'geom', label: '幾何點', tip: '構件斷面外形的角點（構件兩端）' },
  { key: 'cpt', label: '輔助點', tip: '輔助點' },
  { key: 'end', label: '端點', tip: '線的端點：輔助線、軸線端、鋼板頂點、圖紙線' },
  { key: 'mid', label: '中點', tip: '線段中點' },
  { key: 'cen', label: '圓心', tip: '輔助圓、曲梁、圖紙圓的圓心與圓的四分點' },
  { key: 'int', label: '交點', tip: '軸線交點、兩線交點（含延長線）' },
  { key: 'perp', label: '垂足', tip: '從上一點到線的垂足' },
  { key: 'ext', label: '延伸線', tip: '線的延長線上（構件、輔助線、軸線）' },
  { key: 'near', label: '最近點', tip: '線上任一點（最近點）' },
  { key: 'free', label: '任意點', tip: '沒有鎖到東西時，取工作平面上的點' },
];

export const SNAP_OBJECTS: { key: SnapObject; label: string }[] = [
  { key: 'member', label: '構件' },
  { key: 'grid', label: '軸線' },
  { key: 'construction', label: '輔助' },
  { key: 'drawing', label: '圖紙' },
];

export const SNAP_LABEL: Record<SnapKind, string> = {
  ref: '參考點',
  geom: '幾何點',
  cpt: '輔助點',
  end: '端點',
  mid: '中點',
  cen: '圓心',
  quad: '四分點',
  int: '交點',
  grid: '軸線交點',
  perp: '垂足',
  ext: '延伸線',
  near: '最近點',
  free: '任意點',
};

/** 實際種類對應的開關（四分點跟圓心、軸線交點跟交點） */
export const SWITCH_OF: Record<SnapKind, SnapSwitch> = {
  ref: 'ref',
  geom: 'geom',
  cpt: 'cpt',
  end: 'end',
  mid: 'mid',
  cen: 'cen',
  quad: 'cen',
  int: 'int',
  grid: 'int',
  perp: 'perp',
  ext: 'ext',
  near: 'near',
  free: 'free',
};

export function defaultSnapSettings(): SnapSettings {
  return {
    pt: { ref: true, geom: false, cpt: true, end: true, mid: true, cen: true, int: true, perp: true, ext: true, near: true, free: true },
    obj: { member: true, grid: true, construction: true, drawing: true },
    depth: 'plane',
  };
}

const KEY = 'steel-takeoff:snaps';

function load(): SnapSettings {
  const d = defaultSnapSettings();
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!s || typeof s !== 'object') return d;
    for (const k of Object.keys(d.pt) as SnapSwitch[]) if (typeof s.pt?.[k] === 'boolean') d.pt[k] = s.pt[k];
    for (const k of Object.keys(d.obj) as SnapObject[]) if (typeof s.obj?.[k] === 'boolean') d.obj[k] = s.obj[k];
    if (s.depth === 'auto' || s.depth === 'plane') d.depth = s.depth;
  } catch {
    // 讀不到就用預設
  }
  return d;
}

export const snapSettings = signal<SnapSettings>(load());
/** 臨時鎖點：只對下一個點有效（Tekla 鎖點覆寫） */
export const snapOnce = signal<SnapSwitch | null>(null);
/** 臨時鎖點選單開在畫面上的位置（Shift＋右鍵或狀態列） */
export const snapMenuAt = signal<{ x: number; y: number; mode: 'once' | 'full' } | null>(null);

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(snapSettings.peek()));
  } catch {
    // 私密瀏覽等情況存不了
  }
}

export function setSnap(next: SnapSettings) {
  snapSettings.value = next;
  save();
}

export function toggleSwitch(k: SnapSwitch) {
  const s = snapSettings.peek();
  setSnap({ ...s, pt: { ...s.pt, [k]: !s.pt[k] } });
}

/** 只開這一種點類（其餘關閉；任意點保留原狀） */
export function onlySwitch(k: SnapSwitch) {
  const s = snapSettings.peek();
  const pt = Object.fromEntries(Object.keys(s.pt).map((x) => [x, x === k || (x === 'free' && s.pt.free)])) as Record<SnapSwitch, boolean>;
  setSnap({ ...s, pt });
}

export function toggleObject(k: SnapObject) {
  const s = snapSettings.peek();
  setSnap({ ...s, obj: { ...s.obj, [k]: !s.obj[k] } });
}

export function allSwitchesOn() {
  const s = snapSettings.peek();
  setSnap({ ...s, pt: Object.fromEntries(Object.keys(s.pt).map((x) => [x, true])) as Record<SnapSwitch, boolean> });
}

export function resetSnaps() {
  setSnap(defaultSnapSettings());
}

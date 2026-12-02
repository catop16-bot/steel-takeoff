import { ui } from '../app/ui';
import type { V3 } from '../geom/vec';
import { transformConstruction } from './construction';
import { transformMember } from './edit';
import { store, type Change } from './store';
import type { Construction, Member } from './types';

/** 選取集合同時放構件與輔助物件 id；以下函式把兩類一起處理 */

export function selectedMembers(): Member[] {
  const sel = store.selection.peek();
  return store.p.members.filter((m) => sel.has(m.id));
}

export function selectedConstructions(): Construction[] {
  const sel = store.selection.peek();
  return store.p.constructions.filter((c) => sel.has(c.id));
}

/** 選取內容的說明文字，例如「3 支構件、2 個輔助物件」 */
export function selectionLabel(ms = selectedMembers(), cs = selectedConstructions()): string {
  const parts: string[] = [];
  if (ms.length) parts.push(`${ms.length} 支構件`);
  if (cs.length) parts.push(`${cs.length} 個輔助物件`);
  return parts.join('、') || '0 個物件';
}

/** 全選：可選取的構件類型與輔助物件（隱藏的物件不選） */
export function selectAllVisible() {
  const hidden = ui.hidden.peek();
  const isHidden = (id: string) => hidden.has(id);
  const allow = ui.selectable.peek();
  const ids = [
    ...store.p.members.filter((m) => allow.has(m.type) && !isHidden(m.id)).map((m) => m.id),
    ...(allow.has('construction') && ui.showConstructions.peek() ? store.p.constructions.filter((c) => !isHidden(c.id)).map((c) => c.id) : []),
  ];
  store.select(ids);
}

/** 刪除選取（一步 Undo） */
export function deleteSelection(): number {
  const ms = selectedMembers();
  const cs = selectedConstructions();
  const changes: Change[] = [
    ...ms.map((m): Change => ({ coll: 'members', id: m.id, before: m })),
    ...cs.map((c): Change => ({ coll: 'constructions', id: c.id, before: c })),
  ];
  if (changes.length) store.commit(`刪除 ${selectionLabel(ms, cs)}`, changes);
  return changes.length;
}

/**
 * 對選取的構件與輔助物件套用點變換（一步 Undo）。
 * copy：產生複本並選取複本；mirror：構件左右對調（鏡射用）。回傳新／改後的 id。
 */
export function transformSelection(fn: (p: V3) => V3, opts: { copy?: boolean; mirror?: boolean; label: string }): string[] {
  const ms = selectedMembers();
  const cs = selectedConstructions();
  const changes: Change[] = [];
  const ids: string[] = [];
  for (const m of ms) {
    const n = transformMember(m, fn, { copy: opts.copy, mirror: opts.mirror });
    changes.push({ coll: 'members', id: n.id, before: opts.copy ? undefined : m, after: n });
    ids.push(n.id);
  }
  for (const c of cs) {
    const n = transformConstruction(c, fn, opts.copy);
    changes.push({ coll: 'constructions', id: n.id, before: opts.copy ? undefined : c, after: n });
    ids.push(n.id);
  }
  if (!changes.length) return [];
  store.commit(`${opts.label} ${selectionLabel(ms, cs)}`, changes);
  if (opts.copy) store.select(ids);
  return ids;
}

/** 陣列複製：每份位移 k·d（k=1..n） */
export function arraySelection(d: V3, n: number): number {
  const ms = selectedMembers();
  const cs = selectedConstructions();
  const changes: Change[] = [];
  for (let k = 1; k <= n; k++) {
    const fn = (p: V3): V3 => [p[0] + d[0] * k, p[1] + d[1] * k, p[2] + d[2] * k];
    for (const m of ms) {
      const c = transformMember(m, fn, { copy: true });
      changes.push({ coll: 'members', id: c.id, after: c });
    }
    for (const c of cs) {
      const x = transformConstruction(c, fn, true);
      changes.push({ coll: 'constructions', id: x.id, after: x });
    }
  }
  if (changes.length) store.commit(`陣列複製 ${changes.length} 個物件`, changes);
  return changes.length;
}

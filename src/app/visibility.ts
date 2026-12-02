import { store } from '../model/store';
import { isTyping } from '../view3d/viewer';
import { app } from './core';
import { toast, ui } from './ui';

/**
 * 暫時隱藏物件（Tekla 隱藏／只顯示選取）：所有視圖一起生效，不存檔，開專案時清除。
 * H：隱藏選取；Shift+H：只顯示選取；Alt+H：全部顯示。
 */

export function hideSelected() {
  const sel = store.selection.peek();
  if (!sel.size) return toast('請先選取要隱藏的物件');
  ui.hidden.value = new Set([...ui.hidden.peek(), ...sel]);
  store.select([]);
  toast(`已隱藏 ${sel.size} 個物件（Alt+H 全部顯示）`);
}

export function showOnlySelected() {
  const sel = store.selection.peek();
  if (!sel.size) return toast('請先選取要顯示的物件');
  const p = store.p;
  const all = [...p.members.map((m) => m.id), ...p.constructions.map((c) => c.id)];
  ui.hidden.value = new Set(all.filter((id) => !sel.has(id)));
  toast(`只顯示 ${sel.size} 個物件（Alt+H 全部顯示）`);
}

export function showAll() {
  if (!ui.hidden.peek().size) return;
  ui.hidden.value = new Set();
}

export function setupVisibilityKeys() {
  window.addEventListener('keydown', (e) => {
    // Shift+X：剖切面工具（同 Tekla）
    if (e.code === 'KeyX' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !isTyping(e) && !document.querySelector('.modal')) {
      e.preventDefault();
      app.controller?.setTool('clip');
      return;
    }
    if (e.code !== 'KeyH' || e.metaKey || e.ctrlKey || e.repeat || isTyping(e) || document.querySelector('.modal')) return;
    e.preventDefault();
    if (e.altKey) showAll();
    else if (e.shiftKey) showOnlySelected();
    else hideSelected();
  });
}

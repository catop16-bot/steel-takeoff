import { store } from '../model/store';
import { SnapBar } from './SnapControls';
import { ui } from './ui';

const f = (n: number) => (Math.round(n * 10) / 10).toLocaleString('zh-TW');

export function StatusBar() {
  const c = ui.cursor.value;
  const save = ui.saveState.value;
  const hidden = ui.hidden.value.size;
  return (
    <div class="status">
      <div class="prompt">{ui.prompt.value}</div>
      {ui.numeric.value && <span class="num">{ui.numeric.value}▏</span>}
      <span class="coord">{c ? `X ${f(c[0])}  Y ${f(c[1])}  Z ${f(c[2])}　${ui.snapKind.value}` : ''}</span>
      <SnapBar />
      {hidden > 0 && (
        <button class="chip once" title="點一下全部顯示（Alt+H）" onClick={() => (ui.hidden.value = new Set())}>
          已隱藏 {hidden} ×
        </button>
      )}
      <span>已選 {store.selection.value.size}</span>
      <span class={`save${save === 'error' ? ' err' : ''}`}>{save === 'saving' ? '儲存中…' : save === 'saved' ? '已自動儲存' : save === 'error' ? '儲存失敗' : ''}</span>
    </div>
  );
}

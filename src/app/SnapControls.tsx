import { useEffect } from 'preact/hooks';
import {
  allSwitchesOn,
  onlySwitch,
  resetSnaps,
  setSnap,
  SNAP_LABEL,
  SNAP_OBJECTS,
  SNAP_SWITCHES,
  snapMenuAt,
  snapOnce,
  snapSettings,
  toggleObject,
  toggleSwitch,
  type SnapSwitch,
} from './snapSettings';
import { ui } from './ui';

/** 鎖點開關的小圖示（跟視圖中的鎖點標記同一套形狀） */
export function SnapIcon(props: { k: SnapSwitch }) {
  const o = '#e8a100';
  const shapes: Record<SnapSwitch, preact.JSX.Element> = {
    ref: <rect x="3.5" y="3.5" width="9" height="9" fill="#ffd84d" stroke="#b88600" stroke-width="1.5" />,
    geom: <rect x="5" y="5" width="6" height="6" fill="#ff9a3c" stroke="#c85d00" stroke-width="1.2" />,
    cpt: (
      <g stroke="#c2185b" stroke-width="1.5" fill="none">
        <circle cx="8" cy="8" r="5" />
        <path d="M8 5.2v5.6M5.2 8h5.6" />
      </g>
    ),
    end: <rect x="3.5" y="3.5" width="9" height="9" fill="none" stroke={o} stroke-width="1.8" />,
    mid: <path d="M8 3l5.5 10h-11z" fill={o} />,
    cen: <circle cx="8" cy="8" r="5" fill="none" stroke={o} stroke-width="1.8" />,
    int: <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke={o} stroke-width="2" />,
    perp: <path d="M8 3v9.5M3 12.5h10" stroke={o} stroke-width="2" fill="none" />,
    ext: (
      <g stroke="#c25bc9" stroke-width="1.6" fill="none">
        <path d="M1.5 8h5" />
        <path d="M8.5 8h1.5M11.5 8h1.5" stroke-dasharray="1.5 1.5" />
        <path d="M11 5.5l3 5M14 5.5l-3 5" />
      </g>
    ),
    near: <rect x="4.5" y="4.5" width="7" height="7" fill="none" stroke="#c25bc9" stroke-width="1.8" transform="rotate(45 8 8)" />,
    free: <path d="M8 3v10M3 8h10" stroke="#6b7785" stroke-width="1.4" />,
  };
  return (
    <svg width="16" height="16" viewBox="0 0 16 16">
      {shapes[props.k]}
    </svg>
  );
}

/** 狀態列的鎖點區：點類圖示開關、物件類、深度、正交、選單 */
export function SnapBar() {
  const st = snapSettings.value;
  const once = snapOnce.value;
  return (
    <div class="snapbar">
      <div class="snap-group" title="點類：右鍵某個圖示＝只開這一種">
        {SNAP_SWITCHES.map((s) => (
          <button
            key={s.key}
            class={`snapbtn${st.pt[s.key] ? ' on' : ''}`}
            title={`${s.label}：${s.tip}（右鍵＝只開這個）`}
            onClick={() => toggleSwitch(s.key)}
            onContextMenu={(e) => {
              e.preventDefault();
              onlySwitch(s.key);
            }}
          >
            <SnapIcon k={s.key} />
          </button>
        ))}
      </div>
      <div class="snap-group">
        {SNAP_OBJECTS.map((o) => (
          <button key={o.key} class={`chip${st.obj[o.key] ? ' on' : ''}`} title={`鎖點物件：${o.label}`} onClick={() => toggleObject(o.key)}>
            {o.label}
          </button>
        ))}
      </div>
      <button
        class={`chip${st.depth === 'auto' ? ' on' : ''}`}
        title="鎖點深度：平面＝平面、立面視圖的點投影到工作平面；自動＝保留實際深度（例如鎖到下層柱底）"
        onClick={() => setSnap({ ...st, depth: st.depth === 'plane' ? 'auto' : 'plane' })}
      >
        {st.depth === 'plane' ? '深度：平面' : '深度：自動'}
      </button>
      <button class={`chip${ui.ortho.value ? ' on' : ''}`} title="正交 (O)" onClick={() => (ui.ortho.value = !ui.ortho.value)}>
        正交
      </button>
      <button
        class="chip"
        title="鎖點設定與臨時鎖點（也可在視圖中 Shift＋右鍵）"
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          snapMenuAt.value = snapMenuAt.peek() ? null : { x: r.right, y: r.top, mode: 'full' };
        }}
      >
        鎖點 ▾
      </button>
      {once && (
        <button class="chip once" title="臨時鎖點：只對下一點有效，按 Esc 取消" onClick={() => (snapOnce.value = null)}>
          下一點：{SNAP_LABEL[once]} ×
        </button>
      )}
    </div>
  );
}

/** 鎖點選單：full＝完整設定＋臨時鎖點；once＝只列臨時鎖點（Shift＋右鍵） */
export function SnapMenu() {
  const at = snapMenuAt.value;
  const st = snapSettings.value;
  useEffect(() => {
    if (!at) return;
    const h = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.snap-menu, .snapbar')) snapMenuAt.value = null;
    };
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [at]);
  if (!at) return null;
  const pickOnce = (k: SnapSwitch) => {
    snapOnce.value = k;
    snapMenuAt.value = null;
  };
  const W = at.mode === 'full' ? 300 : 170;
  // 狀態列開的選單往上長；視圖裡開的往右下長，並保持在視窗內
  const left = Math.max(8, Math.min(at.mode === 'full' ? at.x - W : at.x + 4, window.innerWidth - W - 8));
  const style = at.mode === 'full' ? { left, bottom: window.innerHeight - at.y + 6, width: W } : { left, top: Math.min(at.y + 4, window.innerHeight - 360), width: W };
  return (
    <div class="menu snap-menu" style={style}>
      {at.mode === 'full' && (
        <>
          <div class="snap-menu-h">點類</div>
          <div class="snap-menu-grid">
            {SNAP_SWITCHES.map((s) => (
              <label key={s.key} title={s.tip}>
                <input type="checkbox" checked={st.pt[s.key]} onChange={() => toggleSwitch(s.key)} />
                <SnapIcon k={s.key} />
                {s.label}
              </label>
            ))}
          </div>
          <div class="snap-menu-h">物件</div>
          <div class="snap-menu-grid">
            {SNAP_OBJECTS.map((o) => (
              <label key={o.key}>
                <input type="checkbox" checked={st.obj[o.key]} onChange={() => toggleObject(o.key)} />
                {o.label}
              </label>
            ))}
          </div>
          <div class="snap-menu-row">
            <button onClick={allSwitchesOn}>全部開啟</button>
            <button onClick={resetSnaps}>恢復預設</button>
          </div>
          <hr />
        </>
      )}
      <div class="snap-menu-h">下一點只鎖（臨時）</div>
      {SNAP_SWITCHES.filter((s) => s.key !== 'free').map((s) => (
        <button key={s.key} class="snap-once-item" onClick={() => pickOnce(s.key)}>
          <SnapIcon k={s.key} />
          <span>{s.label}</span>
        </button>
      ))}
    </div>
  );
}

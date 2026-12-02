import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { JSX } from 'preact';
import { store } from '../model/store';
import { MEMBER_TYPES, MEMBER_TYPE_LABEL, type ToolKey } from '../model/types';
import { syncViews } from '../model/ops';
import { app } from './core';
import { Icon } from './Icons';
import { ui, toast, type ToolId } from './ui';
import { installApp, pwa } from './pwa';
import { applyPreset, toggleMaximize } from './panes';
import { deleteSelection, selectAllVisible } from '../model/selection';
import { snapSettings, toggleObject } from './snapSettings';
import { combineSelection } from '../tools/modifyTools';
import { clearClips, memberView, resetWorkPlane } from '../tools/viewTools';
import { hideSelected, showAll, showOnlySelected } from './visibility';
import { chrome, LIMITS, patchChrome, resetChrome, saveChrome, toggleRibbon } from './chrome';
import { closeProps, openProps, openToolProps, propOpen } from './propWindow';
import { exportCsv, exportExcel, openPrint, runNumbering } from '../report/actions';
import { newProjectFlow, openFileFlow, saveFileFlow, loadSampleFlow } from './projectFlows';
import { importDrawingFlow } from './drawingFlows';
import { openMembersRecog, openScheduleTable, recog, recognizeGridFlow, recognizeLevelsFlow, startScheduleBox } from './recognizeFlows';

type Tab = 'steel' | 'draw' | 'drawing' | 'recog' | 'edit' | 'view' | 'report';

function Btn(props: { icon: string; label: string; on?: boolean; disabled?: boolean; title?: string; onClick: () => void; onDblClick?: () => void }) {
  const I = Icon[props.icon];
  return (
    <button class={`rbtn${props.on ? ' on' : ''}`} disabled={props.disabled} title={props.title ?? props.label} onClick={props.onClick} onDblClick={props.onDblClick}>
      {I && <I />}
      <span>{props.label}</span>
    </button>
  );
}

function Small(props: { icon?: string; label: string; on?: boolean; disabled?: boolean; title?: string; onClick: () => void }) {
  const I = props.icon ? Icon[props.icon] : null;
  return (
    <button class={`rsmall${props.on ? ' on' : ''}`} disabled={props.disabled} title={props.title ?? props.label} onClick={props.onClick}>
      {I && (
        <span style={{ width: 16, height: 16, display: 'inline-flex' }}>
          <I />
        </span>
      )}
      {props.label}
    </button>
  );
}

function Group(props: { title: string; children: JSX.Element | JSX.Element[] }) {
  return (
    <div class="rgroup">
      <div class="rgroup-items">{props.children}</div>
      <div class="rgroup-title">{props.title}</div>
    </div>
  );
}

function tool(id: ToolId) {
  app.controller?.setTool(id);
}

function FileMenu(props: { onClose: () => void }) {
  const run = (fn: () => void) => () => {
    props.onClose();
    fn();
  };
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.menu, .file-btn')) props.onClose();
    };
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, []);
  return (
    <div class="menu" style={{ top: 30, left: 110 }}>
      <button onClick={run(newProjectFlow)}>新專案</button>
      <button onClick={run(() => (ui.dialog.value = 'projects'))}>開啟瀏覽器內的專案…</button>
      <button onClick={run(openFileFlow)}>開啟專案檔（.sqp）…</button>
      <button onClick={run(saveFileFlow)}>
        儲存專案檔（.sqp）<kbd>⌘S</kbd>
      </button>
      <hr />
      <button onClick={run(() => (ui.dialog.value = 'info'))}>專案資訊…</button>
      <button onClick={run(loadSampleFlow)}>載入範例專案</button>
      <hr />
      <button onClick={run(() => (ui.dialog.value = 'help'))}>操作說明與快捷鍵</button>
      {!pwa.standalone.value && <button onClick={run(() => void installApp())}>安裝為應用程式…</button>}
    </div>
  );
}

export function Ribbon() {
  const tab = useSignal<Tab>('steel');
  const menu = useSignal(false);
  const t = ui.tool.value;
  const sel = store.selection.value.size;
  const p = store.project.value;
  const mode = ui.displayMode.value;
  const maxed = !!ui.maximized.value;
  const c = chrome.value;
  /** 工具列收合時，點頁籤暫時展開（像 Office 的功能區） */
  const peek = useSignal(false);
  const showBody = c.ribbonOpen || peek.value;
  useEffect(() => {
    if (!peek.value) return;
    const h = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.ribbon')) peek.value = false;
    };
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [peek.value]);
  return (
    <div class={`ribbon${c.ribbonOpen ? '' : ' collapsed'}`}>
      <div class="ribbon-top">
        <div class="brand">
          <svg width="18" height="18" viewBox="0 0 32 32">
            <path d="M4 5h24v5H19v12h9v5H4v-5h9V10H4z" fill="#5aa0ff" />
          </svg>
          鋼構算量 <small>建模算量</small>
        </div>
        <button class={`ribbon-tab file-btn${menu.value ? ' on' : ''}`} onClick={() => (menu.value = !menu.value)}>
          檔案
        </button>
        {(
          [
            ['steel', '鋼構'],
            ['draw', '繪製'],
            ['drawing', '圖紙'],
            ['recog', '辨識'],
            ['edit', '編輯'],
            ['view', '視圖'],
            ['report', '報表'],
          ] as [Tab, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            class={`ribbon-tab${tab.value === k && showBody ? ' on' : ''}`}
            title={c.ribbonOpen ? '雙擊收合工具列' : '點一下暫時展開工具列，雙擊固定展開'}
            onClick={() => {
              if (!c.ribbonOpen) peek.value = !(peek.value && tab.value === k);
              tab.value = k;
            }}
            onDblClick={() => {
              peek.value = false;
              toggleRibbon();
            }}
          >
            {label}
          </button>
        ))}
        <div class="spacer" />
        {!pwa.standalone.value && (
          <button class="ribbon-tab install-btn" title="安裝成應用程式：自己的視窗與圖示，離線也能用" onClick={() => void installApp()}>
            ⤓ 安裝
          </button>
        )}
        <span class="proj-name" title="專案名稱">
          {p.name}
        </span>
        <button class="ribbon-tab" title="復原 (⌘Z)" disabled={!store.canUndo.value} onClick={() => store.undo()}>
          ↶
        </button>
        <button class="ribbon-tab" title="重做 (⌘⇧Z)" disabled={!store.canRedo.value} onClick={() => store.redo()}>
          ↷
        </button>
        <button
          class="ribbon-tab ribbon-toggle"
          title={c.ribbonOpen ? '收合工具列（或雙擊頁籤）' : '展開工具列'}
          onClick={() => {
            peek.value = false;
            toggleRibbon();
          }}
        >
          {c.ribbonOpen ? '︿' : '﹀'}
        </button>
      </div>
      {menu.value && <FileMenu onClose={() => (menu.value = false)} />}
      {showBody && (
      <div
        class={`ribbon-body-wrap${c.ribbonOpen ? '' : ' floating'}`}
        onClick={(e) => {
          // 暫時展開時，按下指令就收回
          if (!c.ribbonOpen && (e.target as HTMLElement).closest('button')) peek.value = false;
        }}
      >
      <div
        class="ribbon-body"
        style={{ zoom: c.ribbonScale }}
        onWheel={(e) => {
          // 工具列比視窗寬時，滾輪直接左右捲動
          const b = e.currentTarget as HTMLElement;
          if (b.scrollWidth > b.clientWidth + 1 && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            b.scrollLeft += e.deltaY;
            e.preventDefault();
          }
        }}
      >
        {tab.value === 'steel' && (
          <>
            <Group title="構件">
              {(
                [
                  ['column', '柱'],
                  ['girder', '大梁'],
                  ['beam', '小梁'],
                  ['brace', '斜撐'],
                  ['purlin', '桁條'],
                  ['polybeam', '折梁'],
                  ['curvedbeam', '曲梁'],
                  ['plate', '多邊形板'],
                ] as [ToolKey, string][]
              ).map(([k, label]) => (
                <Btn key={k} icon={k} label={label} on={t === k} title={`${label}（雙擊設定斷面等預設屬性）`} onClick={() => tool(k)} onDblClick={() => openToolProps(k)} />
              ))}
            </Group>
            <Group title="基準">
              <Btn icon="grid" label="軸線" onClick={() => (ui.dialog.value = 'grid')} />
              <Btn icon="level" label="高程" onClick={() => (ui.dialog.value = 'levels')} />
            </Group>
            <Group title="選取">
              <Btn icon="select" label="選取" on={t === 'select'} onClick={() => tool('select')} />
              <Btn icon="del" label="刪除" disabled={!sel} onClick={() => deleteSelection()} />
            </Group>
          </>
        )}
        {tab.value === 'draw' && (
          <>
            <Group title="輔助線">
              <Btn icon="cline" label="兩點" title="兩點輔助線" on={t === 'cline'} onClick={() => tool('cline')} />
              <Btn icon="cparallel" label="平行" title="平行輔助線：選線後點通過點，或輸入距離再點一側" on={t === 'cparallel'} onClick={() => tool('cparallel')} />
              <Btn icon="cperp" label="垂直" title="垂直輔助線：選線後點通過點" on={t === 'cperp'} onClick={() => tool('cperp')} />
            </Group>
            <Group title="輔助圓">
              <Btn icon="ccircle" label="圓心半徑" title="選圓心，再點圓上一點或輸入半徑" on={t === 'ccircle'} onClick={() => tool('ccircle')} />
              <Btn icon="ccircle3" label="三點" title="三點定圓" on={t === 'ccircle3'} onClick={() => tool('ccircle3')} />
            </Group>
            <Group title="輔助點">
              <Btn icon="cpoint" label="加點" title="在鎖到的位置加輔助點（可輸入座標）" on={t === 'cpoint'} onClick={() => tool('cpoint')} />
              <Btn icon="cdivide" label="等分點" title="選線後輸入份數" on={t === 'cdivide'} onClick={() => tool('cdivide')} />
              <Btn icon="calong" label="沿線距離" title="點選線靠近起算端，輸入間距" on={t === 'calong'} onClick={() => tool('calong')} />
              <Btn icon="cint" label="兩線交點" title="選兩條線，在交點加點（含延長線）" on={t === 'cint'} onClick={() => tool('cint')} />
              <Btn icon="cext" label="延伸點" title="點選線靠近要延伸的那端，輸入距離" on={t === 'cext'} onClick={() => tool('cext')} />
              <Btn icon="cproj" label="投影點" title="選點，再選線，在垂足加點" on={t === 'cproj'} onClick={() => tool('cproj')} />
            </Group>
            <Group title="管理">
              <Btn icon="ceye" label={ui.showConstructions.value ? '隱藏輔助' : '顯示輔助'} on={!ui.showConstructions.value} title="顯示或隱藏所有輔助物件" onClick={() => (ui.showConstructions.value = !ui.showConstructions.value)} />
              <div class="rcol">
                <Small label="選取全部輔助" disabled={!p.constructions.length} onClick={() => store.select(p.constructions.map((c) => c.id))} />
                <Small
                  label={`刪除全部輔助（${p.constructions.length}）`}
                  disabled={!p.constructions.length}
                  onClick={() => store.remove('constructions', p.constructions.map((c) => c.id), `刪除全部輔助物件（${p.constructions.length}）`)}
                />
              </div>
            </Group>
          </>
        )}
        {tab.value === 'drawing' && (
          <>
            <Group title="圖紙">
              <Btn icon="file" label="匯入圖紙" title="匯入 DWG／DXF／PDF（也可直接拖進視窗）" onClick={() => void importDrawingFlow()} />
              <Btn icon="fit" label="兩點對位" on={t === 'align'} disabled={!p.drawings.length} title="點圖上兩點、再點模型對應兩點" onClick={() => tool('align')} />
              <Btn icon="measure" label="量測" on={t === 'measure'} onClick={() => tool('measure')} />
            </Group>
            <Group title="顯示">
              <div class="rcol">
                <Small
                  label="全部顯示"
                  disabled={!p.drawings.length}
                  onClick={() => store.replaceSilent('drawings', store.p.drawings.map((d) => ({ ...d, visible: true })))}
                />
                <Small
                  label="全部隱藏"
                  disabled={!p.drawings.length}
                  onClick={() => store.replaceSilent('drawings', store.p.drawings.map((d) => ({ ...d, visible: false })))}
                />
                <Small
                  label={`圖紙鎖點：${snapSettings.value.obj.drawing ? '開' : '關'}`}
                  on={snapSettings.value.obj.drawing}
                  onClick={() => toggleObject('drawing')}
                />
              </div>
            </Group>
            <Group title="說明">
              <div class="hint" style={{ maxWidth: 380, whiteSpace: 'normal', lineHeight: 1.6, padding: '2px 6px' }}>
                平面圖放在樓層平面、立面圖放在軸線立面。用「兩點對位」把圖上的軸線交點對到模型軸線交點；之後建模時可鎖點到圖紙的端點、交點、圓心。
              </div>
            </Group>
          </>
        )}
        {tab.value === 'recog' && (
          <>
            <Group title="基準">
              <Btn icon="grid" label="辨識軸線" disabled={!p.drawings.length} title="從平面圖的軸線與軸線泡泡辨識" onClick={() => void recognizeGridFlow()} />
              <Btn icon="level" label="辨識高程" disabled={!p.drawings.length} title="從圖面的「2FL +4.200」等標註辨識" onClick={() => void recognizeLevelsFlow()} />
            </Group>
            <Group title="斷面">
              <Btn icon="report" label="框選斷面表" disabled={!p.drawings.length} title="在圖上框選構件表，抽出編號 → 斷面" onClick={startScheduleBox} />
              <Btn icon="number" label="斷面對照表" title={`${p.schedule.length} 筆`} onClick={openScheduleTable} />
            </Group>
            <Group title="構件">
              <Btn icon="girder" label="辨識梁柱" disabled={!p.drawings.length} title="依圖層與標註產生梁柱候選，確認後建立" onClick={() => void openMembersRecog()} />
              <Btn icon="column" label="一鍵佈梁柱" disabled={!p.grids.length} title="在軸線交點放柱、沿軸線佈大梁" onClick={() => (recog.value = { kind: 'batch' })} />
            </Group>
            <Group title="流程">
              <div class="hint" style={{ maxWidth: 360, whiteSpace: 'normal', lineHeight: 1.6, padding: '2px 6px' }}>
                ① 匯入平面圖 → ② 辨識軸線 → ③ 辨識高程（立面／剖面圖）→ ④ 框選斷面表 → ⑤ 辨識梁柱，勾選確認後建立。
              </div>
            </Group>
          </>
        )}
        {tab.value === 'edit' && (
          <>
            <Group title="選取">
              <Btn icon="select" label="選取" on={t === 'select'} onClick={() => tool('select')} />
              <div class="rcol">
                <Small label="全選 ⌘A" onClick={selectAllVisible} />
                <Small label="取消選取 Esc" disabled={!sel} onClick={() => store.select([])} />
                <Small
                  label="選同斷面"
                  disabled={!sel}
                  onClick={() => {
                    const prof = new Set(store.p.members.filter((m) => store.selection.peek().has(m.id)).map((m) => m.profile));
                    store.select(store.p.members.filter((m) => prof.has(m.profile)).map((m) => m.id));
                  }}
                />
              </div>
            </Group>
            <Group title="移動複製">
              <Btn icon="move" label="移動" on={t === 'move'} disabled={!sel} title="移動 (⌘M)：選基準點、目標點" onClick={() => tool('move')} />
              <Btn icon="copy" label="複製" on={t === 'copy'} disabled={!sel} title="複製 (⌘C)：選基準點、目標點" onClick={() => tool('copy')} />
              <Btn icon="array" label="陣列複製" disabled={!sel} onClick={() => (ui.dialog.value = 'array')} />
              <Btn icon="mirror" label="鏡射複製" on={t === 'mirror'} disabled={!sel} onClick={() => tool('mirror')} />
              <Btn icon="rotate" label="旋轉" on={t === 'rotate'} disabled={!sel} onClick={() => tool('rotate')} />
            </Group>
            <Group title="修改">
              <Btn icon="split" label="分割" on={t === 'split'} onClick={() => tool('split')} />
              <Btn icon="extend" label="延伸／修剪" title="先選邊界線，再點要延伸或修剪的構件（點在要保留的一側）" on={t === 'extend'} onClick={() => tool('extend')} />
              <Btn icon="fitend" label="切齊端部" title="選取構件後，在視圖點兩點定切線，構件較近的一端切齊" on={t === 'fitend'} disabled={!sel} onClick={() => tool('fitend')} />
              <Btn icon="combine" label="合併" title="把端點相連、同斷面同材質的構件合併為一支（不共線時成為折梁）" disabled={sel < 2} onClick={combineSelection} />
              <Btn icon="del" label="刪除" disabled={!sel} onClick={() => deleteSelection()} />
              <Btn icon="undo" label="復原" disabled={!store.canUndo.value} onClick={() => store.undo()} />
              <Btn icon="redo" label="重做" disabled={!store.canRedo.value} onClick={() => store.redo()} />
            </Group>
            <Group title="可選取">
              <div class="rcol" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 0 }}>
                {[...MEMBER_TYPES, 'construction' as const].map((mt) => (
                  <Small
                    key={mt}
                    label={mt === 'construction' ? '輔助' : MEMBER_TYPE_LABEL[mt]}
                    on={ui.selectable.value.has(mt)}
                    title="選取篩選：只能選到勾選的類型"
                    onClick={() => {
                      const s = new Set(ui.selectable.value);
                      s.has(mt) ? s.delete(mt) : s.add(mt);
                      ui.selectable.value = s;
                    }}
                  />
                ))}
              </div>
            </Group>
            <Group title="檢查">
              <Btn icon="measure" label="量測" on={t === 'measure'} onClick={() => tool('measure')} />
              <Btn icon="dups" label="重複檢查" title="找出完全重複或重疊的構件，避免重複算量" onClick={() => (ui.dialog.value = 'dups')} />
            </Group>
          </>
        )}
        {tab.value === 'view' && (
          <>
            <Group title="版面">
              <Btn icon="layout1" label="單一" title="只留目前窗格" onClick={() => applyPreset('one')} />
              <Btn icon="layout2" label="左右" onClick={() => applyPreset('two')} />
              <Btn icon="layout3" label="三格" title="左邊大窗格、右邊上下兩格" onClick={() => applyPreset('three')} />
              <Btn icon="layout4" label="四格" onClick={() => applyPreset('four')} />
              <Btn icon="maximize" label={maxed ? '還原' : '最大化'} on={maxed} title="目前窗格最大化／還原 (Ctrl+Space)" onClick={() => toggleMaximize()} />
              <div class="hint" style={{ width: 150, whiteSpace: 'normal', lineHeight: 1.5, padding: '2px 6px' }}>
                拖邊界調整大小；角落往內拖＝分割，拖進鄰格＝合併。
              </div>
            </Group>
            <Group title="介面">
              <div class="rcol">
                <Small label="左側欄（T）" on={c.leftOpen} title="專案瀏覽：拖曳邊界調整寬度" onClick={() => patchChrome({ leftOpen: !c.leftOpen })} />
                <Small label="屬性視窗（N）" on={propOpen.value} title="浮動屬性視窗：雙擊構件也會打開，Esc 關閉" onClick={() => (propOpen.value ? closeProps() : openProps())} />
                <Small label="重設介面大小" title="側欄寬度與工具列大小恢復預設" onClick={resetChrome} />
              </div>
            </Group>
            <Group title="顯示">
              <Btn icon="solid" label="實體" on={mode === 'solid'} onClick={() => (ui.displayMode.value = 'solid')} />
              <Btn icon="wire" label="線框" on={mode === 'wire'} onClick={() => (ui.displayMode.value = 'wire')} />
              <Btn icon="line" label="中心線" on={mode === 'line'} onClick={() => (ui.displayMode.value = 'line')} />
            </Group>
            <Group title="剖切與顯示">
              <Btn icon="clip" label="剖切面" title="在 3D 視圖點構件的面建立剖切面（Shift+X）；拖曳符號移動；點符號選取後按 Delete 刪除" on={t === 'clip'} onClick={() => tool('clip')} />
              <div class="rcol">
                <Small label="清除剖切面" title="刪除目前視圖的所有剖切面" onClick={clearClips} />
                <Small label="隱藏選取（H）" disabled={!sel} onClick={hideSelected} />
                <Small label="只顯示選取（⇧H）" disabled={!sel} onClick={showOnlySelected} />
                <Small label={`全部顯示（⌥H）${ui.hidden.value.size ? `・${ui.hidden.value.size}` : ''}`} disabled={!ui.hidden.value.size} onClick={showAll} />
              </div>
            </Group>
            <Group title="自訂視圖">
              <Btn icon="viewplane" label="三點視圖" title="點原點、X 方向、平面上一點，建立任意平面的視圖" on={t === 'viewplane'} onClick={() => tool('viewplane')} />
              <div class="rcol">
                <Small label="構件正視" disabled={sel !== 1} title="選取一支構件，建立看腹板面的視圖" onClick={() => memberView('front')} />
                <Small label="構件上視" disabled={sel !== 1} title="選取一支構件，建立看翼板面的視圖" onClick={() => memberView('top')} />
                <Small label="構件端視" disabled={sel !== 1} title="選取一支構件，建立沿軸向看的視圖" onClick={() => memberView('end')} />
              </div>
              <Btn icon="workplane" label="工作平面" title="3D 視圖：點三點設定工作平面，任意點與數值輸入落在這個平面" on={t === 'workplane'} onClick={() => tool('workplane')} />
              <Small label="重設工作平面" onClick={resetWorkPlane} />
            </Group>
            <Group title="視圖">
              <Btn icon="fit" label="全部縮放" title="全部縮放 (F)" onClick={() => app.viewer?.fitAll()} />
              <Btn icon="cube" label="3D／平面" title="切換 3D／平面 (⌘P)" onClick={() => app.viewer?.toggleRotatable()} />
              <Btn
                icon="views"
                label="沿軸線建立視圖"
                onClick={() => {
                  const p = store.p;
                  const views = syncViews(p);
                  const before = new Map(p.views.map((v) => [v.id, v]));
                  const added = views.filter((v) => !before.has(v.id));
                  if (!added.length) toast('每個樓層與軸線都已有視圖');
                  else {
                    store.add('views', added, '沿軸線建立視圖');
                    toast(`新增 ${added.length} 個視圖`);
                  }
                }}
              />
            </Group>
            <Group title="構件標註">
              <div class="rcol">
                <Small label="不標註" on={ui.labels.value === 'none'} onClick={() => (ui.labels.value = 'none')} />
                <Small label="編號" on={ui.labels.value === 'mark'} title="平面／立面視圖顯示構件編號（先執行報表 → 編號）" onClick={() => (ui.labels.value = 'mark')} />
                <Small label="斷面" on={ui.labels.value === 'profile'} onClick={() => (ui.labels.value = 'profile')} />
              </div>
            </Group>
            <Group title="操作">
              <div class="rcol">
                <Small label={`觸控板模式：${ui.trackpad.value ? '開' : '關'}`} on={ui.trackpad.value} title="開啟後兩指滑動平移、捏合縮放" onClick={() => (ui.trackpad.value = !ui.trackpad.value)} />
                <Small label={`正交 O：${ui.ortho.value ? '開' : '關'}`} on={ui.ortho.value} onClick={() => (ui.ortho.value = !ui.ortho.value)} />
              </div>
            </Group>
          </>
        )}
        {tab.value === 'report' && (
          <>
            <Group title="編號">
              <Btn icon="number" label="編號" title="依斷面、材質、長度給構件編號" onClick={() => runNumbering(true)} />
            </Group>
            <Group title="報表">
              <Btn icon="report" label="報表" onClick={() => (ui.dialog.value = 'report')} />
              <Btn icon="excel" label="匯出 Excel" onClick={() => exportExcel()} />
              <Btn icon="file" label="匯出 CSV" onClick={() => exportCsv('marks')} />
              <Btn icon="print" label="列印／PDF" onClick={() => openPrint()} />
            </Group>
          </>
        )}
      </div>
      </div>
      )}
      {!peek.value && <RibbonGrip />}
    </div>
  );
}

/** 上次量到的工具列內容高度（縮放 1 時），收合後往下拖展開時用 */
let baseBodyHeight = 79;

/** 工具列下緣：往下拖放大、往上拖縮小，拖到很扁就收合；雙擊恢復原本大小 */
function RibbonGrip() {
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    el.classList.add('drag');
    const st = chrome.peek();
    const body = document.querySelector<HTMLElement>('.ribbon-body-wrap:not(.floating) .ribbon-body');
    if (body) baseBodyHeight = body.getBoundingClientRect().height / st.ribbonScale;
    const startH = st.ribbonOpen ? baseBodyHeight * st.ribbonScale : 0;
    const y0 = e.clientY;
    const [lo, hi] = LIMITS.ribbonScale;
    const move = (ev: PointerEvent) => {
      const h = startH + (ev.clientY - y0);
      const scale = h / baseBodyHeight;
      if (scale < lo * 0.6) patchChrome({ ribbonOpen: false }, false);
      else patchChrome({ ribbonOpen: true, ribbonScale: Math.round(Math.min(hi, Math.max(lo, scale)) * 100) / 100 }, false);
    };
    const end = () => {
      el.classList.remove('drag');
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      saveChrome();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  return (
    <div
      class="ribbon-grip"
      title="拖曳調整工具列大小・往上拖到底收合・雙擊恢復原本大小"
      onPointerDown={onDown}
      onDblClick={() => patchChrome({ ribbonOpen: true, ribbonScale: 1 })}
    />
  );
}

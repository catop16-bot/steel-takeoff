import { describe, expect, it } from 'vitest';
import { cameraFrame, ViewState } from '../src/view3d/view';
import { lightViewChange } from '../src/view3d/viewer';
import { newProject } from '../src/model/defaults';
import { syncViews } from '../src/model/ops';
import type { ViewDef } from '../src/model/types';
import type { V3 } from '../src/geom/vec';

const near = (a: V3, b: V3) => expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(1e-6);

describe('自訂視圖的相機姿態', () => {
  it('與平面視圖相同（水平面，right 決定方向）', () => {
    const f = cameraFrame({ origin: [0, 0, 0], normal: [0, 0, 1], right: [0, 1, 0] });
    expect(f.pitch).toBe(90);
    near(f.plane.right, [0, 1, 0]);
    near(f.plane.up, [-1, 0, 0]);
  });
  it('與立面視圖相同（鉛直面，上方為 Z）', () => {
    const f = cameraFrame({ origin: [0, 0, 0], normal: [1, 0, 0], right: [0, 1, 0] });
    near(f.plane.up, [0, 0, 1]);
    near(f.plane.right, [0, 1, 0]);
  });
  it('斜面：上方為世界 Z 在平面上的投影，right × up = normal', () => {
    const n: V3 = [0, -Math.SQRT1_2, Math.SQRT1_2];
    const f = cameraFrame({ origin: [0, 0, 0], normal: n, right: [1, 0, 0] });
    const c: V3 = [f.plane.right[1] * f.plane.up[2] - f.plane.right[2] * f.plane.up[1], f.plane.right[2] * f.plane.up[0] - f.plane.right[0] * f.plane.up[2], f.plane.right[0] * f.plane.up[1] - f.plane.right[1] * f.plane.up[0]];
    near(c, n);
    expect(f.plane.up[2]).toBeGreaterThan(0);
  });
});

describe('自訂視圖與剖切面', () => {
  const p = newProject('t');
  const custom: ViewDef = { id: 'vc', name: '自訂視圖 1', kind: 'custom', frame: { origin: [0, 0, 0], normal: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1] }, depthUp: 500, depthDown: 500 };
  it('改軸線、高程重算視圖時保留自訂視圖', () => {
    const vs = syncViews({ ...p, views: [...p.views, custom] });
    expect(vs.find((v) => v.id === 'vc')).toBeTruthy();
  });
  it('自訂視圖的深度與剖切面', () => {
    const v = new ViewState({ ...custom, clips: [{ p: [3000, 0, 0], n: [1, 0, 0] }] }, { ...p, views: [...p.views, custom] });
    expect(v.inDepth([1000, 0, 100])).toBe(true);
    expect(v.inDepth([1000, 2000, 100])).toBe(false); // 超出深度
    expect(v.inDepth([4000, 0, 100])).toBe(false); // 被剖切面剖除
    expect(v.allClip.length).toBe(3);
  });
  it('只改剖切面、相機、工作平面時是輕量更新', () => {
    const a = p.views[0];
    expect(lightViewChange(a, { ...a, clips: [{ p: [0, 0, 0], n: [1, 0, 0] }] })).toBe(true);
    expect(lightViewChange(a, { ...a, depthUp: 9999 })).toBe(false);
  });
});

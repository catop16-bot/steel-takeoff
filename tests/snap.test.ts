import { describe, expect, it } from 'vitest';
import { defaultSnapSettings } from '../src/app/snapSettings';
import { effectiveSwitches, resolveSnap, type PtCand, type SegCand, type SnapQuery } from '../src/tools/snapCore';
import type { V3 } from '../src/geom/vec';

// 上視圖：1 px = 10 mm，螢幕 y 向下
const project = (p: V3): [number, number, number] => [p[0] / 10, -p[1] / 10, 0];
const plane = { origin: [0, 0, 0] as V3, normal: [0, 0, 1] as V3, right: [1, 0, 0] as V3, up: [0, 1, 0] as V3 };
const pt = () => defaultSnapSettings().pt;

function q(px: number, py: number, extra: Partial<SnapQuery> = {}): SnapQuery {
  return { px, py, project, points: [], segs: [], pt: pt(), plane, is3d: false, free: () => [px * 10, -py * 10, 0], ...extra };
}
const seg = (a: V3, b: V3, ext = true): SegCand => ({ a, b, ext });

describe('鎖點判斷', () => {
  it('距離相近時端點優先於中點；點優先於線；線優先於任意點', () => {
    const points: PtCand[] = [
      { p: [100, 0, 0], kind: 'mid' },
      { p: [100.2, 0, 0], kind: 'end' },
    ];
    expect(resolveSnap(q(10, 0, { points }))!.kind).toBe('end');
    const segs = [seg([0, 0, 0], [6000, 0, 0])];
    expect(resolveSnap(q(300, 3, { segs }))!.kind).toBe('near');
    expect(resolveSnap(q(300, 30, { segs }))!.kind).toBe('free');
  });

  it('關掉的開關不會鎖到；臨時鎖點只鎖那一種並關閉任意點', () => {
    const points: PtCand[] = [
      { p: [100, 0, 0], kind: 'end' },
      { p: [180, 0, 0], kind: 'mid' },
    ];
    const once = effectiveSwitches(pt(), 'mid');
    expect(resolveSnap(q(10, 0, { points, pt: once }))!.kind).toBe('mid');
    const noEnd = { ...pt(), end: false, mid: false };
    expect(resolveSnap(q(10, 0, { points, pt: noEnd }))!.kind).toBe('free');
    expect(resolveSnap(q(500, 500, { pt: once }))).toBeNull();
  });

  it('兩條構件軸線的交點，以及延長線上的交點', () => {
    const segs = [seg([0, 0, 0], [6000, 0, 0]), seg([3000, -2000, 0], [3000, 2000, 0])];
    const r = resolveSnap(q(301, -1, { segs }))!;
    expect(r.kind).toBe('int');
    expect(r.p).toEqual([3000, 0, 0]);
    // 第二條線沒有碰到第一條，交點在其延長線上
    const segs2 = [seg([0, 0, 0], [6000, 0, 0]), seg([3000, 1000, 0], [3000, 3000, 0])];
    expect(resolveSnap(q(300, 0, { segs: segs2 }))!.kind).toBe('int');
    // 不可延伸的線（圖紙線）延長線不算
    const segs3 = [seg([0, 0, 0], [6000, 0, 0]), seg([3000, 1000, 0], [3000, 3000, 0], false)];
    expect(resolveSnap(q(300, 0, { segs: segs3 }))!.kind).not.toBe('int');
  });

  it('垂足：從上一點到線', () => {
    const segs = [seg([0, 0, 0], [6000, 0, 0])];
    const r = resolveSnap(q(250, -1, { segs, prev: [2500, 3000, 0] }))!;
    expect(r.kind).toBe('perp');
    expect(r.p[0]).toBeCloseTo(2500);
    expect(r.p[1]).toBeCloseTo(0);
  });

  it('延伸線：只在線段外、可延伸的線，並帶導引', () => {
    const segs = [seg([0, 0, 0], [2000, 0, 0])];
    const r = resolveSnap(q(350, 2, { segs }))!;
    expect(r.kind).toBe('ext');
    expect(r.p[0]).toBeCloseTo(3500);
    expect(r.guide![0]).toEqual([2000, 0, 0]);
    const segs2 = [seg([0, 0, 0], [2000, 0, 0], false)];
    expect(resolveSnap(q(350, 2, { segs: segs2 }))!.kind).toBe('free');
    // 超過原長 3 倍不算
    expect(resolveSnap(q(900, 2, { segs }))!.kind).toBe('free');
  });

  it('軸線交點跟著交點開關', () => {
    const points: PtCand[] = [{ p: [0, 0, 0], kind: 'grid' }];
    expect(resolveSnap(q(1, 1, { points }))!.kind).toBe('grid');
    expect(resolveSnap(q(1, 1, { points, pt: { ...pt(), int: false } }))!.kind).toBe('free');
  });
});

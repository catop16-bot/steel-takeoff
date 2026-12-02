import { describe, expect, it } from 'vitest';
import { defaultToolSettings, makeGrid, makeLevel, newMember } from '../src/model/defaults';
import { findDuplicates, magneticGridUpdate, splitMember, transformMember, translate } from '../src/model/edit';
import { refLength } from '../src/model/memberPath';
import { computeMember, type QtyContext } from '../src/quantity/compute';
import { computeNumbering } from '../src/quantity/numbering';
import type { V3 } from '../src/geom/vec';

const D = defaultToolSettings();
const grid = makeGrid('0 3*6000', '0 2*8000', '1', 'A');
const ctx: QtyContext = { grids: [grid], levels: [makeLevel('1FL', 0), makeLevel('2FL', 4200)], customMaterials: [], paintIncludeEnds: false };
const poly = (pts: V3[], profile = 'H300x150x6.5x9') => newMember('beam', { ...D.beam, profile, material: 'SS400' }, pts[0], pts[pts.length - 1], { path: pts.slice(1, -1) });
const curved = (a: V3, m: V3, b: V3) => newMember('beam', { ...D.beam, profile: 'H300x150x6.5x9', material: 'SS400' }, a, b, { arc: m });

describe('折梁、曲梁算量', () => {
  it('L 形折梁長度與重量 = 各段長度和 × 單位重', () => {
    const m = poly([
      [0, 0, 4200],
      [6000, 0, 4200],
      [6000, 4000, 4200],
    ]);
    const q = computeMember(m, ctx);
    expect(q.error).toBeUndefined();
    expect(q.length).toBe(10000);
    expect(q.weight).toBeCloseTo(q.unitWeight * 10, 6);
    expect(q.shapeKey).toBeTruthy();
  });
  it('曲梁長度為弧長', () => {
    const q = computeMember(curved([-5000, 0, 4200], [0, 5000, 4200], [5000, 0, 4200]), ctx);
    expect(q.length).toBeCloseTo(5000 * Math.PI, 3);
  });
  it('長度相同的直線與折梁不同編號；同形狀的折梁同號', () => {
    const s = newMember('beam', { ...D.beam, profile: 'H300x150x6.5x9', material: 'SS400' }, [0, 0, 4200], [10000, 0, 4200]);
    const p1 = poly([
      [0, 8000, 4200],
      [6000, 8000, 4200],
      [6000, 12000, 4200],
    ]);
    const p2 = transformMember(p1, translate([0, 4000, 0]), { copy: true });
    const nums = computeNumbering([s, p1, p2].map((m) => computeMember(m, ctx)));
    expect(nums.get(s.id)).not.toBe(nums.get(p1.id));
    expect(nums.get(p1.id)).toBe(nums.get(p2.id));
  });
});

describe('折梁、曲梁編輯', () => {
  it('移動帶著頂點與弧上點', () => {
    const p = poly([
      [0, 0, 0],
      [6000, 0, 0],
      [6000, 4000, 0],
    ]);
    expect(transformMember(p, translate([100, 0, 0])).path).toEqual([[6100, 0, 0]]);
    const c = curved([-5000, 0, 0], [0, 5000, 0], [5000, 0, 0]);
    expect(transformMember(c, translate([0, 0, 4200])).arc).toEqual([0, 5000, 4200]);
  });
  it('分割折梁：在第二段中間切開，兩邊長度和不變', () => {
    const p = poly([
      [0, 0, 0],
      [6000, 0, 0],
      [6000, 4000, 0],
    ]);
    const [a, b] = splitMember(p, [6000, 2000, 0])!;
    expect(a.path).toEqual([[6000, 0, 0]]);
    expect(a.end).toEqual([6000, 2000, 0]);
    expect(b.path).toBeUndefined();
    expect(refLength(a) + refLength(b)).toBeCloseTo(10000);
  });
  it('分割曲梁：兩段弧長和等於原弧長', () => {
    const c = curved([-5000, 0, 0], [0, 5000, 0], [5000, 0, 0]);
    const [a, b] = splitMember(c, [0, 5200, 0])!;
    expect(a.end[0]).toBeCloseTo(0, 1);
    expect(a.end[1]).toBeCloseTo(5000, 1);
    expect(refLength(a) + refLength(b)).toBeCloseTo(5000 * Math.PI, 0);
  });
  it('完全重複的折梁（反向也算）會被找到；形狀不同不算', () => {
    const p = poly([
      [0, 0, 0],
      [6000, 0, 0],
      [6000, 4000, 0],
    ]);
    const r = poly([
      [6000, 4000, 0],
      [6000, 0, 0],
      [0, 0, 0],
    ]);
    const o = poly([
      [0, 0, 0],
      [3000, 0, 0],
      [6000, 4000, 0],
    ]);
    const g = findDuplicates([p, r, o]);
    expect(g.filter((x) => x.kind === 'same').length).toBe(1);
    expect(g[0].ids.sort()).toEqual([p.id, r.id].sort());
  });
  it('磁性軸線：在軸線上的折點跟著移動', () => {
    const p = poly([
      [0, 0, 4200],
      [6000, 0, 4200],
      [6000, 8000, 4200],
    ]);
    const next = makeGrid('0 3*7000', '0 2*8000', '1', 'A');
    const [m] = magneticGridUpdate([p], grid, { ...next, id: grid.id });
    expect(m.path).toEqual([[7000, 0, 4200]]);
    expect(m.end).toEqual([7000, 8000, 4200]);
  });
});

import { describe, expect, it } from 'vitest';
import { defaultToolSettings, makeLevel, newMember } from '../src/model/defaults';
import { applyConstructionHandle, applyMemberHandle, constructionHandles, memberHandles } from '../src/model/handles';
import { combineMembers, extendTrimMember, fitMemberEnd } from '../src/model/modify';
import { cCircle, cLine } from '../src/model/construction';
import type { V3 } from '../src/geom/vec';

const D = defaultToolSettings();
const levels = [makeLevel('1FL', 0), makeLevel('2FL', 4200)];
const plan = { origin: [0, 0, 4200] as V3, normal: [0, 0, 1] as V3, right: [1, 0, 0] as V3, up: [0, 1, 0] as V3 };
const beam = (a: V3, b: V3, profile = 'H300x150x6.5x9') => newMember('beam', { ...D.beam, profile }, a, b);

describe('直接修改把手', () => {
  it('拖終點、拖中點（整支移動）並更新樓層參照', () => {
    const m = beam([0, 0, 0], [6000, 0, 0]);
    const hs = memberHandles(m);
    expect(hs.map((h) => h.ref.at)).toEqual(['start', 'end', 'mid']);
    const e = applyMemberHandle(m, hs[1].ref, [7000, 0, 4200], levels)!;
    expect(e.end).toEqual([7000, 0, 4200]);
    expect(e.endRef?.levelId).toBe(levels[1].id);
    const mv = applyMemberHandle(m, hs[2].ref, [3000, 1000, 0], levels)!;
    expect(mv.start).toEqual([0, 1000, 0]);
    expect(mv.end).toEqual([6000, 1000, 0]);
    expect(applyMemberHandle(m, hs[1].ref, [0, 0, 0], levels)).toBeNull();
  });
  it('折梁折點、曲梁弧上點、鋼板頂點', () => {
    const p = newMember('beam', D.beam, [0, 0, 0], [6000, 4000, 0], { path: [[6000, 0, 0]] });
    const v = memberHandles(p).find((h) => h.ref.at === 'v')!;
    expect(applyMemberHandle(p, v.ref, [5000, 0, 0], levels)!.path).toEqual([[5000, 0, 0]]);
    const c = newMember('beam', D.beam, [-5000, 0, 0], [5000, 0, 0], { arc: [0, 5000, 0] });
    const a = memberHandles(c).find((h) => h.ref.at === 'arc')!;
    expect(applyMemberHandle(c, a.ref, [0, 3000, 0], levels)!.arc).toEqual([0, 3000, 0]);
    // 弧上點拖到共線 → 不合理
    expect(applyMemberHandle(c, a.ref, [0, 0, 0], levels)).toBeNull();
    const pl = newMember('plate', D.plate, [0, 0, 0], [1000, 0, 0], { points: [[0, 0, 0], [1000, 0, 0], [1000, 1000, 0]] });
    const pv = memberHandles(pl)[2];
    expect(applyMemberHandle(pl, pv.ref, [1200, 1000, 0], levels)!.points![2]).toEqual([1200, 1000, 0]);
  });
  it('輔助物件：線端點、整條移動、圓的半徑', () => {
    const l = cLine([0, 0, 0], [1000, 0, 0]);
    const [ha, , hm] = constructionHandles(l);
    expect(applyConstructionHandle(l, ha.ref, [-500, 0, 0])!.a).toEqual([-500, 0, 0]);
    const mv = applyConstructionHandle(l, hm.ref, [500, 300, 0])!;
    expect(mv.a).toEqual([0, 300, 0]);
    const c = cCircle([0, 0, 0], 500, [0, 0, 1]);
    const r = constructionHandles(c).find((h) => h.ref.at === 'r')!;
    expect(applyConstructionHandle(c, r.ref, [800, 0, 0])!.radius).toBe(800);
  });
});

describe('延伸／修剪', () => {
  const edge: [V3, V3] = [[8000, -5000, 4200], [8000, 5000, 4200]];
  it('交點在外側 → 延伸終點；在起點外 → 延伸起點', () => {
    const m = beam([0, 0, 4200], [6000, 0, 4200]);
    const r = extendTrimMember(m, edge[0], edge[1], [5000, 0, 4200], plan, levels);
    expect(typeof r).toBe('object');
    expect((r as any).end).toEqual([8000, 0, 4200]);
    const m2 = beam([9000, 0, 4200], [15000, 0, 4200]);
    expect((extendTrimMember(m2, edge[0], edge[1], [10000, 0, 4200], plan, levels) as any).start).toEqual([8000, 0, 4200]);
  });
  it('交點在構件內 → 保留點選那一側', () => {
    const m = beam([0, 0, 4200], [12000, 0, 4200]);
    expect((extendTrimMember(m, edge[0], edge[1], [2000, 0, 4200], plan, levels) as any).end).toEqual([8000, 0, 4200]);
    expect((extendTrimMember(m, edge[0], edge[1], [11000, 0, 4200], plan, levels) as any).start).toEqual([8000, 0, 4200]);
  });
  it('平行時回傳錯誤；斜梁保留自己的 Z 線', () => {
    expect(typeof extendTrimMember(beam([0, 0, 0], [0, 6000, 0]), edge[0], edge[1], [0, 0, 0], plan, levels)).toBe('string');
    const s = beam([0, 0, 0], [6000, 0, 3000]);
    const r = extendTrimMember(s, edge[0], edge[1], [1000, 0, 500], plan, levels) as any;
    expect(r.end[0]).toBeCloseTo(8000);
    expect(r.end[2]).toBeCloseTo(4000);
  });
});

describe('切齊端部、合併', () => {
  it('較近的一端移到切面', () => {
    const m = beam([0, 0, 0], [6000, 0, 0]);
    const r = fitMemberEnd(m, [5500, 0, 0], [1, 0, 0], levels) as any;
    expect(r.end).toEqual([5500, 0, 0]);
    expect(r.start).toEqual([0, 0, 0]);
    expect(typeof fitMemberEnd(m, [0, 100, 0], [0, 1, 0], levels)).toBe('string');
  });
  it('共線合併成直線；L 形合併成折梁；反向也可', () => {
    const a = beam([0, 0, 0], [3000, 0, 0]);
    const b = beam([6000, 0, 0], [3000, 0, 0]);
    const r = combineMembers([a, b], levels) as any;
    expect(r.id).toBe(a.id);
    expect(r.start).toEqual([0, 0, 0]);
    expect(r.end).toEqual([6000, 0, 0]);
    expect(r.path).toBeUndefined();
    const c = beam([3000, 0, 0], [3000, 4000, 0]);
    const l = combineMembers([a, c], levels) as any;
    expect(l.path).toEqual([[3000, 0, 0]]);
    const chain = combineMembers([a, c, beam([3000, 4000, 0], [0, 4000, 0])], levels) as any;
    expect(chain.path.length).toBe(2);
  });
  it('斷面不同、沒有相連時拒絕', () => {
    expect(typeof combineMembers([beam([0, 0, 0], [3000, 0, 0]), beam([3000, 0, 0], [6000, 0, 0], 'H400x200x8x13')], levels)).toBe('string');
    expect(typeof combineMembers([beam([0, 0, 0], [3000, 0, 0]), beam([4000, 0, 0], [6000, 0, 0])], levels)).toBe('string');
  });
});

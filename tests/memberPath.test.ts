import { describe, expect, it } from 'vitest';
import { controlPoints, offsetSegments, pathLength, refLength, refPoints, shapeSignature } from '../src/model/memberPath';
import { defaultToolSettings, newMember } from '../src/model/defaults';
import { memberLength } from '../src/geom/frame';
import type { V3 } from '../src/geom/vec';

const D = defaultToolSettings();
const mk = (a: V3, b: V3, extra = {}) => newMember('girder', D.girder, a, b, extra);

describe('構件參考線', () => {
  it('直線：兩點、長度與 memberLength 相同', () => {
    const m = mk([0, 0, 0], [6000, 0, 0]);
    m.offStart = { dx: 100, dy: 0, dz: 0 };
    m.offEnd = { dx: 50, dy: 0, dz: 0 };
    expect(refPoints(m)).toEqual([m.start, m.end]);
    expect(refLength(m)).toBe(6000);
    expect(pathLength(m)).toBe(memberLength(m));
    expect(shapeSignature(m)).toBe('');
  });
  it('折梁：頂點、長度含 Dx、首末段偏移', () => {
    const m = mk([0, 0, 0], [6000, 4000, 0], { path: [[6000, 0, 0]] as V3[] });
    m.offStart = { dx: 100, dy: 0, dz: 0 };
    m.offEnd = { dx: 200, dy: 0, dz: 0 };
    expect(controlPoints(m).length).toBe(3);
    expect(refLength(m)).toBe(10000);
    expect(pathLength(m)).toBe(10100);
    const segs = offsetSegments(m);
    expect(segs[0][0]).toEqual([100, 0, 0]);
    expect(segs[1][1]).toEqual([6000, 4200, 0]);
    expect(shapeSignature(m)).toBe('P6000<904000');
  });
  it('曲梁：弧長、離散點、簽章', () => {
    const m = mk([-5000, 0, 0], [5000, 0, 0], { arc: [0, 5000, 0] as V3 });
    expect(refLength(m)).toBeCloseTo(5000 * Math.PI);
    expect(refPoints(m).length).toBe(37);
    expect(shapeSignature(m)).toBe('A5000/180');
  });
  it('長度相同、形狀不同的折梁簽章不同', () => {
    const a = mk([0, 0, 0], [6000, 4000, 0], { path: [[6000, 0, 0]] as V3[] });
    const b = mk([0, 0, 0], [4000, 6000, 0], { path: [[4000, 0, 0]] as V3[] });
    expect(refLength(a)).toBe(refLength(b));
    expect(shapeSignature(a)).not.toBe(shapeSignature(b));
  });
});

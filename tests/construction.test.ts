import { describe, expect, it } from 'vitest';
import { cCircle, cCircle3, circleQuadrants, cLine, divisionPoints, extensionPoint, lineIntersection, parallelLine, perpendicularLine, pointsAlong, projectPoint, transformConstruction } from '../src/model/construction';
import { mirrorFn, rotateFn, translate } from '../src/model/edit';
import type { V3 } from '../src/geom/vec';

const plan = { origin: [0, 0, 0] as V3, normal: [0, 0, 1] as V3, right: [1, 0, 0] as V3, up: [0, 1, 0] as V3 };

describe('輔助物件建構', () => {
  it('等分點、沿線距離點、延伸點、投影點', () => {
    expect(divisionPoints([0, 0, 0], [6000, 0, 0], 3)).toEqual([
      [2000, 0, 0],
      [4000, 0, 0],
    ]);
    expect(pointsAlong([6000, 0, 0], [0, 0, 0], 2500)).toEqual([
      [3500, 0, 0],
      [1000, 0, 0],
    ]);
    expect(pointsAlong([0, 0, 0], [6000, 0, 0], 6000)).toEqual([]);
    expect(extensionPoint([0, 0, 0], [6000, 0, 0], 'b', 1500)).toEqual([7500, 0, 0]);
    expect(extensionPoint([0, 0, 0], [6000, 0, 0], 'a', 500)).toEqual([-500, 0, 0]);
    expect(projectPoint([2500, 3000, 0], [0, 0, 0], [6000, 0, 0])).toEqual([2500, 0, 0]);
  });
  it('平行線依點選側決定方向', () => {
    expect(parallelLine([0, 0, 0], [6000, 0, 0], 1000, [3000, -50, 0], [0, 0, 1])).toEqual([
      [0, -1000, 0],
      [6000, -1000, 0],
    ]);
    expect(parallelLine([0, 0, 0], [6000, 0, 0], 1000, [3000, 50, 0], [0, 0, 1])[0]).toEqual([0, 1000, 0]);
  });
  it('垂直線：從點到垂足；點在線上時往兩側延伸', () => {
    expect(perpendicularLine([0, 0, 0], [6000, 0, 0], [2000, 3000, 0], [0, 0, 1])).toEqual([
      [2000, 3000, 0],
      [2000, 0, 0],
    ]);
    const [a, b] = perpendicularLine([0, 0, 0], [6000, 0, 0], [2000, 0, 0], [0, 0, 1], 2000);
    expect(a[0]).toBeCloseTo(2000);
    expect(Math.abs(a[1] - b[1])).toBeCloseTo(2000);
  });
  it('兩線交點（含延長線、不同高度投影）；平行為 null', () => {
    expect(lineIntersection([0, 0, 0], [6000, 0, 0], [3000, 1000, 0], [3000, 5000, 0], plan)).toEqual([3000, 0, 0]);
    expect(lineIntersection([0, 0, 0], [6000, 0, 0], [3000, -1000, 4200], [3000, 1000, 4200], plan)).toEqual([3000, 0, 0]);
    expect(lineIntersection([0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], plan)).toBeNull();
  });
  it('三點圓與四分點', () => {
    const c = cCircle3([1000, 0, 0], [0, 1000, 0], [-1000, 0, 0])!;
    expect(c.radius).toBeCloseTo(1000);
    expect(circleQuadrants(c).length).toBe(4);
    for (const q of circleQuadrants(c)) expect(Math.hypot(q[0], q[1])).toBeCloseTo(1000);
    expect(cCircle3([0, 0, 0], [1, 0, 0], [2, 0, 0])).toBeNull();
  });
  it('移動、旋轉、鏡射與複製', () => {
    const l = cLine([0, 0, 0], [1000, 0, 0]);
    const m = transformConstruction(l, translate([0, 500, 0]));
    expect(m.id).toBe(l.id);
    expect(m.b).toEqual([1000, 500, 0]);
    const cp = transformConstruction(l, translate([0, 500, 0]), true);
    expect(cp.id).not.toBe(l.id);
    const c = cCircle([0, 0, 0], 500, [0, 0, 1]);
    const r = transformConstruction(c, rotateFn([0, 0, 0], [1, 0, 0], 90));
    expect(r.normal![1]).toBeCloseTo(-1);
    const mm = transformConstruction(c, mirrorFn([1000, 0, 0], [1000, 1, 0], [0, 0, 1]));
    expect(mm.a).toEqual([2000, 0, 0]);
    expect(mm.radius).toBe(500);
  });
});

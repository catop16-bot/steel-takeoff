import { describe, expect, it } from 'vitest';
import { arcFrom3, arcLength, arcPoints, circleFrom3, closestOnCircle, closestOnLine, intersectInPlane, lineLineClosest, linePlane, offsetInPlane, polylineLength, projectToPlane } from '../src/geom/lines';
import type { V3 } from '../src/geom/vec';

const plan = { origin: [0, 0, 0] as V3, normal: [0, 0, 1] as V3, right: [1, 0, 0] as V3, up: [0, 1, 0] as V3 };
const near = (a: V3, b: V3, d = 1e-6) => expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(d);

describe('直線與平面', () => {
  it('點到直線最近點可落在線段外', () => {
    const r = closestOnLine([12000, 500, 0], [0, 0, 0], [6000, 0, 0]);
    expect(r.t).toBeCloseTo(2);
    near(r.p, [12000, 0, 0]);
  });
  it('兩直線最近點；平行回 null', () => {
    const r = lineLineClosest([0, 0, 0], [10, 0, 0], [5, -5, 3], [5, 5, 3])!;
    near(r.p, [5, 0, 0]);
    near(r.q, [5, 0, 3]);
    expect(r.dist).toBeCloseTo(3);
    expect(r.s).toBeCloseTo(0.5);
    expect(lineLineClosest([0, 0, 0], [1, 0, 0], [0, 1, 0], [2, 1, 0])).toBeNull();
  });
  it('直線與平面', () => {
    const r = linePlane([0, 0, 0], [0, 0, 10], [0, 0, 4200], [0, 0, 1])!;
    near(r.p, [0, 0, 4200]);
    expect(linePlane([0, 0, 0], [1, 0, 0], [0, 0, 5], [0, 0, 1])).toBeNull();
    near(projectToPlane([3, 4, 9], [0, 0, 1], [0, 0, 1]), [3, 4, 1]);
  });
  it('投影到工作平面後相交（不同高度的線）', () => {
    const r = intersectInPlane([0, 0, 0], [6000, 0, 0], [3000, -1000, 4200], [3000, 1000, 4200], plan)!;
    expect(r.s).toBeCloseTo(0.5);
    expect(r.t).toBeCloseTo(0.5);
    near(r.p, [3000, 0, 0]);
    expect(intersectInPlane([0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], plan)).toBeNull();
  });
  it('平面內平移：正值在左側', () => {
    const [a, b] = offsetInPlane([0, 0, 0], [6000, 0, 0], 500, [0, 0, 1]);
    near(a, [0, 500, 0]);
    near(b, [6000, 500, 0]);
  });
});

describe('圓與圓弧', () => {
  it('三點圓', () => {
    const c = circleFrom3([1000, 0, 0], [0, 1000, 0], [-1000, 0, 0])!;
    near(c.center, [0, 0, 0], 1e-6);
    expect(c.radius).toBeCloseTo(1000);
    expect(Math.abs(c.normal[2])).toBeCloseTo(1);
    expect(circleFrom3([0, 0, 0], [1, 0, 0], [2, 0, 0])).toBeNull();
  });
  it('圓弧：半圓的轉角、弧長、離散首尾', () => {
    const p0: V3 = [-5000, 0, 0];
    const pm: V3 = [0, 5000, 0];
    const p1: V3 = [5000, 0, 0];
    const arc = arcFrom3(p0, pm, p1)!;
    expect(arc.sweep).toBeCloseTo(Math.PI);
    expect(arcLength(p0, pm, p1)).toBeCloseTo(5000 * Math.PI);
    const pts = arcPoints(p0, pm, p1, 5);
    expect(pts.length).toBe(37);
    expect(pts[0]).toEqual(p0);
    expect(pts[pts.length - 1]).toEqual(p1);
    // 中間點都在圓上、且經過 pm 那一側
    for (const p of pts) expect(Math.hypot(p[0], p[1])).toBeCloseTo(5000);
    expect(pts[18][1]).toBeCloseTo(5000);
    expect(polylineLength(pts)).toBeGreaterThan(15700);
  });
  it('大於半圓的弧（中間點在另一側）', () => {
    const arc = arcFrom3([1000, 0, 0], [0, -1000, 0], [0, 1000, 0])!;
    expect((arc.sweep * 180) / Math.PI).toBeCloseTo(270);
  });
  it('共線退化為直線', () => {
    expect(arcPoints([0, 0, 0], [1, 0, 0], [2, 0, 0])).toEqual([
      [0, 0, 0],
      [2, 0, 0],
    ]);
    expect(arcLength([0, 0, 0], [1, 0, 0], [2, 0, 0])).toBe(2);
  });
  it('圓周最近點', () => {
    near(closestOnCircle([3000, 0, 500], { center: [0, 0, 0], radius: 1000, normal: [0, 0, 1] }), [1000, 0, 0]);
  });
});

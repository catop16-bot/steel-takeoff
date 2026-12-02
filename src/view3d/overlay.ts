import * as THREE from 'three';
import { gridExtent, gridLines, gridToWorld } from '../geom/grid';
import { addScaled, cross, norm, type V3 } from '../geom/vec';
import type { Project } from '../model/types';
import { COLORS } from './colors';
import type { ViewState } from './view';

export interface Label {
  text: string;
  pos: V3;
  kind: 'grid' | 'level';
}

export interface SnapLine {
  a: V3;
  b: V3;
  kind: 'gridline';
}

export interface ViewOverlay {
  group: THREE.Group;
  labels: Label[];
  /** 可鎖點的軸線交點與線 */
  nodes: V3[];
  lines: SnapLine[];
}

function dashed(points: number[], color: string, opacity = 1): THREE.LineSegments {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const line = new THREE.LineSegments(g, new THREE.LineDashedMaterial({ color, dashSize: 900, gapSize: 250, transparent: opacity < 1, opacity, depthWrite: false }));
  line.computeLineDistances();
  line.frustumCulled = false;
  line.renderOrder = -1;
  return line;
}

/** 依視圖種類產生軸線、高程線與標籤 */
/** selClip：剖切面工具中選取的剖切面索引（換色顯示） */
export function buildOverlay(vs: ViewState, p: Project, selClip = -1): ViewOverlay {
  const group = new THREE.Group();
  const labels: Label[] = [];
  const nodes: V3[] = [];
  const lines: SnapLine[] = [];
  const levels = [...p.levels].sort((a, b) => a.elevation - b.elevation);
  const zs = levels.length ? levels.map((l) => l.elevation) : [0];
  const zMin = zs[0];
  const zMax = zs[zs.length - 1];
  const def = vs.def;

  if (def.kind === 'plan') {
    const z = vs.plane.origin[2];
    const pts: number[] = [];
    for (const g of p.grids) {
      for (const l of gridLines(g, z)) {
        pts.push(...l.a, ...l.b);
        lines.push({ a: l.a, b: l.b, kind: 'gridline' });
        labels.push({ text: l.label, pos: l.a, kind: 'grid' }, { text: l.label, pos: l.b, kind: 'grid' });
      }
      for (const x of g.xs) for (const y of g.ys) nodes.push(gridToWorld(g, x.offset, y.offset, z));
    }
    group.add(dashed(pts, COLORS.grid));
  } else if (def.kind === 'elevation' && def.gridRef) {
    const g = p.grids.find((x) => x.id === def.gridRef!.gridId);
    if (g) {
      const ax = (def.gridRef.dir === 'x' ? g.xs : g.ys).find((a) => a.label === def.gridRef!.label);
      const cross = def.gridRef.dir === 'x' ? g.ys : g.xs;
      const e = gridExtent(g);
      const ext = g.ext;
      const pts: number[] = [];
      const lv: number[] = [];
      if (ax) {
        for (const c of cross) {
          const base = def.gridRef.dir === 'x' ? gridToWorld(g, ax.offset, c.offset) : gridToWorld(g, c.offset, ax.offset);
          const a: V3 = [base[0], base[1], zMin - ext * 0.75];
          const b: V3 = [base[0], base[1], zMax + ext * 0.75];
          pts.push(...a, ...b);
          lines.push({ a, b, kind: 'gridline' });
          labels.push({ text: c.label, pos: a, kind: 'grid' }, { text: c.label, pos: b, kind: 'grid' });
          for (const z of zs) nodes.push([base[0], base[1], z]);
        }
        // 樓層線
        const s0 = def.gridRef.dir === 'x' ? gridToWorld(g, ax.offset, e.v0 - ext) : gridToWorld(g, e.u0 - ext, ax.offset);
        const s1 = def.gridRef.dir === 'x' ? gridToWorld(g, ax.offset, e.v1 + ext) : gridToWorld(g, e.u1 + ext, ax.offset);
        for (const l of levels) {
          const a: V3 = [s0[0], s0[1], l.elevation];
          const b: V3 = [s1[0], s1[1], l.elevation];
          lv.push(...a, ...b);
          lines.push({ a, b, kind: 'gridline' });
          const left = vs.plane.right;
          const pa = dotSign(a, b, left) ? a : b;
          labels.push({ text: `${l.name}  ${fmtElev(l.elevation)}`, pos: addScaled(pa, left, 0), kind: 'level' });
        }
      }
      group.add(dashed(pts, COLORS.grid));
      group.add(dashed(lv, COLORS.level));
    }
  } else {
    const pts: number[] = [];
    const faint: number[] = [];
    // 自訂視圖：整條落在深度外（同一側）的軸線不畫、不加標籤
    const custom = def.kind === 'custom';
    const outside = (a: V3, b: V3) => custom && vs.clip.some((pl) => pl.distanceToPoint(new THREE.Vector3(...a)) < -1 && pl.distanceToPoint(new THREE.Vector3(...b)) < -1);
    for (const g of p.grids) {
      for (const z of zs) {
        for (const l of gridLines(g, z)) {
          if (outside(l.a, l.b)) continue;
          (z === zMin ? pts : faint).push(...l.a, ...l.b);
          lines.push({ a: l.a, b: l.b, kind: 'gridline' });
          if (z === zMin) labels.push({ text: l.label, pos: l.a, kind: 'grid' }, { text: l.label, pos: l.b, kind: 'grid' });
        }
        for (const x of g.xs) for (const y of g.ys) nodes.push(gridToWorld(g, x.offset, y.offset, z));
      }
    }
    group.add(dashed(pts, COLORS.grid));
    group.add(dashed(faint, COLORS.gridFaint, 0.55));
  }
  // 剖切面符號：方框＋十字，畫在保留的那一側一點點，避免被自己剖掉
  (def.clips ?? []).forEach((c, i) => group.add(clipGizmo(c.p, c.n, i === selClip)));
  // 3D 視圖的自訂工作平面：淡色網格（每 1 m，原點兩側各 WP_GRID_HALF）＋原點紅（right）綠（up）兩軸
  if (def.workPlane) {
    const w = def.workPlane;
    const L = 1500;
    group.add(workPlaneGrid(w.origin, w.right, w.up));
    group.add(solid([...w.origin, ...addScaled(w.origin, w.right, L)], '#e53935'), solid([...w.origin, ...addScaled(w.origin, w.up, L)], '#43a047'));
  }
  return { group, labels, nodes, lines };
}

function solid(points: number[], color: string): THREE.LineSegments {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
  l.renderOrder = 12;
  l.frustumCulled = false;
  return l;
}

/** 工作平面網格：間距與半寬（mm） */
export const WP_GRID_STEP = 1000;
export const WP_GRID_HALF = 6000;

export function workPlaneGrid(o: V3, right: V3, up: V3): THREE.LineSegments {
  const pts: number[] = [];
  const H = WP_GRID_HALF;
  const at = (a: number, b: number) => addScaled(addScaled(o, right, a), up, b);
  for (let k = -H; k <= H; k += WP_GRID_STEP) {
    pts.push(...at(k, -H), ...at(k, H), ...at(-H, k), ...at(H, k));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#7e57c2', transparent: true, opacity: 0.35, depthWrite: false }));
  l.renderOrder = 11;
  l.frustumCulled = false;
  return l;
}

/** 剖切面的顯示大小（mm） */
export const CLIP_GIZMO = 1200;

export function clipGizmo(p: V3, n: V3, selected = false): THREE.Object3D {
  const nn = norm(n);
  const u = norm(Math.abs(nn[2]) < 0.9 ? cross(nn, [0, 0, 1]) : cross(nn, [1, 0, 0]));
  const v = norm(cross(nn, u));
  const c = addScaled(p, nn, -5);
  const h = CLIP_GIZMO / 2;
  const q = (a: number, b: number): V3 => addScaled(addScaled(c, u, a), v, b);
  const corners = [q(-h, -h), q(h, -h), q(h, h), q(-h, h)];
  const pts: number[] = [];
  for (let i = 0; i < 4; i++) pts.push(...corners[i], ...corners[(i + 1) % 4]);
  pts.push(...q(-h, 0), ...q(h, 0), ...q(0, -h), ...q(0, h));
  // 往保留側的短箭頭（表示剖除的是另一側）
  pts.push(...c, ...addScaled(c, nn, -h));
  // 選取中：多畫一圈內框並改成亮黃色
  if (selected) {
    const k = h * 0.85;
    const inner = [q(-k, -k), q(k, -k), q(k, k), q(-k, k)];
    for (let i = 0; i < 4; i++) pts.push(...inner[i], ...inner[(i + 1) % 4]);
  }
  return solid(pts, selected ? '#ffc400' : '#e65100');
}

/** a 是否在 dir 方向較小的一端（標籤放左側） */
function dotSign(a: V3, b: V3, dir: V3): boolean {
  return a[0] * dir[0] + a[1] * dir[1] + a[2] * dir[2] <= b[0] * dir[0] + b[1] * dir[1] + b[2] * dir[2];
}

export function fmtElev(z: number): string {
  const v = (z / 1000).toFixed(3);
  return z > 0 ? `+${v}` : z < 0 ? v : '±0.000';
}

export function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
}

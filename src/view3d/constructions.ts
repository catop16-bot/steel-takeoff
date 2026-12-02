import * as THREE from 'three';
import { constructionSegments } from '../model/construction';
import type { Construction } from '../model/types';
import { COLORS } from './colors';

/**
 * 輔助物件繪製：輔助線、輔助圓畫洋紅色虛線，輔助點畫小方點；選取時改成實線高亮。
 * 加在場景中，自動受各窗格的視圖深度裁切。
 */
export class ConstructionLayer {
  readonly root = new THREE.Group();
  private dashed: THREE.LineSegments;
  private selLines: THREE.LineSegments;
  private points: THREE.Points;
  private selPoints: THREE.Points;
  /** 依 id 查物件（拾取、框選用） */
  readonly items = new Map<string, Construction>();

  constructor() {
    this.dashed = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: COLORS.construction, dashSize: 300, gapSize: 160, transparent: true, opacity: 0.9 }));
    this.selLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: COLORS.selected, depthTest: false, transparent: true }));
    this.points = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: COLORS.construction, size: 7, sizeAttenuation: false }));
    this.selPoints = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: COLORS.selected, size: 9, sizeAttenuation: false, depthTest: false, transparent: true }));
    for (const o of [this.dashed, this.selLines, this.points, this.selPoints]) o.frustumCulled = false;
    this.selLines.renderOrder = 9;
    this.selPoints.renderOrder = 9;
    this.root.add(this.dashed, this.selLines, this.points, this.selPoints);
  }

  sync(list: Construction[], selected: ReadonlySet<string>, hidden: ReadonlySet<string>, show: boolean) {
    this.items.clear();
    const line: number[] = [];
    const sel: number[] = [];
    const pts: number[] = [];
    const selPts: number[] = [];
    for (const c of list) {
      if (hidden.has(c.id)) continue;
      this.items.set(c.id, c);
      const isSel = selected.has(c.id);
      if (c.kind === 'point') (isSel ? selPts : pts).push(...c.a);
      else for (const [a, b] of constructionSegments(c)) (isSel ? sel : line).push(...a, ...b);
    }
    set(this.dashed, line);
    this.dashed.computeLineDistances();
    set(this.selLines, sel);
    set(this.points, pts);
    set(this.selPoints, selPts);
    this.root.visible = show;
  }
}

function set(o: THREE.LineSegments | THREE.Points, arr: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
  o.geometry.dispose();
  o.geometry = g;
}

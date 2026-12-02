import { arcFrom3, arcLength, arcPoints, polylineLength } from '../geom/lines';
import { addScaled, dist, dot, norm, sub, type V3 } from '../geom/vec';
import type { Member } from './types';

/**
 * 構件參考線：直線、折梁（path 頂點）、曲梁（arc 弧上一點）共用的抽象。
 * 渲染、鎖點、算量、編輯都由這裡取得參考點與分段，直線構件結果與以前相同。
 */

type PathLike = Pick<Member, 'start' | 'end' | 'path' | 'arc'>;
type WithOffsets = PathLike & Pick<Member, 'offStart' | 'offEnd'>;

export const isPolybeam = (m: Pick<Member, 'path'>) => !!m.path?.length;
export const isCurved = (m: Pick<Member, 'arc'>) => !!m.arc;
export const isPathMember = (m: Pick<Member, 'path' | 'arc'>) => isPolybeam(m) || isCurved(m);

/** 使用者點的控制點：直線起終點、折梁全部頂點、曲梁起點／弧上點／終點 */
export function controlPoints(m: PathLike): V3[] {
  if (m.arc) return [m.start, m.arc, m.end];
  if (m.path?.length) return [m.start, ...m.path, m.end];
  return [m.start, m.end];
}

/** 參考線折線（曲梁離散，每段不超過 maxDeg 度） */
export function refPoints(m: PathLike, maxDeg = 5): V3[] {
  if (m.arc) return arcPoints(m.start, m.arc, m.end, maxDeg);
  if (m.path?.length) return [m.start, ...m.path, m.end];
  return [m.start, m.end];
}

export function refSegments(m: PathLike, maxDeg = 5): [V3, V3][] {
  const pts = refPoints(m, maxDeg);
  const out: [V3, V3][] = [];
  for (let i = 1; i < pts.length; i++) out.push([pts[i - 1], pts[i]]);
  return out;
}

/** 參考線長度（不含端部偏移；曲梁為真實弧長） */
export function refLength(m: PathLike): number {
  if (m.arc) return arcLength(m.start, m.arc, m.end);
  if (m.path?.length) return polylineLength([m.start, ...m.path, m.end]);
  return dist(m.start, m.end);
}

/**
 * 折梁、曲梁的實際分段：端部偏移只採用 Dx（起點正值縮短、終點正值加長），
 * 套在首段起點與末段終點。直線構件請用 memberFrame（含 Dy、Dz）。
 */
export function offsetSegments(m: WithOffsets, maxDeg = 5): [V3, V3][] {
  const segs = refSegments(m, maxDeg).map(([a, b]) => [a, b] as [V3, V3]);
  if (!segs.length) return segs;
  const f = segs[0];
  f[0] = addScaled(f[0], norm(sub(f[1], f[0])), m.offStart.dx || 0);
  const l = segs[segs.length - 1];
  l[1] = addScaled(l[1], norm(sub(l[1], l[0])), m.offEnd.dx || 0);
  return segs;
}

/** 折梁、曲梁實際長度（參考長度 − 起點 Dx ＋ 終點 Dx） */
export function pathLength(m: WithOffsets): number {
  return refLength(m) - (m.offStart.dx || 0) + (m.offEnd.dx || 0);
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * 形狀簽章（編號用）：長度相同但形狀不同的折梁、曲梁不可同號。
 * 折梁：各段長度（mm）與相鄰段夾角（0.1°）；曲梁：半徑（mm）與圓心角（0.1°）。直線構件回傳空字串。
 */
export function shapeSignature(m: PathLike): string {
  if (m.arc) {
    const a = arcFrom3(m.start, m.arc, m.end);
    return a ? `A${Math.round(a.radius)}/${r1((a.sweep * 180) / Math.PI)}` : '';
  }
  if (m.path?.length) {
    const pts = [m.start, ...m.path, m.end];
    const parts: string[] = [];
    for (let i = 1; i < pts.length; i++) {
      parts.push(String(Math.round(dist(pts[i - 1], pts[i]))));
      if (i < pts.length - 1) {
        const u = norm(sub(pts[i], pts[i - 1]));
        const v = norm(sub(pts[i + 1], pts[i]));
        parts.push(`<${r1((Math.acos(Math.max(-1, Math.min(1, dot(u, v)))) * 180) / Math.PI)}`);
      }
    }
    return `P${parts.join('')}`;
  }
  return '';
}

export interface Domain {
  min: number;
  max: number;
}
export interface Pt {
  t: number;
  v: number | null;
}

export const scale =
  (d: Domain, r0: number, r1: number) =>
  (x: number): number =>
    r0 + ((x - d.min) / (d.max - d.min || 1)) * (r1 - r0);

/** SVG path. A missing value breaks the line (sensor unplugged = a gap, never a fake zero). */
export function linePath(points: readonly Pt[], x: (t: number) => number, y: (v: number) => number): string {
  let d = '';
  let pen = false;
  for (const p of points) {
    if (p.v === null) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`;
    pen = true;
  }
  return d;
}

/** Binary search on points sorted by time. Returns -1 for an empty series. */
export function nearestIndex(points: readonly Pt[], t: number): number {
  if (points.length === 0) return -1;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((points[mid]?.t ?? 0) < t) lo = mid + 1;
    else hi = mid;
  }
  const prev = points[lo - 1];
  const cur = points[lo];
  if (prev && cur && Math.abs(prev.t - t) <= Math.abs(cur.t - t)) return lo - 1;
  return lo;
}

/** The base range, widened to contain the data and every threshold, with a small margin. */
export function yDomain(values: readonly number[], base: Domain): Domain {
  const lo = Math.min(base.min, ...values);
  const hi = Math.max(base.max, ...values);
  const pad = (hi - lo) * 0.04;
  return { min: lo - pad, max: hi + pad };
}

export function ticks(d: Domain, target = 5): number[] {
  const raw = (d.max - d.min) / target;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(d.min / step) * step; v <= d.max + 1e-9; v += step) {
    out.push(Math.round(v / step) * step);
  }
  return out;
}

export const timeLabel = (t: number, seconds: boolean): string =>
  new Date(t).toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    ...(seconds && { second: '2-digit' }),
  });

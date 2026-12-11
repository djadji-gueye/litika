import { linePath, nearestIndex, scale, ticks, timeLabel, yDomain } from './chart-math';

describe('chart math', () => {
  it('maps a domain to a pixel range', () => {
    const y = scale({ min: 80, max: 100 }, 200, 0);
    expect(y(80)).toBe(200);
    expect(y(100)).toBe(0);
    expect(y(90)).toBe(100);
  });

  it('breaks the line on missing values instead of drawing a zero', () => {
    const pts = [
      { t: 0, v: 1 },
      { t: 1, v: null },
      { t: 2, v: 3 },
    ];
    expect(linePath(pts, (t) => t * 10, (v) => v * 10)).toBe('M0.0,10.0M20.0,30.0');
  });

  it('finds the nearest point', () => {
    const pts = [{ t: 0, v: 1 }, { t: 10, v: 2 }, { t: 20, v: 3 }];
    expect(nearestIndex(pts, 12)).toBe(1);
    expect(nearestIndex(pts, 16)).toBe(2);
    expect(nearestIndex(pts, -5)).toBe(0);
    expect(nearestIndex([], 5)).toBe(-1);
  });

  it('widens the base range to contain the data and thresholds', () => {
    const d = yDomain([81, 75], { min: 80, max: 100 });
    expect(d.min).toBeLessThan(75);
    expect(d.max).toBeGreaterThan(100);
    const inside = yDomain([90], { min: 80, max: 100 });
    expect(inside.min).toBeLessThanOrEqual(80);
    expect(inside.max).toBeGreaterThanOrEqual(100);
  });

  it('produces round ticks inside the domain', () => {
    expect(ticks({ min: 80, max: 100 }, 5)).toEqual([80, 85, 90, 95, 100]);
    const t = ticks({ min: 34.2, max: 40.1 });
    expect(t.every((v) => v >= 34.2 && v <= 40.1)).toBe(true);
  });

  it('formats times in 24 h format', () => {
    expect(timeLabel(Date.now(), true)).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(timeLabel(Date.now(), false)).toMatch(/^\d{2}:\d{2}$/);
  });
});

export const PERIODS = { '1m': 60_000, '15m': 900_000, '1h': 3_600_000 } as const;
export type Period = keyof typeof PERIODS;
export const TARGET_POINTS = 300;

export const isPeriod = (x: unknown): x is Period => typeof x === 'string' && Object.hasOwn(PERIODS, x);

/** About 300 points whatever the period: 1 h at 5 msg/s (18 000 rows) becomes 300 averaged buckets. */
export const bucketMs = (period: Period): number => Math.max(200, Math.round(PERIODS[period] / TARGET_POINTS));

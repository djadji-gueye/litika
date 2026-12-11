import { describe, expect, it } from 'vitest';
import { bucketMs, isPeriod } from './series.js';

describe('series periods', () => {
    it('keeps about 300 points per period, never finer than one message (200 ms)', () => {
        expect(bucketMs('1m')).toBe(200);
        expect(bucketMs('15m')).toBe(3000);
        expect(bucketMs('1h')).toBe(12000);
    });

    it('accepts only known periods', () => {
        expect(isPeriod('15m')).toBe(true);
        expect(isPeriod('2h')).toBe(false);
        expect(isPeriod('toString')).toBe(false);
        expect(isPeriod(undefined)).toBe(false);
    });
});
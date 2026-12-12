import { describe, expect, it } from 'vitest';
import { detectGap } from './gaps.js';

describe('detectGap', () => {
  it('reports nothing for the first message or consecutive ones', () => {
    expect(detectGap(undefined, 42)).toBeNull();
    expect(detectGap(41, 42)).toBeNull();
  });

  it('reports the missing range', () => {
    expect(detectGap(1089, 1100)).toEqual({ fromSequence: 1090, toSequence: 1099, missing: 10 });
    expect(detectGap(1, 3)).toEqual({ fromSequence: 2, toSequence: 2, missing: 1 });
  });

  it('ignores a repeated sequence (redelivery) and a sequence that goes back (simulator restarted)', () => {
    expect(detectGap(50, 50)).toBeNull();
    expect(detectGap(50, 1)).toBeNull();
  });
});

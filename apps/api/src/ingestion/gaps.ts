import type { VitalsMessage } from '@starter/contracts';
import type { DatabaseService } from '../database/database.service.js';

export interface Gap {
  fromSequence: number;
  toSequence: number;
  missing: number;
}

/**
 * A monitor numbers its messages 1, 2, 3...: a jump means messages never reached us.
 * A sequence that goes back (simulator restarted) or repeats (redelivery) is not a gap.
 */
export function detectGap(last: number | undefined, sequence: number): Gap | null {
  if (last === undefined || sequence <= last + 1) return null;
  return { fromSequence: last + 1, toSequence: sequence - 1, missing: sequence - last - 1 };
}

/**
 * Called BEFORE the measurement is stored, so a crash in between replays the same gap, and the
 * unique index on (device_id, ts) for gap events turns that replay into a no-op.
 * The baseline is kept in memory; for the first message after a restart it is read from the
 * database, which is how a gap caused by the API being down is detected.
 */
export async function recordGap(db: DatabaseService, cache: Map<string, number>, m: VitalsMessage): Promise<void> {
  let last = cache.get(m.deviceId);
  if (last === undefined) {
    const { rows } = await db.pool.query(
      'SELECT sequence FROM measurements WHERE device_id = $1 ORDER BY ts DESC LIMIT 1',
      [m.deviceId],
    );
    last = rows[0]?.sequence as number | undefined;
    if (last !== undefined) cache.set(m.deviceId, last);
  }
  const gap = detectGap(last, m.sequence);
  if (!gap) return;
  await db.pool.query(
    `INSERT INTO device_events (device_id, ts, kind, detail) VALUES ($1, $2, 'gap', $3)
     ON CONFLICT (device_id, ts) WHERE kind = 'gap' DO NOTHING`,
    [m.deviceId, m.timestamp, JSON.stringify(gap)],
  );
}

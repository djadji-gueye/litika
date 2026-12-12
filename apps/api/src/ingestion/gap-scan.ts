import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';

export interface ScanOptions {
  /** How far back to look. */
  windowMs: number;
  /** A hole is reported only when the message that reveals it is older than this. */
  graceMs: number;
}
export const DEFAULT_SCAN: ScanOptions = { windowMs: 10 * 60_000, graceMs: 30_000 };

/**
 * Finds holes in the sequence numbers of STORED measurements and records one "gap" event per hole.
 *
 * It reads the table ordered by time, not the order in which messages arrived: after a restart the broker
 * redelivers the backlog AFTER newer live messages, so a detector based on arrival order reports holes that
 * are filled a second later. The grace period gives late redeliveries time to fill a hole before it is reported.
 *
 * - A sequence that goes back (simulator restarted) gives a negative difference: not a hole.
 * - A stop / start of a monitor keeps the numbering: not a hole.
 * - The unique index on (device_id, ts) for gap events makes every scan idempotent.
 */
export async function scanGaps(db: DatabaseService, opts: ScanOptions = DEFAULT_SCAN): Promise<number> {
  const res = await db.pool.query(
    `INSERT INTO device_events (device_id, ts, kind, detail)
     SELECT device_id, ts, 'gap',
            jsonb_build_object('fromSequence', prev_seq + 1, 'toSequence', sequence - 1,
                               'missing', sequence - prev_seq - 1)
       FROM (SELECT device_id, sequence, ts,
                    lag(sequence) OVER (PARTITION BY device_id ORDER BY ts, sequence) AS prev_seq
               FROM measurements
              WHERE ts > now() - make_interval(secs => $1::double precision)) t
      WHERE sequence - prev_seq > 1
        AND ts < now() - make_interval(secs => $2::double precision)
     ON CONFLICT (device_id, ts) WHERE kind = 'gap' DO NOTHING`,
    [opts.windowMs / 1000, opts.graceMs / 1000],
  );
  return res.rowCount ?? 0;
}

@Injectable()
export class GapScanService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GapScanService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly db: DatabaseService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.run(), 10_000);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const created = await scanGaps(this.db);
      if (created > 0) this.logger.warn(`Recorded ${created} gap(s) in the sequence numbers`);
    } catch (err) {
      this.logger.warn(`Gap scan skipped: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}

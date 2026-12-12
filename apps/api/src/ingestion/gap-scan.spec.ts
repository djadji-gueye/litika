import { randomUUID } from 'node:crypto';
import type { VitalsMessage } from '@starter/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseService } from '../database/database.service.js';
import { scanGaps } from './gap-scan.js';
import { IngestionService } from './ingestion.service.js';

const run = randomUUID().slice(0, 8);
const dev = (name: string): string => `SCAN-${run}-${name}`;
const vitals = (deviceId: string, sequence: number, secondsAgo: number): VitalsMessage => ({
  deviceId,
  patientId: 'PAT-TEST',
  sequence,
  timestamp: new Date(Date.now() - secondsAgo * 1000).toISOString(),
  scenario: 'normal',
  spo2: { value: 97, unit: '%' },
  temperature: { value: 36.8, unit: '°C' },
});

describe('gap scan (real PostgreSQL)', () => {
  const db = new DatabaseService();
  const service = new IngestionService(db);
  const immediate = { windowMs: 600_000, graceMs: 0 };

  /** rows are [sequence, seconds ago], stored in the order given (= the order of arrival). */
  const feed = async (deviceId: string, rows: [number, number][]): Promise<void> => {
    for (const [sequence, ago] of rows) await service.saveVitals(vitals(deviceId, sequence, ago));
  };
  const gaps = async (deviceId: string): Promise<unknown[]> =>
    (
      await db.pool.query(`SELECT detail FROM device_events WHERE device_id = $1 AND kind = 'gap' ORDER BY ts`, [
        deviceId,
      ])
    ).rows.map((r) => r.detail);

  beforeAll(() => db.onModuleInit());
  afterAll(async () => {
    await db.pool.query('DELETE FROM measurements WHERE device_id LIKE $1', [`SCAN-${run}-%`]);
    await db.pool.query('DELETE FROM device_events WHERE device_id LIKE $1', [`SCAN-${run}-%`]);
    await db.onModuleDestroy();
  });

  it('does not report a hole that a late redelivery already filled (live message arrived first)', async () => {
    // 6 is stored before 4 and 5: the backlog is redelivered after the live message.
    await feed(dev('late'), [[1, 60], [2, 59], [3, 58], [6, 55], [4, 57], [5, 56]]);
    await scanGaps(db, immediate);
    expect(await gaps(dev('late'))).toEqual([]);
  });

  it('reports a real hole once, however many times it scans', async () => {
    await feed(dev('hole'), [[1, 60], [2, 59], [3, 58], [6, 55]]);
    await scanGaps(db, immediate);
    await scanGaps(db, immediate);
    expect(await gaps(dev('hole'))).toEqual([{ fromSequence: 4, toSequence: 5, missing: 2 }]);
  });

  it('waits for the grace period before reporting', async () => {
    await feed(dev('grace'), [[1, 60], [2, 59], [3, 58], [6, 55]]);
    await scanGaps(db, { windowMs: 600_000, graceMs: 120_000 });
    expect(await gaps(dev('grace'))).toEqual([]);
    await scanGaps(db, immediate);
    expect(await gaps(dev('grace'))).toHaveLength(1);
  });

  it('does not report a sequence that goes back to 1 (simulator restarted)', async () => {
    await feed(dev('restart'), [[1, 60], [2, 59], [3, 58], [1, 50], [2, 49]]);
    await scanGaps(db, immediate);
    expect(await gaps(dev('restart'))).toEqual([]);
  });
});

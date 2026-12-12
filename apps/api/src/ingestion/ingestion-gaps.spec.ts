import { randomUUID } from 'node:crypto';
import type { VitalsMessage } from '@starter/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseService } from '../database/database.service.js';
import { IngestionService } from './ingestion.service.js';

const device = `GAP-${randomUUID()}`;
const vitals = (sequence: number, second: number): VitalsMessage => ({
  deviceId: device,
  patientId: 'PAT-TEST',
  sequence,
  timestamp: new Date(Date.UTC(2026, 11, 11, 12, 0, second)).toISOString(),
  scenario: 'normal',
  spo2: { value: 97, unit: '%' },
  temperature: { value: 36.8, unit: '°C' },
});

describe('missing message detection (real PostgreSQL)', () => {
  const db = new DatabaseService();
  const gaps = async () =>
    (
      await db.pool.query(`SELECT detail FROM device_events WHERE device_id = $1 AND kind = 'gap' ORDER BY ts`, [
        device,
      ])
    ).rows.map((r) => r.detail);

  beforeAll(() => db.onModuleInit());
  afterAll(async () => {
    await db.pool.query('DELETE FROM measurements WHERE device_id = $1', [device]);
    await db.pool.query('DELETE FROM device_events WHERE device_id = $1', [device]);
    await db.onModuleDestroy();
  });

  it('records one gap when sequence numbers jump, even if the message is redelivered', async () => {
    const service = new IngestionService(db);
    await service.saveVitals(vitals(1, 0));
    await service.saveVitals(vitals(2, 1));
    await service.saveVitals(vitals(6, 5)); // 3, 4 and 5 never arrived
    await service.saveVitals(vitals(6, 5)); // redelivery of the same message
    expect(await gaps()).toEqual([{ fromSequence: 3, toSequence: 5, missing: 3 }]);
  });

  it('detects a gap across an API restart (baseline read from the database)', async () => {
    const restarted = new IngestionService(db); // empty memory, like a fresh process
    await restarted.saveVitals(vitals(10, 9));
    expect((await gaps()).at(-1)).toEqual({ fromSequence: 7, toSequence: 9, missing: 3 });
  });

  it('does not report a gap when the simulator restarts and sequence goes back to 1', async () => {
    const service = new IngestionService(db);
    const before = (await gaps()).length;
    await service.saveVitals(vitals(1, 20));
    expect((await gaps()).length).toBe(before);
  });
});

import { randomUUID } from 'node:crypto';
import type { AlertMessage, VitalsMessage } from '@starter/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseService } from '../database/database.service.js';
import { IngestionService } from './ingestion.service.js';

const device = `TEST-${randomUUID()}`;
const vitals = (sequence: number, timestamp: string): VitalsMessage => ({
    deviceId: device, patientId: 'PAT-TEST', sequence, timestamp, scenario: 'normal',
    spo2: { value: 97, unit: '%' }, temperature: { value: 36.8, unit: '°C' },
});
const alert = (state: 'raised' | 'cleared', alertId: string, timestamp: string): AlertMessage => ({
    alertId, deviceId: device, patientId: 'PAT-TEST', timestamp, type: 'threshold', state,
    severity: 'critical', parameter: 'spo2', operator: 'lt', threshold: 90, value: 89, message: 'SpO2 89 % < 90 %',
});

describe('IngestionService (real PostgreSQL)', () => {
    const db = new DatabaseService();
    const service = new IngestionService(db);
    const count = async (table: string) =>
        Number((await db.pool.query(`SELECT count(*) FROM ${table} WHERE device_id = $1`, [device])).rows[0].count);

    beforeAll(() => db.onModuleInit());
    afterAll(async () => {
        await db.pool.query('DELETE FROM measurements WHERE device_id = $1', [device]);
        await db.pool.query('DELETE FROM alarms WHERE device_id = $1', [device]);
        await db.onModuleDestroy();
    });

    it('stores a vitals message received twice only once', async () => {
        const m = vitals(1, '2026-12-11T10:00:00.000Z');
        expect(await service.saveVitals(m)).toBe(true);
        expect(await service.saveVitals(m)).toBe(false);
        expect(await count('measurements')).toBe(1);
    });

    it('keeps both rows when the simulator restarts and reuses a sequence number', async () => {
        await service.saveVitals(vitals(1, '2026-12-11T11:00:00.000Z'));
        expect(await count('measurements')).toBe(2);
    });

    it('merges raised and cleared in one row, whatever the order or duplicates', async () => {
        const id = randomUUID();
        await service.saveAlert(alert('cleared', id, '2026-12-11T10:05:00.000Z'));
        await service.saveAlert(alert('raised', id, '2026-12-11T10:00:00.000Z'));
        await service.saveAlert(alert('raised', id, '2026-12-11T10:00:00.000Z'));
        const { rows } = await db.pool.query('SELECT raised_at, cleared_at FROM alarms WHERE alert_id = $1', [id]);
        expect(rows).toHaveLength(1);
        expect(rows[0].raised_at).not.toBeNull();
        expect(rows[0].cleared_at).not.toBeNull();
    });

    it('a real "cleared" also closes an active twin created under another id', async () => {
        const twin = randomUUID();
        await service.saveAlert(alert('raised', twin, '2026-12-11T12:00:00.000Z'));
        await service.saveAlert(alert('cleared', randomUUID(), '2026-12-11T12:10:00.000Z'));
        const { rows } = await db.pool.query('SELECT cleared_at FROM alarms WHERE alert_id = $1', [twin]);
        expect(rows[0].cleared_at).not.toBeNull();
    });
});
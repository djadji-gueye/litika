import { recordGap } from './gaps.js';
import { Injectable } from '@nestjs/common';
import type { AlertMessage, VitalsMessage } from '@starter/contracts';
import { Subject } from 'rxjs';
import { DatabaseService } from '../database/database.service.js';

@Injectable()
export class IngestionService {
    /** Emitted only AFTER the commit: the UI never sees data that is not stored. */
    readonly vitals$ = new Subject<VitalsMessage>();
    readonly alerts$ = new Subject<AlertMessage>();
    private readonly lastSeq = new Map<string, number>(); // last stored sequence per monitor

    constructor(private readonly db: DatabaseService) { }

    /** Returns true if the row was inserted, false if it was a duplicate. */
    async saveVitals(m: VitalsMessage): Promise<boolean> {
        await recordGap(this.db, this.lastSeq, m);
        const res = await this.db.pool.query(
            `INSERT INTO measurements (device_id, patient_id, sequence, ts, scenario, spo2, temperature)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT DO NOTHING`,
            [
                m.deviceId,
                m.patientId,
                m.sequence,
                m.timestamp,
                m.scenario,
                m.spo2?.value ?? null,
                m.temperature?.value ?? null,
            ],
        );
        const inserted = res.rowCount === 1;
        if (inserted) this.lastSeq.set(m.deviceId, m.sequence);
        if (inserted) this.vitals$.next(m);
        return inserted;
    }

    /**
     * One statement, idempotent and order-independent: a "cleared" arriving before
     * its "raised", or a redelivered message, ends in the same final row.
     */
    async saveAlert(m: AlertMessage): Promise<void> {
        const raised = m.state === 'raised';
        await this.db.pool.query(
            `INSERT INTO alarms (alert_id, device_id, patient_id, type, severity, parameter,
                           operator, threshold, message,
                           raised_at, raised_value, cleared_at, cleared_value)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (alert_id) DO UPDATE SET
         raised_at     = COALESCE(EXCLUDED.raised_at, alarms.raised_at),
         raised_value  = COALESCE(EXCLUDED.raised_value, alarms.raised_value),
         cleared_at    = COALESCE(EXCLUDED.cleared_at, alarms.cleared_at),
         cleared_value = COALESCE(EXCLUDED.cleared_value, alarms.cleared_value)`,
            [
                m.alertId,
                m.deviceId,
                m.patientId,
                m.type,
                m.severity,
                m.parameter,
                m.operator ?? null,
                m.threshold ?? null,
                m.message,
                raised ? m.timestamp : null,
                raised ? m.value : null,
                raised ? null : m.timestamp,
                raised ? null : m.value,
            ],
        );
        if (!raised) {
            // The simulator allows one active alarm per (device, parameter, operator). A real "cleared"
            // therefore also closes an older active twin, e.g. one created by reconciliation under another id.
            await this.db.pool.query(
                `UPDATE alarms SET cleared_at = $1
                WHERE device_id = $2 AND parameter = $3 AND type = $4
                  AND operator IS NOT DISTINCT FROM $5::text
                  AND alert_id <> $6 AND cleared_at IS NULL AND raised_at <= $1`,
                [m.timestamp, m.deviceId, m.parameter, m.type, m.operator ?? null, m.alertId],
            );
        }
        this.alerts$.next(m);
    }
}
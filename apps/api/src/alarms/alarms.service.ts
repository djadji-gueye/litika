import { Injectable, NotFoundException } from '@nestjs/common';
import { Subject } from 'rxjs';
import { DatabaseService } from '../database/database.service.js';

export interface AlarmDto {
    alertId: string; deviceId: string; patientId: string; type: string; severity: string;
    parameter: string; operator: string | null; threshold: number | null; message: string;
    raisedAt: string | null; raisedValue: number | null; clearedAt: string | null; clearedValue: number | null;
    active: boolean; acknowledgedBy: string | null; acknowledgedAt: string | null; acknowledgeReason: string | null;
}

export interface AckEvent { alertId: string; acknowledgedBy: string; reason: string; acknowledgedAt: string }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toDto = (r: any): AlarmDto => ({
    alertId: r.alert_id, deviceId: r.device_id, patientId: r.patient_id, type: r.type, severity: r.severity,
    parameter: r.parameter, operator: r.operator, threshold: r.threshold, message: r.message,
    raisedAt: r.raised_at?.toISOString() ?? null, raisedValue: r.raised_value,
    clearedAt: r.cleared_at?.toISOString() ?? null, clearedValue: r.cleared_value,
    active: r.cleared_at === null,
    acknowledgedBy: r.acknowledged_by ?? null,
    acknowledgedAt: r.acknowledged_at?.toISOString() ?? null,
    acknowledgeReason: r.reason ?? null,
});

@Injectable()
export class AlarmsService {
    readonly acks$ = new Subject<AckEvent>();
    constructor(private readonly db: DatabaseService) { }

    async list(opts: { status?: 'active' | 'cleared'; deviceId?: string; limit?: number; offset?: number }): Promise<AlarmDto[]> {
        const where: string[] = [];
        const params: unknown[] = [];
        if (opts.status === 'active') where.push('a.cleared_at IS NULL');
        if (opts.status === 'cleared') where.push('a.cleared_at IS NOT NULL');
        if (opts.deviceId) { params.push(opts.deviceId); where.push(`a.device_id = $${params.length}`); }
        params.push(opts.limit ?? 100, opts.offset ?? 0);
        const { rows } = await this.db.pool.query(
            `SELECT a.*, k.acknowledged_by, k.reason, k.acknowledged_at
         FROM alarms a
         LEFT JOIN LATERAL (
           SELECT acknowledged_by, reason, acknowledged_at FROM alarm_acknowledgments
            WHERE alert_id = a.alert_id ORDER BY acknowledged_at DESC LIMIT 1) k ON true
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY COALESCE(a.raised_at, a.cleared_at) DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
            params,
        );
        return rows.map(toDto);
    }

    async acknowledge(alertId: string, by: string, reason: string, comment?: string): Promise<AckEvent> {
        const exists = await this.db.pool.query('SELECT 1 FROM alarms WHERE alert_id = $1', [alertId]);
        if (exists.rowCount === 0) throw new NotFoundException('Alarm not found');
        const { rows } = await this.db.pool.query(
            `INSERT INTO alarm_acknowledgments (alert_id, acknowledged_by, reason, comment)
       VALUES ($1, $2, $3, $4) RETURNING acknowledged_at`,
            [alertId, by, reason, comment ?? null],
        );
        const event = { alertId, acknowledgedBy: by, reason, acknowledgedAt: rows[0].acknowledged_at.toISOString() };
        this.acks$.next(event);
        return event;
    }
}
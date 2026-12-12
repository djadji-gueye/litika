import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { AlertMessage } from '@starter/contracts';
import { randomUUID } from 'node:crypto';
import { filter, type Subscription } from 'rxjs';
import { DatabaseService } from '../database/database.service.js';
import { IngestionService } from './ingestion.service.js';
import { MqttConsumer } from './mqtt-consumer.service.js';
import { diffAlarms, type DbActiveAlarm, type SimMonitor } from './reconcile.js';

const GRACE_MS = 5_000;
const label = (p: string) => (p === 'spo2' ? 'SpO2' : 'Temperature');
const unit = (p: string) => (p === 'spo2' ? '%' : '°C');

/**
 * MQTT messages are not retained, so alarms that started while the API was down (or that ended
 * without us hearing "cleared") would be invisible or stuck forever. This job aligns our alarms
 * with the simulator's state endpoint: at every broker (re)connection, then every 10 s.
 */
@Injectable()
export class ReconcileService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(ReconcileService.name);
    private readonly url = process.env.SIMULATOR_HTTP_URL ?? process.env.SIMULATOR_URL ?? 'http://localhost:8080';
    private timer?: NodeJS.Timeout;
    private sub?: Subscription;
    private running = false;
    private missingBefore = new Set<string>();

    constructor(
        private readonly db: DatabaseService,
        private readonly ingestion: IngestionService,
        private readonly mqtt: MqttConsumer,
    ) { }

    onModuleInit(): void {
        this.sub = this.mqtt.connected$.pipe(filter(Boolean)).subscribe(() => void this.run());
        this.timer = setInterval(() => void this.run(), 10_000);
    }

    onModuleDestroy(): void {
        clearInterval(this.timer);
        this.sub?.unsubscribe();
    }

    async run(): Promise<void> {
        if (this.running) return;
        this.running = true;
        try {
            const startedAt = Date.now();
            const res = await fetch(`${this.url}/monitors`, { signal: AbortSignal.timeout(3000) });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const sim = (await res.json()) as SimMonitor[];

            const { rows } = await this.db.pool.query(
                `SELECT alert_id, device_id, patient_id, parameter, operator, type, severity, threshold, message, raised_at
           FROM alarms WHERE cleared_at IS NULL`,
            );
            const active: DbActiveAlarm[] = rows.map((r) => ({
                alertId: r.alert_id, deviceId: r.device_id, patientId: r.patient_id, parameter: r.parameter,
                operator: r.operator, type: r.type, severity: r.severity, threshold: r.threshold,
                message: r.message, raisedAt: r.raised_at,
            }));

            const { toCreate, toClose } = diffAlarms(sim, active, new Date(startedAt - GRACE_MS));

            // Create only what was missing on two consecutive passes: a "raised" may still be queued.
            const missingNow = new Set(toCreate.map((c) => `${c.deviceId}:${c.key}`));
            const confirmed = toCreate.filter((c) => this.missingBefore.has(`${c.deviceId}:${c.key}`));
            this.missingBefore = missingNow;

            for (const c of confirmed) {
                const { rows: last } = await this.db.pool.query(
                    'SELECT spo2, temperature FROM measurements WHERE device_id = $1 ORDER BY ts DESC LIMIT 1',
                    [c.deviceId],
                );
                const value: number | null = (c.parameter === 'spo2' ? last[0]?.spo2 : last[0]?.temperature) ?? null;
                const message =
                    c.type === 'technical'
                        ? `${label(c.parameter)} sensor disconnected`
                        : `${label(c.parameter)} ${value} ${unit(c.parameter)} ${c.operator === 'lt' ? '<' : '>'} ${c.threshold} ${unit(c.parameter)}`;
                const alertId = randomUUID();
                const now = new Date().toISOString();
                await this.db.pool.query(
                    `INSERT INTO alarms (alert_id, device_id, patient_id, type, severity, parameter, operator, threshold,
                               message, raised_at, raised_value, reconciled)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true)`,
                    [alertId, c.deviceId, c.patientId, c.type, c.type === 'technical' ? 'warning' : 'critical',
                        c.parameter, c.operator, c.threshold, message, now, value],
                );
                this.logger.warn(`Reconciled missing alarm ${c.deviceId} ${c.key}`);
                this.ingestion.alerts$.next({
                    alertId, deviceId: c.deviceId, patientId: c.patientId, timestamp: now, type: c.type, state: 'raised',
                    severity: c.type === 'technical' ? 'warning' : 'critical', parameter: c.parameter,
                    operator: c.operator ?? undefined, threshold: c.threshold ?? undefined, value: value ?? 0, message,
                } as AlertMessage);
            }

            if (toClose.length > 0) {
                await this.db.pool.query(
                    'UPDATE alarms SET cleared_at = now() WHERE alert_id = ANY($1::uuid[]) AND cleared_at IS NULL',
                    [toClose.map((a) => a.alertId)],
                );
                for (const a of toClose) {
                    this.logger.warn(`Reconciled stale alarm ${a.deviceId} ${a.parameter}:${a.operator ?? a.type}`);
                    this.ingestion.alerts$.next({
                        alertId: a.alertId, deviceId: a.deviceId, patientId: a.patientId, timestamp: new Date().toISOString(),
                        type: a.type, state: 'cleared', severity: a.severity, parameter: a.parameter,
                        operator: a.operator ?? undefined, threshold: a.threshold ?? undefined, value: 0, message: a.message,
                    } as AlertMessage);
                }
            }
        } catch (err) {
            this.logger.warn(`Reconciliation skipped: ${(err as Error).message}`);
        } finally {
            this.running = false;
        }
    }
}
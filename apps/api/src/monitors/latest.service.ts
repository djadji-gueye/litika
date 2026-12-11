import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { VitalsMessage } from '@starter/contracts';
import { DatabaseService } from '../database/database.service.js';
import { IngestionService } from '../ingestion/ingestion.service.js';

@Injectable()
export class LatestService implements OnModuleInit {
    private readonly logger = new Logger(LatestService.name);
    private readonly latest = new Map<string, VitalsMessage>();

    constructor(private readonly db: DatabaseService, private readonly ingestion: IngestionService) { }

    async onModuleInit(): Promise<void> {
        // Subscribe first so nothing is missed while seeding from the database.
        this.ingestion.vitals$.subscribe((m) => {
            const cur = this.latest.get(m.deviceId);
            if (!cur || m.timestamp >= cur.timestamp) this.latest.set(m.deviceId, m);
        });
        try {
            const { rows } = await this.db.pool.query(
                `SELECT DISTINCT ON (device_id) device_id, patient_id, sequence, ts, scenario, spo2, temperature
           FROM measurements WHERE ts > now() - interval '10 minutes'
          ORDER BY device_id, ts DESC`,
            );
            for (const r of rows) {
                const m: VitalsMessage = {
                    deviceId: r.device_id, patientId: r.patient_id, sequence: r.sequence, timestamp: r.ts.toISOString(),
                    scenario: r.scenario,
                    spo2: r.spo2 === null ? null : { value: r.spo2, unit: '%' },
                    temperature: r.temperature === null ? null : { value: r.temperature, unit: '°C' },
                };
                if (!this.latest.has(m.deviceId)) this.latest.set(m.deviceId, m);
            }
        } catch (err) {
            this.logger.warn(`Seeding latest values failed: ${(err as Error).message}`);
        }
    }

    all(): VitalsMessage[] {
        return [...this.latest.values()].sort((a, b) => a.deviceId.localeCompare(b.deviceId));
    }
}
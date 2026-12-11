import {
    BadRequestException, Body, Controller, Get, HttpCode, Logger, Param, Post, Query, ServiceUnavailableException,
} from '@nestjs/common';
import { topics } from '@starter/contracts';
import { Type } from 'class-transformer';
import { IsInt, IsISO8601, IsOptional, IsString, Max, Min } from 'class-validator';
import { AlarmsService } from '../alarms/alarms.service.js';
import { DatabaseService } from '../database/database.service.js';
import { MqttConsumer } from '../ingestion/mqtt-consumer.service.js';
import { parseCommand } from './command.js';
import { isApplied } from './command-applied.js';
import { SimulatorService } from './simulator.service.js';
import { LatestService } from './latest.service.js';
import { PERIODS, bucketMs, isPeriod } from './series.js';

class HistoryQuery {
    @IsOptional() @IsISO8601() from?: string;
    @IsOptional() @IsISO8601() to?: string;
    @IsOptional() @IsString() cursor?: string;
    @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) limit?: number;
}

const DEVICE_ID = /^MON-\d{3}$/;

@Controller('monitors')
export class MonitorsController {
    constructor(
        private readonly latest: LatestService,
        private readonly alarms: AlarmsService,
        private readonly db: DatabaseService,
        private readonly mqtt: MqttConsumer,
        private readonly sim: SimulatorService,
    ) { }

    private readonly logger = new Logger(MonitorsController.name);

    /** Monitors' real configuration (thresholds, sending on/off): the proof a command was applied. */
    @Get('state')
    async state() {
        try {
            return await this.sim.state();
        } catch (err) {
            this.logger.warn(`Cannot read monitors state: ${(err as Error).message}`);
            throw new ServiceUnavailableException();
        }
    }

    @Get()
    async list() {
        const active = await this.alarms.list({ status: 'active', limit: 500 });
        return this.latest.all().map((latest) => ({
            latest,
            activeAlarms: active.filter((a) => a.deviceId === latest.deviceId),
        }));
    }

    /** Newest first, keyset pagination on (ts, sequence): stable while new rows keep arriving. */
    @Get(':deviceId/measurements')
    async history(@Param('deviceId') deviceId: string, @Query() q: HistoryQuery) {
        if (!DEVICE_ID.test(deviceId)) throw new BadRequestException('Invalid device');
        const limit = q.limit ?? 200;
        const to = q.to ?? new Date().toISOString();
        const from = q.from ?? new Date(Date.parse(to) - 15 * 60_000).toISOString();
        const params: unknown[] = [deviceId, from, to];
        let cursorSql = '';
        if (q.cursor) {
            const [ts, seq] = q.cursor.split('_');
            if (!ts || !Number.isInteger(Number(seq)) || Number.isNaN(Date.parse(ts))) throw new BadRequestException('Invalid cursor');
            params.push(ts, Number(seq));
            cursorSql = 'AND (ts, sequence) < ($4::timestamptz, $5)';
        }
        params.push(limit + 1);
        const { rows } = await this.db.pool.query(
            `SELECT sequence, ts, scenario, spo2, temperature FROM measurements
        WHERE device_id = $1 AND ts >= $2 AND ts <= $3 ${cursorSql}
        ORDER BY ts DESC, sequence DESC LIMIT $${params.length}`,
            params,
        );
        const page = rows.slice(0, limit);
        const last = page.at(-1);
        return {
            items: page.map((r) => ({
                sequence: r.sequence, timestamp: r.ts.toISOString(), scenario: r.scenario, spo2: r.spo2, temperature: r.temperature,
            })),
            nextCursor: rows.length > limit && last ? `${last.ts.toISOString()}_${last.sequence}` : null,
        };
    }

    /** Chart data: ~300 averaged buckets (with min and max) for 1 min / 15 min / 1 h, plus the window's stats. */
    @Get(':deviceId/series')
    async series(@Param('deviceId') deviceId: string, @Query('period') period: string) {
        if (!DEVICE_ID.test(deviceId) || !isPeriod(period)) throw new BadRequestException('Invalid request');
        const to = new Date();
        const from = new Date(to.getTime() - PERIODS[period]);
        const bucket = bucketMs(period);
        const [points, stats] = await Promise.all([
            this.db.pool.query(
                `SELECT to_timestamp(floor(extract(epoch FROM ts)::double precision * 1000 / $4::double precision)
                             * $4::double precision / 1000) AS t,
                avg(spo2) AS spo2, min(spo2) AS spo2_min, max(spo2) AS spo2_max,
                avg(temperature) AS temp, min(temperature) AS temp_min, max(temperature) AS temp_max
           FROM measurements WHERE device_id = $1 AND ts >= $2 AND ts <= $3
          GROUP BY 1 ORDER BY 1`,
                [deviceId, from, to, bucket],
            ),
            this.db.pool.query(
                `SELECT count(*) AS count,
                min(spo2) AS spo2_min, max(spo2) AS spo2_max, avg(spo2) AS spo2_avg,
                min(temperature) AS temp_min, max(temperature) AS temp_max, avg(temperature) AS temp_avg
           FROM measurements WHERE device_id = $1 AND ts >= $2 AND ts <= $3`,
                [deviceId, from, to],
            ),
        ]);
        const n = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
        const s = stats.rows[0];
        return {
            from: from.toISOString(),
            to: to.toISOString(),
            bucketMs: bucket,
            points: points.rows.map((r) => ({
                t: (r.t as Date).toISOString(),
                spo2: n(r.spo2), spo2Min: n(r.spo2_min), spo2Max: n(r.spo2_max),
                temperature: n(r.temp), temperatureMin: n(r.temp_min), temperatureMax: n(r.temp_max),
            })),
            stats: {
                count: Number(s.count),
                spo2: { min: n(s.spo2_min), max: n(s.spo2_max), avg: n(s.spo2_avg) },
                temperature: { min: n(s.temp_min), max: n(s.temp_max), avg: n(s.temp_avg) },
            },
        };
    }

    /** Commands sent to this monitor (or to all of them) in the period, newest first. */
    @Get(':deviceId/events')
    async events(@Param('deviceId') deviceId: string, @Query('period') period: string) {
        if (!DEVICE_ID.test(deviceId) || !isPeriod(period)) throw new BadRequestException('Invalid request');
        const { rows } = await this.db.pool.query(
            `SELECT ts, kind, detail FROM device_events
        WHERE (device_id = $1 OR device_id = 'all') AND ts >= $2
        ORDER BY ts DESC LIMIT 200`,
            [deviceId, new Date(Date.now() - PERIODS[period])],
        );
        return rows.map((r) => ({ ts: (r.ts as Date).toISOString(), kind: r.kind as string, detail: r.detail as unknown }));
    }

    /** :deviceId is a monitor id or "all". The command is validated before it reaches the broker. */
    @Post(':deviceId/commands')
    @HttpCode(202)
    async command(@Param('deviceId') deviceId: string, @Body() body: unknown) {
        if (deviceId !== 'all' && !DEVICE_ID.test(deviceId)) throw new BadRequestException('Invalid device');
        const command = parseCommand(body);
        await this.mqtt.publish(deviceId === 'all' ? topics.broadcastCommands : topics.commands(deviceId), command);
        const confirmed = await this.sim.waitUntil(deviceId, (m) => isApplied(command, m));
        const status = confirmed ? 'confirmed' : 'pending';
        // The journal is best effort: a failed log never turns an applied command into an error.
        await this.db.pool
            .query(`INSERT INTO device_events (device_id, kind, detail) VALUES ($1, 'command', $2)`, [
                deviceId,
                JSON.stringify({ command, status }),
            ])
            .catch((err: Error) => this.logger.warn(`Cannot log command: ${err.message}`));
        return { status, deviceId, command };
    }
}
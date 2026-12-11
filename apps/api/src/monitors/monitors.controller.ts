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

    /** :deviceId is a monitor id or "all". The command is validated before it reaches the broker. */
    @Post(':deviceId/commands')
    @HttpCode(202)
    async command(@Param('deviceId') deviceId: string, @Body() body: unknown) {
        if (deviceId !== 'all' && !DEVICE_ID.test(deviceId)) throw new BadRequestException('Invalid device');
        const command = parseCommand(body);
        await this.mqtt.publish(deviceId === 'all' ? topics.broadcastCommands : topics.commands(deviceId), command);
        const confirmed = await this.sim.waitUntil(deviceId, (m) => isApplied(command, m));
        return { status: confirmed ? 'confirmed' : 'pending', deviceId, command };
    }
}
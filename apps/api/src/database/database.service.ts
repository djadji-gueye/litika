import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(DatabaseService.name);
    readonly pool = new pg.Pool({
        connectionString:
            process.env.DATABASE_URL ?? 'postgresql://starter:starter@localhost:5432/starter',
        max: 10,
    });

    constructor() {
        // An idle client error must never crash the process.
        this.pool.on('error', (err) => this.logger.error(`Idle client error: ${err.message}`));
    }

    /** Applies the idempotent schema (IF NOT EXISTS), retrying until the database is reachable. */
    async onModuleInit(): Promise<void> {
        const sql = await readFile(new URL('../../db/001_init.sql', import.meta.url), 'utf8');
        for (; ;) {
            try {
                await this.pool.query(sql);
                return;
            } catch (err) {
                this.logger.warn(`Database not ready, retrying: ${(err as Error).message}`);
                await new Promise((r) => setTimeout(r, 2000));
            }
        }
    }

    async onModuleDestroy(): Promise<void> {
        await this.pool.end();
    }
}
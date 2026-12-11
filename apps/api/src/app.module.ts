import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HealthModule } from './health/health.module.js';
import { IngestionModule } from './ingestion/ingestion.module.js';
import { RestModule } from './rest.module.js';

/**
 * No database library is wired in on purpose: choose the ORM or driver you
 * prefer (Prisma, TypeORM, Drizzle, MikroORM, pg…). Connection settings are
 * provided as environment variables (see .env.example).
 */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'] }),
    HealthModule,
    RestModule,
    IngestionModule
  ],
})
export class AppModule { }

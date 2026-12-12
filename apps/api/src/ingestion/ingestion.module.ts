import { GapScanService } from './gap-scan.js';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { IngestionService } from './ingestion.service.js';
import { MqttConsumer } from './mqtt-consumer.service.js';
import { ReconcileService } from './reconcile.service.js';

@Module({
    imports: [DatabaseModule],
    providers: [IngestionService, MqttConsumer, ReconcileService, GapScanService],
    exports: [IngestionService, MqttConsumer],
})
export class IngestionModule { }
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { IngestionService } from './ingestion.service.js';
import { MqttConsumer } from './mqtt-consumer.service.js';

@Module({
    imports: [DatabaseModule],
    providers: [IngestionService, MqttConsumer],
    exports: [IngestionService, MqttConsumer],
})
export class IngestionModule { }
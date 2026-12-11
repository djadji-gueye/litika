import { Module } from '@nestjs/common';
import { AlarmsService } from './alarms/alarms.service.js';
import { DatabaseModule } from './database/database.module.js';
import { IngestionModule } from './ingestion/ingestion.module.js';
import { LatestService } from './monitors/latest.service.js';
import { MonitorsController } from './monitors/monitors.controller.js';
import { StreamController } from './stream/stream.controller.js';
import { AlarmsController } from './alarms/alarms.controller.js';
import { SimulatorService } from './monitors/simulator.service.js';

@Module({
    imports: [DatabaseModule, IngestionModule],
    controllers: [MonitorsController, AlarmsController, StreamController],
    providers: [AlarmsService, LatestService, SimulatorService],
})
export class RestModule { }
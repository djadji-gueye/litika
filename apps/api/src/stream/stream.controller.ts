import { Controller, MessageEvent, Sse } from '@nestjs/common';
import { interval, map, merge, Observable } from 'rxjs';
import { AlarmsService } from '../alarms/alarms.service.js';
import { IngestionService } from '../ingestion/ingestion.service.js';
import { MqttConsumer } from '../ingestion/mqtt-consumer.service.js';

@Controller('stream')
export class StreamController {
    constructor(
        private readonly ingestion: IngestionService,
        private readonly alarms: AlarmsService,
        private readonly mqtt: MqttConsumer,
    ) { }

    /** Everything here is emitted after the database commit. "ping" keeps proxies from closing idle streams. */
    @Sse()
    stream(): Observable<MessageEvent> {
        return merge(
            this.ingestion.vitals$.pipe(map((data): MessageEvent => ({ type: 'vitals', data }))),
            this.ingestion.alerts$.pipe(map((data): MessageEvent => ({ type: 'alert', data }))),
            this.alarms.acks$.pipe(map((data): MessageEvent => ({ type: 'ack', data }))),
            this.mqtt.connected$.pipe(map((mqtt): MessageEvent => ({ type: 'link', data: { mqtt } }))),
            interval(15_000).pipe(map((): MessageEvent => ({ type: 'ping', data: {} }))),
        );
    }
}
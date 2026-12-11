import { Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { topics, type AlertMessage, type VitalsMessage } from '@starter/contracts';
import mqtt, { type IPublishPacket, type MqttClient } from 'mqtt';
import { BehaviorSubject } from 'rxjs';
import { IngestionService } from './ingestion.service.js';

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const isVitals = (x: unknown): x is VitalsMessage =>
    isObject(x) && typeof x.deviceId === 'string' && typeof x.patientId === 'string' &&
    typeof x.sequence === 'number' && typeof x.timestamp === 'string';
const isAlert = (x: unknown): x is AlertMessage =>
    isObject(x) && typeof x.alertId === 'string' && typeof x.deviceId === 'string' &&
    typeof x.timestamp === 'string' && (x.state === 'raised' || x.state === 'cleared');

@Injectable()
export class MqttConsumer implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(MqttConsumer.name);
    private client?: MqttClient;
    private stopping = false;
    /** Broker link state, exposed for the realtime "connected" indicator. */
    readonly connected$ = new BehaviorSubject(false);

    constructor(private readonly ingestion: IngestionService) { }

    onModuleInit(): void {
        const client = mqtt.connect(process.env.MQTT_URL ?? 'mqtt://localhost:1883', {
            clientId: process.env.MQTT_CLIENT_ID ?? 'vitals-api', // fixed id: the broker keeps our session
            clean: false, // persistent session: queued QoS 1 messages survive an API restart
            reconnectPeriod: 1000,
        });

        // Manual ACK: mqtt.js sends the PUBACK only when we call callback().
        // It calls handleMessage one message at a time (natural backpressure).
        client.handleMessage = (packet, callback) => {
            void this.handle(packet as IPublishPacket).finally(() => callback());
        };

        client.on('connect', () => {
            this.connected$.next(true);
            client.subscribe([topics.allVitals, topics.allAlerts], { qos: 1 }, (err) => {
                if (err) this.logger.error(`Subscribe failed: ${err.message}`);
                else this.logger.log('Subscribed to vitals and alerts (QoS 1, persistent session)');
            });
        });
        client.on('close', () => this.connected$.next(false));
        client.on('error', (err) => this.logger.error(`MQTT error: ${err.message}`));
        this.client = client;
    }

    publish(topic: string, payload: unknown): Promise<void> {
        return new Promise((resolve, reject) => {
            if (!this.client?.connected) return reject(new ServiceUnavailableException());
            this.client.publish(topic, JSON.stringify(payload), { qos: 1 }, (err) =>
                err ? reject(err) : resolve(),
            );
        });
    }

    private async handle(packet: IPublishPacket): Promise<void> {
        let data: unknown;
        try {
            data = JSON.parse(packet.payload.toString());
        } catch {
            this.logger.warn(`Invalid JSON on ${packet.topic}: acknowledged and dropped`);
            return;
        }

        const isVitalsTopic = packet.topic.endsWith('/vitals');
        const isAlertsTopic = packet.topic.endsWith('/alerts');
        if ((isVitalsTopic && !isVitals(data)) || (isAlertsTopic && !isAlert(data)) || (!isVitalsTopic && !isAlertsTopic)) {
            this.logger.warn(`Unexpected payload on ${packet.topic}: acknowledged and dropped`);
            return;
        }

        // Never ACK before the commit. On failure: retry with backoff. If we shut down
        // meanwhile, we simply do not ACK and the broker redelivers on reconnect.
        for (let attempt = 0; !this.stopping; attempt++) {
            try {
                if (isVitalsTopic) await this.ingestion.saveVitals(data as VitalsMessage);
                else await this.ingestion.saveAlert(data as AlertMessage);
                return;
            } catch (err) {
                const delay = Math.min(500 * 2 ** attempt, 15_000);
                this.logger.error(`Storing ${packet.topic} failed (attempt ${attempt + 1}): ${(err as Error).message}`);
                await new Promise((r) => setTimeout(r, delay));
            }
        }
    }

    async onModuleDestroy(): Promise<void> {
        this.stopping = true;
        await this.client?.endAsync();
    }
}
import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import type { VitalsMessage } from '@starter/contracts';
import { firstValueFrom } from 'rxjs';

export interface AlarmDto {
    alertId: string; deviceId: string; patientId: string; type: 'threshold' | 'technical';
    severity: 'critical' | 'warning'; parameter: string; operator: string | null; threshold: number | null;
    message: string; raisedAt: string | null; raisedValue: number | null; clearedAt: string | null;
    clearedValue: number | null; active: boolean; acknowledgedBy: string | null;
    acknowledgedAt: string | null; acknowledgeReason: string | null;
}

interface MonitorSnapshot { latest: VitalsMessage; activeAlarms: AlarmDto[] }
export type Connection = 'connecting' | 'live' | 'lost';

@Injectable({ providedIn: 'root' })
export class MonitorsStore {
    private readonly http = inject(HttpClient);
    private source?: EventSource;

    readonly latest = signal<Readonly<Record<string, VitalsMessage>>>({});
    /** Browser clock at the last live message of each monitor: freshness never depends on the simulator's clock. */
    readonly seenAt = signal<Readonly<Record<string, number>>>({});
    readonly alarms = signal<readonly AlarmDto[]>([]); // active alarms, acknowledged or not
    readonly connection = signal<Connection>('connecting'); // browser <-> API
    readonly brokerUp = signal(true); // API <-> MQTT broker
    readonly loaded = signal(false);
    /** Last patient opened on the detail screen: the "Détail patient" tab goes back to it. */
    readonly selectedDevice = signal<string | null>(null);
    readonly failed = signal(false);

    readonly monitors = computed(() =>
        Object.values(this.latest()).sort((a, b) => a.deviceId.localeCompare(b.deviceId)),
    );
    /** Only active AND unacknowledged alarms make noise. */
    readonly audibleAlarms = computed(() => this.alarms().filter((a) => a.active && !a.acknowledgedAt));

    constructor() {
        inject(DestroyRef).onDestroy(() => this.source?.close());
        this.openStream();
    }

    async refreshAlarms(): Promise<void> {
        this.alarms.set(await firstValueFrom(this.http.get<AlarmDto[]>('/api/alarms?status=active&limit=500')));
    }

    private async loadSnapshot(): Promise<void> {
        try {
            const list = await firstValueFrom(this.http.get<MonitorSnapshot[]>('/api/monitors'));
            this.latest.update((cur) => {
                const next = { ...cur };
                for (const { latest } of list) {
                    const old = next[latest.deviceId];
                    if (!old || latest.timestamp > old.timestamp) next[latest.deviceId] = latest;
                }
                return next;
            });
            await this.refreshAlarms();
            this.failed.set(false);
        } catch {
            this.failed.set(true);
        } finally {
            this.loaded.set(true);
        }
    }

    private openStream(): void {
        if (typeof EventSource === 'undefined') return;
        const es = new EventSource('/api/stream');
        this.source = es;
        const json = <T>(e: Event) => JSON.parse((e as MessageEvent<string>).data) as T;

        // (Re)connection: resync from the database, so a gap in the live feed never hides an alarm.
        es.onopen = () => {
            this.connection.set('live');
            void this.loadSnapshot();
        };
        es.onerror = () => {
            this.connection.set('lost'); // EventSource retries by itself
            this.loaded.set(true);
        };
        es.addEventListener('vitals', (e) => {
            const m = json<VitalsMessage>(e);
            this.latest.update((cur) => ({ ...cur, [m.deviceId]: m }));
            this.seenAt.update((cur) => ({ ...cur, [m.deviceId]: Date.now() }));
        });
        const onAlarmChange = () => void this.refreshAlarms().catch(() => this.failed.set(true));
        es.addEventListener('alert', onAlarmChange);
        es.addEventListener('ack', onAlarmChange);
        es.addEventListener('link', (e) => this.brokerUp.set(json<{ mqtt: boolean }>(e).mqtt));
    }
}
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface SimState {
    deviceId: string;
    patientId: string;
    running: boolean;
    scenario: string;
    enabled: { spo2: boolean; temperature: boolean };
    thresholds: { parameter: 'spo2' | 'temperature'; operator: 'lt' | 'gt'; value: number }[];
    activeAlarms: string[];
    sequence: number;
}

export type CommandBody = Record<string, unknown> & { command: string };
export interface CommandResult { status: 'confirmed' | 'pending' }
export interface AckBody { acknowledgedBy: string; reason: string; comment?: string }

@Injectable({ providedIn: 'root' })
export class CommandsService {
    private readonly http = inject(HttpClient);

    state(): Promise<SimState[]> {
        return firstValueFrom(this.http.get<SimState[]>('/api/monitors/state'));
    }

    send(deviceId: string, body: CommandBody): Promise<CommandResult> {
        return firstValueFrom(this.http.post<CommandResult>(`/api/monitors/${deviceId}/commands`, body));
    }

    acknowledge(alertId: string, body: AckBody): Promise<unknown> {
        return firstValueFrom(this.http.post(`/api/alarms/${alertId}/acknowledge`, body));
    }
}
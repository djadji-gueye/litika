import { Injectable, Logger } from '@nestjs/common';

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

@Injectable()
export class SimulatorService {
    private readonly logger = new Logger(SimulatorService.name);
    private readonly url = process.env.SIMULATOR_HTTP_URL ?? process.env.SIMULATOR_URL ?? 'http://localhost:8080';

    async state(): Promise<SimState[]> {
        const res = await fetch(`${this.url}/monitors`, { signal: AbortSignal.timeout(3000) });
        if (!res.ok) throw new Error(`Simulator HTTP ${res.status}`);
        return (await res.json()) as SimState[];
    }

    /** Polls until the command shows up in the monitors' state, or the timeout elapses. */
    async waitUntil(deviceId: string, applied: (m: SimState) => boolean, timeoutMs = 3000): Promise<boolean> {
        const deadline = Date.now() + timeoutMs;
        do {
            try {
                const all = await this.state();
                const targets = deviceId === 'all' ? all : all.filter((m) => m.deviceId === deviceId);
                if (targets.length > 0 && targets.every(applied)) return true;
            } catch (err) {
                this.logger.warn(`Cannot read simulator state: ${(err as Error).message}`);
            }
            await new Promise((r) => setTimeout(r, 250));
        } while (Date.now() < deadline);
        return false;
    }
}
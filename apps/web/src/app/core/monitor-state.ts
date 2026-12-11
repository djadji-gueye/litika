import type { VitalsMessage } from '@starter/contracts';
import type { AlarmDto } from './monitors.store';

export type MonitorState = 'alarm' | 'technical' | 'stable' | 'stopped' | 'offline';
export const STALE_AFTER_MS = 3000; // monitors send 5 messages per second

export interface MonitorView {
    deviceId: string;
    patientId: string;
    state: MonitorState;
    spo2: number | null;
    temperature: number | null;
    alarms: AlarmDto[];
    alarmParameters: string[];
    stale: boolean;
    lastDataAgeMs: number;
    sequence: number;
}

/**
 * Priority: an active alarm always wins (never hide it), then server link lost,
 * then "sending stopped", else stable. `seenAt` is the browser time of the last live message.
 */
export function buildView(
    latest: VitalsMessage,
    alarms: readonly AlarmDto[],
    seenAt: number | undefined,
    now: number,
    serverLive: boolean,
): MonitorView {
    const mine = alarms.filter((a) => a.deviceId === latest.deviceId && a.active);
    const stale = seenAt === undefined || now - seenAt > STALE_AFTER_MS;
    let state: MonitorState;
    if (mine.some((a) => a.severity === 'critical')) state = 'alarm';
    else if (mine.some((a) => a.type === 'technical')) state = 'technical';
    else if (!serverLive) state = 'offline';
    else if (stale) state = 'stopped';
    else state = 'stable';
    return {
        deviceId: latest.deviceId,
        patientId: latest.patientId,
        state,
        spo2: latest.spo2?.value ?? null,
        temperature: latest.temperature?.value ?? null,
        alarms: mine,
        alarmParameters: mine.map((a) => a.parameter),
        stale,
        lastDataAgeMs: Math.max(0, now - (seenAt ?? Date.parse(latest.timestamp))),
        sequence: latest.sequence,
    };
}

const RANK: Record<MonitorState, number> = { alarm: 0, technical: 1, stopped: 2, offline: 2, stable: 3 };

/** Patients in alarm first. */
export const sortViews = (views: readonly MonitorView[]): MonitorView[] =>
    [...views].sort((a, b) => RANK[a.state] - RANK[b.state] || a.deviceId.localeCompare(b.deviceId));

const PARAM: Record<string, string> = { spo2: 'SpO2', temperature: 'Température' };
const UNIT: Record<string, string> = { spo2: '%', temperature: '°C' };
export const paramLabel = (p: string): string => PARAM[p] ?? p;

/** An unavailable value is always shown as "--". */
export function formatValue(v: number | null | undefined, digits: number): string {
    return v === null || v === undefined ? '--' : v.toFixed(digits).replace('.', ',');
}

export function alarmLabel(
    a: Pick<AlarmDto, 'type' | 'parameter' | 'operator' | 'threshold' | 'raisedValue'>,
): string {
    if (a.type === 'technical') return `Capteur ${paramLabel(a.parameter)} débranché`;
    const unit = UNIT[a.parameter] ?? '';
    const digits = a.parameter === 'spo2' ? 0 : 1;
    const op = a.operator === 'gt' ? '>' : '<';
    return `${paramLabel(a.parameter)} ${formatValue(a.raisedValue, digits)} ${unit} ${op} ${formatValue(a.threshold, digits)} ${unit}`;
}

export function ageLabel(ms: number): string {
    const s = Math.floor(ms / 1000);
    if (s < 1) return "à l'instant";
    if (s < 60) return `il y a ${s} s`;
    if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
    return `il y a ${Math.floor(s / 3600)} h`;
}

/** m:ss */
export function clock(ms: number): string {
    const total = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
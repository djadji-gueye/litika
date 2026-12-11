import { paramLabel } from './monitor-state';
import type { AlarmDto } from './monitors.store';

export type AlarmFilter = 'all' | 'active' | 'critical' | 'technical';

export function filterAlarms(list: readonly AlarmDto[], filter: AlarmFilter, deviceId: string | null): AlarmDto[] {
    return list.filter(
        (a) =>
            (deviceId === null || a.deviceId === deviceId) &&
            (filter === 'all' ||
                (filter === 'active' && a.active) ||
                (filter === 'critical' && a.severity === 'critical') ||
                (filter === 'technical' && a.type === 'technical')),
    );
}

export function durationMs(a: Pick<AlarmDto, 'raisedAt' | 'clearedAt'>, now: number): number | null {
    if (!a.raisedAt) return null;
    return Math.max(0, (a.clearedAt ? Date.parse(a.clearedAt) : now) - Date.parse(a.raisedAt));
}

export function durationLabel(ms: number | null): string {
    if (ms === null) return '--';
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const mm = String(m).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

const csvCell = (v: string | number | null): string => {
    const s = v === null ? '' : String(v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Semicolon-separated, which is what French spreadsheet software expects. */
export function toCsv(list: readonly AlarmDto[], now: number): string {
    const head = ['Etat', 'Gravite', 'Debut', 'Fin', 'Moniteur', 'Patient', 'Parametre', 'Valeur', 'Seuil', 'Duree (s)', 'Acquittee par', 'Motif'];
    const rows: (string | number | null)[][] = list.map((a) => {
        const d = durationMs(a, now);
        return [
            a.active ? 'Active' : 'Terminee', a.severity === 'critical' ? 'Critique' : 'Technique',
            a.raisedAt, a.clearedAt, a.deviceId, a.patientId, paramLabel(a.parameter), a.raisedValue, a.threshold,
            d === null ? null : Math.round(d / 1000), a.acknowledgedBy, a.acknowledgeReason,
        ];
    });
    return [head, ...rows].map((r) => r.map(csvCell).join(';')).join('\n');
}
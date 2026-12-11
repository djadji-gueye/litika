import { durationLabel, durationMs, filterAlarms, toCsv } from './alarm-table';
import type { AlarmDto } from './monitors.store';

const alarm = (over: Partial<AlarmDto> = {}): AlarmDto => ({
    alertId: 'a', deviceId: 'MON-001', patientId: 'PAT-1', type: 'threshold', severity: 'critical',
    parameter: 'spo2', operator: 'lt', threshold: 90, message: '', raisedAt: '2026-12-11T10:00:00.000Z',
    raisedValue: 86, clearedAt: null, clearedValue: null, active: true, acknowledgedBy: null,
    acknowledgedAt: null, acknowledgeReason: null, ...over,
});

describe('alarm table', () => {
    const list = [
        alarm({ alertId: 'c' }),
        alarm({ alertId: 't', type: 'technical', severity: 'warning', deviceId: 'MON-004' }),
        alarm({ alertId: 'old', active: false, clearedAt: '2026-12-11T10:05:00.000Z' }),
    ];

    it('filters by tab and by monitor', () => {
        expect(filterAlarms(list, 'all', null)).toHaveLength(3);
        expect(filterAlarms(list, 'active', null).map((a) => a.alertId)).toEqual(['c', 't']);
        expect(filterAlarms(list, 'critical', null)).toHaveLength(2);
        expect(filterAlarms(list, 'technical', null).map((a) => a.alertId)).toEqual(['t']);
        expect(filterAlarms(list, 'all', 'MON-004')).toHaveLength(1);
    });

    it('computes the duration of an ended or ongoing alarm', () => {
        expect(durationMs(list[2]!, 0)).toBe(300_000);
        expect(durationMs(list[0]!, Date.parse('2026-12-11T10:00:42.000Z'))).toBe(42_000);
        expect(durationMs(alarm({ raisedAt: null }), 0)).toBeNull();
    });

    it('labels durations', () => {
        expect(durationLabel(null)).toBe('--');
        expect(durationLabel(102_000)).toBe('1:42');
        expect(durationLabel(3_725_000)).toBe('1:02:05');
    });

    it('exports a CSV with escaped cells', () => {
        const csv = toCsv([alarm({ acknowledgedBy: 'H. "Issa"', acknowledgeReason: 'a;b' })], 0);
        const [head, row] = csv.split('\n');
        expect(head).toContain('Etat;Gravite');
        expect(row).toContain('"H. ""Issa"""');
        expect(row).toContain('"a;b"');
    });
});
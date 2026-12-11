import type { VitalsMessage } from '@starter/contracts';
import { alarmLabel, ageLabel, buildView, clock, formatValue, sortViews } from './monitor-state';
import type { AlarmDto } from './monitors.store';

const NOW = 1_000_000;
const vitals = (deviceId: string): VitalsMessage => ({
    deviceId, patientId: 'PAT-1', sequence: 10, timestamp: '2026-12-11T10:00:00.000Z', scenario: 'normal',
    spo2: { value: 97, unit: '%' }, temperature: { value: 36.8, unit: '°C' },
});
const alarm = (over: Partial<AlarmDto> = {}): AlarmDto => ({
    alertId: 'a', deviceId: 'MON-001', patientId: 'PAT-1', type: 'threshold', severity: 'critical',
    parameter: 'spo2', operator: 'lt', threshold: 90, message: '', raisedAt: null, raisedValue: 86,
    clearedAt: null, clearedValue: null, active: true, acknowledgedBy: null, acknowledgedAt: null,
    acknowledgeReason: null, ...over,
});

describe('monitor state', () => {
    it('is stable with fresh data', () => {
        expect(buildView(vitals('MON-001'), [], NOW - 200, NOW, true).state).toBe('stable');
    });

    it('is stopped when no live message arrived recently, or ever', () => {
        expect(buildView(vitals('MON-001'), [], NOW - 5000, NOW, true).state).toBe('stopped');
        expect(buildView(vitals('MON-001'), [], undefined, NOW, true).state).toBe('stopped');
    });

    it('flags data as not up to date when the server link is lost', () => {
        expect(buildView(vitals('MON-001'), [], NOW - 200, NOW, false).state).toBe('offline');
    });

    it('shows an active alarm even when data is stale or the server link is lost', () => {
        expect(buildView(vitals('MON-001'), [alarm()], undefined, NOW, false).state).toBe('alarm');
    });

    it('distinguishes technical from critical alarms and ignores other devices', () => {
        const tech = alarm({ type: 'technical', severity: 'warning', parameter: 'spo2' });
        expect(buildView(vitals('MON-001'), [tech], NOW, NOW, true).state).toBe('technical');
        expect(buildView(vitals('MON-002'), [alarm()], NOW, NOW, true).state).toBe('stable');
    });

    it('sorts patients in alarm first', () => {
        const views = [
            buildView(vitals('MON-001'), [], NOW, NOW, true),
            buildView(vitals('MON-002'), [alarm({ deviceId: 'MON-002' })], NOW, NOW, true),
            buildView(vitals('MON-003'), [alarm({ deviceId: 'MON-003', type: 'technical', severity: 'warning' })], NOW, NOW, true),
        ];
        expect(sortViews(views).map((v) => v.deviceId)).toEqual(['MON-002', 'MON-003', 'MON-001']);
    });

    it('formats values in French, and unavailable values as "--"', () => {
        expect(formatValue(null, 0)).toBe('--');
        expect(formatValue(36.94, 1)).toBe('36,9');
    });

    it('writes alarm labels in French', () => {
        expect(alarmLabel(alarm())).toBe('SpO2 86 % < 90 %');
        expect(alarmLabel(alarm({ type: 'technical', operator: null, threshold: null }))).toBe('Capteur SpO2 débranché');
        expect(alarmLabel(alarm({ parameter: 'temperature', operator: 'gt', threshold: 38.5, raisedValue: 39.6 })))
            .toBe('Température 39,6 °C > 38,5 °C');
    });

    it('formats ages and clocks', () => {
        expect(ageLabel(1500)).toBe('il y a 1 s');
        expect(ageLabel(125_000)).toBe('il y a 2 min');
        expect(clock(102_000)).toBe('1:42');
    });
});
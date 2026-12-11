import { describe, expect, it } from 'vitest';
import { diffAlarms, simKey, type DbActiveAlarm, type SimMonitor } from './reconcile.js';

const raisedAt = new Date('2026-12-11T10:00:00Z');
const grace = new Date('2026-12-11T10:30:00Z');

const sim = (activeAlarms: string[]): SimMonitor[] => [
    { deviceId: 'MON-002', patientId: 'PAT-0002', thresholds: [{ parameter: 'spo2', operator: 'lt', value: 90 }], activeAlarms },
];
const db = (over: Partial<DbActiveAlarm> = {}): DbActiveAlarm => ({
    alertId: 'a1', deviceId: 'MON-002', patientId: 'PAT-0002', parameter: 'spo2', operator: 'lt',
    type: 'threshold', severity: 'critical', threshold: 90, message: 'SpO2 89 % < 90 %', raisedAt, ...over,
});

describe('diffAlarms', () => {
    it('creates an alarm the simulator reports but we never saw, with its threshold', () => {
        const { toCreate, toClose } = diffAlarms(sim(['spo2:lt']), [], grace);
        expect(toCreate).toEqual([
            { key: 'spo2:lt', deviceId: 'MON-002', patientId: 'PAT-0002', parameter: 'spo2', operator: 'lt', type: 'threshold', threshold: 90 },
        ]);
        expect(toClose).toEqual([]);
    });

    it('leaves a matching alarm alone', () => {
        expect(diffAlarms(sim(['spo2:lt']), [db()], grace)).toEqual({ toCreate: [], toClose: [] });
    });

    it('closes an active alarm the simulator no longer reports (lost "cleared")', () => {
        expect(diffAlarms(sim([]), [db()], grace).toClose).toHaveLength(1);
    });

    it('never closes an alarm raised after the grace limit', () => {
        const fresh = db({ raisedAt: new Date('2026-12-11T10:40:00Z') });
        expect(diffAlarms(sim([]), [fresh], grace).toClose).toEqual([]);
    });

    it('treats any non lt/gt name as a technical alarm on that parameter', () => {
        expect(simKey('spo2:lt')).toBe('spo2:lt');
        expect(simKey('spo2:disconnected')).toBe('spo2:technical');
    });
});
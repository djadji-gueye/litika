import { describe, expect, it } from 'vitest';
import { isApplied } from './command-applied.js';
import type { SimState } from './simulator.service.js';

const state = (over: Partial<SimState> = {}): SimState => ({
    deviceId: 'MON-001', patientId: 'PAT-0001', running: true, scenario: 'normal',
    enabled: { spo2: true, temperature: true },
    thresholds: [{ parameter: 'temperature', operator: 'lt', value: 35 }],
    activeAlarms: [], sequence: 1, ...over,
});

describe('isApplied', () => {
    it('start / stop follow the running flag', () => {
        expect(isApplied({ command: 'stop' }, state({ running: false }))).toBe(true);
        expect(isApplied({ command: 'stop' }, state())).toBe(false);
        expect(isApplied({ command: 'start' }, state())).toBe(true);
    });

    it('set-threshold needs the exact value, remove-threshold needs it gone', () => {
        const set = { command: 'set-threshold', parameter: 'temperature', operator: 'lt', value: 30 } as const;
        expect(isApplied(set, state())).toBe(false);
        expect(isApplied(set, state({ thresholds: [{ parameter: 'temperature', operator: 'lt', value: 30 }] }))).toBe(true);
        const remove = { command: 'remove-threshold', parameter: 'temperature', operator: 'lt' } as const;
        expect(isApplied(remove, state())).toBe(false);
        expect(isApplied(remove, state({ thresholds: [] }))).toBe(true);
    });

    it('set-parameters only checks the parameters it mentions', () => {
        expect(isApplied({ command: 'set-parameters', spo2: true }, state())).toBe(true);
        expect(isApplied({ command: 'set-parameters', temperature: false }, state())).toBe(false);
    });

    it('set-scenario compares the scenario', () => {
        expect(isApplied({ command: 'set-scenario', scenario: 'fever' }, state({ scenario: 'fever' }))).toBe(true);
        expect(isApplied({ command: 'set-scenario', scenario: 'fever' }, state())).toBe(false);
    });
});
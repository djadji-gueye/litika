import { describe, expect, it } from 'vitest';
import { parseCommand } from './command.js';

describe('parseCommand', () => {
    it('accepts a valid threshold', () => {
        expect(parseCommand({ command: 'set-threshold', parameter: 'temperature', operator: 'lt', value: 30 }))
            .toEqual({ command: 'set-threshold', parameter: 'temperature', operator: 'lt', value: 30 });
    });
    it('rejects an unknown command', () => {
        expect(() => parseCommand({ command: 'reboot' })).toThrow();
    });
    it('rejects a bad operator, a NaN or an out-of-range value', () => {
        expect(() => parseCommand({ command: 'set-threshold', parameter: 'spo2', operator: 'eq', value: 90 })).toThrow();
        expect(() => parseCommand({ command: 'set-threshold', parameter: 'spo2', operator: 'lt', value: Number.NaN })).toThrow();
        expect(() => parseCommand({ command: 'set-threshold', parameter: 'spo2', operator: 'lt', value: 150 })).toThrow();
    });
    it('requires at least one parameter in set-parameters', () => {
        expect(() => parseCommand({ command: 'set-parameters' })).toThrow();
        expect(parseCommand({ command: 'set-parameters', spo2: true })).toEqual({ command: 'set-parameters', spo2: true });
    });
});
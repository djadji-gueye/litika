import type { Command } from '@starter/contracts';
import type { SimState } from './simulator.service.js';

/** True once the monitor's reported state reflects the command. */
export function isApplied(cmd: Command, m: SimState): boolean {
    switch (cmd.command) {
        case 'start':
            return m.running;
        case 'stop':
            return !m.running;
        case 'set-parameters':
            return (
                (cmd.spo2 === undefined || m.enabled.spo2 === cmd.spo2) &&
                (cmd.temperature === undefined || m.enabled.temperature === cmd.temperature)
            );
        case 'set-threshold':
            return m.thresholds.some(
                (t) => t.parameter === cmd.parameter && t.operator === cmd.operator && t.value === cmd.value,
            );
        case 'remove-threshold':
            return !m.thresholds.some((t) => t.parameter === cmd.parameter && t.operator === cmd.operator);
        case 'set-scenario':
            return m.scenario === cmd.scenario;
    }
}
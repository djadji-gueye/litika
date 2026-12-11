import { BadRequestException } from '@nestjs/common';
import { PARAMETERS, SCENARIOS, type Command, type Operator, type Parameter } from '@starter/contracts';

const bad = () => new BadRequestException('Invalid command');
const isParam = (x: unknown): x is Parameter => PARAMETERS.includes(x as Parameter);
const isOperator = (x: unknown): x is Operator => x === 'lt' || x === 'gt';

/** Never forward an unchecked body to the monitors: the simulator would only log and ignore it. */
export function parseCommand(body: unknown): Command {
    if (typeof body !== 'object' || body === null) throw bad();
    const b = body as Record<string, unknown>;
    switch (b.command) {
        case 'start':
            return { command: 'start' };
        case 'stop':
            return { command: 'stop' };
        case 'set-parameters': {
            const { spo2, temperature } = b;
            const valid = (v: unknown) => v === undefined || typeof v === 'boolean';
            if (!valid(spo2) || !valid(temperature) || (spo2 === undefined && temperature === undefined)) throw bad();
            return {
                command: 'set-parameters',
                ...(spo2 !== undefined && { spo2: spo2 as boolean }),
                ...(temperature !== undefined && { temperature: temperature as boolean }),
            };
        }
        case 'set-threshold': {
            const { parameter, operator, value } = b;
            if (!isParam(parameter) || !isOperator(operator) || typeof value !== 'number' || !Number.isFinite(value)) throw bad();
            const [min, max] = parameter === 'spo2' ? [0, 100] : [0, 60];
            if (value < min || value > max) throw bad();
            return { command: 'set-threshold', parameter, operator, value };
        }
        case 'remove-threshold': {
            const { parameter, operator } = b;
            if (!isParam(parameter) || !isOperator(operator)) throw bad();
            return { command: 'remove-threshold', parameter, operator };
        }
        case 'set-scenario':
            if (!SCENARIOS.includes(b.scenario as never)) throw bad();
            return { command: 'set-scenario', scenario: b.scenario as (typeof SCENARIOS)[number] };
        default:
            throw bad();
    }
}
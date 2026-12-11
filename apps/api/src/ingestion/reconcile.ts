export interface SimMonitor {
    deviceId: string;
    patientId: string;
    thresholds: { parameter: string; operator: string; value: number }[];
    activeAlarms: string[];
}

export interface DbActiveAlarm {
    alertId: string;
    deviceId: string;
    patientId: string;
    parameter: string;
    operator: string | null;
    type: string;
    severity: string;
    threshold: number | null;
    message: string;
    raisedAt: Date | null;
}

export interface MissingAlarm {
    key: string;
    deviceId: string;
    patientId: string;
    parameter: string;
    operator: 'lt' | 'gt' | null;
    type: 'threshold' | 'technical';
    threshold: number | null;
}

export const dbKey = (a: Pick<DbActiveAlarm, 'parameter' | 'operator' | 'type'>): string =>
    a.type === 'technical' ? `${a.parameter}:technical` : `${a.parameter}:${a.operator}`;

/** The simulator lists active alarms as "parameter:operator" (e.g. "spo2:lt"); anything else is treated as technical. */
export const simKey = (raw: string): string => {
    const [parameter = '', suffix = ''] = raw.split(':');
    return suffix === 'lt' || suffix === 'gt' ? raw : `${parameter}:technical`;
};

/**
 * Compares the simulator's view of active alarms with ours.
 * - toCreate: active at the simulator, unknown to us (raised before we subscribed).
 * - toClose: active for us, no longer active at the simulator (its "cleared" was lost),
 *   only if raised before `graceBefore`, to never close an alarm that just started.
 */
export function diffAlarms(sim: readonly SimMonitor[], active: readonly DbActiveAlarm[], graceBefore: Date) {
    const toCreate: MissingAlarm[] = [];
    const toClose: DbActiveAlarm[] = [];

    for (const m of sim) {
        const simKeys = new Set(m.activeAlarms.map(simKey));
        const mine = active.filter((a) => a.deviceId === m.deviceId);
        const dbKeys = new Set(mine.map(dbKey));

        for (const key of simKeys) {
            if (dbKeys.has(key)) continue;
            const [parameter = '', suffix = ''] = key.split(':');
            const base = { key, deviceId: m.deviceId, patientId: m.patientId, parameter };
            if (suffix === 'technical') {
                toCreate.push({ ...base, operator: null, type: 'technical', threshold: null });
            } else {
                const threshold = m.thresholds.find((t) => t.parameter === parameter && t.operator === suffix)?.value ?? null;
                toCreate.push({ ...base, operator: suffix as 'lt' | 'gt', type: 'threshold', threshold });
            }
        }

        for (const a of mine) {
            if (!simKeys.has(dbKey(a)) && a.raisedAt !== null && a.raisedAt < graceBefore) toClose.push(a);
        }
    }
    return { toCreate, toClose };
}
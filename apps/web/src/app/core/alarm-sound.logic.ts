export type SoundKind = 'critical' | 'technical';

export interface SoundAlarm {
    alertId: string;
    type: 'threshold' | 'technical';
    severity: 'critical' | 'warning';
}

export interface SoundState {
    knownIds: readonly string[];
    mutedUntil: number | null;
}

export type SoundStatus =
    | { mode: 'locked' } // browser sound not enabled by the user yet
    | { mode: 'silent' } // no audible alarm
    | { mode: 'playing'; kind: SoundKind }
    | { mode: 'muted'; kind: SoundKind; remainingMs: number };

export const MUTE_DURATION_MS = 2 * 60_000;
export const initialSoundState: SoundState = { knownIds: [], mutedUntil: null };

/** One sound at a time: critical before technical. */
export function pickKind(alarms: readonly SoundAlarm[]): SoundKind | null {
    if (alarms.some((a) => a.severity === 'critical')) return 'critical';
    if (alarms.some((a) => a.type === 'technical')) return 'technical';
    return null;
}

/** A brand-new alarm cancels any mute, so it is heard immediately. */
export function nextSoundState(prev: SoundState, alarms: readonly SoundAlarm[]): SoundState {
    const ids = alarms.map((a) => a.alertId);
    const hasNew = ids.some((id) => !prev.knownIds.includes(id));
    return { knownIds: ids, mutedUntil: hasNew ? null : prev.mutedUntil };
}

export function mute(state: SoundState, now: number): SoundState {
    return { ...state, mutedUntil: now + MUTE_DURATION_MS };
}

export function soundStatus(
    alarms: readonly SoundAlarm[],
    state: SoundState,
    enabled: boolean,
    now: number,
): SoundStatus {
    if (!enabled) return { mode: 'locked' };
    const kind = pickKind(alarms);
    if (!kind) return { mode: 'silent' };
    if (state.mutedUntil !== null && now < state.mutedUntil) {
        return { mode: 'muted', kind, remainingMs: state.mutedUntil - now };
    }
    return { mode: 'playing', kind };
}
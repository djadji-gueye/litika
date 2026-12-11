import {
    MUTE_DURATION_MS, initialSoundState, mute, nextSoundState, pickKind, soundStatus, type SoundAlarm,
} from './alarm-sound.logic';

const critical = (id = 'c1'): SoundAlarm => ({ alertId: id, type: 'threshold', severity: 'critical' });
const technical = (id = 't1'): SoundAlarm => ({ alertId: id, type: 'technical', severity: 'warning' });
const T0 = 1_000_000;

describe('alarm sound logic', () => {
    it('plays the critical sound before the technical one', () => {
        expect(pickKind([technical(), critical()])).toBe('critical');
    });

    it('plays the technical sound when it is the only alarm', () => {
        expect(pickKind([technical()])).toBe('technical');
    });

    it('is silent without alarm, and locked until the user enables the sound', () => {
        expect(soundStatus([], initialSoundState, true, T0)).toEqual({ mode: 'silent' });
        expect(soundStatus([critical()], initialSoundState, false, T0)).toEqual({ mode: 'locked' });
        expect(soundStatus([], initialSoundState, false, T0)).toEqual({ mode: 'locked' });
    });

    it('mutes for 2 minutes then resumes if the alarm is still active', () => {
        const alarms = [critical()];
        const state = mute(nextSoundState(initialSoundState, alarms), T0);
        expect(soundStatus(alarms, state, true, T0 + 1000)).toEqual({
            mode: 'muted', kind: 'critical', remainingMs: MUTE_DURATION_MS - 1000,
        });
        expect(soundStatus(alarms, state, true, T0 + MUTE_DURATION_MS)).toEqual({ mode: 'playing', kind: 'critical' });
    });

    it('a new alarm cancels the mute immediately', () => {
        let state = mute(nextSoundState(initialSoundState, [critical('a')]), T0);
        const alarms = [critical('a'), technical('b')];
        state = nextSoundState(state, alarms);
        expect(soundStatus(alarms, state, true, T0 + 1000).mode).toBe('playing');
    });

    it('keeps the mute when an alarm ends and no new one starts', () => {
        let state = mute(nextSoundState(initialSoundState, [critical('a'), technical('b')]), T0);
        state = nextSoundState(state, [critical('a')]);
        expect(soundStatus([critical('a')], state, true, T0 + 1000).mode).toBe('muted');
    });

    it('stops when the alarm is cleared or acknowledged (nothing audible left)', () => {
        const state = nextSoundState(initialSoundState, []);
        expect(soundStatus([], state, true, T0)).toEqual({ mode: 'silent' });
    });
});
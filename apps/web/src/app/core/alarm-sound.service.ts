import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import {
    initialSoundState, mute, nextSoundState, soundStatus, type SoundKind, type SoundState,
} from './alarm-sound.logic';
import { MonitorsStore } from './monitors.store';

@Injectable({ providedIn: 'root' })
export class AlarmSoundService {
    private readonly store = inject(MonitorsStore);
    private readonly now = signal(Date.now());
    private readonly enabled = signal(false);
    private readonly state = signal<SoundState>(initialSoundState);
    private readonly audio: Record<SoundKind, HTMLAudioElement> = {
        critical: this.load('/sounds/alarm-critical.wav'),
        technical: this.load('/sounds/alarm-technical.wav'),
    };

    /** Always visible in the UI: locked / silent / playing / muted (with remaining time). */
    readonly status = computed(() => soundStatus(this.store.audibleAlarms(), this.state(), this.enabled(), this.now()));

    constructor() {
        const tick = setInterval(() => this.now.set(Date.now()), 1000);
        inject(DestroyRef).onDestroy(() => {
            clearInterval(tick);
            Object.values(this.audio).forEach((a) => a.pause());
        });

        // A new alarm cancels the mute.
        effect(() => {
            const alarms = this.store.audibleAlarms();
            untracked(() => this.state.update((s) => nextSoundState(s, alarms)));
        });

        // Apply the status to the two audio elements: at most one plays, in a loop.
        effect(() => {
            const s = this.status();
            const want: SoundKind | null = s.mode === 'playing' ? s.kind : null;
            for (const kind of ['critical', 'technical'] as const) {
                const el = this.audio[kind];
                if (kind === want) {
                    if (el.paused) el.play().catch(() => this.enabled.set(false)); // blocked by the browser: show the button again
                } else if (!el.paused) {
                    el.pause();
                    el.currentTime = 0;
                }
            }
        });
    }

    /** Must run inside a click: the browser only allows sound after a user gesture. */
    async enable(): Promise<void> {
        try {
            for (const el of Object.values(this.audio)) {
                el.muted = true;
                await el.play();
                el.pause();
                el.currentTime = 0;
                el.muted = false;
            }
            this.enabled.set(true);
        } catch {
            this.enabled.set(false);
        }
    }

    muteTwoMinutes(): void {
        this.state.update((s) => mute(s, Date.now()));
    }

    private load(src: string): HTMLAudioElement {
        const a = new Audio(src);
        a.loop = true;
        a.preload = 'auto';
        return a;
    }
}
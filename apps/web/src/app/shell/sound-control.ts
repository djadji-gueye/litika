import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AlarmSoundService } from '../core/alarm-sound.service';
import { clock } from '../core/monitor-state';

@Component({
    selector: 'app-sound-control',
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
    @let s = sound.status();
    <div class="sound" [attr.data-mode]="s.mode" role="status" aria-live="polite">
      @if (s.mode === 'locked') {
        <span>🔇 Son désactivé</span>
        <button type="button" class="btn btn--primary" (click)="sound.enable()">Activer le son</button>
      } @else if (s.mode === 'silent') {
        <span>🔔 Son actif · aucune alarme</span>
      } @else if (s.mode === 'playing') {
        <span>🔊 Alarme sonore en cours ({{ s.kind === 'critical' ? 'critique' : 'technique' }})</span>
        <button type="button" class="btn" (click)="sound.muteTwoMinutes()">Couper le son 2 min</button>
      } @else {
        <span>🔕 Son coupé · reprise dans {{ clock(s.remainingMs) }}</span>
      }
    </div>
  `,
    styles: `
    .sound { display: flex; align-items: center; gap: 12px; font-size: 13px; }
    .btn { border: 1px solid #fff; background: transparent; color: #fff; border-radius: 6px; padding: 6px 12px;
           font: inherit; font-weight: 600; cursor: pointer; }
    .btn--primary { background: #fff; color: var(--color-navy); }
    [data-mode='playing'] { font-weight: 700; }
  `,
})
export class SoundControl {
    protected readonly sound = inject(AlarmSoundService);
    protected readonly clock = clock;
}
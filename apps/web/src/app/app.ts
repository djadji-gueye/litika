import { ChangeDetectionStrategy, Component, inject, computed } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AlarmSoundService } from './core/alarm-sound.service';
import { MonitorsStore } from './core/monitors.store';
import { SoundControl } from './shell/sound-control';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, SoundControl],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  // Instantiated at startup so the alarm sound works on every screen.
  protected readonly sound = inject(AlarmSoundService);
  protected readonly store = inject(MonitorsStore);
  protected readonly alarmCount = computed(() => this.store.alarms().filter((a) => a.active).length);
  /** Target of the "Détail patient" tab: the patient last opened, else one in alarm, else the first monitor. */
  protected readonly detailTarget = computed(() => {
    const active = this.store.alarms().filter((a) => a.active);
    return (
      this.store.selectedDevice() ??
      active.find((a) => a.severity === 'critical')?.deviceId ??
      active[0]?.deviceId ??
      this.store.monitors()[0]?.deviceId ??
      'MON-001'
    );
  });
}
import { RouterLink } from '@angular/router';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { alarmLabel, ageLabel, buildView, clock, formatValue, sortViews } from '../../core/monitor-state';
import { MonitorsStore } from '../../core/monitors.store';

@Component({
  selector: 'app-dashboard-page',
  imports: [RouterLink],
  templateUrl: './dashboard.page.html',
  styleUrl: './dashboard.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardPage {
  protected readonly store = inject(MonitorsStore);
  protected readonly now = signal(Date.now());

  protected readonly views = computed(() => {
    const now = this.now();
    const live = this.store.connection() === 'live';
    const alarms = this.store.alarms();
    const seen = this.store.seenAt();
    return sortViews(this.store.monitors().map((m) => buildView(m, alarms, seen[m.deviceId], now, live)));
  });

  protected readonly kpis = computed(() => {
    const v = this.views();
    const active = this.store.alarms().filter((a) => a.active);
    return {
      total: v.length,
      running: v.filter((x) => !x.stale).length,
      critical: active.filter((a) => a.severity === 'critical').length,
      technical: active.filter((a) => a.type === 'technical').length,
      lastAgeMs: v.length ? Math.min(...v.map((x) => x.lastDataAgeMs)) : null,
    };
  });

  protected readonly fmt = formatValue;
  protected readonly label = alarmLabel;
  protected readonly age = ageLabel;
  protected since(raisedAt: string | null): string {
    return raisedAt ? clock(this.now() - Date.parse(raisedAt)) : '--';
  }

  constructor() {
    const t = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(t));
  }
}
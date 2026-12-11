import { HttpClient } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { durationLabel, durationMs, filterAlarms, toCsv, type AlarmFilter } from '../../core/alarm-table';
import { formatValue, paramLabel } from '../../core/monitor-state';
import { MonitorsStore, type AlarmDto } from '../../core/monitors.store';
import { AckDialog } from './ack-dialog';
import { ThresholdsPanel } from './thresholds-panel';

@Component({
    selector: 'app-alarms-page',
    imports: [DatePipe, AckDialog, ThresholdsPanel],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
    <div class="head">
      <div>
        <h2>Alarmes et seuils</h2>
        <p class="muted">Historique enregistré · chaque alarme a un début, une fin et une durée</p>
      </div>
      <button type="button" class="btn" (click)="exportCsv()" [disabled]="shown().length === 0">Exporter (CSV)</button>
    </div>

    @if (failed()) {
      <p class="error" role="alert">Un incident est survenu, réessayez plus tard ou contactez le support.</p>
    }

    <div class="toolbar">
      <div class="tabs" role="tablist">
        @for (f of filters; track f.id) {
          <button type="button" role="tab" class="chip" [class.chip--on]="filter() === f.id"
                  [attr.aria-selected]="filter() === f.id" (click)="filter.set(f.id)">
            {{ f.label }} · {{ counts()[f.id] }}
          </button>
        }
      </div>
      <label class="muted">
        Moniteur :
        <select (change)="onDevice($event)">
          <option value="">tous</option>
          @for (d of devices(); track d) { <option [value]="d">{{ d }}</option> }
        </select>
      </label>
    </div>

    @if (loading()) {
      <p class="empty">Chargement…</p>
    } @else if (shown().length === 0) {
      <p class="empty">Aucune alarme à afficher.</p>
    } @else {
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>État</th><th>Début</th><th>Moniteur · patient</th><th>Paramètre</th><th>Valeur</th>
              <th>Seuil</th><th>Durée</th><th>Acquittée par</th><th></th>
            </tr>
          </thead>
          <tbody>
            @for (a of shown(); track a.alertId) {
              <tr [class.row--critical]="a.active && a.severity === 'critical'"
                  [class.row--technical]="a.active && a.type === 'technical'">
                <td>
                  @if (a.active) {
                    <span class="tag" [attr.data-kind]="a.severity">
                      {{ a.type === 'technical' ? '🔌 Active · technique' : '⚠ Active · critique' }}
                    </span>
                  } @else {
                    <span class="tag tag--done">✓ Terminée</span>
                  }
                </td>
                <td>{{ a.raisedAt | date: 'HH:mm:ss' }}</td>
                <td>{{ a.deviceId }} · {{ a.patientId }}</td>
                <td>{{ a.type === 'technical' ? 'Capteur ' + param(a.parameter) : param(a.parameter) }}</td>
                <td>{{ valueText(a) }}</td>
                <td>{{ thresholdText(a) }}</td>
                <td>{{ duration(a) }}</td>
                <td>
                  @if (a.acknowledgedBy) {
                    {{ a.acknowledgedBy }} · {{ a.acknowledgedAt | date: 'HH:mm' }}
                  } @else if (a.active) {
                    Non acquittée
                  } @else {
                    —
                  }
                </td>
                <td>
                  @if (a.active && !a.acknowledgedAt) {
                    <button type="button" class="btn btn--danger" (click)="toAck.set(a)">Acquitter…</button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }

    @if (toAck(); as a) {
      <app-ack-dialog [alarm]="a" (closed)="toAck.set(null)" (acked)="onAcked()" />
    }

    <app-thresholds-panel />
  `,
    styles: `
    .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
    h2 { margin: 0; font-size: 24px; }
    .muted { color: var(--color-text-muted); font-size: 13px; margin: 4px 0 0; }
    .error { padding: 10px 14px; border-radius: 6px; background: var(--color-alarm-soft); color: var(--color-alarm);
             font-weight: 600; border: 1px solid var(--color-alarm); }
    .empty { padding: 48px; text-align: center; color: var(--color-text-muted); }
    .toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin: 16px 0; }
    .tabs { display: flex; gap: 8px; flex-wrap: wrap; }
    .chip { font: inherit; font-size: 13px; padding: 6px 12px; border-radius: 999px; border: 1px solid var(--color-border);
            background: #fff; cursor: pointer; }
    .chip--on { background: var(--color-primary); border-color: var(--color-primary); color: #fff; font-weight: 600; }
    select { font: inherit; padding: 6px 8px; border-radius: 6px; border: 1px solid var(--color-border); }
    .scroll { overflow-x: auto; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 10px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { text-align: left; color: var(--color-text-muted); font-weight: 600; padding: 10px 12px; white-space: nowrap; }
    td { padding: 10px 12px; border-top: 1px solid var(--color-border); white-space: nowrap; }
    .row--critical { background: var(--color-alarm-soft); }
    .row--technical { background: var(--color-technical-soft); }
    .tag { font-size: 12px; font-weight: 700; padding: 3px 8px; border-radius: 999px; background: var(--color-alarm); color: #fff; }
    .tag[data-kind='warning'] { background: var(--color-technical); }
    .tag--done { background: var(--color-stopped-soft); color: var(--color-text-muted); }
    .btn { font: inherit; font-weight: 600; padding: 6px 12px; border-radius: 6px; border: 1px solid var(--color-border);
           background: #fff; cursor: pointer; }
    .btn--danger { background: var(--color-alarm); border-color: var(--color-alarm); color: #fff; }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  `,
})
export class AlarmsPage {
    private readonly http = inject(HttpClient);
    protected readonly store = inject(MonitorsStore);

    protected readonly history = signal<AlarmDto[]>([]);
    protected readonly loading = signal(true);
    protected readonly failed = signal(false);
    protected readonly filter = signal<AlarmFilter>('all');
    protected readonly device = signal<string | null>(null);
    protected readonly toAck = signal<AlarmDto | null>(null);
    protected readonly now = signal(Date.now());

    protected readonly filters: { id: AlarmFilter; label: string }[] = [
        { id: 'all', label: 'Toutes' },
        { id: 'active', label: 'Actives' },
        { id: 'critical', label: 'Critiques' },
        { id: 'technical', label: 'Techniques' },
    ];
    protected readonly devices = computed(() => [...new Set(this.history().map((a) => a.deviceId))].sort());
    protected readonly shown = computed(() => filterAlarms(this.history(), this.filter(), this.device()));
    protected readonly counts = computed(
        () =>
            Object.fromEntries(
                this.filters.map((f) => [f.id, filterAlarms(this.history(), f.id, this.device()).length]),
            ) as Record<AlarmFilter, number>,
    );

    protected readonly param = paramLabel;

    constructor() {
        // Reload the history whenever an alarm starts, ends or is acknowledged.
        effect(() => {
            this.store.alarms();
            untracked(() => void this.load());
        });
        const t = setInterval(() => this.now.set(Date.now()), 1000);
        inject(DestroyRef).onDestroy(() => clearInterval(t));
    }

    private async load(): Promise<void> {
        try {
            this.history.set(await firstValueFrom(this.http.get<AlarmDto[]>('/api/alarms?limit=500')));
            this.failed.set(false);
        } catch {
            this.failed.set(true);
        } finally {
            this.loading.set(false);
        }
    }

    protected onDevice(e: Event): void {
        this.device.set((e.target as HTMLSelectElement).value || null);
    }

    protected onAcked(): void {
        void this.store.refreshAlarms().catch(() => undefined);
    }

    protected duration(a: AlarmDto): string {
        return durationLabel(durationMs(a, this.now()));
    }

    protected valueText(a: AlarmDto): string {
        if (a.type === 'technical') return '—';
        return a.parameter === 'spo2' ? `${formatValue(a.raisedValue, 0)} %` : `${formatValue(a.raisedValue, 1)} °C`;
    }

    protected thresholdText(a: AlarmDto): string {
        if (a.type === 'technical') return 'débranché';
        const op = a.operator === 'gt' ? '>' : '<';
        return a.parameter === 'spo2' ? `${op} ${formatValue(a.threshold, 0)} %` : `${op} ${formatValue(a.threshold, 1)} °C`;
    }

    protected exportCsv(): void {
        const blob = new Blob(['\ufeff' + toCsv(this.shown(), Date.now())], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `alarmes-${new Date().toISOString().slice(0, 10)}.csv`;
        link.click();
        URL.revokeObjectURL(url);
    }
}
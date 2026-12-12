import { HttpClient } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { durationLabel } from '../../core/alarm-table';
import { CommandsService, type SimState } from '../../core/commands.service';
import type { Domain } from '../../core/chart-math';
import { ageLabel, alarmLabel, buildView, clock, formatValue } from '../../core/monitor-state';
import { MonitorsStore, type AlarmDto } from '../../core/monitors.store';
import {
  THR_SLOTS, buildJournal, diffThresholds, overlapMs, thresholdsOf, timelineSegments,
  type DeviceEvent, type ThrKey,
} from '../../core/patient-math';
import { AckDialog } from '../alarms/ack-dialog';
import { LiveChart, type ChartLine, type ChartPoint, type ChartSpan } from './live-chart';

type PeriodId = '1m' | '15m' | '1h';
const PERIODS: { id: PeriodId; label: string; ms: number; refreshMs: number }[] = [
  { id: '1m', label: '1 min', ms: 60_000, refreshMs: 1000 },
  { id: '15m', label: '15 min', ms: 900_000, refreshMs: 3000 },
  { id: '1h', label: '1 h', ms: 3_600_000, refreshMs: 10_000 },
];

interface Stat { min: number | null; max: number | null; avg: number | null }
interface Series {
  from: string;
  to: string;
  bucketMs: number;
  points: { t: string; spo2: number | null; temperature: number | null }[];
  stats: { count: number; spo2: Stat; temperature: Stat };
}

interface ChartConf {
  id: 'spo2' | 'temperature';
  name: string;
  unit: string;
  digits: number;
  color: string;
  base: Domain;
  points: ChartPoint[];
  lines: ChartLine[];
  zone: Domain | null;
  spans: ChartSpan[];
  stat: Stat;
  offMs: number;
  offLabel: string;
  value: number | null;
  breach: boolean;
}

@Component({
  selector: 'app-patient-page',
  imports: [RouterLink, DatePipe, LiveChart, AckDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a routerLink="/" class="back">‹ Vue d'ensemble</a>

    @if (error()) {
      <p class="error" role="alert">Un incident est survenu, réessayez plus tard ou contactez le support.</p>
    }

    @if (view(); as v) {
      <header class="card head" [attr.data-state]="v.state">
        <div>
          <h2>
            {{ v.patientId }}
            <span class="badge" [attr.data-state]="v.state">
              @switch (v.state) {
                @case ('alarm') { ⚠ Alarme }
                @case ('technical') { 🔌 Capteur débranché }
                @case ('stopped') { ⏸ Envoi arrêté }
                @case ('offline') { ⟳ Données non à jour }
                @default { ✓ Stable }
              }
            </span>
          </h2>
          <p class="muted">
            Moniteur {{ v.deviceId }}
            @if (sim(); as s) { · Scénario {{ s.scenario }} }
            · Dernière donnée {{ age(v.lastDataAgeMs) }} · séquence {{ v.sequence }}
          </p>
        </div>
        <button type="button" class="btn" [disabled]="!sim() || busy()" (click)="toggleRun()">
          {{ sim()?.running === false ? "Reprendre l'envoi" : "Arrêter l'envoi" }}
        </button>
      </header>

      @for (a of activeAlarms(); track a.alertId) {
        <div class="alarm" [attr.data-kind]="a.severity" role="alert">
          <span>
            <strong>{{ a.type === 'technical' ? '🔌 Alarme technique' : '⚠ Alarme critique' }}</strong>
            · {{ label(a) }} · depuis {{ since(a) }} ·
            {{ a.acknowledgedBy ? 'Acquittée par ' + a.acknowledgedBy : 'Non acquittée' }}
          </span>
          @if (!a.acknowledgedAt) {
            <button type="button" class="btn btn--danger" (click)="toAck.set(a)">Acquitter…</button>
          }
        </div>
      }

      <div class="controls">
        <div class="seg" role="group" aria-label="Période">
          @for (p of periods; track p.id) {
            <button type="button" [class.on]="period() === p.id" [attr.aria-pressed]="period() === p.id"
                    (click)="period.set(p.id)">{{ p.label }}</button>
          }
        </div>
        <label><input type="checkbox" [checked]="follow()" (change)="follow.set(!follow())" /> Suivre en direct</label>
        <label><input type="checkbox" [checked]="showMarkers()" (change)="showMarkers.set(!showMarkers())" /> Marqueurs d'alarme</label>
        <label><input type="checkbox" [checked]="showZone()" (change)="showZone.set(!showZone())" /> Zone normale</label>
        <label>
          Patient :
          <select (change)="go($event)">
            @for (m of store.monitors(); track m.deviceId) {
              <option [value]="m.deviceId" [selected]="m.deviceId === deviceId()">{{ m.patientId }} · {{ m.deviceId }}</option>
            }
          </select>
        </label>
        <span class="muted hint">Survolez une courbe pour lire une valeur précise</span>
      </div>

      <div class="layout">
        <div class="col">
          @if (!series()) {
            <p class="empty">Chargement…</p>
          } @else if (series()!.stats.count === 0) {
            <p class="empty">Aucune donnée sur cette période.</p>
          } @else {
            @for (c of charts(); track c.id) {
              <section class="card chart" [class.chart--breach]="c.breach">
                <div class="chart__head">
                  <div>
                    <span class="muted">{{ c.name }}</span>
                    <strong class="big" [style.color]="c.color">
                      {{ fmt(c.value, c.digits) }}<small> {{ c.unit }}</small>
                    </strong>
                    <span class="state" [class.state--bad]="c.breach">{{ c.breach ? '⚠ Hors seuil' : '✓ Dans les seuils' }}</span>
                  </div>
                  <dl class="stats">
                    <div><dt>Min</dt><dd>{{ fmt(c.stat.min, c.digits) }}</dd></div>
                    <div><dt>Max</dt><dd>{{ fmt(c.stat.max, c.digits) }}</dd></div>
                    <div><dt>Moyenne</dt><dd>{{ fmt(c.stat.avg, c.digits) }}</dd></div>
                    <div><dt>{{ c.offLabel }}</dt><dd>{{ duration(c.offMs) }}</dd></div>
                  </dl>
                </div>
                <app-live-chart
                  [name]="c.name" [points]="c.points" [from]="win()!.from" [to]="win()!.to" [base]="c.base"
                  [unit]="c.unit" [digits]="c.digits" [color]="c.color" [lines]="c.lines" [zone]="c.zone"
                  [spans]="c.spans" [showMarkers]="showMarkers()" [showZone]="showZone()"
                  [cursor]="cursor()" (cursorChange)="cursor.set($event)" />
              </section>
            }
          }
        </div>

        <aside class="col">
          <section class="card">
            <h3>Seuils d'alarme
              @if (dirty()) { <span class="tag">Aperçu non appliqué</span> }
            </h3>
            @for (s of slots; track s.key) {
              <div class="slot">
                <label [for]="'thr-' + s.key">{{ s.label }}</label>
                <div class="slot__ctl">
                  <input type="range" [min]="s.sliderMin" [max]="s.sliderMax" [step]="s.step"
                         [value]="rangeValue(s.key)" [attr.aria-label]="s.label" (input)="setDraft(s.key, $event)" />
                  <input type="number" [id]="'thr-' + s.key" [step]="s.step" [value]="draft()[s.key]"
                         (input)="setDraft(s.key, $event)" />
                  <span class="muted">{{ s.unit }}</span>
                </div>
                <small class="muted">actuel : {{ currentText(s.key) }}</small>
              </div>
            }
            @if (invalid()) { <p class="error" role="alert">Valeur invalide</p> }
            <div class="row">
              <button type="button" class="btn" [disabled]="!dirty() || busy()" (click)="resetDraft()">Annuler</button>
              <button type="button" class="btn btn--primary" [disabled]="!dirty() || busy()" (click)="apply()">Appliquer</button>
            </div>
          </section>

          <section class="card">
            <h3>Journal des événements <span class="muted">{{ periodLabel() }}</span></h3>
            @if (journal().length === 0) {
              <p class="muted">Aucun événement sur cette période.</p>
            } @else {
              <ul class="journal">
                @for (j of journal(); track $index) {
                  <li>
                    <span class="time">{{ j.ts | date: 'HH:mm:ss' }}</span>
                    <span aria-hidden="true">{{ j.icon }}</span>
                    <span>{{ j.text }} @if (j.sub) { <br /><small class="muted">{{ j.sub }}</small> }</span>
                  </li>
                }
              </ul>
            }
          </section>
        </aside>
      </div>

      <section class="card">
        <div class="tl__head">
          <h3>Frise des alarmes · dernière heure</h3>
          <span class="legend">
            <span class="dot dot--critical"></span> Critique
            <span class="dot dot--technical"></span> Technique
            <span class="dot dot--command"></span> Commande
          </span>
        </div>
        <div class="tl" role="img" aria-label="Frise des alarmes de la dernière heure">
          @for (s of segments(); track $index) {
            <span class="seg-bar" [attr.data-kind]="s.kind" [style.left.%]="s.leftPct" [style.width.%]="s.widthPct"
                  [title]="(s.kind === 'critical' ? 'Critique' : 'Technique') + ' · ' + s.label"></span>
          }
          @for (c of commandTicks(); track $index) {
            <span class="cmd" [style.left.%]="c" title="Commande"></span>
          }
        </div>
        <div class="tl__axis muted"><span>il y a 1 h</span><span>il y a 30 min</span><span>maintenant</span></div>
      </section>
    } @else if (store.loaded()) {
      <p class="empty">Aucune donnée reçue pour ce moniteur.</p>
    } @else {
      <p class="empty">Chargement…</p>
    }

    @if (toAck(); as a) {
      <app-ack-dialog [alarm]="a" (closed)="toAck.set(null)" (acked)="onAcked()" />
    }
  `,
  styles: `
    .back { display: inline-block; margin-bottom: 12px; font-size: 13px; color: var(--color-primary); text-decoration: none; }
    .muted { color: var(--color-text-muted); font-size: 13px; margin: 0; }
    .empty { padding: 48px; text-align: center; color: var(--color-text-muted); }
    .error { padding: 10px 14px; border-radius: 6px; background: var(--color-alarm-soft); color: var(--color-alarm);
             font-weight: 600; border: 1px solid var(--color-alarm); }
    .card { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 10px; padding: 16px; margin-bottom: 16px; }
    h2 { margin: 0 0 4px; font-size: 22px; display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
    h3 { margin: 0 0 12px; font-size: 15px; display: flex; gap: 8px; align-items: center; }
    .head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    .head[data-state='alarm'] { border: 2px solid var(--color-alarm); }
    .head[data-state='technical'] { border: 2px solid var(--color-technical); }
    .badge { font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 999px; background: var(--color-stable-soft); color: var(--color-stable); }
    .badge[data-state='alarm'] { background: var(--color-alarm); color: #fff; }
    .badge[data-state='technical'] { background: var(--color-technical); color: #fff; }
    .badge[data-state='stopped'], .badge[data-state='offline'] { background: var(--color-stopped-soft); color: var(--color-text-muted); }
    .alarm { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;
             padding: 12px 16px; margin-bottom: 12px; border-radius: 10px; color: #fff; background: var(--color-alarm); }
    .alarm[data-kind='warning'] { background: var(--color-technical); }
    .btn { font: inherit; font-weight: 600; padding: 7px 14px; border-radius: 6px; border: 1px solid var(--color-border); background: #fff; cursor: pointer; }
    .btn--primary { background: var(--color-primary); border-color: var(--color-primary); color: #fff; }
    .btn--danger { background: #fff; color: var(--color-alarm); border-color: #fff; }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .controls { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; margin: 12px 0 16px; font-size: 13px; }
    .seg { display: inline-flex; border: 1px solid var(--color-border); border-radius: 6px; overflow: hidden; }
    .seg button { font: inherit; padding: 6px 14px; border: 0; background: #fff; cursor: pointer; }
    .seg button.on { background: var(--color-primary); color: #fff; font-weight: 600; }
    .hint { margin-left: auto; }
    .layout { display: grid; grid-template-columns: minmax(0, 2fr) minmax(280px, 1fr); gap: 16px; align-items: start; }
    @media (max-width: 1000px) { .layout { grid-template-columns: 1fr; } }
    .chart--breach { border: 2px solid var(--color-alarm); }
    .chart__head { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 8px; }
    .chart__head > div:first-child { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
    .big { font-size: 36px; font-variant-numeric: tabular-nums; }
    .big small { font-size: 14px; font-weight: 400; color: var(--color-text-muted); }
    .state { font-size: 12px; font-weight: 700; color: var(--color-stable); }
    .state--bad { color: var(--color-alarm); }
    .stats { display: flex; gap: 16px; margin: 0; }
    .stats dt { font-size: 11px; color: var(--color-text-muted); }
    .stats dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; }
    .slot { margin-bottom: 12px; display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
    .slot__ctl { display: flex; gap: 8px; align-items: center; }
    .slot__ctl input[type='range'] { flex: 1; min-width: 0; }
    .slot__ctl input[type='number'] { width: 70px; font: inherit; padding: 5px 6px; border: 1px solid var(--color-border); border-radius: 6px; }
    .tag { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 999px; background: var(--color-primary-soft); color: var(--color-primary); }
    .row { display: flex; justify-content: flex-end; gap: 8px; }
    .journal { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; max-height: 340px; overflow: auto; font-size: 13px; }
    .journal li { display: grid; grid-template-columns: 64px 18px 1fr; gap: 6px; }
    .time { color: var(--color-text-muted); font-variant-numeric: tabular-nums; }
    .tl__head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
    .legend { font-size: 12px; display: flex; gap: 12px; align-items: center; }
    .dot { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; }
    .dot--critical { background: var(--color-alarm); }
    .dot--technical { background: var(--color-technical); }
    .dot--command { background: var(--color-primary); }
    .tl { position: relative; height: 28px; background: var(--color-bg); border-radius: 6px; }
    .seg-bar { position: absolute; top: 4px; height: 20px; border-radius: 3px; background: var(--color-alarm); }
    .seg-bar[data-kind='technical'] { background: var(--color-technical); }
    .cmd { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--color-primary); }
    .tl__axis { display: flex; justify-content: space-between; margin-top: 4px; font-size: 11px; }
  `,
})
export class PatientPage {
  private readonly http = inject(HttpClient);
  private readonly commands = inject(CommandsService);
  private readonly router = inject(Router);
  protected readonly store = inject(MonitorsStore);

  protected readonly deviceId = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('deviceId'))),
    { initialValue: null },
  );

  protected readonly periods = PERIODS;
  protected readonly slots = THR_SLOTS;
  protected readonly period = signal<PeriodId>('15m');
  protected readonly follow = signal(true);
  protected readonly showMarkers = signal(true);
  protected readonly showZone = signal(true);
  protected readonly cursor = signal<number | null>(null);
  protected readonly now = signal(Date.now());

  protected readonly series = signal<Series | null>(null);
  private readonly history = signal<AlarmDto[]>([]);
  private readonly events = signal<DeviceEvent[]>([]);
  protected readonly sim = signal<SimState | null>(null);
  protected readonly draft = signal<Record<ThrKey, string>>({ spo2lt: '', templt: '', tempgt: '' });
  protected readonly busy = signal(false);
  protected readonly invalid = signal(false);
  protected readonly error = signal(false);
  protected readonly toAck = signal<AlarmDto | null>(null);

  protected readonly fmt = formatValue;
  protected readonly label = alarmLabel;
  protected readonly age = ageLabel;
  protected readonly duration = (ms: number): string => durationLabel(ms);

  protected readonly win = computed(() => {
    const s = this.series();
    return s ? { from: Date.parse(s.from), to: Date.parse(s.to) } : null;
  });
  private readonly cur = computed(() => thresholdsOf(this.sim()));
  protected readonly dirty = computed(() => diffThresholds(this.cur(), this.draft()).commands.length > 0);

  protected readonly view = computed(() => {
    const id = this.deviceId();
    const latest = id ? this.store.latest()[id] : undefined;
    if (!id || !latest) return null;
    return buildView(latest, this.store.alarms(), this.store.seenAt()[id], this.now(), this.store.connection() === 'live');
  });
  protected readonly activeAlarms = computed(() =>
    this.store.alarms().filter((a) => a.deviceId === this.deviceId() && a.active),
  );
  protected readonly periodLabel = computed(() => PERIODS.find((p) => p.id === this.period())?.label ?? '');

  protected readonly journal = computed(() => {
    const ms = PERIODS.find((p) => p.id === this.period())?.ms ?? 900_000;
    return buildJournal(this.history(), this.events(), this.now() - ms);
  });
  protected readonly segments = computed(() => {
    const now = this.now();
    return timelineSegments(this.history(), now - 3_600_000, now, now);
  });
  protected readonly commandTicks = computed(() => {
    const now = this.now();
    return this.events()
      .filter((e) => e.kind === 'command')
      .map((e) => ((Date.parse(e.ts) - (now - 3_600_000)) / 3_600_000) * 100)
      .filter((p) => p >= 0 && p <= 100);
  });

  protected readonly charts = computed((): ChartConf[] => {
    const s = this.series();
    const w = this.win();
    const v = this.view();
    if (!s || !w) return [];
    const cur = this.cur();
    const now = this.now();
    const breach = (p: string) => !!v?.alarmParameters.includes(p);
    return [
      {
        id: 'spo2', name: 'SpO2', unit: '%', digits: 0, color: '#0a8bb3', base: { min: 80, max: 100 },
        points: s.points.map((p) => ({ t: Date.parse(p.t), v: p.spo2 })),
        lines: this.linesFor(['spo2lt']),
        zone: cur.spo2lt === undefined ? null : { min: cur.spo2lt, max: 100 },
        spans: this.spansFor('spo2', w.to),
        stat: s.stats.spo2,
        offMs: overlapMs(this.history(), 'spo2', w.from, w.to, now),
        offLabel: 'Temps sous le seuil',
        value: v?.spo2 ?? null,
        breach: breach('spo2'),
      },
      {
        id: 'temperature', name: 'Température', unit: '°C', digits: 1, color: '#5b5bd6', base: { min: 34, max: 40 },
        points: s.points.map((p) => ({ t: Date.parse(p.t), v: p.temperature })),
        lines: this.linesFor(['templt', 'tempgt']),
        zone: { min: cur.templt ?? 35, max: cur.tempgt ?? 38.5 },
        spans: this.spansFor('temperature', w.to),
        stat: s.stats.temperature,
        offMs: overlapMs(this.history(), 'temperature', w.from, w.to, now),
        offLabel: 'Temps hors seuils',
        value: v?.temperature ?? null,
        breach: breach('temperature'),
      },
    ];
  });

  constructor() {
    // Remember the patient: the "Détail patient" tab in the navigation comes back to it.
    effect(() => {
      const id = this.deviceId();
      if (id) untracked(() => this.store.selectedDevice.set(id));
    });

    // Gaps are logged by the API without any alarm event: refresh the journal regularly.
    const auxTimer = setInterval(() => {
      const id = this.deviceId();
      if (id) void this.loadAux(id);
    }, 10_000);
    inject(DestroyRef).onDestroy(() => clearInterval(auxTimer));

    const tick = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(tick));

    // Chart data: reload on monitor / period change, and keep refreshing while "follow live" is on.
    effect((onCleanup) => {
      const id = this.deviceId();
      const p = this.period();
      const follow = this.follow();
      if (!id) return;
      untracked(() => {
        this.series.set(null);
        void this.loadSeries(id, p);
      });
      if (!follow) return;
      const refreshMs = PERIODS.find((x) => x.id === p)?.refreshMs ?? 3000;
      const timer = setInterval(() => void this.loadSeries(id, p), refreshMs);
      onCleanup(() => clearInterval(timer));
    });

    // Alarm history and command journal: reload when an alarm starts, ends or is acknowledged.
    effect(() => {
      const id = this.deviceId();
      this.store.alarms();
      if (id) untracked(() => void this.loadAux(id));
    });

    effect(() => {
      const id = this.deviceId();
      if (id) untracked(() => void this.loadSim(id));
    });
  }

  private async loadSeries(id: string, p: PeriodId): Promise<void> {
    try {
      const s = await firstValueFrom(this.http.get<Series>(`/api/monitors/${id}/series?period=${p}`));
      if (this.deviceId() === id && this.period() === p) this.series.set(s); // ignore late answers
      this.error.set(false);
    } catch {
      this.error.set(true);
    }
  }

  private async loadAux(id: string): Promise<void> {
    try {
      const [alarms, events] = await Promise.all([
        firstValueFrom(this.http.get<AlarmDto[]>(`/api/alarms?deviceId=${id}&limit=200`)),
        firstValueFrom(this.http.get<DeviceEvent[]>(`/api/monitors/${id}/events?period=1h`)),
      ]);
      if (this.deviceId() === id) {
        this.history.set(alarms);
        this.events.set(events);
      }
    } catch {
      this.error.set(true);
    }
  }

  private async loadSim(id: string): Promise<void> {
    try {
      const all = await this.commands.state();
      this.sim.set(all.find((m) => m.deviceId === id) ?? null);
      this.resetDraft();
    } catch {
      this.error.set(true);
    }
  }

  private draftNumber(key: ThrKey): number | undefined {
    const raw = this.draft()[key].trim().replace(',', '.');
    if (raw === '') return undefined;
    const n = Number(raw);
    return Number.isFinite(n) ? n : undefined;
  }

  private linesFor(keys: readonly ThrKey[]): ChartLine[] {
    const out: ChartLine[] = [];
    for (const s of THR_SLOTS) {
      if (!keys.includes(s.key)) continue;
      const cur = this.cur()[s.key];
      const op = s.operator === 'gt' ? '>' : '<';
      if (cur !== undefined) out.push({ value: cur, label: `Seuil ${op} ${formatValue(cur, 1).replace(',0', '')} ${s.unit}` });
      const d = this.draftNumber(s.key);
      if (d !== undefined && d !== cur) {
        out.push({ value: d, label: `Aperçu ${op} ${formatValue(d, 1).replace(',0', '')} ${s.unit}`, preview: true });
      }
    }
    return out;
  }

  private spansFor(parameter: string, windowEnd: number): ChartSpan[] {
    return this.history()
      .filter((a) => a.parameter === parameter && a.raisedAt)
      .map((a) => ({
        from: Date.parse(a.raisedAt as string),
        to: a.clearedAt ? Date.parse(a.clearedAt) : windowEnd,
        kind: a.severity === 'critical' ? 'critical' : 'technical',
        label: alarmLabel(a),
      }));
  }

  protected since(a: AlarmDto): string {
    return a.raisedAt ? clock(this.now() - Date.parse(a.raisedAt)) : '--';
  }

  protected currentText(key: ThrKey): string {
    const v = this.cur()[key];
    const unit = THR_SLOTS.find((s) => s.key === key)?.unit ?? '';
    return v === undefined ? 'aucun' : `${String(v).replace('.', ',')} ${unit}`;
  }

  protected rangeValue(key: ThrKey): number {
    const slot = THR_SLOTS.find((s) => s.key === key);
    return this.draftNumber(key) ?? this.cur()[key] ?? slot?.sliderMax ?? 0;
  }

  protected setDraft(key: ThrKey, e: Event): void {
    this.invalid.set(false);
    this.draft.update((d) => ({ ...d, [key]: (e.target as HTMLInputElement).value }));
  }

  protected resetDraft(): void {
    const cur = this.cur();
    this.invalid.set(false);
    this.draft.set({
      spo2lt: cur.spo2lt === undefined ? '' : String(cur.spo2lt),
      templt: cur.templt === undefined ? '' : String(cur.templt),
      tempgt: cur.tempgt === undefined ? '' : String(cur.tempgt),
    });
  }

  protected async apply(): Promise<void> {
    const id = this.deviceId();
    const { commands, invalid } = diffThresholds(this.cur(), this.draft());
    this.invalid.set(invalid);
    if (!id || invalid || commands.length === 0) return;
    await this.run(id, commands);
  }

  protected async toggleRun(): Promise<void> {
    const id = this.deviceId();
    const s = this.sim();
    if (!id || !s) return;
    await this.run(id, [{ command: s.running ? 'stop' : 'start' }]);
  }

  private async run(id: string, cmds: Parameters<CommandsService['send']>[1][]): Promise<void> {
    this.busy.set(true);
    try {
      for (const c of cmds) await this.commands.send(id, c);
      this.error.set(false);
    } catch {
      this.error.set(true);
    } finally {
      this.busy.set(false);
      await Promise.all([this.loadSim(id), this.loadAux(id)]);
    }
  }

  protected go(e: Event): void {
    void this.router.navigate(['/patient', (e.target as HTMLSelectElement).value]);
  }

  protected onAcked(): void {
    void this.store.refreshAlarms().catch(() => undefined);
  }
}

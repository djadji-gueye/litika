import { ChangeDetectionStrategy, Component, WritableSignal, inject, signal } from '@angular/core';
import { CommandsService, type CommandBody, type SimState } from '../../core/commands.service';

type SlotKey = 'spo2lt' | 'templt' | 'tempgt';
type Draft = Record<SlotKey, string>;

const SLOTS = [
    { key: 'spo2lt', parameter: 'spo2', operator: 'lt', min: 0, max: 100 },
    { key: 'templt', parameter: 'temperature', operator: 'lt', min: 0, max: 60 },
    { key: 'tempgt', parameter: 'temperature', operator: 'gt', min: 0, max: 60 },
] as const;

const current = (m: SimState, s: (typeof SLOTS)[number]): number | undefined =>
    m.thresholds.find((t) => t.parameter === s.parameter && t.operator === s.operator)?.value;

@Component({
    selector: 'app-thresholds-panel',
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
    <section class="panel">
      <h3>Seuils et envoi par moniteur</h3>
      <p class="muted">
        Une modification envoie une commande au moniteur ; la ligne affiche « En attente » jusqu'à confirmation.
      </p>
      @if (error()) {
        <p class="error" role="alert">Un incident est survenu, réessayez plus tard ou contactez le support.</p>
      }
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>Moniteur · patient</th><th>SpO2 &lt; (%)</th><th>Temp. &lt; (°C)</th><th>Temp. &gt; (°C)</th>
              <th>SpO2 envoyée</th><th>Temp. envoyée</th><th>Envoi</th><th></th>
            </tr>
          </thead>
          <tbody>
            @for (m of rows(); track m.deviceId) {
              @let d = drafts()[m.deviceId];
              <tr>
                <td><strong>{{ m.deviceId }}</strong> · {{ m.patientId }}</td>
                <td><input type="number" step="1" [value]="d.spo2lt" (input)="edit(m.deviceId, 'spo2lt', $event)" /></td>
                <td><input type="number" step="0.1" [value]="d.templt" (input)="edit(m.deviceId, 'templt', $event)" /></td>
                <td><input type="number" step="0.1" [value]="d.tempgt" (input)="edit(m.deviceId, 'tempgt', $event)" /></td>
                <td>
                  <input type="checkbox" [checked]="m.enabled.spo2" [disabled]="busy()[m.deviceId]"
                         (change)="toggleParam(m, 'spo2', $event)" aria-label="SpO2 envoyée" />
                </td>
                <td>
                  <input type="checkbox" [checked]="m.enabled.temperature" [disabled]="busy()[m.deviceId]"
                         (change)="toggleParam(m, 'temperature', $event)" aria-label="Température envoyée" />
                </td>
                <td>
                  @if (pending()[m.deviceId]) {
                    <span class="tag tag--wait">⏳ En attente…</span>
                  } @else if (m.running) {
                    <span class="tag tag--ok">● Actif</span>
                  } @else {
                    <span class="tag tag--off">⏸ Arrêté</span>
                  }
                </td>
                <td class="actions">
                  <button type="button" class="btn btn--primary" [disabled]="busy()[m.deviceId]" (click)="apply(m)">
                    Appliquer
                  </button>
                  <button type="button" class="btn" [disabled]="busy()[m.deviceId]" (click)="toggleRun(m)">
                    {{ m.running ? 'Arrêter' : 'Démarrer' }}
                  </button>
                  @if (invalid()[m.deviceId]) {
                    <small class="error" role="alert">Valeur invalide</small>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </section>
  `,
    styles: `
    .panel { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 10px; padding: 16px; margin-top: 24px; }
    h3 { margin: 0 0 4px; font-size: 16px; }
    .muted { color: var(--color-text-muted); font-size: 13px; margin: 0 0 12px; }
    .error { color: var(--color-alarm); font-weight: 600; font-size: 13px; }
    .scroll { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { text-align: left; color: var(--color-text-muted); font-weight: 600; padding: 8px; white-space: nowrap; }
    td { padding: 8px; border-top: 1px solid var(--color-border); vertical-align: middle; }
    input[type='number'] { width: 72px; font: inherit; padding: 6px 8px; border: 1px solid var(--color-border); border-radius: 6px; }
    .tag { font-size: 12px; font-weight: 700; padding: 3px 8px; border-radius: 999px; white-space: nowrap; }
    .tag--ok { background: var(--color-stable-soft); color: var(--color-stable); }
    .tag--off { background: var(--color-stopped-soft); color: var(--color-text-muted); }
    .tag--wait { background: var(--color-primary-soft); color: var(--color-primary); }
    .actions { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
    .btn { font: inherit; font-weight: 600; padding: 6px 12px; border-radius: 6px; border: 1px solid var(--color-border);
           background: #fff; cursor: pointer; }
    .btn--primary { background: var(--color-primary); border-color: var(--color-primary); color: #fff; }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  `,
})
export class ThresholdsPanel {
    private readonly api = inject(CommandsService);

    protected readonly rows = signal<SimState[]>([]);
    protected readonly drafts = signal<Record<string, Draft>>({});
    protected readonly busy = signal<Record<string, boolean>>({});
    protected readonly pending = signal<Record<string, boolean>>({});
    protected readonly invalid = signal<Record<string, boolean>>({});
    protected readonly error = signal(false);

    constructor() {
        void this.load();
    }

    private async load(): Promise<void> {
        try {
            const rows = await this.api.state();
            this.rows.set(rows);
            this.drafts.set(
                Object.fromEntries(
                    rows.map((m) => [
                        m.deviceId,
                        Object.fromEntries(SLOTS.map((s) => [s.key, String(current(m, s) ?? '')])) as Draft,
                    ]),
                ),
            );
            this.error.set(false);
        } catch {
            this.error.set(true);
        }
    }

    protected edit(deviceId: string, key: SlotKey, e: Event): void {
        const value = (e.target as HTMLInputElement).value;
        this.drafts.update((d) => ({ ...d, [deviceId]: { ...d[deviceId], [key]: value } as Draft }));
    }

    /** Only changed fields are sent; an emptied field removes the threshold. */
    protected apply(m: SimState): void {
        const draft = this.drafts()[m.deviceId];
        if (!draft) return;
        const commands: CommandBody[] = [];
        for (const s of SLOTS) {
            const raw = draft[s.key].trim().replace(',', '.');
            const cur = current(m, s);
            if (raw === '') {
                if (cur !== undefined) commands.push({ command: 'remove-threshold', parameter: s.parameter, operator: s.operator });
                continue;
            }
            const value = Number(raw);
            if (!Number.isFinite(value) || value < s.min || value > s.max) {
                this.setFlag(this.invalid, m.deviceId, true);
                return;
            }
            if (value !== cur) commands.push({ command: 'set-threshold', parameter: s.parameter, operator: s.operator, value });
        }
        this.setFlag(this.invalid, m.deviceId, false);
        if (commands.length > 0) void this.run(m.deviceId, commands);
    }

    protected toggleRun(m: SimState): void {
        void this.run(m.deviceId, [{ command: m.running ? 'stop' : 'start' }]);
    }

    protected toggleParam(m: SimState, parameter: 'spo2' | 'temperature', e: Event): void {
        void this.run(m.deviceId, [{ command: 'set-parameters', [parameter]: (e.target as HTMLInputElement).checked }]);
    }

    private async run(deviceId: string, commands: CommandBody[]): Promise<void> {
        this.setFlag(this.busy, deviceId, true);
        try {
            let pending = false;
            for (const c of commands) {
                if ((await this.api.send(deviceId, c)).status === 'pending') pending = true;
            }
            this.setFlag(this.pending, deviceId, pending);
            this.error.set(false);
        } catch {
            this.error.set(true);
        } finally {
            this.setFlag(this.busy, deviceId, false);
            await this.load();
        }
    }

    private setFlag(sig: WritableSignal<Record<string, boolean>>, id: string, value: boolean): void {
        sig.update((cur) => ({ ...cur, [id]: value }));
    }
}
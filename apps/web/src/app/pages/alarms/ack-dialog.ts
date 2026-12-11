import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { alarmLabel } from '../../core/monitor-state';
import { CommandsService } from '../../core/commands.service';
import type { AlarmDto } from '../../core/monitors.store';
import { DatePipe } from '@angular/common';

const REASONS = [
    'Patient examiné, situation prise en charge',
    'Capteur repositionné ou remplacé',
    'Fausse alarme (mouvement, capteur mal posé)',
    'Autre',
] as const;
const NAME_KEY = 'ack-name';

const readName = (): string => {
    try {
        return localStorage.getItem(NAME_KEY) ?? '';
    } catch {
        return '';
    }
};

@Component({
    selector: 'app-ack-dialog',
    imports: [DatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
    <dialog #dlg class="dlg" aria-labelledby="ack-title" (close)="closed.emit()">
      <h2 id="ack-title">⚠ Acquitter l'alarme · {{ alarm().patientId }}</h2>
      <p class="summary">
        {{ label() }}<br />
        Déclenchée à {{ alarm().raisedAt | date: 'HH:mm:ss' }} · {{ alarm().deviceId }}
      </p>

      <label class="field">
        <span>Votre nom (obligatoire)</span>
        <input type="text" maxlength="80" [value]="name()" (input)="name.set(val($event))" />
      </label>

      <fieldset>
        <legend>Motif (obligatoire)</legend>
        @for (r of reasons; track r) {
          <label class="radio">
            <input type="radio" name="reason" [checked]="reason() === r" (change)="reason.set(r)" />
            {{ r }}
          </label>
        }
      </fieldset>

      <label class="field">
        <span>Commentaire {{ reason() === 'Autre' ? '(obligatoire)' : '(facultatif)' }}</span>
        <textarea rows="3" maxlength="500" [value]="comment()" (input)="comment.set(val($event))"></textarea>
      </label>

      <p class="note">
        L'acquittement coupe le son, pas l'alarme : elle reste affichée tant que la valeur est hors seuil.
        Votre nom et l'heure sont enregistrés.
      </p>

      @if (error()) {
        <p class="error" role="alert">Un incident est survenu, réessayez plus tard ou contactez le support.</p>
      }

      <div class="actions">
        <button type="button" class="btn" (click)="dlg.close()">Annuler</button>
        <button type="button" class="btn btn--danger" [disabled]="!canSubmit() || busy()" (click)="submit()">
          Acquitter l'alarme
        </button>
      </div>
    </dialog>
  `,
    styles: `
    .dlg { border: 0; border-radius: 10px; padding: 24px; width: min(520px, 92vw); color: var(--color-text);
           box-shadow: 0 8px 32px rgba(14, 31, 58, 0.3); }
    .dlg::backdrop { background: rgba(14, 31, 58, 0.55); }
    h2 { margin: 0 0 8px; font-size: 18px; }
    .summary { background: var(--color-alarm-soft); padding: 10px 12px; border-radius: 6px; font-size: 13px; margin: 0 0 16px; }
    .field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 12px; font-size: 13px; font-weight: 600; }
    input[type='text'], textarea { font: inherit; padding: 8px 10px; border: 1px solid var(--color-border); border-radius: 6px; }
    fieldset { border: 0; padding: 0; margin: 0 0 12px; display: flex; flex-direction: column; gap: 6px; }
    legend { font-size: 13px; font-weight: 600; margin-bottom: 6px; padding: 0; }
    .radio { display: flex; gap: 8px; align-items: center; padding: 8px 10px; border: 1px solid var(--color-border);
             border-radius: 6px; font-size: 14px; cursor: pointer; }
    .note { font-size: 12px; color: var(--color-text-muted); }
    .error { color: var(--color-alarm); font-weight: 600; font-size: 13px; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
    .btn { font: inherit; font-weight: 600; padding: 8px 14px; border-radius: 6px; border: 1px solid var(--color-border);
           background: #fff; cursor: pointer; }
    .btn--danger { background: var(--color-alarm); border-color: var(--color-alarm); color: #fff; }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  `,
})
export class AckDialog {
    private readonly api = inject(CommandsService);
    private readonly dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');

    readonly alarm = input.required<AlarmDto>();
    readonly closed = output<void>();
    readonly acked = output<void>();

    protected readonly reasons = REASONS;
    protected readonly name = signal(readName());
    protected readonly reason = signal<string>(REASONS[0]);
    protected readonly comment = signal('');
    protected readonly busy = signal(false);
    protected readonly error = signal(false);

    constructor() {
        // showModal gives focus trapping and Escape handling for free.
        afterNextRender(() => this.dlg().nativeElement.showModal());
    }

    protected label(): string {
        return alarmLabel(this.alarm());
    }

    protected val(e: Event): string {
        return (e.target as HTMLInputElement | HTMLTextAreaElement).value;
    }

    protected canSubmit(): boolean {
        return this.name().trim() !== '' && (this.reason() !== 'Autre' || this.comment().trim() !== '');
    }

    protected async submit(): Promise<void> {
        if (!this.canSubmit() || this.busy()) return;
        this.busy.set(true);
        this.error.set(false);
        try {
            const comment = this.comment().trim();
            await this.api.acknowledge(this.alarm().alertId, {
                acknowledgedBy: this.name().trim(),
                reason: this.reason(),
                ...(comment && { comment }),
            });
            try {
                localStorage.setItem(NAME_KEY, this.name().trim());
            } catch {
                /* storage unavailable: the name is simply not remembered */
            }
            this.acked.emit();
            this.dlg().nativeElement.close();
        } catch {
            this.error.set(true);
        } finally {
            this.busy.set(false);
        }
    }
}
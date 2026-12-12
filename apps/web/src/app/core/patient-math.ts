import { durationLabel, durationMs } from './alarm-table';
import type { CommandBody, SimState } from './commands.service';
import { alarmLabel, paramLabel } from './monitor-state';
import type { AlarmDto } from './monitors.store';

/* ---------- thresholds ---------- */

export const THR_SLOTS = [
  { key: 'spo2lt', parameter: 'spo2', operator: 'lt', min: 0, max: 100, sliderMin: 80, sliderMax: 100, step: 1, label: 'SpO2 · alarme si <', unit: '%' },
  { key: 'templt', parameter: 'temperature', operator: 'lt', min: 0, max: 60, sliderMin: 30, sliderMax: 38, step: 0.1, label: 'Température · alarme si <', unit: '°C' },
  { key: 'tempgt', parameter: 'temperature', operator: 'gt', min: 0, max: 60, sliderMin: 36, sliderMax: 42, step: 0.1, label: 'Température · alarme si >', unit: '°C' },
] as const;

export type ThrKey = (typeof THR_SLOTS)[number]['key'];
export type Thresholds = Partial<Record<ThrKey, number>>;

export function thresholdsOf(m: SimState | null): Thresholds {
  const out: Thresholds = {};
  if (!m) return out;
  for (const s of THR_SLOTS) {
    const t = m.thresholds.find((x) => x.parameter === s.parameter && x.operator === s.operator);
    if (t) out[s.key] = t.value;
  }
  return out;
}

/** Only changed fields produce a command; an emptied field removes its threshold. */
export function diffThresholds(
  cur: Thresholds,
  draft: Record<ThrKey, string>,
): { commands: CommandBody[]; invalid: boolean } {
  const commands: CommandBody[] = [];
  for (const s of THR_SLOTS) {
    const raw = draft[s.key].trim().replace(',', '.');
    const old = cur[s.key];
    if (raw === '') {
      if (old !== undefined) commands.push({ command: 'remove-threshold', parameter: s.parameter, operator: s.operator });
      continue;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value < s.min || value > s.max) return { commands: [], invalid: true };
    if (value !== old) commands.push({ command: 'set-threshold', parameter: s.parameter, operator: s.operator, value });
  }
  return { commands, invalid: false };
}

/* ---------- time out of range ---------- */

/** Union of the threshold alarms of one parameter inside [from, to] (overlaps are not counted twice). */
export function overlapMs(
  alarms: readonly AlarmDto[],
  parameter: string,
  from: number,
  to: number,
  now: number,
): number {
  const spans: [number, number][] = [];
  for (const a of alarms) {
    if (a.type !== 'threshold' || a.parameter !== parameter || !a.raisedAt) continue;
    const s = Math.max(Date.parse(a.raisedAt), from);
    const e = Math.min(a.clearedAt ? Date.parse(a.clearedAt) : now, to);
    if (e > s) spans.push([s, e]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  let total = 0;
  let end = -Infinity;
  for (const [s, e] of spans) {
    const start = Math.max(s, end);
    if (e > start) total += e - start;
    end = Math.max(end, e);
  }
  return total;
}

/* ---------- event journal ---------- */

export interface DeviceEvent {
  ts: string;
  kind: string;
  detail: unknown;
}
export interface JournalEntry {
  ts: number;
  icon: string;
  text: string;
  sub: string | null;
}

const UNITS: Record<string, string> = { spo2: '%', temperature: '°C' };
const num = (v: unknown): string => String(v).replace('.', ',');

export function commandText(detail: unknown): { text: string; sub: string } {
  const d = (detail ?? {}) as { status?: string; command?: Record<string, unknown> };
  const c = d.command ?? {};
  const sub = d.status === 'confirmed' ? 'Confirmée par le moniteur' : 'En attente de confirmation';
  const parameter = String(c['parameter']);
  const param = paramLabel(parameter);
  const op = c['operator'] === 'gt' ? '>' : '<';
  switch (c['command']) {
    case 'stop':
      return { text: "Commande : arrêt de l'envoi", sub };
    case 'start':
      return { text: "Commande : reprise de l'envoi", sub };
    case 'set-threshold':
      return { text: `Commande : seuil ${param} ${op} ${num(c['value'])} ${UNITS[parameter] ?? ''}`.trim(), sub };
    case 'remove-threshold':
      return { text: `Commande : seuil ${param} ${op} supprimé`, sub };
    case 'set-parameters':
      return { text: 'Commande : paramètres envoyés modifiés', sub };
    case 'set-scenario':
      return { text: 'Commande : scénario modifié', sub };
    default:
      return { text: 'Commande envoyée', sub };
  }
}

export function buildJournal(
  alarms: readonly AlarmDto[],
  events: readonly DeviceEvent[],
  from: number,
): JournalEntry[] {
  const out: JournalEntry[] = [];
  for (const a of alarms) {
    const label = alarmLabel(a);
    if (a.raisedAt && Date.parse(a.raisedAt) >= from) {
      out.push({
        ts: Date.parse(a.raisedAt),
        icon: a.type === 'technical' ? '🔌' : '⚠',
        text: `Alarme ${label}`,
        sub: a.active ? (a.acknowledgedAt ? 'En cours · acquittée' : 'En cours · non acquittée') : null,
      });
    }
    if (a.clearedAt && Date.parse(a.clearedAt) >= from) {
      out.push({
        ts: Date.parse(a.clearedAt),
        icon: '✔',
        text: `Fin de l'alarme · ${label}`,
        sub: `Durée ${durationLabel(durationMs(a, Date.parse(a.clearedAt)))}`,
      });
    }
    if (a.acknowledgedAt && Date.parse(a.acknowledgedAt) >= from) {
      out.push({
        ts: Date.parse(a.acknowledgedAt),
        icon: '✔',
        text: `Alarme acquittée par ${a.acknowledgedBy ?? '--'}`,
        sub: a.acknowledgeReason ? `Motif : ${a.acknowledgeReason}` : null,
      });
    }
  }
  for (const e of events) {
    const ts = Date.parse(e.ts);
    if (ts < from) continue;
    if (e.kind === 'gap') {
      out.push({ ts, icon: '⚠', ...gapText(e.detail) });
      continue;
    }
    if (e.kind !== 'command') continue;
    const { text, sub } = commandText(e.detail);
    out.push({ ts, icon: '➤', text, sub });
  }
  return out.sort((a, b) => b.ts - a.ts);
}

/* ---------- alarm timeline ---------- */

export interface Segment {
  leftPct: number;
  widthPct: number;
  kind: 'critical' | 'technical';
  label: string;
}

export function timelineSegments(alarms: readonly AlarmDto[], from: number, to: number, now: number): Segment[] {
  const span = to - from;
  const out: Segment[] = [];
  for (const a of alarms) {
    if (!a.raisedAt) continue;
    const s = Math.max(Date.parse(a.raisedAt), from);
    const e = Math.min(a.clearedAt ? Date.parse(a.clearedAt) : now, to);
    if (e < from || s > to) continue;
    const widthPct = Math.max(((e - s) / span) * 100, 0.6);
    out.push({
      leftPct: Math.min(((s - from) / span) * 100, 100 - widthPct),
      widthPct,
      kind: a.severity === 'critical' ? 'critical' : 'technical',
      label: alarmLabel(a),
    });
  }
  return out;
}

const spaced = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** "Missing data" entry: the range of sequence numbers that never arrived. */
export function gapText(detail: unknown): { text: string; sub: string } {
  const d = (detail ?? {}) as { fromSequence?: number; toSequence?: number; missing?: number };
  const from = d.fromSequence ?? 0;
  const to = d.toSequence ?? 0;
  const missing = d.missing ?? Math.max(0, to - from + 1);
  const s = missing > 1 ? 's' : '';
  return {
    text: `Données manquantes : séquences ${spaced(from)} → ${spaced(to)}`,
    sub: `${missing} message${s} non reçu${s}`,
  };
}

import type { SimState } from './commands.service';
import type { AlarmDto } from './monitors.store';
import { buildJournal, commandText, diffThresholds, overlapMs, thresholdsOf, timelineSegments } from './patient-math';

const iso = (ms: number): string => new Date(ms).toISOString();
const T0 = Date.parse('2026-12-11T10:00:00.000Z');
const min = 60_000;

const alarm = (over: Partial<AlarmDto> = {}): AlarmDto => ({
  alertId: 'a', deviceId: 'MON-001', patientId: 'PAT-1', type: 'threshold', severity: 'critical',
  parameter: 'spo2', operator: 'lt', threshold: 90, message: '', raisedAt: iso(T0), raisedValue: 86,
  clearedAt: null, clearedValue: null, active: true, acknowledgedBy: null, acknowledgedAt: null,
  acknowledgeReason: null, ...over,
});

describe('overlapMs', () => {
  it('clips to the window and uses "now" for an active alarm', () => {
    expect(overlapMs([alarm()], 'spo2', T0 - 10 * min, T0 + 60 * min, T0 + 5 * min)).toBe(5 * min);
    expect(overlapMs([alarm()], 'spo2', T0 + 2 * min, T0 + 60 * min, T0 + 5 * min)).toBe(3 * min);
  });

  it('does not count overlapping alarms twice, nor other parameters or technical alarms', () => {
    const a = alarm({ clearedAt: iso(T0 + 4 * min), active: false });
    const b = alarm({ alertId: 'b', raisedAt: iso(T0 + 2 * min), clearedAt: iso(T0 + 6 * min), active: false });
    const other = alarm({ alertId: 'c', parameter: 'temperature' });
    const tech = alarm({ alertId: 'd', type: 'technical' });
    expect(overlapMs([a, b, other, tech], 'spo2', T0 - min, T0 + 60 * min, T0 + 30 * min)).toBe(6 * min);
  });
});

describe('diffThresholds', () => {
  const draft = { spo2lt: '90', templt: '35', tempgt: '38,5' };
  const cur = { spo2lt: 90, templt: 35, tempgt: 38.5 };

  it('sends nothing when nothing changed', () => {
    expect(diffThresholds(cur, draft)).toEqual({ commands: [], invalid: false });
  });

  it('sends only the changed threshold', () => {
    const r = diffThresholds(cur, { ...draft, spo2lt: '92' });
    expect(r.commands).toEqual([{ command: 'set-threshold', parameter: 'spo2', operator: 'lt', value: 92 }]);
  });

  it('removes a threshold whose field was emptied', () => {
    const r = diffThresholds(cur, { ...draft, templt: '' });
    expect(r.commands).toEqual([{ command: 'remove-threshold', parameter: 'temperature', operator: 'lt' }]);
  });

  it('rejects out-of-range or non numeric values', () => {
    expect(diffThresholds(cur, { ...draft, spo2lt: '150' }).invalid).toBe(true);
    expect(diffThresholds(cur, { ...draft, spo2lt: 'abc' }).invalid).toBe(true);
  });

  it('reads current thresholds from the monitor state', () => {
    const m = {
      deviceId: 'MON-001', patientId: 'P', running: true, scenario: 'normal',
      enabled: { spo2: true, temperature: true }, activeAlarms: [], sequence: 1,
      thresholds: [{ parameter: 'temperature', operator: 'gt', value: 38.5 }],
    } as SimState;
    expect(thresholdsOf(m)).toEqual({ tempgt: 38.5 });
    expect(thresholdsOf(null)).toEqual({});
  });
});

describe('journal', () => {
  it('describes a confirmed threshold command', () => {
    const detail = { status: 'confirmed', command: { command: 'set-threshold', parameter: 'spo2', operator: 'lt', value: 90 } };
    expect(commandText(detail)).toEqual({ text: 'Commande : seuil SpO2 < 90 %', sub: 'Confirmée par le moniteur' });
    expect(commandText({ status: 'pending', command: { command: 'stop' } }).sub).toBe('En attente de confirmation');
  });

  it('merges alarms, acknowledgments and commands, newest first, inside the period', () => {
    const acked = alarm({ acknowledgedBy: 'H. Issa', acknowledgedAt: iso(T0 + 2 * min), acknowledgeReason: 'Patiente examinée' });
    const events = [{ ts: iso(T0 + 3 * min), kind: 'command', detail: { status: 'confirmed', command: { command: 'stop' } } }];
    const j = buildJournal([acked], events, T0 - min);
    expect(j.map((e) => e.ts)).toEqual([T0 + 3 * min, T0 + 2 * min, T0]);
    expect(j[1]?.text).toBe('Alarme acquittée par H. Issa');
    expect(buildJournal([acked], events, T0 + 10 * min)).toEqual([]);
  });
});

describe('timelineSegments', () => {
  it('positions alarms inside the window and drops those outside', () => {
    const from = T0;
    const to = T0 + 60 * min;
    const inside = alarm({ raisedAt: iso(T0 + 30 * min), clearedAt: iso(T0 + 40 * min), active: false });
    const before = alarm({ alertId: 'x', raisedAt: iso(T0 - 50 * min), clearedAt: iso(T0 - 40 * min), active: false });
    const segs = timelineSegments([inside, before], from, to, to);
    expect(segs).toHaveLength(1);
    expect(segs[0]?.leftPct).toBeCloseTo(50, 1);
    expect(segs[0]?.widthPct).toBeCloseTo(16.67, 1);
  });
});

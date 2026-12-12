import { buildJournal, gapText } from './patient-math';

const T0 = Date.parse('2026-12-11T10:00:00.000Z');

describe('missing data in the journal', () => {
  it('writes the missing sequence range in French', () => {
    expect(gapText({ fromSequence: 1090, toSequence: 1099, missing: 10 })).toEqual({
      text: 'Données manquantes : séquences 1 090 → 1 099',
      sub: '10 messages non reçus',
    });
    expect(gapText({ fromSequence: 5, toSequence: 5, missing: 1 }).sub).toBe('1 message non reçu');
  });

  it('lists a gap event in the journal, inside the period only', () => {
    const events = [
      { ts: new Date(T0).toISOString(), kind: 'gap', detail: { fromSequence: 3, toSequence: 5, missing: 3 } },
    ];
    const journal = buildJournal([], events, T0 - 1000);
    expect(journal).toHaveLength(1);
    expect(journal[0]?.text).toBe('Données manquantes : séquences 3 → 5');
    expect(buildJournal([], events, T0 + 1000)).toEqual([]);
  });
});

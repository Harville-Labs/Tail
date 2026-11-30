import { describe, expect, test } from 'bun:test';
import { LabelFields, mergeLabel } from './label-sync.ts';

const base: LabelFields = { name: 'bug', color: '#d73a4a', description: 'Something is broken' };
const changed: { [F in keyof LabelFields]: [LabelFields[F], LabelFields[F]] } = {
  name: ['defect', 'broken'],
  color: ['#00ff00', '#0000ff'],
  description: ['A defect', 'It broke'],
};
const FIELDS = Object.keys(changed) as (keyof LabelFields)[];

describe('mergeLabel', () => {
  test('nothing changed on either side writes nothing', () => {
    expect(mergeLabel(base, base, base)).toEqual({
      toLocal: {},
      toRemote: {},
      nextBase: base,
      conflicts: [],
    });
  });

  for (const field of FIELDS) {
    const [one, other] = changed[field];

    test(`${field} changed in Tail is sent to the provider`, () => {
      const local = { ...base, [field]: one };
      expect(mergeLabel(base, local, base)).toEqual({
        toLocal: {},
        toRemote: { [field]: one },
        nextBase: local,
        conflicts: [],
      });
    });

    test(`${field} changed on the provider is taken by Tail`, () => {
      const remote = { ...base, [field]: one };
      expect(mergeLabel(base, base, remote)).toEqual({
        toLocal: { [field]: one },
        toRemote: {},
        nextBase: remote,
        conflicts: [],
      });
    });

    test(`${field} changed to the same value on both sides writes nothing`, () => {
      const both = { ...base, [field]: one };
      expect(mergeLabel(base, both, both)).toEqual({
        toLocal: {},
        toRemote: {},
        nextBase: both,
        conflicts: [],
      });
    });

    test(`${field} changed differently on both sides keeps Tail's value`, () => {
      const local = { ...base, [field]: one };
      const remote = { ...base, [field]: other };
      expect(mergeLabel(base, local, remote)).toEqual({
        toLocal: {},
        toRemote: { [field]: one },
        nextBase: local,
        conflicts: [{ field, local: one, remote: other, winner: 'local' }],
      });
    });
  }

  test('fields changed on different sides merge into one label', () => {
    const local = { ...base, name: 'defect' };
    const remote = { ...base, color: '#00ff00', description: 'A defect' };
    expect(mergeLabel(base, local, remote)).toEqual({
      toLocal: { color: '#00ff00', description: 'A defect' },
      toRemote: { name: 'defect' },
      nextBase: { name: 'defect', color: '#00ff00', description: 'A defect' },
      conflicts: [],
    });
  });

  test('a color is stored lowercase and must be six hex digits', () => {
    expect(LabelFields.parse({ ...base, color: '#D73A4A' }).color).toBe('#d73a4a');
    expect(LabelFields.safeParse({ ...base, color: 'd73a4a' }).success).toBe(false);
  });
});

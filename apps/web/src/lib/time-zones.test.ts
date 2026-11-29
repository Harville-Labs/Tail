import { describe, expect, test } from 'bun:test';
import { timeZoneGroups, utcOffset, zoneName } from './time-zones.ts';

const winter = new Date('2026-01-15T12:00:00Z');

describe('time zone choices', () => {
  test('offsets read as UTC with a real minus sign', () => {
    expect(utcOffset('America/Chicago', winter)).toBe('UTC−6');
    expect(utcOffset('Asia/Kolkata', winter)).toBe('UTC+5:30');
    expect(utcOffset('UTC', winter)).toBe('UTC');
    expect(utcOffset('America/Chicago', new Date('2026-07-15T12:00:00Z'))).toBe('UTC−5');
  });

  test('zone names drop the region and underscores', () => {
    expect(zoneName('America/Chicago')).toBe('Chicago');
    expect(zoneName('America/Argentina/Buenos_Aires')).toBe('Buenos Aires, Argentina');
    expect(zoneName('UTC')).toBe('UTC');
  });

  test('zones group by region, sorted, with Other last', () => {
    const groups = timeZoneGroups(
      ['Europe/Berlin', 'America/New_York', 'America/Chicago', 'UTC'],
      winter,
    );
    expect(groups.map((g) => g.region)).toEqual(['America', 'Europe', 'Other']);
    expect(groups[0]?.zones).toEqual([
      { value: 'America/Chicago', label: 'Chicago (UTC−6)' },
      { value: 'America/New_York', label: 'New York (UTC−5)' },
    ]);
    expect(groups[2]?.zones).toEqual([{ value: 'UTC', label: 'UTC' }]);
  });

  test('a saved zone missing from the list still appears, under Other', () => {
    const groups = timeZoneGroups(['Europe/Kyiv'], winter, 'Europe/Kiev');
    expect(groups.map((g) => [g.region, g.zones.map((z) => z.value)])).toEqual([
      ['Europe', ['Europe/Kyiv']],
      ['Other', ['Europe/Kiev']],
    ]);
  });
});

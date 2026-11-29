export type TimeZoneChoice = { value: string; label: string };
export type TimeZoneGroup = { region: string; zones: TimeZoneChoice[] };

/** `GMT-6`, `GMT+5:30`, or `GMT` as `UTC−6`, `UTC+5:30`, or `UTC`, with a real minus sign. */
export function utcOffset(zone: string, now: Date): string {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' })
    .formatToParts(now)
    .find((p) => p.type === 'timeZoneName')?.value;
  if (!part || /^GMT(?:[+-]0+(?::00)?)?$/.test(part)) return 'UTC';
  return part.replace('GMT', 'UTC').replace('-', '−');
}

/** `America/Argentina/Buenos_Aires` as `Buenos Aires, Argentina`. */
export function zoneName(zone: string): string {
  const [, ...rest] = zone.split('/');
  const parts = (rest.length ? rest : [zone]).map((p) => p.replaceAll('_', ' '));
  return parts.reverse().join(', ');
}

/**
 * The zones a person can pick for their digest, grouped by region in alphabetical order, each
 * labelled with its readable name and current UTC offset. A saved zone missing from `zones`
 * (an older alias) is kept under Other so the form still shows it.
 */
export function timeZoneGroups(
  zones: readonly string[],
  now: Date,
  saved?: string,
): TimeZoneGroup[] {
  const all = saved && !zones.includes(saved) ? [...zones, saved] : zones;
  const groups = new Map<string, TimeZoneChoice[]>();
  for (const zone of all) {
    const region =
      zone.includes('/') && zones.includes(zone) ? (zone.split('/')[0] ?? zone) : 'Other';
    const list = groups.get(region) ?? [];
    const name = zoneName(zone);
    const offset = utcOffset(zone, now);
    list.push({ value: zone, label: name === offset ? name : `${name} (${offset})` });
    groups.set(region, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === 'Other' ? 1 : b === 'Other' ? -1 : a.localeCompare(b)))
    .map(([region, list]) => ({
      region,
      zones: list.sort((a, b) => a.label.localeCompare(b.label)),
    }));
}

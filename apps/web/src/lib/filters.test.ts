import { describe, expect, test } from 'bun:test';
import { toggle } from './filters.ts';

describe('toggle', () => {
  test('removes a present value and appends a missing one', () => {
    expect(toggle(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggle(['a'], 'b')).toEqual(['a', 'b']);
  });
});

import { describe, expect, test } from 'bun:test';
import { describeFailure } from './unreachable.ts';

describe('describeFailure', () => {
  test('names the error and each cause beneath it, with error codes', () => {
    const root = Object.assign(new Error('getaddrinfo ENOTFOUND api.github.com'), {
      code: 'ENOTFOUND',
    });
    const error = new TypeError('fetch failed', { cause: root });
    expect(describeFailure(error)).toBe(
      'TypeError: fetch failed <- Error: getaddrinfo ENOTFOUND api.github.com (ENOTFOUND)',
    );
  });

  test('describes a thrown non-error value', () => {
    expect(describeFailure('boom')).toBe('boom');
  });
});

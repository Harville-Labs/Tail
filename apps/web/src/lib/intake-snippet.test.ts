import { describe, expect, test } from 'bun:test';
import { intakeSnippet } from './intake-snippet.ts';

describe('intake snippet', () => {
  test('posts to this instance with the key', () => {
    const html = intakeSnippet('https://tail.example.com/', 'tail_pk_abc');
    expect(html).toContain("fetch('https://tail.example.com/api/v1/intake'");
    expect(html).toContain("key: 'tail_pk_abc'");
  });
});

import { describe, expect, test } from 'bun:test';
import { curlExample, mcpClientConfig, tokenEndpoints, tokenExpiresAt } from './token-snippets.ts';

describe('API token snippets', () => {
  test('endpoints hang off the origin without doubling a trailing slash', () => {
    expect(tokenEndpoints('https://tail.example.com/')).toEqual({
      mcp: 'https://tail.example.com/mcp',
      rest: 'https://tail.example.com/api/v1',
    });
  });

  test('the MCP config is JSON with the endpoint and the bearer header', () => {
    const parsed = JSON.parse(mcpClientConfig('https://tail.example.com', 'tail_pat_abc'));
    expect(parsed).toEqual({
      mcpServers: {
        tail: {
          url: 'https://tail.example.com/mcp',
          headers: { Authorization: 'Bearer tail_pat_abc' },
        },
      },
    });
  });

  test('the curl example lists projects with the token', () => {
    expect(curlExample('http://localhost:5173', 'tail_pat_abc')).toBe(
      'curl -H "Authorization: Bearer tail_pat_abc" \\\n  http://localhost:5173/api/v1/projects',
    );
  });

  test('expiry choices turn into a date, never, or nothing for an unknown choice', () => {
    const now = new Date('2026-11-29T12:00:00Z');
    expect(tokenExpiresAt('30', now)).toEqual(new Date('2026-12-29T12:00:00Z'));
    expect(tokenExpiresAt('365', now)).toEqual(new Date('2027-11-29T12:00:00Z'));
    expect(tokenExpiresAt('never', now)).toBeNull();
    expect(tokenExpiresAt('7', now)).toBeUndefined();
  });
});

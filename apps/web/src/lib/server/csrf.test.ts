import { describe, expect, test } from 'bun:test';
import { crossSiteFormForbidden } from './csrf.ts';

const origin = 'https://tail.example';

function post(path: string, headers: Record<string, string>) {
  const url = new URL(path, origin);
  return crossSiteFormForbidden(new Request(url, { method: 'POST', headers }), url);
}

const form = { 'content-type': 'application/x-www-form-urlencoded' };

describe('crossSiteFormForbidden', () => {
  test('a form post from this origin passes and one from another origin or none is refused', () => {
    expect(post('/projects/new', { ...form, origin })).toBe(false);
    expect(post('/projects/new', { ...form, origin: 'https://evil.example' })).toBe(true);
    expect(post('/projects/new', form)).toBe(true);
    expect(post('/sign-in', { 'content-type': 'multipart/form-data; boundary=x' })).toBe(true);
  });

  test('JSON posts and reads are left to their own checks', () => {
    expect(post('/api/v1/intake', { 'content-type': 'application/json' })).toBe(false);
    const url = new URL('/projects', origin);
    expect(crossSiteFormForbidden(new Request(url), url)).toBe(false);
  });

  test('one-click unsubscribe and Slack requests may post from anywhere', () => {
    expect(post('/email/unsubscribe?token=t', form)).toBe(false);
    expect(post('/integrations/slack/interactions', form)).toBe(false);
    expect(post('/webhooks/github/0193a0d2-0000-7000-8000-000000000001', form)).toBe(false);
    expect(post('/email/unsubscribe-other', form)).toBe(true);
  });
});

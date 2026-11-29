import { describe, expect, test } from 'bun:test';
import { pageWidth } from './page-width.ts';

describe('page width', () => {
  test('lists, the board, milestones, cycles, reports, My issues, and the inbox use the whole window', () => {
    for (const route of [
      '/projects',
      '/projects/[key]',
      '/projects/[key]/board',
      '/projects/[key]/triage',
      '/projects/[key]/milestones/[id]',
      '/projects/[key]/cycles/[number]',
      '/projects/[key]/reports/[report]',
      '/my-issues/[[view]]',
      '/inbox',
    ]) {
      expect(pageWidth(route)).toBe('full');
    }
  });

  test('issues, settings, setup, and forms keep a readable width', () => {
    for (const route of [
      '/projects/[key]/issues/[number]',
      '/projects/[key]/issues/new',
      '/projects/[key]/settings/labels',
      '/settings/tokens',
      '/setup',
      '/projects/new',
      '/admin',
      null,
    ]) {
      expect(pageWidth(route)).toBe('reading');
    }
  });
});

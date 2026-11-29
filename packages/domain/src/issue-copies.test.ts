import { describe, expect, test } from 'bun:test';
import {
  readCopies,
  readDescription,
  sameCopies,
  withCopies,
  writeDescription,
} from './issue-copies.ts';

const tailId = '0193a0d2-0000-7000-8000-00000000000a';
const copies = ['https://github.com/acme/a/issues/12', 'https://gitlab.com/g/p/-/issues/5'];

describe('issue copies footer', () => {
  test('lists the other copies as full URLs after the body', () => {
    expect(withCopies('Steps', copies)).toBe(
      'Steps\n\n<!-- tail:copies -->\nAlso tracked in: https://github.com/acme/a/issues/12, https://gitlab.com/g/p/-/issues/5',
    );
  });

  test('no copies writes no footer', () => {
    expect(withCopies('Steps', [])).toBe('Steps');
    expect(writeDescription('Steps', { copies: [] })).toBe('Steps');
  });

  test('reading a written description gives back the body, marker, and copies', () => {
    for (const body of ['', 'Steps', 'Steps\n', 'Line one\r\nLine two\n\n', 'Also tracked in: x']) {
      expect(readDescription(writeDescription(body, { copies, tailId }))).toEqual({
        body,
        tailId,
        copies,
      });
      expect(readDescription(writeDescription(body, { copies }))).toEqual({
        body,
        tailId: null,
        copies,
      });
      expect(readCopies(withCopies(body, copies)).body).toBe(body);
    }
  });

  test('an edit made on the provider above the footer survives, and the footer stays out', () => {
    const written = writeDescription('Steps', { copies, tailId });
    const edited = written.replace('Steps', 'Steps, now with a screenshot');
    expect(readDescription(edited)).toEqual({
      body: 'Steps, now with a screenshot',
      tailId,
      copies,
    });
  });

  test('trailing whitespace a provider adds after the footer is ignored', () => {
    expect(readCopies(`${withCopies('Steps', copies)}\n`)).toEqual({ body: 'Steps', copies });
  });

  test('text that only looks like a footer stays in the body', () => {
    const text = 'Also tracked in: https://example.com/1';
    expect(readCopies(text)).toEqual({ body: text, copies: [] });
    const mid = `${withCopies('Steps', copies)}\n\nMore text`;
    expect(readCopies(mid)).toEqual({ body: mid, copies: [] });
  });

  test('copies compare by URL and order', () => {
    expect(sameCopies(copies, [...copies])).toBe(true);
    expect(sameCopies(copies, [...copies].reverse())).toBe(false);
    expect(sameCopies([], copies)).toBe(false);
  });
});

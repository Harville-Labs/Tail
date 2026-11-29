import { describe, expect, test } from 'bun:test';
import { keyFromRepository, keyProblem, nameFromRepository, suggestKey } from './project-key.ts';

describe('project key', () => {
  test('2 to 10 uppercase letters have no problem', () => {
    for (const key of ['AB', 'ACME', 'ABCDEFGHIJ']) expect(keyProblem(key)).toBeNull();
  });

  test('each kind of bad key gets its own message', () => {
    expect(keyProblem('')).toBe('Enter a key, like ACME.');
    expect(keyProblem('A')).toBe('Use at least 2 letters.');
    expect(keyProblem('ABCDEFGHIJK')).toBe('Use at most 10 letters.');
    expect(keyProblem('WEB2')).toBe('Use letters only, A to Z. No digits, spaces, or symbols.');
    expect(keyProblem('MY APP')).toBe('Use letters only, A to Z. No digits, spaces, or symbols.');
    expect(keyProblem('acme')).toBe('Use letters only, A to Z. No digits, spaces, or symbols.');
  });

  test('a one-word name suggests its first 4 letters', () => {
    expect(suggestKey('Tail')).toBe('TAIL');
    expect(suggestKey('marketing')).toBe('MARK');
    expect(suggestKey('Go')).toBe('GO');
  });

  test('a several-word name suggests its initials', () => {
    expect(suggestKey('Acme Web')).toBe('AW');
    expect(suggestKey('customer-facing billing API')).toBe('CFBA');
    expect(suggestKey('a b c d e f g h i j k l')).toBe('ABCDEFGHIJ');
  });

  test('accents are dropped and digits split words', () => {
    expect(suggestKey('Café')).toBe('CAFE');
    expect(suggestKey('Web 2 app')).toBe('WA');
  });

  test('a name with no usable letters suggests nothing', () => {
    expect(suggestKey('')).toBe('');
    expect(suggestKey('2024')).toBe('');
    expect(suggestKey('X')).toBe('X');
  });

  test('every suggestion of 2 or more letters is a valid key', () => {
    for (const name of ['Tail', 'Acme Web', 'Café', 'customer-facing billing API']) {
      expect(keyProblem(suggestKey(name))).toBeNull();
    }
  });
});

describe('project key from a repository', () => {
  test('a repository name becomes its key and a readable name', () => {
    expect(keyFromRepository('acme/tail', new Set())).toBe('TAIL');
    expect(keyFromRepository('acme/web-app', new Set())).toBe('WA');
    expect(keyFromRepository('acme/billingService', new Set())).toBe('BS');
    expect(nameFromRepository('acme/web-app')).toBe('Web app');
    expect(nameFromRepository('acme/billingService')).toBe('Billing service');
  });

  test('a key already in use gets a letter added', () => {
    expect(keyFromRepository('acme/tail', new Set(['TAIL']))).toBe('TAILA');
    expect(keyFromRepository('acme/tail', new Set(['TAIL', 'TAILA']))).toBe('TAILB');
  });

  test('a name with too few letters falls back to the owner, then to PROJ', () => {
    expect(keyFromRepository('acme/x', new Set())).toBe('AX');
    expect(keyFromRepository('9/2024', new Set())).toBe('PROJ');
  });

  test('the key always fits the 2 to 10 letter rule', () => {
    const long = 'acme/a-b-c-d-e-f-g-h-i-j-k';
    const taken = new Set(['ABCDEFGHIJ']);
    const key = keyFromRepository(long, taken);
    expect(keyProblem(key)).toBeNull();
    expect(taken.has(key)).toBe(false);
  });
});

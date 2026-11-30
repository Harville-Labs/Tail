import { describe, expect, test } from 'bun:test';
import { linkedReturn, welcomeNext, welcomePath, welcomeStepPath } from './welcome.ts';

const ORIGIN = 'https://tail.example';
const at = (path: string) => new URL(path, ORIGIN);

describe('the link-your-accounts detour', () => {
  test('a deep link to an issue survives sign-in, the step, and GitHub’s return', () => {
    const deepLink = '/projects/WA/issues/7?tab=activity';
    const gate = at(welcomePath(deepLink));
    const step = at(welcomeStepPath(welcomeNext(gate)));
    const back = at(linkedReturn(step.pathname + step.search, ORIGIN));
    expect(back.pathname).toBe('/welcome/accounts');
    expect(back.searchParams.get('linked')).toBe('github');
    expect(welcomeNext(back)).toBe(deepLink);
  });

  test('a next on another origin falls back to the projects list', () => {
    expect(welcomeNext(at('/welcome?next=https%3A%2F%2Fevil.example'))).toBe('/projects');
    expect(welcomeNext(at('/welcome?next=%2F%2Fevil.example'))).toBe('/projects');
    expect(linkedReturn('//evil.example/x', ORIGIN)).toBe('/projects?linked=github');
  });

  test('the step without a next continues to the projects list', () => {
    expect(welcomeNext(at('/welcome/accounts'))).toBe('/projects');
  });
});

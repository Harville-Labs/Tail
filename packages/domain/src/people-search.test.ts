import { describe, expect, test } from 'bun:test';
import {
  highlightRuns,
  matchPerson,
  PeopleQuery,
  queryTerms,
  rankPeople,
} from './people-search.ts';

const person = (name: string, email = `${name.split(' ')[0]?.toLowerCase()}@example.com`) => ({
  name,
  email,
});

const names = (query: string, people: { name: string; email: string }[], limit?: number) =>
  rankPeople(query, people, limit).map((p) => p.name);

describe('people search', () => {
  test('matching ignores case', () => {
    expect(matchPerson('ADA', person('ada lovelace'))).not.toBeNull();
    expect(matchPerson('ada', person('ADA LOVELACE'))).not.toBeNull();
  });

  test('a substring outranks letters in order with gaps', () => {
    const people = [person('Grace Hopper', 'gh@example.com'), person('Barbara Liskov')];
    expect(names('bar', people)).toEqual(['Barbara Liskov']);
    expect(names('gper', [person('Ginny Paper'), person('Ada Gpermann')])).toEqual([
      'Ada Gpermann',
      'Ginny Paper',
    ]);
  });

  test('a prefix outranks a word start, which outranks the middle of a word', () => {
    const people = [person('Maria Lin'), person('Linus Torvalds'), person('Colin Kay')];
    expect(names('lin', people)).toEqual(['Linus Torvalds', 'Maria Lin', 'Colin Kay']);
  });

  test('each word may match a different part, in any form', () => {
    const people = [person('Alan Turing'), person('Ada Lovelace'), person('Adele Vance')];
    expect(names('ada lv', people)).toEqual(['Ada Lovelace', 'Adele Vance']);
  });

  test('every word must match the name or the email', () => {
    expect(matchPerson('ada zz', person('Ada Lovelace'))).toBeNull();
    expect(
      matchPerson('ada countess', person('Ada Lovelace', 'countess@example.com')),
    ).not.toBeNull();
  });

  test('a whole name typed out beats the same words found apart', () => {
    const people = [person('Lovelace Ada'), person('Ada Lovelace')];
    expect(names('ada lovelace', people)).toEqual(['Ada Lovelace', 'Lovelace Ada']);
  });

  test('an exact email comes first', () => {
    const people = [person('Ada Lovelace', 'ada.l@example.com'), person('Ada', 'ada@example.com')];
    expect(names('ada@example.com', people)[0]).toBe('Ada');
  });

  test('ties keep the order they came in, so recent people stay first', () => {
    const people = [person('Sam Ortiz'), person('Sam Okafor'), person('Sam Oduya')];
    expect(names('sam', people)).toEqual(['Sam Ortiz', 'Sam Okafor', 'Sam Oduya']);
  });

  test('an empty search keeps everyone in order, up to the limit', () => {
    const people = Array.from({ length: 30 }, (_, i) => person(`Person ${i}`));
    expect(names('  ', people, 20)).toEqual(people.slice(0, 20).map((p) => p.name));
  });

  test('the match says which characters to highlight', () => {
    const match = matchPerson('ada lv', person('Ada Lovelace'));
    expect(match?.name).toEqual([0, 1, 2, 4, 6]);
    expect(highlightRuns('Ada Lovelace', match?.name ?? [])).toEqual([
      { text: 'Ada', hit: true },
      { text: ' ', hit: false },
      { text: 'L', hit: true },
      { text: 'o', hit: false },
      { text: 'v', hit: true },
      { text: 'elace', hit: false },
    ]);
  });

  test('a word found only in the email highlights the email', () => {
    const match = matchPerson('countess', person('Ada Lovelace', 'countess@example.com'));
    expect(match?.name).toEqual([]);
    expect(match?.email).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  test('a search is split into at most eight words and capped in length', () => {
    expect(queryTerms(' a b  c d e f g h i j ')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    expect(PeopleQuery.safeParse('x'.repeat(100)).success).toBe(true);
    expect(PeopleQuery.safeParse('x'.repeat(101)).success).toBe(false);
  });
});

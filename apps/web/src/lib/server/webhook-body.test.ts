import { describe, expect, test } from 'bun:test';
import { notJson } from './webhook-body.ts';

const typed = (type: string) => new Headers({ 'content-type': type });

describe('webhook body type', () => {
  test('a form-encoded GitHub delivery is refused with how to switch it to JSON', () => {
    expect(notJson('github', typed('application/x-www-form-urlencoded'))).toContain(
      'set Content type back to application/json',
    );
  });

  test('JSON passes, with or without a charset', () => {
    expect(notJson('github', typed('application/json'))).toBeNull();
    expect(notJson('gitlab', typed('application/json; charset=utf-8'))).toBeNull();
  });
});

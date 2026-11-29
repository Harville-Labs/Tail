import { describe, expect, test } from 'bun:test';
import type { ActorRef, UserId } from '@tail/domain';
import { statusRef } from '@tail/domain/testing';
import { describeEvents, type EventInput } from './activity.ts';

const ada = '0190f5a0-0000-7000-8000-00000000000a' as UserId;
const bob = '0190f5a0-0000-7000-8000-00000000000b' as UserId;
const names = {
  users: new Map([
    [ada, 'Ada Lovelace'],
    [bob, 'Bob Ross'],
  ]),
};
const at = new Date('2026-11-20T10:00:00Z');
const byAda: ActorRef = { kind: 'user', userId: ada };

const event = (kind: EventInput['kind'], payload: Record<string, unknown> = {}): EventInput => ({
  id: 'e1',
  actor: byAda,
  kind,
  payload,
  createdAt: at,
});

describe('activity', () => {
  test('one line per changed field, with readable values', () => {
    const entries = describeEvents(
      [
        event('issue.updated', {
          changes: {
            status: { from: statusRef('Todo'), to: statusRef('In progress') },
            priority: { from: 'none', to: 'urgent' },
            body: { edited: true },
          },
        }),
      ],
      names,
    );
    expect(entries.map((e) => `${e.actor} ${e.text}`)).toEqual([
      'Ada Lovelace changed status from Todo to In progress',
      'Ada Lovelace changed priority from No priority to Urgent',
      'Ada Lovelace edited the description',
    ]);
  });

  test('assignee changes name the people involved', () => {
    const lines = (from: unknown, to: unknown) =>
      describeEvents([event('issue.updated', { changes: { assigneeId: { from, to } } })], names)[0]
        ?.text;
    expect(lines(null, bob)).toBe('assigned Bob Ross');
    expect(lines(bob, null)).toBe('removed the assignee');
    expect(lines(bob, ada)).toBe('changed the assignee from Bob Ross to Ada Lovelace');
  });

  test('labels, intake, and unknown users read plainly', () => {
    const entries = describeEvents(
      [
        { ...event('issue.created'), actor: { kind: 'intake', intakeKeyId: 'k' as never } },
        {
          ...event('issue.updated', { changes: { labels: { from: [], to: ['bug', 'ui'] } } }),
          actor: { kind: 'user', userId: '0190f5a0-0000-7000-8000-0000000000ff' as UserId },
        },
      ],
      names,
    );
    expect(entries.map((e) => `${e.actor} ${e.text}`)).toEqual([
      'Feedback form opened this issue',
      'A former member changed labels from none to bug, ui',
    ]);
  });

  test('a status sync moved for a pull request names it', () => {
    const entries = describeEvents(
      [
        {
          ...event('issue.updated', {
            changes: { status: { from: statusRef('In review'), to: statusRef('Done') } },
            reason: { pullRequest: { number: 12, url: 'https://x.test/pull/12', state: 'merged' } },
          }),
          actor: { kind: 'sync', integrationId: 'i' as never },
        },
      ],
      { ...names, integrations: new Map([['i', 'GitHub acme/app']]) },
    );
    expect(entries.map((e) => `${e.actor} ${e.text}`)).toEqual([
      'GitHub acme/app changed status from In review to Done because #12 was merged',
    ]);
  });

  test('an unlinked issue says its provider copy is gone', () => {
    const [entry] = describeEvents([event('sync.unlinked', { externalNumber: 12 })], names);
    expect(entry?.text).toBe(
      'unlinked this issue: its copy #12 was deleted, moved, or made private on the provider',
    );
    const [moved] = describeEvents(
      [event('sync.unlinked', { externalNumber: 12, reason: 'transferred' })],
      names,
    );
    expect(moved?.text).toBe(
      'unlinked this issue: its copy #12 was moved to a repository this project does not sync',
    );
  });

  test('comment edits and deletes, and a followed transfer, read as sentences', () => {
    const text = (kind: Parameters<typeof event>[0], payload: Record<string, unknown> = {}) =>
      describeEvents([event(kind, payload)], names)[0]?.text;
    expect(text('comment.edited')).toBe('edited a comment');
    expect(text('comment.deleted')).toBe('deleted a comment');
    expect(text('sync.transferred', { repo: 'acme/b', externalNumber: 5 })).toBe(
      'followed its copy, moved to acme/b#5',
    );
  });

  test('milestone, due date, and estimate changes read as sentences', () => {
    const line = (field: string, from: unknown, to: unknown) =>
      describeEvents([event('issue.updated', { changes: { [field]: { from, to } } })], names)[0]
        ?.text;
    const v1 = { id: 'm1', title: 'v1.0' };
    const v2 = { id: 'm2', title: 'v2.0' };
    expect(line('milestone', null, v1)).toBe('added this to milestone v1.0');
    expect(line('milestone', v1, v2)).toBe('moved this from milestone v1.0 to v2.0');
    expect(line('milestone', v1, null)).toBe('removed this from milestone v1.0');
    expect(line('dueDate', null, '2026-12-01')).toBe('set the due date to Dec 1, 2026');
    expect(line('dueDate', '2026-12-01', null)).toBe('removed the due date');
    expect(line('estimate', null, 3)).toBe('set the estimate to 3 pts');
    expect(line('estimate', 3, 1)).toBe('set the estimate to 1 pt');
    expect(line('estimate', 3, null)).toBe('removed the estimate');
  });

  test('a relation event reads as one line naming the other issue', () => {
    const [entry] = describeEvents(
      [
        event('issue.related', {
          relation: 'parent',
          action: 'added',
          issue: { id: '0190f5a0-0000-7000-8000-000000000001', key: 'TAIL-1' },
        }),
      ],
      names,
    );
    expect(`${entry?.actor} ${entry?.text}`).toBe(
      'Ada Lovelace made this issue a sub-issue of TAIL-1',
    );
  });

  test('cycle changes name the cycles, and Tail says why it moved an issue on', () => {
    const one = { id: 'c1', number: 3, name: '' };
    const two = { id: 'c2', number: 4, name: 'Launch' };
    const entries = describeEvents(
      [
        event('issue.updated', { changes: { cycle: { from: null, to: one } } }),
        {
          ...event('issue.updated', {
            changes: { cycle: { from: one, to: two } },
            reason: { cycleEnded: true },
          }),
          actor: { kind: 'system' },
        },
        event('issue.updated', { changes: { cycle: { from: two, to: null } } }),
      ],
      names,
    );
    expect(entries.map((e) => `${e.actor} ${e.text}`)).toEqual([
      'Ada Lovelace added this to Cycle 3',
      'Tail moved this from Cycle 3 to Cycle 4: Launch because the cycle ended with it still open',
      'Ada Lovelace removed this from Cycle 4: Launch',
    ]);
  });
});

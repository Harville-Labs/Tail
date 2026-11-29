import { describe, expect, test } from 'bun:test';
import { HEARTBEAT, sseEvent } from './sse.ts';

describe('server-sent events', () => {
  test('a change is one event with the ids as JSON', () => {
    const change = { projectId: 'p1', issueId: 'i1' } as never;
    expect(sseEvent({ kind: 'change', change })).toBe(
      'event: change\ndata: {"projectId":"p1","issueId":"i1"}\n\n',
    );
  });

  test('ready, resync, and the heartbeat are complete events or comments', () => {
    expect(sseEvent({ kind: 'ready' })).toBe('event: ready\ndata: {}\n\n');
    expect(sseEvent({ kind: 'resync' })).toBe('event: resync\ndata: {}\n\n');
    expect(HEARTBEAT).toStartWith(':');
    expect(HEARTBEAT).toEndWith('\n\n');
  });
});

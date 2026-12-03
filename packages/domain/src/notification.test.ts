import { describe, expect, test } from 'bun:test';
import { type IntakeMeta, intakeMetaEntries } from './issue.ts';
import { type NotificationInput, renderNotification } from './notification.ts';
import { statusRef } from './testing.ts';

const feedback: NotificationInput = {
  issue: {
    key: 'TAIL-12',
    title: 'Checkout button does nothing',
    status: statusRef('Triage'),
    type: 'feedback',
    source: 'intake',
    milestone: null,
    dueDate: null,
    intakeMeta: null,
  },
  project: { key: 'TAIL', name: 'Shop' },
  issueUrl: 'https://tail.example/projects/TAIL/issues/12',
  links: [],
};

describe('renderNotification', () => {
  test('a feedback issue names the form as its reporter and links to Tail', () => {
    expect(renderNotification(feedback)).toEqual({
      heading: 'New feedback in Shop',
      key: 'TAIL-12',
      title: 'Checkout button does nothing',
      url: 'https://tail.example/projects/TAIL/issues/12',
      fields: [
        { label: 'Status', value: 'Triage' },
        { label: 'Type', value: 'Feedback' },
        { label: 'Reported', value: 'via feedback form' },
      ],
      links: [],
      fallback: 'New feedback in Shop: TAIL-12 Checkout button does nothing',
    });
  });

  test('a milestone and due date are shown when the issue has them', () => {
    const message = renderNotification({
      ...feedback,
      issue: { ...feedback.issue, milestone: { title: 'v1.0' }, dueDate: '2026-12-01' },
    });
    expect(message.fields.slice(3)).toEqual([
      { label: 'Milestone', value: 'v1.0' },
      { label: 'Due', value: 'Dec 1, 2026' },
    ]);
  });

  test('linked issues and pull requests are listed with their kind, state, and URL', () => {
    const message = renderNotification({
      ...feedback,
      links: [
        {
          provider: 'github',
          kind: 'issue',
          state: null,
          repo: 'acme/shop',
          externalNumber: 7,
          externalUrl: 'https://github.com/acme/shop/issues/7',
        },
        {
          provider: 'gitlab',
          kind: 'issue',
          state: null,
          repo: 'acme/web',
          externalNumber: null,
          externalUrl: 'https://gitlab.com/acme/web/-/issues/3',
        },
        {
          provider: 'github',
          kind: 'pull_request',
          state: 'merged',
          repo: 'acme/shop',
          externalNumber: 12,
          externalUrl: 'https://github.com/acme/shop/pull/12',
        },
      ],
    });
    expect(message.links).toEqual([
      { label: 'GitHub acme/shop#7', url: 'https://github.com/acme/shop/issues/7' },
      { label: 'GitLab acme/web', url: 'https://gitlab.com/acme/web/-/issues/3' },
      {
        label: 'GitHub pull request acme/shop#12 (merged)',
        url: 'https://github.com/acme/shop/pull/12',
      },
    ]);
  });

  test('an issue from elsewhere says where it came from and shows its current status', () => {
    const message = renderNotification({
      ...feedback,
      issue: { ...feedback.issue, source: 'slack', type: 'bug', status: statusRef('In progress') },
    });
    expect(message.heading).toBe('New issue in Shop');
    expect(message.fields).toEqual([
      { label: 'Status', value: 'In progress' },
      { label: 'Type', value: 'Bug' },
      { label: 'Reported', value: 'via Slack' },
    ]);
  });
});

describe('renderNotification intake meta', () => {
  const withMeta = (meta: IntakeMeta): NotificationInput => ({
    ...feedback,
    issue: { ...feedback.issue, intakeMeta: intakeMetaEntries(meta) },
  });

  test('a feedback form’s meta follows the base fields in the form’s order, with readable labels', () => {
    const fields = renderNotification(
      withMeta({ page: '/checkout', verified: 'yes', recentPages: '/cart > /checkout' }),
    ).fields;

    expect(fields.slice(3)).toEqual([
      { label: 'Page', value: '/checkout' },
      { label: 'Verified', value: 'yes' },
      { label: 'Recent pages', value: '/cart > /checkout' },
    ]);
  });

  test('meta shows at most four fields, so Slack stays within ten per message', () => {
    const meta = { a: '1', b: '2', c: '3', d: '4', e: '5' };

    expect(renderNotification(withMeta(meta)).fields.map((field) => field.label)).toEqual([
      'Status',
      'Type',
      'Reported',
      'A',
      'B',
      'C',
      'D',
    ]);
  });

  test('a long meta value is cut to 100 characters with an ellipsis', () => {
    const field = renderNotification(withMeta({ page: 'x'.repeat(300) })).fields[3];

    expect(field?.value).toHaveLength(100);
    expect(field?.value.endsWith('…')).toBe(true);
  });

  test('a null meta value is shown as none', () => {
    expect(renderNotification(withMeta({ page: null })).fields.at(-1)).toEqual({
      label: 'Page',
      value: 'none',
    });
  });

  test('a blank value or a punctuation-only name is skipped, so Discord never gets an empty field', () => {
    const fields = renderNotification(withMeta({ page: '  ', _: 'x', '-': 'y', build: 42 })).fields;

    expect(fields.slice(3)).toEqual([{ label: 'Build', value: '42' }]);
  });
});

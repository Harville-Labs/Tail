import { describe, expect, test } from 'bun:test';
import { fakeProvider } from '../sync/fake-provider.ts';
import { withAttachmentLinks } from './attachment-links.ts';
import { providerRegistry } from './registry.ts';

const origin = 'https://tail.example.com';
const link = '![shot](/attachments/0193a0d2-0000-7000-8000-00000000000a/shot.png)';
const connection = {
  baseUrl: 'https://api.github.com',
  repo: 'acme/app',
  auth: { kind: 'token' as const, token: 't' },
};

describe('attachment links across sync', () => {
  test('the provider gets absolute links and Tail reads back the relative ones it stored', async () => {
    const fake = fakeProvider();
    const github = withAttachmentLinks(providerRegistry({ github: fake.provider }), origin).get(
      'github',
    );
    const created = await github.createIssue({
      connection,
      fields: {
        title: 'Bug',
        body: `See ${link}`,
        state: 'open',
        labels: [],
        closeReason: null,
        milestone: null,
        dueDate: null,
        estimate: null,
      },
      tailId: '0193a0d2-0000-7000-8000-00000000000b',
      copies: [],
      milestoneId: null,
    });
    expect(fake.issues.get(created.externalId)?.fields.body).toBe(
      `See ![shot](${origin}/attachments/0193a0d2-0000-7000-8000-00000000000a/shot.png)`,
    );
    expect(created.fields.body).toBe(`See ${link}`);
    expect(
      (await github.getIssue({ connection, externalId: created.externalId }))?.fields.body,
    ).toBe(`See ${link}`);
    const comment = await github.createComment({
      connection,
      issueExternalId: created.externalId,
      body: link,
      tailId: '0193a0d2-0000-7000-8000-00000000000c',
    });
    expect(comment.body).toBe(link);
    const [listed] = await github.listComments({ connection, issueExternalId: created.externalId });
    expect(listed?.body).toBe(link);
  });
});

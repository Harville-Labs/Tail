import { describe, expect, test } from 'bun:test';
import { createUser, type TestDb, testDatabaseUrl, useTestDatabase } from '@tail/server/testing';
import { deleteComment, updateComment } from './comment-resources.ts';
import { createComment, listComments } from './resources.ts';
import { Comment, CommentList, ErrorBody } from './schemas.ts';
import { caller, documented } from './testing.ts';

async function setup({ db, services }: TestDb) {
  const owner = await createUser(db, { name: 'Owner' });
  const member = await createUser(db, { name: 'Member' });
  const project = await services.projects.create(owner, { key: 'TAIL', name: 'Tail' });
  await services.memberships.add(owner, project.id, { email: member.email, role: 'member' });
  await services.issues.create(owner, project.id, { title: 'Discuss' });
  const token = (await services.apiTokens.create(owner, { name: 'cli' })).token;
  const memberToken = (await services.apiTokens.create(member, { name: 'cli' })).token;
  return { token, memberToken };
}

describe.skipIf(!testDatabaseUrl)('REST API v1 comment edit and delete', () => {
  const t = useTestDatabase();
  const call = caller(() => t().services);
  const params = { key: 'TAIL-1' };

  test('a comment round-trips through create, edit, and delete', async () => {
    const { token } = await setup(t());
    const posted = await call(createComment, {
      method: 'POST',
      token,
      params,
      body: { body: 'Typo' },
    });
    const comment = await documented(posted, Comment);

    const patched = await call(updateComment, {
      method: 'PATCH',
      token,
      params: { id: comment.id },
      body: { body: 'Fixed' },
    });
    expect(patched.status).toBe(200);
    expect((await documented(patched, Comment)).body).toBe('Fixed');

    const deleted = await call(deleteComment, {
      method: 'DELETE',
      token,
      params: { id: comment.id },
    });
    expect(deleted.status).toBe(204);
    const list = await documented(await call(listComments, { token, params }), CommentList);
    expect(list.comments).toEqual([]);
  });

  test("a member may not edit or delete the owner's comment", async () => {
    const { token, memberToken } = await setup(t());
    const posted = await call(createComment, {
      method: 'POST',
      token,
      params,
      body: { body: 'Mine' },
    });
    const { id } = await documented(posted, Comment);

    const patched = await call(updateComment, {
      method: 'PATCH',
      token: memberToken,
      params: { id },
      body: { body: 'Theirs' },
    });
    expect(patched.status).toBe(403);
    expect((await documented(patched, ErrorBody)).error.message).toContain('your own comments');
    const deleted = await call(deleteComment, {
      method: 'DELETE',
      token: memberToken,
      params: { id },
    });
    expect(deleted.status).toBe(403);
  });

  test('an id that is not a comment id is a 422', async () => {
    const { token } = await setup(t());
    const response = await call(deleteComment, { method: 'DELETE', token, params: { id: 'nope' } });
    expect(response.status).toBe(422);
  });
});

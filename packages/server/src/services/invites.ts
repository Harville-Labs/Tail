import { createHash } from 'node:crypto';
import type { Actor, ProjectId, ProjectInviteId, ProjectRole, UserId } from '@tail/domain';
import { and, asc, eq, gt } from 'drizzle-orm';
import type { z } from 'zod';
import { randomToken } from '../crypto.ts';
import { memberships, projectInvites, projects, user } from '../db/schema/index.ts';
import { enqueueAccountEmail } from '../mail/email.ts';
import { renderAccountEmail } from '../mail/render.ts';
import { authorize, requireUser, type ServiceContext } from './context.ts';
import { NotFoundError, parseInput } from './errors.ts';
import { AddMemberInput, type MembershipService, type MemberView } from './memberships.ts';

const INVITE_DAYS = 14;

export type InviteView = {
  id: ProjectInviteId;
  email: string;
  role: ProjectRole;
  expiresAt: Date;
};

export type AddOrInviteResult =
  | { kind: 'member'; member: MemberView }
  | { kind: 'invited'; invite: InviteView };

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export function inviteService(ctx: ServiceContext, members: MembershipService) {
  const { db } = ctx;

  async function findLive(token: string) {
    const [row] = await db
      .select({ invite: projectInvites, projectKey: projects.key, projectName: projects.name })
      .from(projectInvites)
      .innerJoin(projects, eq(projects.id, projectInvites.projectId))
      .where(
        and(eq(projectInvites.tokenHash, hash(token)), gt(projectInvites.expiresAt, new Date())),
      );
    return row ?? null;
  }

  return {
    /**
     * Adds someone who has an account. With SMTP configured, an email with no account gets an
     * invite link instead; inviting the same email again sends a fresh link.
     */
    async addOrInvite(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof AddMemberInput>,
    ): Promise<AddOrInviteResult> {
      const { project } = await authorize(db, actor, projectId, 'member.manage');
      const data = parseInput(AddMemberInput, input);
      const [existing] = await db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.email, data.email));
      if (existing || !ctx.config.mail) {
        return { kind: 'member', member: await members.add(actor, projectId, data) };
      }
      const token = randomToken('tail_inv_', 32);
      const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000);
      const values = {
        projectId,
        email: data.email,
        role: data.role,
        tokenHash: hash(token),
        invitedBy: actor.kind === 'user' ? actor.userId : null,
        expiresAt,
      };
      const [row] = await db
        .insert(projectInvites)
        .values(values)
        .onConflictDoUpdate({
          target: [projectInvites.projectId, projectInvites.email],
          set: {
            role: values.role,
            tokenHash: values.tokenHash,
            invitedBy: values.invitedBy,
            expiresAt,
          },
        })
        .returning();
      if (!row) throw new Error('Saving the invite returned no row.');
      const inviter = actor.kind === 'user' ? await nameOf(actor.userId) : null;
      await enqueueAccountEmail(
        ctx.jobs,
        ctx.secrets,
        data.email,
        renderAccountEmail({
          subject: `You're invited to ${project.name} on Tail`,
          intro: `${inviter ?? 'Someone'} invited you to join ${project.name} on Tail as a ${data.role}.`,
          action: 'Accept the invitation',
          url: `${ctx.config.origin}/invite/${token}`,
          outro: `The link works for ${INVITE_DAYS} days. If you weren't expecting this, ignore this email.`,
        }),
      );
      return {
        kind: 'invited',
        invite: { id: row.id, email: row.email, role: row.role, expiresAt: row.expiresAt },
      };
    },

    async list(actor: Actor, projectId: ProjectId): Promise<InviteView[]> {
      await authorize(db, actor, projectId, 'member.manage');
      return db
        .select({
          id: projectInvites.id,
          email: projectInvites.email,
          role: projectInvites.role,
          expiresAt: projectInvites.expiresAt,
        })
        .from(projectInvites)
        .where(eq(projectInvites.projectId, projectId))
        .orderBy(asc(projectInvites.email));
    },

    async revoke(actor: Actor, projectId: ProjectId, inviteId: ProjectInviteId): Promise<void> {
      await authorize(db, actor, projectId, 'member.manage');
      await db
        .delete(projectInvites)
        .where(and(eq(projectInvites.id, inviteId), eq(projectInvites.projectId, projectId)));
    },

    /** What an invite link offers, for the page that accepts it. Null for a used or expired link. */
    async preview(
      token: string,
    ): Promise<{ projectName: string; email: string; role: ProjectRole } | null> {
      const row = await findLive(token);
      return row
        ? { projectName: row.projectName, email: row.invite.email, role: row.invite.role }
        : null;
    },

    /** Joins the signed-in user to the invite's project. The link itself is the proof of the invite. */
    async accept(actor: Actor, token: string): Promise<{ projectKey: string }> {
      const me = requireUser(actor, 'accept an invite');
      const row = await findLive(token);
      if (!row)
        throw new NotFoundError(
          'This invite link was used, revoked, or has expired. Ask for a new one.',
        );
      await db.transaction(async (tx) => {
        await tx
          .insert(memberships)
          .values({ projectId: row.invite.projectId, userId: me.userId, role: row.invite.role })
          .onConflictDoNothing();
        await tx.delete(projectInvites).where(eq(projectInvites.id, row.invite.id));
      });
      return { projectKey: row.projectKey };
    },
  };

  async function nameOf(userId: UserId) {
    const [row] = await db.select({ name: user.name }).from(user).where(eq(user.id, userId));
    return row?.name ?? null;
  }
}

export type InviteService = ReturnType<typeof inviteService>;

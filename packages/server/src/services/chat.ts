import type {
  Actor,
  ChatProvider,
  ChatWorkspaceId,
  ProjectId,
  UserActor,
  UserId,
} from '@tail/domain';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { chatUserLinks, chatWorkspaces, user } from '../db/schema/index.ts';
import { authorize, requireUser, type ServiceContext } from './context.ts';
import { NotFoundError, parseInput } from './errors.ts';

export const InstallWorkspaceInput = z.object({
  provider: z.enum(['slack', 'discord']),
  externalId: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(200),
  botToken: z.string().min(1).max(500),
});

export type ChatWorkspaceView = {
  id: ChatWorkspaceId;
  provider: ChatProvider;
  externalId: string;
  name: string;
};

/** An installed workspace with its bot token opened, for code that calls the chat provider. */
export type ChatWorkspace = ChatWorkspaceView & { botToken: string | null };

export function chatService(ctx: ServiceContext) {
  const { db, secrets } = ctx;

  async function actorFor(userId: UserId, provider: ChatProvider): Promise<UserActor | null> {
    const [row] = await db
      .select({ id: user.id, instanceRole: user.instanceRole })
      .from(user)
      .where(eq(user.id, userId));
    if (!row) return null;
    return {
      kind: 'user',
      userId: row.id,
      instanceRole: row.instanceRole,
      via: provider,
      scopes: ['read', 'write'],
    };
  }

  async function saveLink(workspace: ChatWorkspaceView, externalUserId: string, userId: UserId) {
    await db
      .insert(chatUserLinks)
      .values({ provider: workspace.provider, workspaceId: workspace.id, externalUserId, userId })
      .onConflictDoUpdate({
        target: [chatUserLinks.provider, chatUserLinks.workspaceId, chatUserLinks.externalUserId],
        set: { userId, updatedAt: new Date() },
      });
  }

  async function findWorkspace(
    provider: ChatProvider,
    externalId: string,
  ): Promise<ChatWorkspace | null> {
    const [row] = await db
      .select()
      .from(chatWorkspaces)
      .where(and(eq(chatWorkspaces.provider, provider), eq(chatWorkspaces.externalId, externalId)));
    if (!row) return null;
    return {
      id: row.id,
      provider: row.provider,
      externalId: row.externalId,
      name: row.name,
      botToken: row.botTokenCiphertext ? secrets.open(row.botTokenCiphertext) : null,
    };
  }

  return {
    /** Saves the bot token from an OAuth install. Installing the same workspace again replaces it. */
    async install(
      actor: Actor,
      projectId: ProjectId,
      input: z.input<typeof InstallWorkspaceInput>,
    ): Promise<ChatWorkspaceView> {
      await authorize(db, actor, projectId, 'notification.manage');
      const installer = requireUser(actor, 'connect a chat workspace');
      const data = parseInput(InstallWorkspaceInput, input);
      const values = {
        provider: data.provider,
        externalId: data.externalId,
        name: data.name,
        botTokenCiphertext: secrets.seal(data.botToken),
        installedBy: installer.userId,
      };
      const [row] = await db
        .insert(chatWorkspaces)
        .values(values)
        .onConflictDoUpdate({
          target: [chatWorkspaces.provider, chatWorkspaces.externalId],
          set: { ...values, updatedAt: new Date() },
        })
        .returning();
      if (!row) throw new Error('Saving the chat workspace returned no row.');
      return { id: row.id, provider: row.provider, externalId: row.externalId, name: row.name };
    },

    /** Workspaces connected to this Tail instance, which any project's channels may use. */
    async listWorkspaces(actor: Actor, projectId: ProjectId): Promise<ChatWorkspaceView[]> {
      await authorize(db, actor, projectId, 'notification.manage');
      return db
        .select({
          id: chatWorkspaces.id,
          provider: chatWorkspaces.provider,
          externalId: chatWorkspaces.externalId,
          name: chatWorkspaces.name,
        })
        .from(chatWorkspaces)
        .orderBy(asc(chatWorkspaces.name));
    },

    /** For signed chat requests: the workspace they came from, or null if it isn't installed. */
    findWorkspace,

    /**
     * For signed chat requests from a provider with no install step, like a Discord
     * application: its workspace, created without a bot token on first use.
     */
    async ensureWorkspace(
      provider: ChatProvider,
      externalId: string,
      name: string,
    ): Promise<ChatWorkspace> {
      await db
        .insert(chatWorkspaces)
        .values({ provider, externalId, name })
        .onConflictDoNothing({ target: [chatWorkspaces.provider, chatWorkspaces.externalId] });
      const workspace = await findWorkspace(provider, externalId);
      if (!workspace) throw new Error('Saving the chat workspace returned no row.');
      return workspace;
    },

    /** The Tail user a chat user is linked to, acting through that chat. */
    async linkedActor(
      workspace: ChatWorkspaceView,
      externalUserId: string,
    ): Promise<UserActor | null> {
      const [link] = await db
        .select({ userId: chatUserLinks.userId })
        .from(chatUserLinks)
        .where(
          and(
            eq(chatUserLinks.provider, workspace.provider),
            eq(chatUserLinks.workspaceId, workspace.id),
            eq(chatUserLinks.externalUserId, externalUserId),
          ),
        );
      return link ? actorFor(link.userId, workspace.provider) : null;
    },

    /**
     * Links a chat user to the Tail user with the same email. Both sides must have verified
     * it: the chat provider says so, and Tail only trusts emails it has verified itself.
     */
    async linkByVerifiedEmail(
      workspace: ChatWorkspaceView,
      externalUserId: string,
      email: string,
    ): Promise<UserActor | null> {
      const [row] = await db
        .select({ id: user.id })
        .from(user)
        .where(
          and(sql`lower(${user.email}) = ${email.toLowerCase()}`, eq(user.emailVerified, true)),
        );
      if (!row) return null;
      await saveLink(workspace, externalUserId, row.id);
      return actorFor(row.id, workspace.provider);
    },

    /** Links a chat user to the signed-in Tail user, after a signed link proved the chat side. */
    async linkToMe(
      actor: Actor,
      workspaceId: ChatWorkspaceId,
      externalUserId: string,
    ): Promise<ChatWorkspaceView> {
      const me = requireUser(actor, 'link a chat account');
      const [row] = await db
        .select({
          id: chatWorkspaces.id,
          provider: chatWorkspaces.provider,
          externalId: chatWorkspaces.externalId,
          name: chatWorkspaces.name,
        })
        .from(chatWorkspaces)
        .where(eq(chatWorkspaces.id, workspaceId));
      if (!row) throw new NotFoundError('That chat workspace is no longer connected to Tail.');
      await saveLink(row, externalUserId, me.userId);
      return row;
    },
  };
}

export type ChatService = ReturnType<typeof chatService>;

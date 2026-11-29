import type { IntakeKeyId, IntegrationId, ProjectId, UserId } from './ids.ts';
import type { ApiScope } from './permissions.ts';
import type { InstanceRole } from './roles.ts';

export type UserActor = {
  kind: 'user';
  userId: UserId;
  instanceRole: InstanceRole;
  via: 'web' | 'api' | 'mcp' | 'slack' | 'discord';
  scopes: readonly ApiScope[];
};
export type IntakeActor = { kind: 'intake'; intakeKeyId: IntakeKeyId; projectId: ProjectId };
export type SyncActor = { kind: 'sync'; integrationId: IntegrationId; projectId: ProjectId };
export type Actor = UserActor | IntakeActor | SyncActor;

export type ActorRef =
  | { kind: 'user'; userId: UserId }
  | { kind: 'intake'; intakeKeyId: IntakeKeyId }
  | { kind: 'sync'; integrationId: IntegrationId };

export function actorRef(actor: Actor): ActorRef {
  switch (actor.kind) {
    case 'user':
      return { kind: 'user', userId: actor.userId };
    case 'intake':
      return { kind: 'intake', intakeKeyId: actor.intakeKeyId };
    case 'sync':
      return { kind: 'sync', integrationId: actor.integrationId };
    default: {
      const _exhaustive: never = actor;
      throw new Error(`Unhandled actor ${JSON.stringify(_exhaustive)}`);
    }
  }
}

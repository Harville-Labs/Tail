import type { UserActor } from '@tail/domain';

declare global {
  namespace App {
    interface Locals {
      session: { actor: UserActor; name: string; email: string } | null;
    }
    interface Error {
      message: string;
    }
  }
}

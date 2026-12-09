import type { Session } from "next-auth";

const SYSTEM_MANAGER = "System Manager";

export class ForbiddenError extends Error {
  readonly status = 403;

  constructor(message = "Forbidden") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export function isSystemManager(session: Session): boolean {
  const roles = session.user.roles ?? [];
  return roles.includes(SYSTEM_MANAGER);
}

export function requireSystemManager(session: Session): void {
  if (!isSystemManager(session)) {
    throw new ForbiddenError("System Manager role required");
  }
}

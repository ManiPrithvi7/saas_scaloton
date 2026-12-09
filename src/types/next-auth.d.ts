import "next-auth";
import "next-auth/jwt";
import type { OrgRole } from "@/lib/team/roles";

declare module "next-auth" {
  interface Session {
    user: {
      id?: string;
      email?: string | null;
      name?: string | null;
      image?: string | null;
      erpnextUserId?: string | null;
      roles?: string[];
      orgId?: string;
      orgRole?: OrgRole;
      activeOrgId?: string;
    };
  }

  interface User {
    id: string;
    email: string;
    name: string;
    erpnextUserId?: string | null;
    roles?: string[];
    orgId?: string;
    orgRole?: OrgRole;
    activeOrgId?: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id?: string;
    erpnextUserId?: string | null;
    roles?: string[];
    orgId?: string;
    orgRole?: OrgRole;
    activeOrgId?: string;
  }
}

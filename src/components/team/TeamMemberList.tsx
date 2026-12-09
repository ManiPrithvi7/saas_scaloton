"use client";

import Link from "next/link";
import { RoleBadge } from "@/components/team/RoleBadge";

export type TeamMemberRow = {
  id: string;
  userId: string;
  email: string;
  name: string;
  role: string;
  status: string;
  invitedAt: string;
  activatedAt: string | null;
};

export function TeamMemberList({ members }: { members: TeamMemberRow[] }) {
  if (members.length === 0) {
    return (
      <p className="text-sm text-[var(--text-secondary)]">No team members yet.</p>
    );
  }

  return (
    <div className="overflow-x-auto border border-[var(--border)] rounded-[var(--radius-md)]">
      <table className="w-full text-sm">
        <thead className="bg-[var(--surface-2)] text-left text-[var(--text-secondary)]">
          <tr>
            <th className="px-4 py-2 font-medium">Name</th>
            <th className="px-4 py-2 font-medium">Email</th>
            <th className="px-4 py-2 font-medium">Login ID</th>
            <th className="px-4 py-2 font-medium">Role</th>
            <th className="px-4 py-2 font-medium">Status</th>
            <th className="px-4 py-2 font-medium"></th>
          </tr>
        </thead>
        <tbody>
          {members.map((m) => (
            <tr key={m.id} className="border-t border-[var(--border)]">
              <td className="px-4 py-2">{m.name}</td>
              <td className="px-4 py-2 text-[var(--text-secondary)]">{m.email}</td>
              <td className="px-4 py-2 font-mono text-xs">{m.userId}</td>
              <td className="px-4 py-2"><RoleBadge role={m.role} /></td>
              <td className="px-4 py-2 capitalize">{m.status}</td>
              <td className="px-4 py-2 text-right">
                <Link href={`/dashboard/settings/team/${m.id}`} className="text-[var(--accent)] hover:underline text-xs">
                  Manage
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

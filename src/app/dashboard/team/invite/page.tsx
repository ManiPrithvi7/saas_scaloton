import { redirect } from "next/navigation";

export default function TeamInviteRedirect() {
  redirect("/dashboard/settings/team/invite");
}

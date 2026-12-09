import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { PaymentRunView } from "@/components/accounts/PaymentRunView";

export default async function PaymentRunPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/");
  return <PaymentRunView />;
}

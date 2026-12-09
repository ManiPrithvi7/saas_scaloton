import type { LucideIcon } from "lucide-react";
import {
  Plus,
  Users,
  FileText,
  Calendar,
  Boxes,
  CreditCard,
  HardDrive,
  Landmark,
} from "lucide-react";

/**
 * Mocked data for the AI Assistant UI. This is the single swap point for the
 * real AI/MCP backend (Phase 3) — components consume these shapes directly.
 */

export type Suggestion = {
  icon: LucideIcon;
  label: string;
  action: string;
};

export type AccomplishedTask = {
  id: string;
  task: string;
  time: string;
};

export type ConnectorStatus = "connected" | "available";

export type Connector = {
  id: string;
  name: string;
  description: string;
  icon: LucideIcon;
  status: ConnectorStatus;
};

export type ChatRole = "assistant" | "user";

export type ChatMessageData = {
  id: string;
  role: ChatRole;
  text: string;
  time: string;
};

export const suggestions: Suggestion[] = [
  { icon: Plus, label: "Create a new lead", action: "create_lead" },
  { icon: Users, label: "Update client contact", action: "update_contact" },
  { icon: FileText, label: "Draft a sales invoice", action: "draft_invoice" },
  { icon: Calendar, label: "Schedule a follow-up", action: "schedule_followup" },
];

export const accomplishedTasks: AccomplishedTask[] = [
  { id: "t1", task: "Created Lead: TechCorp Solutions", time: "10:30 AM" },
  { id: "t2", task: "Updated Contact: Sarah Wilson", time: "10:15 AM" },
  { id: "t3", task: "Drafted Sales Invoice: INV-1042", time: "09:45 AM" },
  { id: "t4", task: "Scheduled Meeting: Project Kickoff", time: "09:20 AM" },
  { id: "t5", task: "Created Payment Run: NEFT batch", time: "Yesterday" },
];

export const connectors: Connector[] = [
  {
    id: "erpnext",
    name: "ERPNext",
    description: "Core doctypes, lists & documents",
    icon: Boxes,
    status: "connected",
  },
  {
    id: "chart-of-accounts",
    name: "Chart of Accounts",
    description: "Ledgers & accounting structure",
    icon: Landmark,
    status: "connected",
  },
  {
    id: "payment-run",
    name: "Payment Run",
    description: "Batch NEFT payouts & payables",
    icon: CreditCard,
    status: "connected",
  },
  {
    id: "google-drive",
    name: "Google Drive",
    description: "Documents & attachments",
    icon: HardDrive,
    status: "available",
  },
];

/** Seed assistant greeting shown once a conversation starts. */
export function seedGreeting(name?: string | null): ChatMessageData {
  const who = name ? `, ${name}` : "";
  return {
    id: "seed",
    role: "assistant",
    text: `Hi${who}! I'm your FlowOS assistant. I can help you create records, draft documents, run reports, and more across your ERP. What would you like to do?`,
    time: nowTime(),
  };
}

/** Canned assistant reply used by the mocked send simulation. */
export const cannedReply =
  "Got it — I'll take care of that. Once the AI backend is connected I'll carry this out across your ERP data and show the result here.";

export function nowTime(): string {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function greetingForName(name?: string | null): string {
  const hour = new Date().getHours();
  const part = hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
  const display = (name && name.trim()) || null;
  return display ? `Good ${part}, ${display}` : `Good ${part}`;
}

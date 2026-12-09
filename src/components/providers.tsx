"use client";

import { SessionProvider } from "next-auth/react";
import type { ReactNode } from "react";
import { Toaster } from "sonner";
import { ChatwootProvider } from "@/components/ChatwootProvider";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      {children}
      <Toaster richColors position="top-center" />
      <ChatwootProvider />
    </SessionProvider>
  );
}

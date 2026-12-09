"use client";

import { Box, type LucideIcon } from "lucide-react";
import * as Icons from "lucide-react";

type ModuleIconProps = {
  name?: string | null;
  className?: string;
};

function resolveIcon(name?: string | null): LucideIcon {
  if (!name) return Box;
  const candidate = (Icons as unknown as Record<string, LucideIcon | undefined>)[name];
  return candidate ?? Box;
}

export function ModuleIcon({ name, className = "h-4 w-4" }: ModuleIconProps) {
  const Icon = resolveIcon(name);
  return <Icon className={className} aria-hidden />;
}

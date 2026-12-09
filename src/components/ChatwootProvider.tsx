"use client";

import { useEffect } from "react";

const BASE_URL = process.env.NEXT_PUBLIC_CHATWOOT_BASE_URL;
const WEBSITE_TOKEN = process.env.NEXT_PUBLIC_CHATWOOT_WEBSITE_TOKEN;

/**
 * Loads the Chatwoot live-chat SDK into the page.
 *
 * Env vars required in .env.local:
 *   NEXT_PUBLIC_CHATWOOT_BASE_URL=http://localhost:3100
 *   NEXT_PUBLIC_CHATWOOT_WEBSITE_TOKEN=<token from Chatwoot inbox settings>
 *
 * Place once in the root layout (already included in Providers).
 */
export function ChatwootProvider() {
  useEffect(() => {
    if (!BASE_URL || !WEBSITE_TOKEN) return;
    if (document.getElementById("chatwoot-sdk")) return;

    const script = document.createElement("script");
    script.id = "chatwoot-sdk";
    script.src = `${BASE_URL}/packs/js/sdk.js`;
    script.defer = true;
    script.async = true;
    script.onload = () => {
      window.chatwootSDK?.run({
        websiteToken: WEBSITE_TOKEN,
        baseUrl: BASE_URL,
      });
    };
    document.head.appendChild(script);
  }, []);

  return null;
}

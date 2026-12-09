interface ChatwootSDK {
  run: (config: { websiteToken: string; baseUrl: string }) => void;
}

interface Window {
  chatwootSDK?: ChatwootSDK;
  $chatwoot?: Record<string, unknown>;
}

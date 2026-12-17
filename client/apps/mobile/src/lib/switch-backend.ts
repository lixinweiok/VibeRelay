import type { QueryClient } from "@tanstack/react-query";

import { setSessionBackend, type RelayBackend } from "@/lib/deepseek-remote-api";
import { clearServerState } from "@/lib/server-state";
import { getCachedSessionBackend } from "@/lib/session-backend-store";
import { setBackendModeState } from "@/state/backend-store";
import { setActiveThread, setNewConversationDraft } from "@/state/chat-store";

/**
 * Persists an AI backend switch (Codex ⇄ DeepSeek) to the relay and resets
 * the local server state so the next list load pulls the new backend's
 * conversations. Returns false when the relay rejected the switch; the local
 * mode is rolled back in that case.
 */
export async function switchRelayBackend(
  backend: RelayBackend,
  queryClient: QueryClient,
): Promise<boolean> {
  const previous = getCachedSessionBackend();
  setBackendModeState(backend);
  try {
    await setSessionBackend(backend);
  } catch {
    setBackendModeState(previous);
    return false;
  }
  if (previous !== backend) {
    clearServerState(queryClient);
    setActiveThread(undefined);
    setNewConversationDraft(true);
  }
  return true;
}

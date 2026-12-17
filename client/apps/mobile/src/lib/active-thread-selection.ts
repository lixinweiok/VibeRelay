import type { ThreadSummary } from "deepseek-remote/api-schema";

export function activeThreadAfterRefresh({
  currentActiveThreadId,
  isNewConversationDraft,
  missingActiveThreadRestored,
  threads,
}: {
  currentActiveThreadId: string | undefined;
  isNewConversationDraft: boolean;
  missingActiveThreadRestored: boolean;
  threads: ThreadSummary[];
}) {
  if (isNewConversationDraft && !currentActiveThreadId) {
    return undefined;
  }
  if (
    currentActiveThreadId &&
    (missingActiveThreadRestored || threads.some((thread) => thread.id === currentActiveThreadId))
  ) {
    return currentActiveThreadId;
  }

  return threads[0]?.id;
}

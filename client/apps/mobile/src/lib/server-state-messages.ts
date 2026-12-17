import type {
  ChatMessage,
  QueuedThreadInput,
  ThreadDetailResponse,
  ThreadSummary,
} from "deepseek-remote/api-schema";
import {
  chatMessageDetailsFromPromptContext,
  crossSourceMessageKey,
  promptMarkdownWithSkills,
} from "deepseek-remote/api-schema";

const optimisticSteeringMessageIdPrefix = "optimistic-steering:";

export function appendOptimisticSteeringMessageToDetail(
  current: ThreadDetailResponse | undefined,
  options: {
    input: QueuedThreadInput;
    nowIso: string;
    thread: ThreadSummary | undefined;
    threadId: string;
  },
): ThreadDetailResponse | undefined {
  const thread = current?.thread ?? options.thread;
  if (!thread) {
    return current;
  }
  const message: ChatMessage = {
    id: optimisticSteeringMessageId(options.input.id),
    threadId: options.threadId,
    role: "user",
    kind: "chat",
    content: promptMarkdownWithSkills(options.input.prompt, options.input.skills),
    createdAt: options.nowIso,
    details: chatMessageDetailsFromPromptContext(options.input, {
      optimisticQueuedInputId: options.input.id,
    }),
    state: "completed",
  };
  return {
    thread,
    messages: upsertMessage(current?.messages ?? [], message),
    pendingInputRequests: current?.pendingInputRequests ?? [],
  };
}

export function mergeThreadDetailState(
  current: ThreadDetailResponse | undefined,
  response: ThreadDetailResponse,
) {
  if (!current || current.thread.id !== response.thread.id || current.messages.length === 0) {
    return response;
  }
  const messages = mergeMessages(current.messages, response.messages);
  return {
    ...response,
    messages,
  };
}

export function prependThreadDetailHistoryState(
  current: ThreadDetailResponse | undefined,
  response: ThreadDetailResponse,
) {
  if (!current || current.thread.id !== response.thread.id || current.messages.length === 0) {
    return response;
  }
  if (response.messages.length === 0) {
    return current;
  }
  return {
    ...response,
    messages: mergeMessages(response.messages, current.messages),
  };
}

/**
 * True when a fresh server snapshot came back without messages even though the
 * thread should still have content (it is running or its summary still reports
 * messages). This happens right after a relay restart while the desktop
 * history is still loading in the background. Treating such a snapshot as
 * authoritative would blank an already-populated conversation, so the caller
 * should merge instead of replace.
 */
export function shouldPreserveCachedMessagesOnEmptySnapshot(
  current: ThreadDetailResponse | undefined,
  response: ThreadDetailResponse,
) {
  if (!current || current.messages.length === 0 || response.messages.length > 0) {
    return false;
  }
  return response.thread.state === "running" || (response.thread.messageCount ?? 0) > 0;
}

export function upsertMessage(messages: ChatMessage[], message: ChatMessage) {
  const existingIndex = messages.findIndex((candidate) => candidate.id === message.id);
  if (existingIndex !== -1) {
    return messages.map((candidate) => (candidate.id === message.id ? message : candidate));
  }
  const replacementId = replacementMessageId(message);
  const replacementIndex = replacementId
    ? messages.findIndex((candidate) => candidate.id === replacementId)
    : -1;
  if (replacementIndex !== -1) {
    return messages.map((candidate, index) => (index === replacementIndex ? message : candidate));
  }
  const optimisticIndex =
    message.role === "user"
      ? messages.findIndex(
          (candidate) =>
            candidate.id.startsWith(optimisticSteeringMessageIdPrefix) &&
            candidate.role === "user" &&
            candidate.content === message.content,
        )
      : -1;
  if (optimisticIndex !== -1) {
    return messages.map((candidate, index) => (index === optimisticIndex ? message : candidate));
  }
  const key = crossSourceMessageKey(message);
  const keyIndex = key
    ? messages.findIndex((candidate) => {
        const candidateKey = crossSourceMessageKey(candidate);
        return (
          candidateKey !== undefined &&
          candidateKey === key &&
          messageIdSource(candidate.id) !== messageIdSource(message.id)
        );
      })
    : -1;
  if (keyIndex !== -1) {
    return messages.map((candidate, index) => (index === keyIndex ? message : candidate));
  }
  const lastMessage = messages[messages.length - 1];
  if (isDuplicateOptimisticQueuedMessage(lastMessage, message)) {
    return messages.map((candidate, index) =>
      index === messages.length - 1 ? message : candidate,
    );
  }
  return [...messages, message];
}

function optimisticSteeringMessageId(inputId: string) {
  return `${optimisticSteeringMessageIdPrefix}${inputId}`;
}

function mergeMessages(baseMessages: ChatMessage[], incomingMessages: ChatMessage[]) {
  const incomingById = new Map(incomingMessages.map((message) => [message.id, message]));
  const indexesById = new Map<string, number>();
  const indexesByContentKey = new Map<string, number>();
  const messages: ChatMessage[] = [];

  const upsert = (message: ChatMessage) => {
    const byIdIndex = indexesById.get(message.id);
    if (byIdIndex !== undefined) {
      messages[byIdIndex] = message;
      return;
    }
    const replacementId = replacementMessageId(message);
    if (replacementId) {
      const replacementIndex = indexesById.get(replacementId);
      if (replacementIndex !== undefined) {
        messages[replacementIndex] = message;
        indexesById.delete(replacementId);
        indexesById.set(message.id, replacementIndex);
        return;
      }
    }
    const key = crossSourceMessageKey(message);
    const keyIndex = key ? indexesByContentKey.get(key) : undefined;
    if (keyIndex !== undefined) {
      const previousMessage = messages[keyIndex];
      if (
        previousMessage &&
        messageIdSource(previousMessage.id) !== messageIdSource(message.id)
      ) {
        messages[keyIndex] = message;
        indexesById.delete(previousMessage.id);
        indexesById.set(message.id, keyIndex);
        return;
      }
    }
    const lastMessage = messages[messages.length - 1];
    if (isDuplicateOptimisticQueuedMessage(lastMessage, message)) {
      messages[messages.length - 1] = message;
      indexesById.delete(lastMessage.id);
      indexesById.set(message.id, messages.length - 1);
      if (key) {
        indexesByContentKey.set(key, messages.length - 1);
      }
      return;
    }
    indexesById.set(message.id, messages.length);
    if (key) {
      indexesByContentKey.set(key, messages.length);
    }
    messages.push(message);
  };

  for (const candidate of baseMessages) {
    upsert(incomingById.get(candidate.id) ?? candidate);
  }
  for (const message of incomingMessages) {
    upsert(message);
  }
  return messages;
}

function messageIdSource(id: string) {
  if (id.startsWith("item-")) {
    return "app";
  }
  if (id.startsWith("rollout:") || id.startsWith("msg-")) {
    return "history";
  }
  return "other";
}

function isDuplicateOptimisticQueuedMessage(
  previous: ChatMessage | undefined,
  incoming: ChatMessage,
) {
  return (
    previous?.id.startsWith(optimisticSteeringMessageIdPrefix) === true &&
    previous.threadId === incoming.threadId &&
    previous.role === incoming.role &&
    previous.content === incoming.content
  );
}

function replacementMessageId(message: ChatMessage) {
  const replacementId = message.details?.replacesMessageId;
  return typeof replacementId === "string" && replacementId.length > 0 ? replacementId : undefined;
}

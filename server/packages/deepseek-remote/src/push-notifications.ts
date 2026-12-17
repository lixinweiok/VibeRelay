import type { PairingSessionStore } from "./pairing-store.js";
import { relayDebugLog } from "./debug-log.js";
import type { LanPushEvent } from "./api-schema.js";
import { dispatchWebhookNotification } from "./webhook-notifications.js";

const expoPushEndpoint = "https://exp.host/--/api/v2/push/send";
const expoPushChunkSize = 100;

export type PushNotificationIntent = "turn_started" | "turn_terminal" | "action_required" | "desktop_active_thread";

export type RelayPushNotification = {
  body: string;
  data: {
    intent: PushNotificationIntent;
    threadId: string;
    turnId?: string;
  };
  title: string;
  to: string;
};

export type PushNotificationEvent = {
  intent: PushNotificationIntent;
  threadId: string;
  turnId?: string;
  body?: string;
  title?: string;
  source?: "codex" | "dsh";
};

export type PushNotificationDelivery = {
  invalidExpoPushTokens: readonly string[];
};

export type PushNotificationSender = {
  send(notifications: readonly RelayPushNotification[]): Promise<PushNotificationDelivery>;
};

export type PushNotificationDispatcher = {
  dispatch(event: PushNotificationEvent): Promise<void>;
};

export type LanPushEventQueue = {
  list(afterEventId: number, limit?: number): LanPushEvent[];
  push(event: PushNotificationEvent): LanPushEvent | undefined;
};

export function createLanPushEventQueue(options: { maxSize?: number } = {}): LanPushEventQueue {
  const maxSize = options.maxSize ?? 200;
  const events: LanPushEvent[] = [];
  let nextEventId = Date.now();

  return {
    list(afterEventId, limit = 50) {
      const startIndex = events.findIndex((event) => event.id > afterEventId);
      if (startIndex === -1) {
        return [];
      }
      return events.slice(startIndex, startIndex + limit);
    },
    push(event) {
      nextEventId = Math.max(Date.now(), nextEventId + 1);
      const lanEvent: LanPushEvent = {
        body: event.body ?? notificationBodyForEvent(event),
        createdAt: Date.now(),
        id: nextEventId,
        intent: event.intent,
        threadId: event.threadId,
        title: pushTitleForSource(event.source),
        turnId: event.turnId,
      };
      events.push(lanEvent);
      while (events.length > maxSize) {
        events.shift();
      }
      return lanEvent;
    },
  };
}

export function createExpoPushNotificationSender(
  fetchImpl: typeof fetch = fetch,
): PushNotificationSender {
  return {
    async send(notifications) {
      const invalidExpoPushTokens = new Set<string>();
      for (const chunk of chunks(notifications, expoPushChunkSize)) {
        const response = await fetchImpl(expoPushEndpoint, {
          body: JSON.stringify(
            chunk.map((notification) => ({
              body: notification.body,
              channelId: "default",
              data: notification.data,
              priority: "high",
              sound: "default",
              title: notification.title,
              to: notification.to,
            })),
          ),
          headers: {
            accept: "application/json",
            "content-type": "application/json",
          },
          method: "POST",
        });
        const body: unknown = await response.json().catch(() => undefined);
        if (!response.ok) {
          throw new Error(`Expo push service returned ${response.status}.`);
        }

        const tickets = expoPushTickets(body);
        for (const [index, ticket] of tickets.entries()) {
          const notification = chunk[index];
          if (notification && isDeviceNotRegistered(ticket)) {
            invalidExpoPushTokens.add(notification.to);
          }
        }
      }

      return { invalidExpoPushTokens: [...invalidExpoPushTokens] };
    },
  };
}

export function createPushNotificationDispatcher(input: {
  sender: PushNotificationSender;
  sessions: PairingSessionStore;
}): PushNotificationDispatcher {
  return {
    async dispatch(event) {
      const subscriptions = await input.sessions.listActivePushNotificationSubscriptions();
      const selectedTokens = new Set(
        subscriptions
          .filter(
            (subscription) =>
              subscription.expoPushToken && notificationEnabled(subscription, event.intent),
          )
          .map((subscription) => subscription.expoPushToken as string),
      );
      relayDebugLog("push_notification.dispatch", {
        intent: event.intent,
        threadId: event.threadId,
        turnId: event.turnId,
        subscriptionCount: subscriptions.length,
        selectedTokenCount: selectedTokens.size,
      });
      if (event.intent === "turn_terminal" || event.intent === "action_required") {
        await dispatchWebhookNotification({
          intent: event.intent,
          threadId: event.threadId,
          ...(event.source ? { source: event.source } : {}),
          ...(event.title ? { title: event.title } : {}),
          ...(event.turnId ? { turnId: event.turnId } : {}),
        });
      }

      if (selectedTokens.size === 0) {
        return;
      }

      const delivery = await input.sender.send(
        [...selectedTokens].map((expoPushToken) => notificationForEvent(expoPushToken, event)),
      );
      relayDebugLog("push_notification.sent", {
        intent: event.intent,
        threadId: event.threadId,
        turnId: event.turnId,
        tokenCount: selectedTokens.size,
        invalidTokenCount: delivery.invalidExpoPushTokens.length,
      });
      await Promise.all(
        delivery.invalidExpoPushTokens.map((expoPushToken) =>
          input.sessions.deletePushNotificationSubscriptionsByExpoPushToken(expoPushToken),
        ),
      );
    },
  };
}

function notificationEnabled(
  subscription: { actionRequired: boolean; turnTerminal: boolean },
  intent: PushNotificationIntent,
) {
  if (intent === "action_required") {
    return subscription.actionRequired;
  }
  if (intent === "turn_terminal") {
    return subscription.turnTerminal;
  }
  // desktop_active_thread is a LAN sync signal, never an Expo push.
  return false;
}

function notificationForEvent(
  expoPushToken: string,
  event: PushNotificationEvent,
): RelayPushNotification {
  return {
    body: notificationBodyForEvent(event),
    data: {
      intent: event.intent,
      threadId: event.threadId,
      ...(event.turnId ? { turnId: event.turnId } : {}),
    },
    title: pushTitleForSource(event.source),
    to: expoPushToken,
  };
}

function pushTitleForSource(source: PushNotificationEvent["source"]) {
  return source === "dsh" ? "DeepSeek 提醒" : "Codex 提醒";
}

function notificationBodyForEvent(event: PushNotificationEvent) {
  switch (event.intent) {
    case "action_required":
      return "需要你的操作。";
    case "desktop_active_thread":
      return "电脑端已切换到新的会话。";
    default:
      return "您的任务已完成 请尽快查看";
  }
}

function expoPushTickets(value: unknown) {
  if (!value || typeof value !== "object") {
    return [];
  }
  const data = (value as { data?: unknown }).data;
  return Array.isArray(data) ? data : [];
}

function isDeviceNotRegistered(ticket: unknown) {
  if (!ticket || typeof ticket !== "object") {
    return false;
  }
  const record = ticket as { details?: unknown; status?: unknown };
  if (record.status !== "error" || !record.details || typeof record.details !== "object") {
    return false;
  }
  return (record.details as { error?: unknown }).error === "DeviceNotRegistered";
}

function chunks<T>(items: readonly T[], size: number) {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

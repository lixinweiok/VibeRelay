import type { QueryClient } from "@tanstack/react-query";
import { useSelector } from "@legendapp/state/react";
import { router } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { AppState, Platform } from "react-native";

import type { LanPushEvent } from "deepseek-remote/api-schema";

import { fetchLanPushEvents, getPushNotificationSettings } from "@/lib/deepseek-remote-api";
import { deepseekRemoteStorage } from "@/lib/deepseek-remote-server-url-storage";
import { resolveLanPushAvailability, showLocalPushNotification } from "@/lib/push-notifications";
import { fetchThreadState, setThreadRunningState } from "@/lib/server-state";
import { chatStore$, requestThreadStreamReconnect, setActiveThread } from "@/state/chat-store";

const lanPushEventCursorStorageKey = "deepseek-remote.lan-push-event-cursor";
const lanPushPollIntervalMs = 4_000;
// App 在后台时安卓会挂起 JS 定时器，事件窗口放宽到 30 分钟，
// 回到前台或重新打开 App 时仍能补拉并提醒。
const lanPushEventMaxAgeMs = 30 * 60_000;

/**
 * Delivers turn-complete and action-required notifications over the LAN
 * connection instead of relying on remote push. Android always uses this path
 * (FCM is unreachable on many domestic networks); iOS uses it only when remote
 * push is unavailable (sideloaded / free-account signature without the
 * aps-environment entitlement), so properly signed builds keep official push
 * without duplicate banners. The relay keeps a bounded queue of push events;
 * this hook polls it and shows local notifications for opted-in events.
 *
 * On both platforms it also consumes desktop_active_thread events so the phone
 * always follows the thread selected on the desktop Codex app.
 */
export function useLanPushNotifications(
  queryClient: QueryClient,
  onLanPushEvents?: (events: LanPushEvent[]) => void,
) {
  const hasPairedSession = useSelector(() => chatStore$.hasPairedSession.get());
  const cursorRef = useRef(
    deepseekRemoteStorage.getNumber(lanPushEventCursorStorageKey) ?? 0,
  );
  const inflightRef = useRef(false);
  const onLanPushEventsRef = useRef(onLanPushEvents);
  onLanPushEventsRef.current = onLanPushEvents;

  const followDesktopThread = useCallback(
    async (threadId: string) => {
      if (!threadId) {
        return;
      }
      const previousActiveThreadId = chatStore$.activeThreadId.peek();
      if (previousActiveThreadId === threadId) {
        return;
      }
      try {
        const response = await fetchThreadState(queryClient, threadId);
        if (chatStore$.activeThreadId.peek() !== previousActiveThreadId) {
          return;
        }
        setActiveThread(response.thread.id);
        router.replace("/");
        if (response.thread.state === "running") {
          requestThreadStreamReconnect(response.thread.id);
        }
      } catch {
        // The desktop may have selected a thread this phone cannot read;
        // ignore the event and keep the current session.
      }
    },
    [queryClient],
  );

  useEffect(() => {
    if (!hasPairedSession) {
      return;
    }
    let stopped = false;
    let lanPushAvailable = Platform.OS === "android";

    const poll = async () => {
      if (inflightRef.current) {
        return;
      }
      if (!lanPushAvailable) {
        try {
          lanPushAvailable = await resolveLanPushAvailability();
        } catch {
          return;
        }
        if (!lanPushAvailable || stopped) {
          return;
        }
      }
      inflightRef.current = true;
      try {
        const [settings, events] = await Promise.all([
          getPushNotificationSettings(),
          fetchLanPushEvents(cursorRef.current),
        ]);
        if (stopped) {
          return;
        }
        for (const event of events) {
          if (Date.now() - event.createdAt > lanPushEventMaxAgeMs) {
            continue;
          }
          if (event.intent === "desktop_active_thread") {
            void followDesktopThread(event.threadId);
            continue;
          }
          if (event.intent === "turn_started") {
            // 桌面 Codex 开始思考：把线程标记为运行中（输入框上方出现
            // "正在思考中"状态栏、发送按钮变成停止样式），不弹本地通知。
            setThreadRunningState(queryClient, event.threadId, true);
            continue;
          }
          if (event.intent === "turn_terminal") {
            // 任务结束：无论通知开关是否开启，都要先清除"思考中"状态。
            setThreadRunningState(queryClient, event.threadId, false);
          }
          const enabled =
            event.intent === "action_required"
              ? settings.preferences.actionRequired
              : settings.preferences.turnTerminal;
          if (!enabled) {
            continue;
          }
          await showLocalPushNotification({
            body: event.body,
            data: { threadId: event.threadId, turnId: event.turnId },
            title: event.title,
          });
        }
        if (!stopped && events.length > 0) {
          onLanPushEventsRef.current?.(events);
        }
        if (events.length > 0) {
          cursorRef.current = Math.max(cursorRef.current, ...events.map((event) => event.id));
          deepseekRemoteStorage.set(lanPushEventCursorStorageKey, cursorRef.current);
        }
      } catch {
        // 服务器重启或短暂离线时静默重试。
      } finally {
        inflightRef.current = false;
      }
    };

    void poll();
    const timer = setInterval(() => void poll(), lanPushPollIntervalMs);
    const appStateSubscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void poll();
      }
    });
    return () => {
      stopped = true;
      clearInterval(timer);
      appStateSubscription.remove();
    };
  }, [followDesktopThread, hasPairedSession]);
}

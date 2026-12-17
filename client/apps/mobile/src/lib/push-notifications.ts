import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import type { PushNotificationPreferences } from "deepseek-remote/api-schema";
import { Platform } from "react-native";

import { deepseekRemoteStorage } from "./deepseek-remote-server-url-storage";

const initialPushNotificationRegistrationStorageKey =
  "deepseek-remote.initial-push-notification-registration-completed";
const iosRemotePushUnavailableStorageKey = "deepseek-remote.ios-remote-push-unavailable";

export const defaultPushNotificationPreferences: PushNotificationPreferences = {
  actionRequired: true,
  turnTerminal: true,
};

let foregroundNotificationHandlerConfigured = false;

export class PushNotificationPermissionDeniedError extends Error {
  constructor() {
    super("deepseek遥控器 不允许通知。");
    this.name = "PushNotificationPermissionDeniedError";
  }
}

export function configurePushNotificationPresentation() {
  if (!supportsPushNotifications() || foregroundNotificationHandlerConfigured) {
    return;
  }
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
  foregroundNotificationHandlerConfigured = true;
}

export function supportsPushNotifications() {
  return Platform.OS === "android" || Platform.OS === "ios";
}

/**
 * iOS 在侧载/免费签名环境下缺少 aps-environment entitlement，无法注册远程推送。
 * 记录这一状态，客户端据此决定是否启用 LAN 本地推送（避免与官方推送重复）。
 */
export function markIosRemotePushUnavailable() {
  deepseekRemoteStorage.set(iosRemotePushUnavailableStorageKey, true);
}

export function markIosRemotePushAvailable() {
  deepseekRemoteStorage.set(iosRemotePushUnavailableStorageKey, false);
}

/**
 * 判断当前安装是否应使用 LAN 本地推送：
 * - Android 始终使用（FCM 国内网络常不可达，走 LAN 事件队列）。
 * - iOS 仅在远程推送不可用时使用；未判定且通知权限未授权时不探测（避免
 *   在启动时弹出系统授权框），等用户在设置里开启通知时再判定。
 */
export async function resolveLanPushAvailability(): Promise<boolean> {
  if (Platform.OS === "android") {
    return true;
  }
  if (Platform.OS !== "ios") {
    return false;
  }
  const cached = deepseekRemoteStorage.getBoolean(iosRemotePushUnavailableStorageKey);
  if (cached !== undefined) {
    return cached;
  }
  const permissions = await Notifications.getPermissionsAsync();
  if (permissions.status !== "granted") {
    return false;
  }
  const projectId = expoProjectId();
  if (!projectId) {
    markIosRemotePushUnavailable();
    return true;
  }
  try {
    await Notifications.getExpoPushTokenAsync({ projectId });
    markIosRemotePushAvailable();
    return false;
  } catch {
    markIosRemotePushUnavailable();
    return true;
  }
}

/**
 * Resolves the Expo push token to use for server-side registration. Android
 * relies on LAN-delivered notifications (FCM is unreachable on many domestic
 * networks), so it registers without an Expo token; iOS keeps the Expo token.
 */
export async function resolvePushTokenForRegistration(): Promise<{
  platform: "android" | "ios";
  expoPushToken?: string;
}> {
  const platform = pushNotificationPlatform();
  if (platform === "android") {
    return { platform };
  }
  try {
    const expoPushToken = await getExpoPushToken();
    markIosRemotePushAvailable();
    return { platform, expoPushToken };
  } catch (error) {
    if (error instanceof PushNotificationPermissionDeniedError) {
      throw error;
    }
    // 侧载/免费签名没有远程推送权限时退化为 LAN 本地推送；
    // 官方推送代码保留，后续使用正式签名构建时自动恢复。
    markIosRemotePushUnavailable();
    return { platform };
  }
}

export async function showLocalPushNotification(notification: {
  body: string;
  data?: Record<string, unknown>;
  title: string;
}) {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      importance: Notifications.AndroidImportance.DEFAULT,
      name: "deepseek遥控器",
    });
  }
  const permissions = await Notifications.getPermissionsAsync();
  if (permissions.status !== "granted") {
    return;
  }
  await Notifications.scheduleNotificationAsync({
    content: {
      body: notification.body,
      data: notification.data,
      sound: "default",
      title: notification.title,
    },
    trigger: null,
  });
}

export async function getExpoPushToken() {
  const platform = pushNotificationPlatform();
  if (platform === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      importance: Notifications.AndroidImportance.DEFAULT,
      name: "deepseek遥控器",
    });
  }

  const existingPermissions = await Notifications.getPermissionsAsync();
  const permissions =
    existingPermissions.status === "granted"
      ? existingPermissions
      : await Notifications.requestPermissionsAsync();
  if (permissions.status !== "granted") {
    throw new PushNotificationPermissionDeniedError();
  }

  const projectId = expoProjectId();
  if (!projectId) {
    throw new Error("此应用构建缺少 Expo 项目标识符。");
  }
  return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
}

export function hasCompletedInitialPushNotificationRegistration() {
  return deepseekRemoteStorage.getBoolean(initialPushNotificationRegistrationStorageKey) ?? false;
}

export function markInitialPushNotificationRegistrationCompleted() {
  deepseekRemoteStorage.set(initialPushNotificationRegistrationStorageKey, true);
}

export function notificationResponseThreadId(response: Notifications.NotificationResponse) {
  const data = response.notification.request.content.data;
  const threadId = data?.threadId;
  return typeof threadId === "string" && threadId.trim() ? threadId : undefined;
}

export function pushNotificationPlatform(): "android" | "ios" {
  if (Platform.OS === "android" || Platform.OS === "ios") {
    return Platform.OS;
  }
  throw new Error("推送通知仅在 iOS 和 Android 客户端可用。");
}

function expoProjectId() {
  const easProjectId = Constants.easConfig?.projectId;
  if (typeof easProjectId === "string" && easProjectId.trim()) {
    return easProjectId;
  }
  const configProjectId = Constants.expoConfig?.extra?.eas?.projectId;
  return typeof configProjectId === "string" && configProjectId.trim()
    ? configProjectId
    : undefined;
}

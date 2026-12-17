import { useSelector } from "@legendapp/state/react";
import { useEffect, useRef } from "react";

import { getPushNotificationSettings, registerPushNotifications } from "@/lib/deepseek-remote-api";
import {
  defaultPushNotificationPreferences,
  hasCompletedInitialPushNotificationRegistration,
  markInitialPushNotificationRegistrationCompleted,
  PushNotificationPermissionDeniedError,
  pushNotificationPlatform,
  resolvePushTokenForRegistration,
  supportsPushNotifications,
} from "@/lib/push-notifications";
import { chatStore$ } from "@/state/chat-store";

export function useInitialPushNotificationRegistration() {
  const hasPairedSession = useSelector(() => chatStore$.hasPairedSession.get());
  const registrationStartedRef = useRef(false);

  useEffect(() => {
    if (
      !hasPairedSession ||
      registrationStartedRef.current ||
      !supportsPushNotifications() ||
      hasCompletedInitialPushNotificationRegistration()
    ) {
      return;
    }

    registrationStartedRef.current = true;
    void registerInitialPushNotifications();
  }, [hasPairedSession]);
}

async function registerInitialPushNotifications() {
  try {
    const currentSettings = await getPushNotificationSettings();
    if (currentSettings.registered) {
      markInitialPushNotificationRegistrationCompleted();
      return;
    }

    const { expoPushToken, platform } = await resolvePushTokenForRegistration();
    await registerPushNotifications({
      ...(expoPushToken ? { expoPushToken } : {}),
      platform,
      preferences: defaultPushNotificationPreferences,
    });
    markInitialPushNotificationRegistrationCompleted();
  } catch (error) {
    if (error instanceof PushNotificationPermissionDeniedError) {
      markInitialPushNotificationRegistrationCompleted();
      return;
    }
    console.warn(
      `[deepseek-remote] push notification registration failed (${pushNotificationPlatform()}):`,
      error,
    );
  }
}

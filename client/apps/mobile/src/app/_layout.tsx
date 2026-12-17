import "@/global.css";
import "expo-dev-client";
import "react-native-gesture-handler";

import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { HotUpdater } from "@hot-updater/react-native";
import { PortalHost } from "@rn-primitives/portal";
import { useSelector } from "@legendapp/state/react";
import { QueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { useFonts } from "expo-font";
import * as Notifications from "expo-notifications";
import { router, Stack } from "expo-router";
import { DarkTheme, DefaultTheme, ThemeProvider } from "expo-router/react-navigation";
import * as SplashScreen from "expo-splash-screen";
import React, { useEffect } from "react";
import { Text, TextInput } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";

import { AnimatedSplashOverlay } from "@/components/animated-icon";
import { ProPaySheet } from "@/components/pro-pay-sheet";
import { ProDowngradeNotifier } from "@/components/pro-downgrade-notifier";
import { useInitialPushNotificationRegistration } from "@/hooks/use-initial-push-notification-registration";
import { useLanPushNotifications } from "@/hooks/use-lan-push-notifications";
import { addHotUpdaterLog, formatHotUpdaterProgress } from "@/lib/hot-updater-logs";
import {
  refreshLicense,
  restoreLicenseFromStorage,
} from "@/lib/license-store";
import { observeLicenseDowngrades } from "@/lib/pro-downgrade";
import {
  configurePushNotificationPresentation,
  notificationResponseThreadId,
  supportsPushNotifications,
} from "@/lib/push-notifications";
import {
  persistedQueryMaxAgeMs,
  queryClientPersister,
  shouldPersistQuery,
} from "@/lib/query-persistence";
import { fetchThreadState, serverStateKeys, serverStateQueryFns } from "@/lib/server-state";
import { restoreChatStoreFromQueryCache } from "@/lib/server-state-hydration";
import { chatStore$, setActiveThread } from "@/state/chat-store";
import { Colors } from "@/constants/theme";
import { applyUniwindTheme, getThemeMode, themeMode$ } from "@/state/theme-store";

void SplashScreen.preventAutoHideAsync();
configurePushNotificationPresentation();

const queryClient = new QueryClient({
  defaultOptions: {
    mutations: {
      retry: false,
    },
    queries: {
      retry: 1,
      staleTime: 0,
    },
  },
});

const TextWithDefaults = Text as typeof Text & {
  defaultProps?: Partial<React.ComponentProps<typeof Text>>;
};
const TextInputWithDefaults = TextInput as typeof TextInput & {
  defaultProps?: Partial<React.ComponentProps<typeof TextInput>>;
};

TextWithDefaults.defaultProps = {
  ...TextWithDefaults.defaultProps,
  allowFontScaling: false,
  maxFontSizeMultiplier: 1,
};

TextInputWithDefaults.defaultProps = {
  ...TextInputWithDefaults.defaultProps,
  allowFontScaling: false,
  maxFontSizeMultiplier: 1,
};

async function checkForLaunchUpdate() {
  addHotUpdaterLog(
    "info",
    "OTA launch check started",
    [
      `App version: ${HotUpdater.getAppVersion()}`,
      `Channel: ${HotUpdater.getChannel()}`,
      `Default channel: ${HotUpdater.getDefaultChannel()}`,
      `Cohort: ${HotUpdater.getCohort()}`,
      `Bundle: ${HotUpdater.getBundleId()}`,
      `Min bundle: ${HotUpdater.getMinBundleId()}`,
    ].join("\n"),
  );

  const updateInfo = await HotUpdater.checkForUpdate({
    updateStrategy: "appVersion",
    onError: (error) => {
      addHotUpdaterLog(
        "warning",
        "OTA launch check reported error",
        [`Name: ${error.name}`, `Message: ${error.message}`].join("\n"),
      );
    },
  });

  if (!updateInfo) {
    addHotUpdaterLog("info", "OTA launch check found no update");
    return;
  }

  addHotUpdaterLog(
    "info",
    "OTA launch check found update",
    [`ID: ${updateInfo.id}`, `Status: ${updateInfo.status}`, `Message: ${updateInfo.message}`].join(
      "\n",
    ),
  );

  const didDownload = await updateInfo.updateBundle();
  addHotUpdaterLog(
    didDownload ? "info" : "warning",
    "OTA launch update bundle finished",
    `Downloaded: ${didDownload ? "yes" : "no"}`,
  );
}

function TabLayout() {
  const themeMode = useSelector(() => themeMode$.mode.get());
  const appTheme =
    themeMode === "light"
      ? {
          ...DefaultTheme,
          colors: {
            ...DefaultTheme.colors,
            background: Colors.light.background,
            border: Colors.light.overlayBorder,
            card: Colors.light.backgroundElement,
          },
        }
      : {
          ...DarkTheme,
          colors: {
            ...DarkTheme.colors,
            background: Colors.dark.background,
            border: Colors.dark.overlayBorder,
            card: Colors.dark.backgroundElement,
          },
        };
  useInitialPushNotificationRegistration();

  useEffect(() => {
    applyUniwindTheme(getThemeMode());
  }, []);

  useEffect(() => {
    // 启动时先恢复上次的授权状态（MMKV），再在配对会话可用后刷新为最新值。
    restoreLicenseFromStorage();
    observeLicenseDowngrades();
    if (chatStore$.hasPairedSession.get()) {
      void refreshLicense({ force: true });
    }
    return chatStore$.hasPairedSession.onChange(({ value }) => {
      if (value) {
        void refreshLicense({ force: true });
      }
    });
  }, []);
  useLanPushNotifications(queryClient, (events) => {
    for (const event of events) {
      if (event.intent !== "turn_terminal" || !event.threadId) {
        continue;
      }
      const cached = queryClient.getQueryData<
        Awaited<ReturnType<typeof serverStateQueryFns.thread>>
      >(serverStateKeys.thread(event.threadId));
      if (!cached) {
        continue;
      }
      const lastMessageId = cached.messages[cached.messages.length - 1]?.id;
      void fetchThreadState(queryClient, event.threadId, { after: lastMessageId }).catch(
        () => undefined,
      );
    }
  });
  const [fontsLoaded] = useFonts({
    GeistMono: require("../../assets/fonts/GeistMono-Regular.ttf"),
    "GeistMono-Medium": require("../../assets/fonts/GeistMono-Medium.ttf"),
  });

  useEffect(() => {
    if (fontsLoaded) {
      void SplashScreen.hideAsync();
    }
  }, [fontsLoaded]);

  useEffect(() => {
    const unsubscribeProgress = HotUpdater.addListener("onProgress", (event) => {
      addHotUpdaterLog("info", "OTA download progress", formatHotUpdaterProgress(event));
    });

    void checkForLaunchUpdate().catch(() => undefined);

    return unsubscribeProgress;
  }, []);

  useEffect(() => {
    if (!supportsPushNotifications()) {
      return;
    }
    const openNotificationThread = (response: Notifications.NotificationResponse) => {
      const threadId = notificationResponseThreadId(response);
      if (!threadId) {
        return;
      }
      setActiveThread(threadId);
      router.replace("/");
      Notifications.clearLastNotificationResponse();
    };

    const mostRecentResponse = Notifications.getLastNotificationResponse();
    if (mostRecentResponse) {
      openNotificationThread(mostRecentResponse);
    }
    const subscription =
      Notifications.addNotificationResponseReceivedListener(openNotificationThread);
    return () => subscription.remove();
  }, []);

  if (!fontsLoaded) {
    return null;
  }

  return (
    <PersistQueryClientProvider
      client={queryClient}
      onSuccess={() => restoreChatStoreFromQueryCache(queryClient)}
      persistOptions={{
        buster: "deepseek-remote-server-state-v1",
        dehydrateOptions: {
          shouldDehydrateQuery: shouldPersistQuery,
        },
        maxAge: persistedQueryMaxAgeMs,
        persister: queryClientPersister,
      }}
    >
      <ThemeProvider value={appTheme}>
        <GestureHandlerRootView style={{ flex: 1 }}>
          <KeyboardProvider>
            <BottomSheetModalProvider>
              <AnimatedSplashOverlay />
              <Stack
                screenOptions={{
                  contentStyle: {
                    backgroundColor: Colors[themeMode].background,
                  },
                  headerShown: false,
                }}
              >
                <Stack.Screen name="(drawer)" />
                <Stack.Screen name="pair" />
                <Stack.Screen
                  name="image-viewer"
                  options={{
                    contentStyle: {
                      backgroundColor: "#050505",
                    },
                    gestureEnabled: true,
                    presentation: "modal",
                  }}
                />
                <Stack.Screen
                  name="settings"
                  options={{
                    animation: "slide_from_right",
                    title: "设置",
                  }}
                />
                <Stack.Screen
                  name="workspace-file-editor"
                  options={{
                    animation: "slide_from_right",
                    title: "文件编辑器",
                  }}
                />
              </Stack>
              <ProPaySheet />
              <ProDowngradeNotifier />
              <PortalHost />
            </BottomSheetModalProvider>
          </KeyboardProvider>
        </GestureHandlerRootView>
      </ThemeProvider>
    </PersistQueryClientProvider>
  );
}

const hotUpdaterBaseUrl = process.env.EXPO_PUBLIC_HOT_UPDATER_BASE_URL?.trim();

if (hotUpdaterBaseUrl) {
  HotUpdater.init({
    baseURL: hotUpdaterBaseUrl,
  });
}

export default TabLayout;

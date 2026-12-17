import { HotUpdater } from "@hot-updater/react-native";
import { useSelector } from "@legendapp/state/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Constants from "expo-constants";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, Linking, Platform, Pressable, ScrollView, Switch, TextInput, View } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { StyleSheet } from "react-native-unistyles";

import { ThemedText } from "@/components/themed-text";
import { Icon } from "@/components/ui/icon";
import { AppBottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Fonts, MaxContentWidth, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import {
  setAppLanguage,
  useI18n,
} from "@/i18n/use-i18n";
import {
  getDesktopAutoFocus,
  getDeepSeekRemoteServerUrlCandidates,
  isProRequiredError,
  getPushNotificationSettings,
  getRemoteTunnelSettings,
  getStatus,
  getWebhookSettings,
  registerPushNotifications,
  refreshSession,
  setDeepSeekRemoteServerUrl,
  setDesktopAutoFocus,
  setRemoteTunnelSettings,
  setWebhookSettings,
  signOutDeepSeekRemoteSession,
  unregisterPushNotifications,
  type RelayBackend,
  type RemoteTunnelSettingsResponse,
  type Entitlement,
} from "@/lib/deepseek-remote-api";
import {
  clearLicenseEntitlementFromStorage,
  formatLicenseExpiry,
  isProEntitlement,
  LICENSE_STORE_URL,
  licenseState$,
  openProPaySheet,
  refreshLicense,
} from "@/lib/license-store";
import {
  deepseekRemoteStorage,
  dedupeServerUrls,
  getDeepSeekRemoteServerUrl,
  isLocalWifiServerUrl,
  refreshLocalServerUrlCandidates,
} from "@/lib/deepseek-remote-server-url-storage";
import {
  canScanForRelayNow,
  noteRelayScan,
  scanForRelayOnLocalNetwork,
} from "@/lib/lan-relay-discovery";
import { hapticSelection, hapticSuccess, hapticWarning } from "@/lib/haptics";
import { withTimeout } from "@/lib/network-timeout";
import {
  clearHotUpdaterLogs,
  formatHotUpdaterLogTime,
  useHotUpdaterLogs,
} from "@/lib/hot-updater-logs";
import { formatMobileDisplayVersion } from "@/lib/mobile-release-version";
import {
  defaultPushNotificationPreferences,
  resolvePushTokenForRegistration,
  markInitialPushNotificationRegistrationCompleted,
  supportsPushNotifications,
} from "@/lib/push-notifications";
import { formatRateLimitRemaining, visibleRateLimitRows } from "@/lib/rate-limits";
import {
  clearServerState,
  fetchRateLimitsState,
  fetchStatusState,
  fetchThreadsState,
  serverStateKeys,
  serverStateQueryFns,
  setStatusState,
} from "@/lib/server-state";
import { switchRelayBackend } from "@/lib/switch-backend";
import { backendMode$ } from "@/state/backend-store";
import { chatStore$, resetChatSessionState, setConnection, setServerUrl } from "@/state/chat-store";
import type {
  WebhookChannelSettings,
  WebhookSettings,
  WebhookSettingsResponse,
} from "deepseek-remote/api-schema";

import mobilePackage from "../../package.json";

const hotUpdaterBaseUrl = process.env.EXPO_PUBLIC_HOT_UPDATER_BASE_URL?.trim();
const hotUpdaterBaseUrlStatus = hotUpdaterBaseUrl ? "configured" : "missing";
function pushNotificationTrackColorFor(theme: ReturnType<typeof useTheme>) {
  return {
    false: theme.overlayStrong,
    true: "#2CA36F",
  };
}

const defaultWebhookSettings: WebhookSettings = {
  wecom: { enabled: false },
  feishu: { enabled: false },
  dingtalk: { enabled: false },
  telegram: { enabled: false },
};

const webhookChannelOptions = [
  { label: "企业微信", value: "wecom" },
  { label: "飞书", value: "feishu" },
  { label: "钉钉", value: "dingtalk" },
  { label: "Telegram", value: "telegram" },
] as const;

type WebhookChannelKey = keyof WebhookSettings;

const webhookChannelMeta: Record<
  WebhookChannelKey,
  {
    label: string;
    hint: string;
    isTelegram?: boolean;
    showSecret?: boolean;
    secretLabel?: string;
  }
> = {
  wecom: {
    label: "企业微信",
    hint: "在企业微信群添加机器人后复制 Webhook 地址，无需加签",
  },
  feishu: {
    label: "飞书",
    hint: "在飞书群添加自定义机器人后复制 Webhook 地址，可填加签密钥",
    showSecret: true,
    secretLabel: "加签密钥（可选）",
  },
  dingtalk: {
    label: "钉钉",
    hint: "在钉钉群添加自定义机器人后复制 Webhook 地址，可填加签密钥",
    showSecret: true,
    secretLabel: "加签密钥（可选）",
  },
  telegram: {
    label: "Telegram",
    hint: "在 Telegram 中向 @BotFather 创建机器人获取 Token，再向机器人发送任意消息获取 Chat ID",
    isTelegram: true,
  },
};

function webhookChannelConfigured(settings: WebhookChannelSettings): boolean {
  return Boolean(settings.webhookUrl || (settings.botToken && settings.chatId));
}

type PushNotificationPreference = keyof typeof defaultPushNotificationPreferences;

export default function SettingsScreen() {
  const theme = useTheme();
  const { language, t } = useI18n();
  const styles = useSettingsStyles();
  const queryClient = useQueryClient();
  const connection = useSelector(() => chatStore$.connection.get());
  const hasPairedSession = useSelector(() => chatStore$.hasPairedSession.get());
  const serverUrl = useSelector(() => chatStore$.serverUrl.get());
  const statusQuery = useQuery({
    queryKey: serverStateKeys.status(),
    queryFn: serverStateQueryFns.status,
    enabled: false,
  });
  const rateLimitsQuery = useQuery({
    queryKey: serverStateKeys.rateLimits(),
    queryFn: serverStateQueryFns.rateLimits,
    enabled: connection === "connected",
  });
  const machineName = statusQuery.data?.machineName;
  const computerName = hasPairedSession
    ? (machineName ?? connectedComputerName(serverUrl))
    : "未配对电脑";
  const [appVersion] = useState(
    () => HotUpdater.getAppVersion() ?? Constants.expoConfig?.version ?? "1.0.0",
  );
  const releaseVersionLabel = formatMobileDisplayVersion(
    appVersion,
    mobilePackage.version,
    Constants.nativeBuildVersion,
  );
  const [appliedBundleSuffix] = useState(appliedHotUpdateBundleSuffix);
  const hotUpdaterTapCountRef = useRef(0);
  const [showHotUpdaterLogs, setShowHotUpdaterLogs] = useState(false);
  const hotUpdaterLogs = useHotUpdaterLogs();
  const backendMode = useSelector(() => backendMode$.get());
  const [backendSwitching, setBackendSwitching] = useState(false);
  const [isLanguagePickerOpen, setLanguagePickerOpen] = useState(false);
  const entitlement = useSelector(() => licenseState$.entitlement.get());
  const licenseLoading = useSelector(() => licenseState$.loading.get());
  const proActive = isProEntitlement(entitlement);

  useEffect(() => {
    if (hasPairedSession) {
      void refreshLicense();
    }
  }, [hasPairedSession]);

  async function switchAiBackend() {
    if (backendSwitching || !hasPairedSession) {
      return;
    }
    const target: RelayBackend = backendMode === "dsh" ? "codex" : "dsh";
    hapticSelection();
    setBackendSwitching(true);
    try {
      const switched = await switchRelayBackend(target, queryClient);
      if (!switched) {
        hapticWarning();
        Alert.alert("切换失败", "无法切换 Agent，请检查连接后重试。");
        return;
      }
      hapticSuccess();
      // 先把新 AI 的会话列表刷进缓存，退出设置后菜单里直接展示新列表。
      await fetchThreadsState(queryClient).catch(() => undefined);
      closeSettings();
    } finally {
      setBackendSwitching(false);
    }
  }
  const [serverUrlCandidates, setServerUrlCandidates] = useState(() =>
    getDeepSeekRemoteServerUrlCandidates(),
  );
  const [switchingServerUrl, setSwitchingServerUrl] = useState<string | undefined>();
  const [remoteTunnel, setRemoteTunnel] = useState<RemoteTunnelSettingsResponse | null>(null);
  const [remoteTunnelBusy, setRemoteTunnelBusy] = useState(false);
  // 模式判定以实际请求地址（MMKV）为准，避免 UI 状态与真实连接地址分叉
  // （例如内存状态仍指向公网、实际已切回局域网时按钮状态错乱）。
  const [resolvedServerUrl, setResolvedServerUrl] = useState(() => getDeepSeekRemoteServerUrl());
  useEffect(() => {
    setResolvedServerUrl(getDeepSeekRemoteServerUrl());
  }, [serverUrl, switchingServerUrl, remoteTunnelBusy]);
  const localServerUrlCandidates = serverUrlCandidates.filter((candidate) =>
    isLocalWifiServerUrl(candidate.url),
  );
  const remoteServerUrlCandidates = serverUrlCandidates.filter(
    (candidate) => !isLocalWifiServerUrl(candidate.url),
  );
  const currentServerUrlIsLocal = isLocalWifiServerUrl(resolvedServerUrl);
  // 方案A：远程隧道保持常开后，"本地 WiFi 控制 / 远程控制"只表示手机当前使用的连接地址，
  // 是否选中只由当前地址决定，不再受隧道开关状态影响。
  const localModeSelected = hasPairedSession && currentServerUrlIsLocal;
  const remoteModeSelected = hasPairedSession && !currentServerUrlIsLocal;
  const localModeAddress =
    localServerUrlCandidates.find((candidate) => candidate.url === resolvedServerUrl)?.url ??
    localServerUrlCandidates[0]?.url ??
    "未找到局域网地址";
  const remoteModeAddress =
    remoteTunnel?.status.publicUrl ?? remoteServerUrlCandidates[0]?.url ?? "未配置公网地址";
  const connectionModeBusy = Boolean(switchingServerUrl) || remoteTunnelBusy;
  const [desktopAutoFocus, setDesktopAutoFocusState] = useState(true);
  const [desktopAutoFocusUpdating, setDesktopAutoFocusUpdating] = useState(false);
  const [appUpdate, setAppUpdate] = useState<AppUpdateState>({
    status: "checking",
    updateInfo: null,
  });
  const [pushNotificationPreferences, setPushNotificationPreferences] = useState(
    defaultPushNotificationPreferences,
  );

  useEffect(() => {
    let cancelled = false;
    getRemoteTunnelSettings()
      .then((data) => {
        if (!cancelled) {
          setRemoteTunnel(data);
          rememberRemoteTunnelPublicUrl(data);
        }
      })
      .catch(() => {
        // 未配对或服务端不支持时静默忽略。
      });
    return () => {
      cancelled = true;
    };
  }, [hasPairedSession, serverUrl]);
  const [pushNotificationsLoading, setPushNotificationsLoading] = useState(false);
  const [pushNotificationsUpdating, setPushNotificationsUpdating] = useState(false);
  const [webhookSettings, setWebhookSettingsState] =
    useState<WebhookSettingsResponse>(defaultWebhookSettings);
  const [webhookSettingsLoading, setWebhookSettingsLoading] = useState(false);
  const [webhookSettingsSaving, setWebhookSettingsSaving] = useState(false);
  const [editingWebhookChannel, setEditingWebhookChannel] = useState<
    keyof WebhookSettings | undefined
  >(undefined);
  const pushNotificationsSupported = supportsPushNotifications();
  const rateLimitRows = visibleRateLimitRows(rateLimitsQuery.data?.buckets ?? []);
  const isAppUpdatePending =
    appUpdate.status === "downloading" ||
    appUpdate.status === "ready" ||
    appUpdate.status === "updating";
  const isAppUpdateActionDisabled =
    appUpdate.status === "downloading" || appUpdate.status === "updating";
  const appUpdateActionLabel =
    appUpdate.status === "downloading"
      ? "下载中"
      : appUpdate.status === "updating"
        ? "重启中"
        : "重启";

  useEffect(() => {
    let isActive = true;

    async function checkForAppUpdate() {
      try {
        const updateInfo = await HotUpdater.checkForUpdate({
          updateStrategy: "appVersion",
        });

        if (!isActive) {
          return;
        }

        if (!updateInfo) {
          setAppUpdate({
            status: "current",
            updateInfo: null,
          });
          return;
        }

        setAppUpdate({
          status: "downloading",
          updateInfo,
        });

        const didDownload = await updateInfo.updateBundle();

        if (!isActive) {
          return;
        }

        setAppUpdate({
          status: didDownload ? "ready" : "error",
          updateInfo: didDownload ? updateInfo : null,
        });
      } catch {
        if (isActive) {
          setAppUpdate({ status: "error", updateInfo: null });
        }
      }
    }

    void checkForAppUpdate();

    return () => {
      isActive = false;
    };
  }, []);

  useEffect(() => {
    setServerUrlCandidates(getDeepSeekRemoteServerUrlCandidates());
  }, [serverUrl]);

  useEffect(() => {
    let isActive = true;
    if (!hasPairedSession || !pushNotificationsSupported) {
      setPushNotificationPreferences(defaultPushNotificationPreferences);
      setPushNotificationsLoading(false);
      return () => {
        isActive = false;
      };
    }

    setPushNotificationsLoading(true);
    void getPushNotificationSettings()
      .then((settings) => {
        if (isActive) {
          setPushNotificationPreferences(settings.preferences);
        }
      })
      .catch(() => {
        if (isActive) {
          setPushNotificationPreferences(defaultPushNotificationPreferences);
        }
      })
      .finally(() => {
        if (isActive) {
          setPushNotificationsLoading(false);
        }
      });

    return () => {
      isActive = false;
    };
  }, [hasPairedSession, pushNotificationsSupported, serverUrl]);

  useEffect(() => {
    let isActive = true;
    if (!hasPairedSession) {
      setWebhookSettingsState(defaultWebhookSettings);
      setWebhookSettingsLoading(false);
      return () => {
        isActive = false;
      };
    }

    setWebhookSettingsLoading(true);
    void getWebhookSettings()
      .then((settings) => {
        if (isActive) {
          setWebhookSettingsState(settings);
        }
      })
      .catch(() => {
        if (isActive) {
          setWebhookSettingsState(defaultWebhookSettings);
        }
      })
      .finally(() => {
        if (isActive) {
          setWebhookSettingsLoading(false);
        }
      });

    return () => {
      isActive = false;
    };
  }, [hasPairedSession, serverUrl]);

  useEffect(() => {
    let isActive = true;
    if (!hasPairedSession) {
      setDesktopAutoFocusState(true);
      return () => {
        isActive = false;
      };
    }

    void getDesktopAutoFocus()
      .then((result) => {
        if (isActive) {
          setDesktopAutoFocusState(result.enabled);
        }
      })
      .catch(() => {
        // The relay may not expose the setting yet; keep the current state.
      });

    return () => {
      isActive = false;
    };
  }, [hasPairedSession, serverUrl]);

  function changeDesktopAutoFocus(value: boolean) {
    hapticSelection();
    setDesktopAutoFocusState(value);
    setDesktopAutoFocusUpdating(true);
    void setDesktopAutoFocus(value)
      .catch(() => {
        hapticWarning();
        setDesktopAutoFocusState(!value);
      })
      .finally(() => {
        setDesktopAutoFocusUpdating(false);
      });
  }

  function closeSettings() {
    hapticSelection();
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace("/");
  }

  function signOut() {
    hapticWarning();
    signOutDeepSeekRemoteSession();
    clearServerState(queryClient);
    resetChatSessionState();
    clearLicenseEntitlementFromStorage();
    licenseState$.set({ entitlement: null, loading: false, error: null, activated: false });
    router.replace("/");
  }

  async function updatePushNotificationPreference(
    preference: PushNotificationPreference,
    value: boolean,
  ) {
    if (pushNotificationsUpdating || !pushNotificationsSupported) {
      return;
    }

    const previousPreferences = pushNotificationPreferences;
    const nextPreferences = { ...previousPreferences, [preference]: value };
    hapticSelection();
    markInitialPushNotificationRegistrationCompleted();
    setPushNotificationPreferences(nextPreferences);
    setPushNotificationsUpdating(true);

    try {
      const registration = await resolvePushTokenForRegistration();
      const settings =
        nextPreferences.actionRequired || nextPreferences.turnTerminal
          ? await registerPushNotifications({
              ...(registration.expoPushToken ? { expoPushToken: registration.expoPushToken } : {}),
              platform: registration.platform,
              preferences: nextPreferences,
            })
          : await unregisterPushNotifications();
      setPushNotificationPreferences(settings.preferences);
    } catch (caught) {
      setPushNotificationPreferences(previousPreferences);
      hapticWarning();
      Alert.alert("通知不可用", settingsErrorMessage(caught));
    } finally {
      setPushNotificationsUpdating(false);
    }
  }

  function updateWebhookChannel(
    channel: keyof WebhookSettings,
    patch: Partial<WebhookChannelSettings>,
  ) {
    setWebhookSettingsState((current) => ({
      ...current,
      [channel]: { ...current[channel], ...patch },
    }));
  }

  function patchWebhookChannel(
    channel: keyof WebhookSettings,
    patch: Partial<WebhookChannelSettings>,
  ): WebhookSettings {
    return {
      ...webhookSettings,
      [channel]: { ...webhookSettings[channel], ...patch },
    };
  }

  async function saveWebhookSettings(nextSettings: WebhookSettings) {
    if (webhookSettingsSaving) {
      return;
    }

    setWebhookSettingsSaving(true);
    try {
      const settings = await setWebhookSettings(nextSettings);
      setWebhookSettingsState(settings);
    } catch (caught) {
      if (handleProRequiredError(caught, "bot_notify")) {
        // 服务端拒绝（非专业版/已过期）：回滚本地开关，避免 UI 显示已启用但实际未保存。
        setWebhookSettingsState(webhookSettings);
        return;
      }
      hapticWarning();
      Alert.alert("保存失败", settingsErrorMessage(caught));
    } finally {
      setWebhookSettingsSaving(false);
    }
  }

  async function ensureProFeature(
    action: "remote_control" | "bot_notify",
    onUpgraded?: () => void,
  ): Promise<boolean> {
    // 第一步永远是本地校验是否专业版：缓存是专业版就放行并后台刷新；
    // 不是专业版直接弹升级弹窗，不校验通道。刷新确认过期由降级流程处理。
    let current: Entitlement | null = licenseState$.entitlement.get();
    if (current === null) {
      // 授权状态未知（新安装/刚配对），先快速校验一次再决定。
      current = await refreshLicense({ force: true });
    }
    if (isProEntitlement(current)) {
      void refreshLicense({ force: true });
      return true;
    }
    hapticWarning();
    openProPaySheet(action, { onSuccess: onUpgraded });
    return false;
  }

  function handleProRequiredError(
    caught: unknown,
    action: "remote_control" | "bot_notify",
  ): boolean {
    if (isProRequiredError(caught)) {
      hapticWarning();
      openProPaySheet(action);
      return true;
    }
    return false;
  }

  function handleProCardPress() {
    hapticSelection();
    if (proActive) {
      // 已是专业版：只提示已激活和到期时间，不弹卡密弹窗（先强制刷新一次，刷新失败用缓存）。
      void refreshLicense({ force: true }).then((fresh) => {
        const expiry = fresh ? formatLicenseExpiry(fresh) : formatLicenseExpiry(entitlement);
        Alert.alert(t("pro.alreadyProTitle"), t("pro.alreadyProMessage", { date: expiry }));
      });
      return;
    }
    openProPaySheet("device_bind", {
      title: t("pro.title"),
      message: t("pro.statusFreeHint"),
    });
  }

  function handleBuyCardPress() {
    hapticSelection();
    if (Platform.OS === "android") {
      Linking.openURL(LICENSE_STORE_URL).catch(() => {
        Alert.alert(t("pro.buyCard"), t("pro.buyCardSoon"));
      });
      return;
    }
    // iOS：走苹果内购通道（未接入时保留占位提示），避免引导外部购买被审核拒绝。
    Alert.alert(t("pro.buyCard"), t("pro.buyCardSoon"));
  }

  function handleActivateCardPress() {
    hapticSelection();
    if (!hasPairedSession) {
      Alert.alert(t("pro.activateCard"), t("pro.pairFirstHint"));
      return;
    }
    openProPaySheet("device_bind", {
      title: t("pro.title"),
      message: t("pro.statusFreeHint"),
      step: "activate",
    });
  }

  async function handleWebhookToggle(channel: keyof WebhookSettings, enabled: boolean) {
    if (enabled && !webhookChannelConfigured(webhookSettings[channel])) {
      hapticSelection();
      setEditingWebhookChannel(channel);
      return;
    }
    if (enabled && !(await ensureProFeature("bot_notify", () => void handleWebhookToggle(channel, enabled)))) {
      return;
    }
    const next = patchWebhookChannel(channel, { enabled });
    setWebhookSettingsState(next);
    void saveWebhookSettings(next);
  }

  async function handleWebhookConfirm(channel: keyof WebhookSettings) {
    const current = webhookSettings[channel];
    if (!webhookChannelConfigured(current)) {
      hapticWarning();
      Alert.alert(
        "配置不完整",
        webhookChannelMeta[channel].isTelegram
          ? "请填写 Bot Token 和 Chat ID 后再保存。"
          : "请填写 Webhook 地址后再保存。",
      );
      return;
    }
    if (!(await ensureProFeature("bot_notify", () => void handleWebhookConfirm(channel)))) {
      return;
    }
    const next = patchWebhookChannel(channel, { enabled: true });
    setWebhookSettingsState(next);
    setEditingWebhookChannel(undefined);
    void saveWebhookSettings(next);
  }

  async function switchServerUrlTo(url: string) {
    if (url === serverUrl || switchingServerUrl) {
      return;
    }
    setSwitchingServerUrl(url);
    try {
      const normalized = setDeepSeekRemoteServerUrl(url);
      setServerUrl(normalized);
      setServerUrlCandidates(getDeepSeekRemoteServerUrlCandidates());
      clearServerState(queryClient);
      setConnection("checking");
      await refreshSession().catch(() => false);
      const [status] = await Promise.all([
        fetchStatusState(queryClient),
        fetchRateLimitsState(queryClient).catch(() => undefined),
      ]);
      setStatusState(queryClient, status);
      setConnection("connected");
    } catch (caught) {
      const message = settingsErrorMessage(caught);
      setConnection("offline", message);
      Alert.alert("服务器不可用", message);
    } finally {
      setSwitchingServerUrl(undefined);
    }
  }

  const remoteTunnelPublicUrlStorageKey = "deepseek-remote.remote-tunnel-public-url";

  function rememberRemoteTunnelPublicUrl(
    settings: RemoteTunnelSettingsResponse | null | undefined,
  ) {
    const publicUrl = settings?.status.publicUrl;
    if (publicUrl) {
      deepseekRemoteStorage.set(remoteTunnelPublicUrlStorageKey, publicUrl);
    }
  }

  /**
   * 通过当前连接（远程模式下走公网隧道）向服务器拉取它当前最新的局域网
   * 地址，并同步更新本地候选列表。这样即使 Mac 的局域网 IP 变了（DHCP
   * 重新分配），切回“本地 WiFi 控制”时也能拿到最新地址。
   */
  async function fetchFreshLocalServerUrls(): Promise<string[]> {
    try {
      const status = await getStatus();
      const freshUrls = (status.connectUrlCandidates ?? []).filter(isLocalWifiServerUrl);
      if (freshUrls.length > 0) {
        // 走合并版：别把隧道候选冲掉（老版本这里会丢）。
        refreshLocalServerUrlCandidates(freshUrls);
        setServerUrlCandidates(getDeepSeekRemoteServerUrlCandidates());
      }
      return freshUrls;
    } catch {
      return [];
    }
  }

  /**
   * 解析远程控制的公网地址。优先用隧道运行状态里的 publicUrl；
   * 隧道未启用时状态里的 publicUrl 为 null，但 settings 里仍保留服务器配置，
   * 可以直接拼出地址（这也是关闭 WiFi 后切换远程控制的关键）。
   */
  function resolveRemoteTunnelPublicUrl(
    current: RemoteTunnelSettingsResponse | null | undefined,
  ): string | undefined {
    if (isUsablePublicServerUrl(current?.status.publicUrl)) {
      return current.status.publicUrl;
    }
    const settings = current?.settings;
    const serverAddr = settings?.serverAddr?.trim();
    if (settings && serverAddr) {
      const built = `http://${serverAddr}:${settings.remotePort}`;
      if (isUsablePublicServerUrl(built)) {
        return built;
      }
    }
    const remembered = deepseekRemoteStorage.getString(remoteTunnelPublicUrlStorageKey);
    return isUsablePublicServerUrl(remembered) ? remembered : undefined;
  }

  /**
   * 切换到公网地址后，通过公网读取/开启隧道。若服务器上隧道已在运行
   * （例如应用本地状态过期），则只需确保连接地址是公网地址。
   */
  async function enableRemoteTunnelViaCurrentServer() {
    const viaPublic = await getRemoteTunnelSettings();
    setRemoteTunnel(viaPublic);
    rememberRemoteTunnelPublicUrl(viaPublic);
    if (!viaPublic.status.enabled) {
      const response = await setRemoteTunnelSettings(
        {
          ...viaPublic.settings,
          enabled: true,
        },
        { timeoutMs: remoteModeRequestTimeoutMs },
      );
      await handleRemoteTunnelEnabled(response);
    } else if (viaPublic.status.publicUrl && viaPublic.status.publicUrl !== serverUrl) {
      await switchServerUrlTo(viaPublic.status.publicUrl);
    }
  }

  async function waitForRemoteTunnelReady(): Promise<RemoteTunnelSettingsResponse> {
    let latest = remoteTunnel;
    if (!latest) {
      latest = await getRemoteTunnelSettings();
      setRemoteTunnel(latest);
    }
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      latest = await getRemoteTunnelSettings();
      setRemoteTunnel(latest);
      if (latest.status.lastError) {
        return latest;
      }
      if (latest.status.running && latest.status.publicUrl) {
        rememberRemoteTunnelPublicUrl(latest);
        return latest;
      }
    }
    return latest;
  }

  async function handleRemoteTunnelEnabled(response: RemoteTunnelSettingsResponse) {
    setRemoteTunnel(response);
    rememberRemoteTunnelPublicUrl(response);
    const settled = await waitForRemoteTunnelReady();
    if (settled.status.running && settled.status.publicUrl) {
      rememberRemoteTunnelPublicUrl(settled);
      await switchServerUrlTo(settled.status.publicUrl);
      return;
    }
    const errorMessage =
      settled.status.lastError ?? "云端隧道服务器未运行（frps 未启动），远程连接失败";
    try {
      const rolledBack = await setRemoteTunnelSettings({
        ...settled.settings,
        enabled: false,
      });
      setRemoteTunnel(rolledBack);
    } catch {
      // 回滚失败时保持现状，用户仍可手动关闭。
    }
    hapticWarning();
    Alert.alert("远程连接失败", errorMessage);
  }

  async function enableRemoteTunnel(
    current: RemoteTunnelSettingsResponse | null = remoteTunnel,
  ) {
    if (!current || remoteTunnelBusy) {
      return;
    }
    hapticSelection();
    setRemoteTunnelBusy(true);
    try {
      const targetPublicUrl = resolveRemoteTunnelPublicUrl(current);
      // 先快速探测当前地址（通常是局域网）是否可达；关闭 WiFi 后局域网失效，
      // 直接改用公网地址重新请求，避免请求一直卡在旧的局域网 IP 上。
      const currentReachable = await isServerReachable(serverUrl).catch(() => false);
      if (!currentReachable && targetPublicUrl) {
        const switched = await trySwitchServerUrlTo(targetPublicUrl);
        if (!switched) {
          hapticWarning();
          Alert.alert(
            "远程连接失败",
            "当前网络无法连接电脑，切换到公网地址也未成功。请确认电脑端中继服务已启动后重试。",
          );
          return;
        }
        await enableRemoteTunnelViaCurrentServer();
        return;
      }
      try {
        const response = await setRemoteTunnelSettings(
          {
            ...current.settings,
            enabled: true,
          },
          { timeoutMs: remoteModeRequestTimeoutMs },
        );
        await handleRemoteTunnelEnabled(response);
      } catch (caught) {
        if (handleProRequiredError(caught, "remote_control")) {
          return;
        }
        // 当前地址（通常是局域网）不可达（例如关闭 WiFi 后局域网失效）：
        // 切到公网地址（新 IP）后再从公网重试开启/连接。
        if (!targetPublicUrl) {
          hapticWarning();
          Alert.alert("远程连接设置失败", settingsErrorMessage(caught));
          return;
        }
        const switched = await trySwitchServerUrlTo(targetPublicUrl);
        if (!switched) {
          hapticWarning();
          Alert.alert(
            "远程连接失败",
            "当前网络无法连接电脑，切换到公网地址也未成功。请确认电脑端中继服务已启动后重试。",
          );
          return;
        }
        await enableRemoteTunnelViaCurrentServer();
      }
    } catch (caught) {
      if (handleProRequiredError(caught, "remote_control")) {
        return;
      }
      hapticWarning();
      Alert.alert("远程连接设置失败", settingsErrorMessage(caught));
    } finally {
      setRemoteTunnelBusy(false);
    }
  }

  async function trySwitchServerUrlTo(url: string): Promise<boolean> {
    if (url === serverUrl || switchingServerUrl) {
      return url === serverUrl;
    }
    const previousUrl = serverUrl;
    setSwitchingServerUrl(url);
    try {
      const normalized = setDeepSeekRemoteServerUrl(url);
      setServerUrl(normalized);
      setServerUrlCandidates(getDeepSeekRemoteServerUrlCandidates());
      clearServerState(queryClient);
      setConnection("checking");
      await withTimeout(
        refreshSession().catch(() => false),
        remoteModeRequestTimeoutMs,
      );
      const [status] = await withTimeout(
        Promise.all([
          fetchStatusState(queryClient),
          fetchRateLimitsState(queryClient).catch(() => undefined),
        ]),
        remoteModeRequestTimeoutMs,
      );
      setStatusState(queryClient, status);
      setConnection("connected");
      return true;
    } catch {
      // 切换失败时恢复切换前的地址，避免停留在连不上的地址上。
      try {
        const fallback = setDeepSeekRemoteServerUrl(previousUrl);
        setServerUrl(fallback);
        setServerUrlCandidates(getDeepSeekRemoteServerUrlCandidates());
        setConnection("offline");
      } catch {
        // 回滚失败时保持原地址，只清理忙碌状态，避免按钮永久锁死。
      }
      return false;
    } finally {
      setSwitchingServerUrl(undefined);
    }
  }

  async function selectLocalWifiMode() {
    if (!hasPairedSession || connectionModeBusy) {
      return;
    }
    hapticSelection();
    if (localModeSelected) {
      // 已经是本地 WiFi 控制，无需重复切换。
      return;
    }
    // 候选顺序：服务器上报的最新局域网地址（远程模式下经隧道获取）
    // → 记忆的局域网地址。两个来源都可用，避免配对时保存的地址过期。
    const freshLocalUrls = await fetchFreshLocalServerUrls();
    const localUrls = dedupeServerUrls([
      ...freshLocalUrls,
      ...localServerUrlCandidates.map((candidate) => candidate.url),
    ]);
    // 直接逐个尝试：能不能连上由真实请求决定。
    // 以前这里先跑一个「手机是否和电脑同网段」的前置判断，但它在 iOS 上会误判
    // （getIpAddressAsync 可能返回 IPv6 / 169.254 link-local / VPN 地址），
    // 一旦误判就一个请求都不发、直接报「不在同一局域网」，把能用的网络挡在门外。
    // 逐个尝试：能连上就切换成功；全部失败会自动回滚到原地址并提示。
    for (const url of localUrls) {
      if (url === serverUrl) {
        continue;
      }
      const switched = await trySwitchServerUrlTo(url);
      if (switched) {
        return;
      }
    }
    // 已知地址全试过了还连不上：扫一遍当前网段。
    // 电脑重新拿到 DHCP 租约（换了 IP）之后，手机记得的地址就全是死的，
    // 而它又连不上 relay、问不到新地址 —— 只能主动去网段里找。
    // 次数受限（一个断线周期最多 3 次、间隔 30 秒），见 lan-relay-discovery。
    if (canScanForRelayNow()) {
      noteRelayScan();
      const discovered = await scanForRelayOnLocalNetwork();
      if (discovered.length > 0) {
        refreshLocalServerUrlCandidates(discovered);
        for (const url of discovered) {
          if (url === serverUrl) {
            continue;
          }
          if (await trySwitchServerUrlTo(url)) {
            return;
          }
        }
      }
    }
    hapticWarning();
    if (localUrls.length === 0) {
      Alert.alert(
        "未找到本地电脑",
        "没有可用的局域网地址，扫描当前网段也没找到。请确认手机与电脑在同一 WiFi、电脑端中继服务已启动，或改用远程控制模式。",
      );
      return;
    }
    Alert.alert(
      "无法连接本地电脑",
      `已尝试 ${localUrls.length} 个局域网地址、并扫描了当前网段，均无法连接。请确认手机与电脑在同一 WiFi、电脑端中继服务已启动，或改用远程控制模式。`,
    );
  }

  async function selectRemoteMode() {
    if (!hasPairedSession || connectionModeBusy) {
      return;
    }
    hapticSelection();
    if (!(await ensureProFeature("remote_control", () => void selectRemoteMode()))) {
      return;
    }
    let current = remoteTunnel;
    if (!current) {
      try {
        current = await getRemoteTunnelSettings({ timeoutMs: remoteModeRequestTimeoutMs });
        setRemoteTunnel(current);
        rememberRemoteTunnelPublicUrl(current);
      } catch {
        current = null;
      }
    }
    if (current) {
      if (!current.status.enabled) {
        await enableRemoteTunnel(current);
        return;
      }
      const target = resolveRemoteTunnelPublicUrl(current);
      if (target && target !== serverUrl) {
        const switched = await trySwitchServerUrlTo(target);
        if (!switched) {
          hapticWarning();
          Alert.alert(
            "远程连接失败",
            "中继服务器已在运行，但无法通过公网地址访问，请确认电脑端中继服务已启动。",
          );
        }
      }
      return;
    }
    // 当前中继服务器不可达（例如关闭 WiFi 后局域网地址失效）：
    // 直接用记住的公网地址（新 IP）切换连接。
    const rememberedPublicUrl = deepseekRemoteStorage.getString(remoteTunnelPublicUrlStorageKey);
    const target = isUsablePublicServerUrl(rememberedPublicUrl)
      ? rememberedPublicUrl
      : remoteServerUrlCandidates[0]?.url;
    if (target && target !== serverUrl) {
      const switched = await trySwitchServerUrlTo(target);
      if (!switched) {
        hapticWarning();
        Alert.alert(
          "无法切换远程控制",
          "未找到可用的远程中继服务器地址，请先连接电脑所在 WiFi 开启一次远程控制。",
        );
      }
      return;
    }
    hapticWarning();
    Alert.alert(
      "无法切换远程控制",
      "未找到远程中继服务器地址，请先连接电脑所在 WiFi 开启一次远程控制。",
    );
  }

  async function applyAppUpdate() {
    if (!appUpdate.updateInfo || appUpdate.status !== "ready") {
      return;
    }

    hapticSelection();
    setAppUpdate((current) => ({ ...current, status: "updating" }));

    try {
      await HotUpdater.reload();
    } catch {
      setAppUpdate((current) => ({ ...current, status: "error" }));
      hapticWarning();
    }
  }

  function revealHotUpdaterLogs() {
    if (showHotUpdaterLogs) {
      hotUpdaterTapCountRef.current = 0;
      return;
    }

    hotUpdaterTapCountRef.current += 1;

    if (hotUpdaterTapCountRef.current < 5) {
      return;
    }

    hotUpdaterTapCountRef.current = 0;
    setShowHotUpdaterLogs(true);
  }

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.screen}>
      <View style={styles.container}>
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="返回会话"
            onPress={closeSettings}
            style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
          >
            <Icon name="back" size={19} tintColor={theme.text} />
          </Pressable>
          <View style={styles.titleGroup}>
            <ThemedText type="smallBold" style={styles.title}>
              {t("settings.title")}
            </ThemedText>
            <ThemedText type="code" themeColor="textSecondary" style={styles.subtitle}>
              {t("settings.account")}
            </ThemedText>
          </View>
          <View style={styles.headerButtonPlaceholder} />
        </View>

        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          style={styles.scroll}
        >
          <Animated.View layout={settingsLayoutTransition} style={styles.section}>
            <ThemedText type="small" themeColor="textSecondary" style={styles.sectionLabel}>
              {t("pro.title")}
            </ThemedText>
            <Animated.View layout={settingsLayoutTransition} style={styles.usageCard}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("pro.title")}
                onPress={handleProCardPress}
                style={({ pressed }) => [styles.languageRow, pressed && styles.pressed]}
              >
                <View style={styles.usageCopy}>
                  <View style={styles.proBadgeRow}>
                    <ThemedText type="smallBold" style={styles.usageTitle}>
                      {proActive ? t("pro.badge") : t("pro.freePlan")}
                    </ThemedText>
                    <View
                      style={[
                        styles.proBadge,
                        proActive ? styles.proBadgeActive : styles.proBadgeInactive,
                      ]}
                    >
                      <ThemedText type="smallBold" style={styles.proBadgeText}>
                        {proActive ? t("pro.badge") : t("pro.freePlan")}
                      </ThemedText>
                    </View>
                  </View>
                  <ThemedText type="small" themeColor="textSecondary" style={styles.usageSubtitle}>
                    {licenseLoading
                      ? t("common.loading")
                      : proActive
                        ? t("pro.expiresAt", { date: formatLicenseExpiry(entitlement) })
                        : t("pro.statusFreeHint")}
                  </ThemedText>
                </View>
                <Icon name="chevronRight" size={16} tintColor={theme.textSecondary} />
              </Pressable>
              <View style={styles.proActionsRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("pro.buyCard")}
                  onPress={handleBuyCardPress}
                  style={({ pressed }) => [
                    styles.proActionButton,
                    { borderColor: theme.backgroundSelected },
                    pressed && styles.pressed,
                  ]}
                >
                  <ThemedText type="smallBold" style={styles.proActionText}>
                    {t("pro.buyCard")}
                  </ThemedText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("pro.activateCard")}
                  onPress={handleActivateCardPress}
                  style={({ pressed }) => [
                    styles.proActionButton,
                    styles.proActionButtonPrimary,
                    pressed && styles.pressed,
                  ]}
                >
                  <ThemedText type="smallBold" style={styles.proActionTextPrimary}>
                    {t("pro.activateCard")}
                  </ThemedText>
                </Pressable>
              </View>
            </Animated.View>
          </Animated.View>

          <Animated.View layout={settingsLayoutTransition} style={styles.section}>
            <ThemedText type="small" themeColor="textSecondary" style={styles.sectionLabel}>
              {t("settings.agentSwitch")}
            </ThemedText>
            <Animated.View layout={settingsLayoutTransition} style={styles.usageCard}>
              <View style={styles.usageRow}>
                <View style={styles.usageCopy}>
                  <ThemedText type="smallBold" style={styles.usageTitle}>
                    {t("settings.currentlyUsing", {
                      agent: backendMode === "dsh" ? "DeepSeek Harness" : "Codex",
                    })}
                  </ThemedText>
                </View>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  backendMode === "dsh" ? t("settings.switchToCodex") : t("settings.switchToDsh")
                }
                disabled={backendSwitching || !hasPairedSession}
                onPress={() => void switchAiBackend()}
                style={({ pressed }) => [
                  styles.aiModeSwitchButton,
                  pressed && styles.pressed,
                  (!hasPairedSession || backendSwitching) && styles.aiModeSwitchButtonDisabled,
                ]}
              >
                <ThemedText type="smallBold" style={styles.aiModeSwitchButtonText}>
                  {backendSwitching
                    ? t("common.loading")
                    : backendMode === "dsh"
                      ? t("settings.switchToCodex")
                      : t("settings.switchToDsh")}
                </ThemedText>
              </Pressable>
            </Animated.View>
          </Animated.View>

          <Animated.View layout={settingsLayoutTransition} style={styles.section}>
            <ThemedText type="small" themeColor="textSecondary" style={styles.sectionLabel}>
              {t("settings.language")}
            </ThemedText>
            <Animated.View layout={settingsLayoutTransition} style={styles.usageCard}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("settings.language")}
                onPress={() => setLanguagePickerOpen(true)}
                style={({ pressed }) => [styles.languageRow, pressed && styles.pressed]}
              >
                <View style={styles.usageCopy}>
                  <ThemedText type="smallBold" style={styles.usageTitle}>
                    {t("settings.languageLabel")}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary" style={styles.usageSubtitle}>
                    {t("settings.languageSubtitle")}
                  </ThemedText>
                </View>
                <View style={styles.languageValueRow}>
                  <ThemedText type="smallBold" style={styles.languageValue}>
                    {language === "en" ? t("settings.english") : t("settings.zhHans")}
                  </ThemedText>
                  <Icon name="chevronRight" size={16} tintColor={theme.textSecondary} />
                </View>
              </Pressable>
            </Animated.View>
          </Animated.View>

          <Animated.View layout={settingsLayoutTransition} style={styles.section}>
            <ThemedText type="small" themeColor="textSecondary" style={styles.sectionLabel}>
              {t("settings.usageLimit")}
            </ThemedText>
            <Animated.View layout={settingsLayoutTransition} style={styles.usageCard}>
              {rateLimitRows.length > 0 ? (
                rateLimitRows.map((row, index) => (
                  <RateLimitProgressRow
                    key={row.id}
                    label={row.label}
                    remainingText={formatRateLimitRemaining(row.window)}
                    remainingPercent={row.window.remainingPercent}
                    usedPercent={row.window.usedPercent}
                    showDivider={index < rateLimitRows.length - 1}
                  />
                ))
              ) : (
                <Animated.View
                  key="usage-empty"
                  entering={settingsEnterTransition}
                  exiting={settingsExitTransition}
                  layout={settingsLayoutTransition}
                  style={styles.usageRow}
                >
                  <View style={styles.usageCopy}>
                    <ThemedText type="smallBold" style={styles.usageTitle}>
                      {t("settings.usageLimit")}
                    </ThemedText>
                    <ThemedText
                      type="small"
                      themeColor="textSecondary"
                      style={styles.usageSubtitle}
                    >
                      {rateLimitsQuery.isFetching
                        ? t("settings.checkingUsage")
                        : t("settings.usageUnavailable")}
                    </ThemedText>
                  </View>
                </Animated.View>
              )}
            </Animated.View>
          </Animated.View>

          <Animated.View layout={settingsLayoutTransition} style={styles.section}>
            <ThemedText type="small" themeColor="textSecondary" style={styles.sectionLabel}>
              {t("settings.connectedComputerSection")}
            </ThemedText>
            <Animated.View layout={settingsLayoutTransition} style={styles.connectionPanel}>
              <Animated.View layout={settingsFastLayoutTransition} style={styles.connectionHeader}>
                <View
                  style={[
                    styles.connectionDot,
                    connection === "connected" && styles.connectionDotConnected,
                    connection === "offline" && styles.connectionDotOffline,
                  ]}
                />
                <ThemedText type="smallBold" style={styles.connectionTitle} numberOfLines={1}>
                  {computerName}
                </ThemedText>
                <View style={styles.connectionBadge}>
                  <ThemedText type="code" style={styles.connectionBadgeText}>
                    {connectionLabel(connection)}
                  </ThemedText>
                </View>
              </Animated.View>
              {hasPairedSession ? (
                <>
                  {!remoteModeSelected ? (
                    <InfoLine label={t("settings.currentAddress")} value={compactServer(serverUrl)} />
                  ) : null}
                  <View style={styles.serverAddressList}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("settings.wifiControl")}
                      disabled={connectionModeBusy}
                      onPress={() => void selectLocalWifiMode()}
                      style={({ pressed }) => [
                        styles.serverAddressRow,
                        localModeSelected && styles.serverAddressRowSelected,
                        pressed && styles.pressed,
                      ]}
                    >
                      <View style={styles.serverAddressCopy}>
                        <ThemedText type="smallBold" style={styles.serverAddressLabel}>
                          {t("settings.wifiControl")}
                        </ThemedText>
                        <ThemedText
                          type="code"
                          themeColor="textSecondary"
                          style={styles.serverAddressValue}
                          numberOfLines={1}
                        >
                          {compactServer(localModeAddress)}
                        </ThemedText>
                      </View>
                      <View
                        style={[
                          styles.serverAddressStatus,
                          localModeSelected && styles.serverAddressStatusSelected,
                        ]}
                      >
                        <ThemedText
                          type="code"
                          style={[
                            styles.serverAddressStatusText,
                            localModeSelected && styles.serverAddressStatusTextSelected,
                          ]}
                        >
                          {switchingServerUrl === localModeAddress || remoteTunnelBusy
                            ? t("common.checking")
                            : localModeSelected
                              ? t("common.connected")
                              : t("settings.use")}
                        </ThemedText>
                      </View>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("settings.remoteControl")}
                      disabled={connectionModeBusy}
                      onPress={() => void selectRemoteMode()}
                      style={({ pressed }) => [
                        styles.serverAddressRow,
                        remoteModeSelected && styles.serverAddressRowSelected,
                        pressed && styles.pressed,
                      ]}
                    >
                      <View style={styles.serverAddressCopy}>
                        <ThemedText type="smallBold" style={styles.serverAddressLabel}>
                          {t("settings.remoteControl")}
                        </ThemedText>
                      </View>
                      <View
                        style={[
                          styles.serverAddressStatus,
                          remoteModeSelected && styles.serverAddressStatusSelected,
                        ]}
                      >
                        <ThemedText
                          type="code"
                          style={[
                            styles.serverAddressStatusText,
                            remoteModeSelected && styles.serverAddressStatusTextSelected,
                          ]}
                        >
                          {remoteTunnelBusy || switchingServerUrl === remoteModeAddress
                            ? t("common.checking")
                            : remoteModeSelected
                              ? t("common.connected")
                              : t("settings.use")}
                        </ThemedText>
                      </View>
                    </Pressable>
                  </View>
                </>
              ) : (
                <ThemedText type="small" themeColor="textSecondary" style={styles.unpairedCopy}>
                  {t("settings.pairFirst")}
                </ThemedText>
              )}
            </Animated.View>
          </Animated.View>

          {hasPairedSession ? (
            <Animated.View layout={settingsLayoutTransition} style={styles.section}>
              <ThemedText type="small" themeColor="textSecondary" style={styles.sectionLabel}>
                {t("settings.notifications")}
              </ThemedText>
              <Animated.View layout={settingsLayoutTransition} style={styles.notificationPanel}>
                {pushNotificationsSupported ? (
                  <>
                    <ThemedText
                      type="small"
                      themeColor="textSecondary"
                      style={styles.notificationIntro}
                    >
                      {t("settings.pushOnlyGeneric")}
                    </ThemedText>
                    <PushNotificationToggle
                      accessibilityLabel={t("settings.roundComplete")}
                      disabled={pushNotificationsLoading || pushNotificationsUpdating}
                      onValueChange={(value) =>
                        void updatePushNotificationPreference("turnTerminal", value)
                      }
                      title={t("settings.roundComplete")}
                      value={pushNotificationPreferences.turnTerminal}
                    />
                    <PushNotificationToggle
                      accessibilityLabel={t("settings.needAction")}
                      disabled={pushNotificationsLoading || pushNotificationsUpdating}
                      onValueChange={(value) =>
                        void updatePushNotificationPreference("actionRequired", value)
                      }
                      showDivider={false}
                      title={t("settings.needAction")}
                      value={pushNotificationPreferences.actionRequired}
                    />
                  </>
                ) : (
                  <ThemedText
                    type="small"
                    themeColor="textSecondary"
                    style={styles.notificationIntro}
                  >
                    {t("settings.pushUnsupported")}
                  </ThemedText>
                )}
              </Animated.View>
            </Animated.View>
          ) : null}

          {hasPairedSession ? (
            <Animated.View layout={settingsLayoutTransition} style={styles.section}>
              <ThemedText type="small" themeColor="textSecondary" style={styles.sectionLabel}>
                {t("settings.robotNotifications")}
              </ThemedText>
              <Animated.View layout={settingsLayoutTransition} style={styles.notificationPanel}>
                <ThemedText
                  type="small"
                  themeColor="textSecondary"
                  style={styles.notificationIntro}
                >
                  {t("settings.robotIntro")}
                </ThemedText>
                <View style={styles.webhookChannelList}>
                  {webhookChannelOptions.map(({ value: channel }) => {
                    const meta = webhookChannelMeta[channel];
                    return (
                      <WebhookChannelRow
                        configured={webhookChannelConfigured(webhookSettings[channel])}
                        disabled={webhookSettingsLoading || webhookSettingsSaving}
                        enabled={webhookSettings[channel].enabled}
                        key={channel}
                        label={meta.label}
                        onEdit={() => {
                          hapticSelection();
                          setEditingWebhookChannel(channel);
                        }}
                        onToggle={(enabled) => handleWebhookToggle(channel, enabled)}
                      />
                    );
                  })}
                </View>
              </Animated.View>
              <WebhookEditorSheet
                channel={editingWebhookChannel}
                disabled={webhookSettingsLoading || webhookSettingsSaving}
                onChange={(patch) => {
                  if (editingWebhookChannel) {
                    updateWebhookChannel(editingWebhookChannel, patch);
                  }
                }}
                onClose={() => setEditingWebhookChannel(undefined)}
                onConfirm={() => {
                  if (editingWebhookChannel) {
                    void handleWebhookConfirm(editingWebhookChannel);
                  }
                }}
                saving={webhookSettingsSaving}
                value={editingWebhookChannel ? webhookSettings[editingWebhookChannel] : undefined}
              />
            </Animated.View>
          ) : null}

          {hasPairedSession && backendMode !== "dsh" ? (
            <Animated.View layout={settingsLayoutTransition} style={styles.section}>
              <ThemedText type="small" themeColor="textSecondary" style={styles.sectionLabel}>
                {t("settings.desktopRemoteControl")}
              </ThemedText>
              <Animated.View layout={settingsLayoutTransition} style={styles.notificationPanel}>
                <PushNotificationToggle
                  accessibilityLabel={t("settings.autoFocusDesktop")}
                  disabled={desktopAutoFocusUpdating}
                  onValueChange={changeDesktopAutoFocus}
                  showDivider={false}
                  subtitle={t("settings.autoFocusDesktopSubtitle")}
                  title={t("settings.autoFocusDesktop")}
                  value={desktopAutoFocus}
                />
              </Animated.View>
            </Animated.View>
          ) : null}

          {hasPairedSession ? (
            <Animated.View layout={settingsLayoutTransition} style={styles.section}>
              <ThemedText type="small" themeColor="textSecondary" style={styles.sectionLabel}>
                {t("settings.session")}
              </ThemedText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("settings.signOut")}
                onPress={signOut}
                style={({ pressed }) => [styles.signOutRow, pressed && styles.pressed]}
              >
                <View style={styles.signOutContent}>
                  <View style={styles.signOutIconSlot}>
                    <Icon name="signOut" size={17} tintColor="#FFB4A8" />
                  </View>
                  <View style={styles.signOutCopy}>
                    <ThemedText type="smallBold" style={styles.signOutTitle}>
                      退出登录
                    </ThemedText>
                    <ThemedText
                      type="small"
                      themeColor="textSecondary"
                      style={styles.signOutSubtitle}
                    >
                      在此设备上重新配对
                    </ThemedText>
                  </View>
                </View>
              </Pressable>
            </Animated.View>
          ) : null}

          <Animated.View layout={settingsLayoutTransition} style={styles.versionFooter}>
            <Animated.View layout={settingsLayoutTransition} style={styles.versionRow}>
              <Pressable
                accessible={false}
                hitSlop={12}
                onPress={revealHotUpdaterLogs}
                style={styles.versionTapTarget}
              >
                <View style={styles.versionIcon}>
                  <Icon
                    name={isAppUpdatePending ? "refresh" : "permissionsAuto"}
                    size={12}
                    tintColor={isAppUpdatePending ? "#93E1B6" : theme.textSecondary}
                  />
                </View>
                <ThemedText type="code" themeColor="textSecondary" style={styles.versionText}>
                  版本 {releaseVersionLabel}
                  {appUpdate.status === "checking" ? " · 检查中" : null}
                  {appUpdate.status === "current" ? " · 已是最新" : null}
                  {appUpdate.status === "downloading" ? " · 下载中" : null}
                  {appUpdate.status === "ready" ? " · 可重启" : null}
                  {appUpdate.status === "error" ? " · 检查失败" : null}
                  {appliedBundleSuffix ? ` · 更新包 ${appliedBundleSuffix}` : null}
                </ThemedText>
              </Pressable>
              {isAppUpdatePending ? (
                <Animated.View
                  key="app-update-action"
                  entering={settingsEnterTransition}
                  exiting={settingsExitTransition}
                  layout={settingsLayoutTransition}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={appUpdate.status === "ready" ? "重启应用" : "准备应用更新"}
                    disabled={isAppUpdateActionDisabled}
                    onPress={() => void applyAppUpdate()}
                    style={({ pressed }) => [
                      styles.versionButton,
                      isAppUpdateActionDisabled && styles.versionButtonDisabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <ThemedText type="code" style={styles.versionButtonText}>
                      {appUpdateActionLabel}
                    </ThemedText>
                  </Pressable>
                </Animated.View>
              ) : null}
            </Animated.View>
            {isAppUpdatePending && appUpdate.updateInfo?.message ? (
              <Animated.View
                key="app-update-message"
                entering={settingsEnterTransition}
                exiting={settingsExitTransition}
                layout={settingsLayoutTransition}
              >
                <ThemedText type="small" themeColor="textSecondary" style={styles.versionMessage}>
                  {appUpdate.updateInfo.message}
                </ThemedText>
              </Animated.View>
            ) : null}
            {showHotUpdaterLogs ? (
              <Animated.View
                key="hot-updater-logs"
                entering={settingsEnterTransition}
                exiting={settingsExitTransition}
                layout={settingsLayoutTransition}
                style={styles.hotUpdaterLogPanel}
              >
                <View style={styles.hotUpdaterLogHeader}>
                  <ThemedText type="smallBold" style={styles.hotUpdaterLogTitle}>
                    日志 ({HotUpdater.getCohort()})
                  </ThemedText>
                  <View style={styles.hotUpdaterLogActions}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="清除更新日志"
                      onPress={clearHotUpdaterLogs}
                      style={({ pressed }) => [
                        styles.hotUpdaterLogButton,
                        pressed && styles.pressed,
                      ]}
                    >
                      <ThemedText type="code" style={styles.hotUpdaterLogButtonText}>
                        清除
                      </ThemedText>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="隐藏更新日志"
                      onPress={() => setShowHotUpdaterLogs(false)}
                      style={({ pressed }) => [
                        styles.hotUpdaterLogButton,
                        pressed && styles.pressed,
                      ]}
                    >
                      <ThemedText type="code" style={styles.hotUpdaterLogButtonText}>
                        隐藏
                      </ThemedText>
                    </Pressable>
                  </View>
                </View>
                <View style={styles.hotUpdaterConfigRow}>
                  <ThemedText type="code" style={styles.hotUpdaterConfigLabel}>
                    基础地址
                  </ThemedText>
                  <ThemedText
                    type="code"
                    style={[
                      styles.hotUpdaterConfigValue,
                      !hotUpdaterBaseUrl && styles.hotUpdaterConfigValueMissing,
                    ]}
                  >
                    {hotUpdaterBaseUrlStatus}
                  </ThemedText>
                </View>
                {hotUpdaterLogs.length > 0 ? (
                  hotUpdaterLogs.map((entry) => (
                    <View key={entry.id} style={styles.hotUpdaterLogRow}>
                      <ThemedText type="code" style={styles.hotUpdaterLogMeta}>
                        {formatHotUpdaterLogTime(entry.timestamp)} · {entry.level.toUpperCase()}
                      </ThemedText>
                      <ThemedText type="small" style={styles.hotUpdaterLogMessage}>
                        {entry.message}
                      </ThemedText>
                      {entry.details ? (
                        <ThemedText
                          type="code"
                          themeColor="textSecondary"
                          style={styles.hotUpdaterLogDetails}
                        >
                          {entry.details}
                        </ThemedText>
                      ) : null}
                    </View>
                  ))
                ) : (
                  <ThemedText type="small" themeColor="textSecondary" style={styles.versionMessage}>
                    No OTA download events captured in this session.
                  </ThemedText>
                )}
              </Animated.View>
            ) : null}
          </Animated.View>
        </ScrollView>
      </View>
      <AppBottomSheet
        onClose={() => setLanguagePickerOpen(false)}
        scrollable={false}
        subtitle={t("settings.languageSubtitle")}
        title={t("settings.language")}
        visible={isLanguagePickerOpen}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("settings.zhHans")}
          onPress={() => {
            hapticSelection();
            setAppLanguage("zh-Hans");
            setLanguagePickerOpen(false);
          }}
          style={({ pressed }) => [styles.languageOption, pressed && styles.pressed]}
        >
          <ThemedText
            type="smallBold"
            themeColor={language === "zh-Hans" ? "agentCyan" : "text"}
            style={styles.languageOptionText}
          >
            {t("settings.zhHans")}
          </ThemedText>
          {language === "zh-Hans" ? (
            <Icon name="check" size={16} tintColor={theme.agentCyan} />
          ) : null}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("settings.english")}
          onPress={() => {
            hapticSelection();
            setAppLanguage("en");
            setLanguagePickerOpen(false);
          }}
          style={({ pressed }) => [styles.languageOption, pressed && styles.pressed]}
        >
          <ThemedText
            type="smallBold"
            themeColor={language === "en" ? "agentCyan" : "text"}
            style={styles.languageOptionText}
          >
            {t("settings.english")}
          </ThemedText>
          {language === "en" ? (
            <Icon name="check" size={16} tintColor={theme.agentCyan} />
          ) : null}
        </Pressable>
      </AppBottomSheet>
    </SafeAreaView>
  );
}

function WebhookChannelEditor({
  disabled,
  meta,
  onChange,
  value,
}: {
  disabled: boolean;
  meta: (typeof webhookChannelMeta)[WebhookChannelKey];
  onChange: (patch: Partial<WebhookChannelSettings>) => void;
  value: WebhookChannelSettings;
}) {
  const styles = useSettingsStyles();
  const theme = useTheme();

  return (
    <View style={styles.webhookEditorFields}>
      {meta.isTelegram ? (
        <>
          <ThemedText type="small" themeColor="textSecondary" style={styles.webhookFieldLabel}>
            Bot Token
          </ThemedText>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            editable={!disabled}
            onChangeText={(botToken) => onChange({ botToken })}
            placeholder="123456789:AA…"
            placeholderTextColor={theme.textSecondary}
            secureTextEntry
            style={styles.webhookInput}
            value={value.botToken ?? ""}
          />
          <ThemedText type="small" themeColor="textSecondary" style={styles.webhookFieldLabel}>
            Chat ID
          </ThemedText>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            editable={!disabled}
            onChangeText={(chatId) => onChange({ chatId })}
            placeholder="例如 123456789 或 -1001234567890"
            placeholderTextColor={theme.textSecondary}
            style={styles.webhookInput}
            value={value.chatId ?? ""}
          />
        </>
      ) : (
        <>
          <ThemedText type="small" themeColor="textSecondary" style={styles.webhookFieldLabel}>
            Webhook 地址
          </ThemedText>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            editable={!disabled}
            onChangeText={(webhookUrl) => onChange({ webhookUrl })}
            placeholder="https://…"
            placeholderTextColor={theme.textSecondary}
            style={styles.webhookInput}
            value={value.webhookUrl ?? ""}
          />
          {meta.showSecret ? (
            <>
              <ThemedText type="small" themeColor="textSecondary" style={styles.webhookFieldLabel}>
                {meta.secretLabel}
              </ThemedText>
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                editable={!disabled}
                onChangeText={(secret) => onChange({ secret })}
                placeholder="未设置加签"
                placeholderTextColor={theme.textSecondary}
                secureTextEntry
                style={styles.webhookInput}
                value={value.secret ?? ""}
              />
            </>
          ) : null}
        </>
      )}
    </View>
  );
}

function WebhookChannelRow({
  configured,
  disabled,
  enabled,
  label,
  onEdit,
  onToggle,
}: {
  configured: boolean;
  disabled: boolean;
  enabled: boolean;
  label: string;
  onEdit: () => void;
  onToggle: (enabled: boolean) => void;
}) {
  const styles = useSettingsStyles();
  const theme = useTheme();

  return (
    <View style={styles.webhookChannelRow}>
      <View style={styles.notificationCopy}>
        <ThemedText type="smallBold" style={styles.webhookChannelRowTitle}>
          {label}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary" style={styles.webhookChannelRowStatus}>
          {enabled ? "已启用" : configured ? "已配置 · 未启用" : "未配置"}
        </ThemedText>
      </View>
      <Pressable
        accessibilityLabel={`编辑${label}渠道`}
        accessibilityRole="button"
        disabled={disabled}
        onPress={onEdit}
        style={({ pressed }) => [styles.webhookEditButton, pressed && styles.pressed]}
      >
        <ThemedText type="smallBold" style={styles.webhookEditButtonText}>
          编辑
        </ThemedText>
      </Pressable>
      <View style={styles.webhookSwitchSlot}>
        <Switch
          accessibilityLabel={`启用${label}机器人通知`}
          disabled={disabled}
          onValueChange={onToggle}
          thumbColor={enabled ? "#DDF7E7" : "#BEC5C3"}
          trackColor={pushNotificationTrackColorFor(theme)}
          value={enabled}
        />
      </View>
    </View>
  );
}

function WebhookEditorSheet({
  channel,
  disabled,
  onChange,
  onClose,
  onConfirm,
  saving,
  value,
}: {
  channel: WebhookChannelKey | undefined;
  disabled: boolean;
  onChange: (patch: Partial<WebhookChannelSettings>) => void;
  onClose: () => void;
  onConfirm: () => void;
  saving: boolean;
  value: WebhookChannelSettings | undefined;
}) {
  const styles = useSettingsStyles();
  const meta = channel ? webhookChannelMeta[channel] : undefined;

  return (
    <AppBottomSheet
      title={meta ? `配置${meta.label}` : "配置机器人"}
      subtitle={meta?.hint}
      onClose={onClose}
      visible={channel !== undefined}
    >
      {channel && meta && value ? (
        <>
          <WebhookChannelEditor disabled={disabled} meta={meta} onChange={onChange} value={value} />
          <Button
            accessibilityRole="button"
            accessibilityLabel="确定配置"
            disabled={disabled}
            onPress={onConfirm}
            size="lg"
            variant="default"
            className="h-12 rounded-xl"
            style={styles.webhookConfirmButton}
          >
            <ThemedText type="smallBold" style={styles.primaryActionText}>
              {saving ? "保存中…" : "确定配置"}
            </ThemedText>
          </Button>
        </>
      ) : null}
    </AppBottomSheet>
  );
}

function PushNotificationToggle({
  accessibilityLabel,
  disabled,
  onValueChange,
  showDivider = true,
  subtitle,
  title,
  value,
}: {
  accessibilityLabel: string;
  disabled: boolean;
  onValueChange: (value: boolean) => void;
  showDivider?: boolean;
  subtitle?: string;
  title: string;
  value: boolean;
}) {
  const styles = useSettingsStyles();
  const theme = useTheme();

  return (
    <Animated.View
      entering={settingsEnterTransition}
      exiting={settingsExitTransition}
      layout={settingsLayoutTransition}
      style={[styles.notificationRow, showDivider && styles.notificationRowDivider]}
    >
      <View style={styles.notificationCopy}>
        <ThemedText type="smallBold" style={styles.notificationTitle}>
          {title}
        </ThemedText>
        {subtitle ? (
          <ThemedText type="small" themeColor="textSecondary" style={styles.notificationSubtitle}>
            {subtitle}
          </ThemedText>
        ) : null}
      </View>
      <Switch
        accessibilityLabel={accessibilityLabel}
        disabled={disabled}
        onValueChange={onValueChange}
        thumbColor={value ? "#DDF7E7" : "#BEC5C3"}
        trackColor={pushNotificationTrackColorFor(theme)}
        value={value}
      />
    </Animated.View>
  );
}

function RateLimitProgressRow({
  label,
  remainingPercent,
  remainingText,
  showDivider,
  usedPercent,
}: {
  label: string;
  remainingPercent: number;
  remainingText: string;
  showDivider: boolean;
  usedPercent: number;
}) {
  const styles = useSettingsStyles();
  const clampedUsedPercent = clampPercent(usedPercent);
  const clampedRemainingPercent = clampPercent(remainingPercent);
  const progressColor = rateLimitProgressColor(clampedRemainingPercent);

  return (
    <Animated.View
      entering={settingsEnterTransition}
      exiting={settingsExitTransition}
      layout={settingsLayoutTransition}
      style={[styles.usageRow, showDivider && styles.usageRowDivider]}
    >
      <View style={styles.usageHeader}>
        <View style={styles.usageCopy}>
          <ThemedText type="smallBold" style={styles.usageTitle} numberOfLines={1}>
            {label}
          </ThemedText>
          <ThemedText
            type="small"
            themeColor="textSecondary"
            style={styles.usageSubtitle}
            numberOfLines={1}
          >
            {remainingText} left
          </ThemedText>
        </View>
        <View style={[styles.usagePercentBadge, { borderColor: progressColor }]}>
          <ThemedText type="code" style={[styles.usagePercentText, { color: progressColor }]}>
            {clampedRemainingPercent}%
          </ThemedText>
        </View>
      </View>
      <View
        accessibilityRole="progressbar"
        accessibilityValue={{
          max: 100,
          min: 0,
          now: clampedUsedPercent,
          text: `${clampedUsedPercent}% used`,
        }}
        style={styles.usageProgressTrack}
      >
        <View
          style={[
            styles.usageProgressFill,
            { backgroundColor: progressColor, width: `${clampedUsedPercent}%` },
          ]}
        />
      </View>
      <View style={styles.usageMetaRow}>
        <ThemedText type="code" themeColor="textSecondary" style={styles.usageMetaText}>
          Used {clampedUsedPercent}%
        </ThemedText>
        <ThemedText type="code" themeColor="textSecondary" style={styles.usageMetaText}>
          Remaining {clampedRemainingPercent}%
        </ThemedText>
      </View>
    </Animated.View>
  );
}

function InfoLine({
  label,
  numberOfLines = 1,
  value,
}: {
  label: string;
  numberOfLines?: number;
  value: string;
}) {
  const styles = useSettingsStyles();

  return (
    <Animated.View
      entering={settingsEnterTransition}
      exiting={settingsExitTransition}
      layout={settingsLayoutTransition}
      style={styles.infoLine}
    >
      <ThemedText type="small" themeColor="textSecondary" style={styles.infoLineLabel}>
        {label}
      </ThemedText>
      <ThemedText type="code" style={styles.infoLineValue} numberOfLines={numberOfLines}>
        {value}
      </ThemedText>
    </Animated.View>
  );
}

function connectedComputerName(serverUrl: string) {
  if (!serverUrl) {
    return "未配对电脑";
  }

  try {
    return new URL(serverUrl).hostname;
  } catch {
    return compactServer(serverUrl);
  }
}

// 切换远程控制模式时的请求超时：避免关闭 WiFi 后请求一直卡在旧的局域网 IP 上。
const remoteModeRequestTimeoutMs = 6_000;

async function isServerReachable(serverUrl: string, timeoutMs = 3000) {
  try {
    await withTimeout(fetch(serverUrl, { method: "GET" }), timeoutMs);
    return true;
  } catch {
    return false;
  }
}

function isUsablePublicServerUrl(url: string | null | undefined): url is string {
  if (!url) {
    return false;
  }
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host !== "0.0.0.0" &&
      host !== "::" &&
      host !== "localhost" &&
      host !== "127.0.0.1" &&
      host !== "::1"
    );
  } catch {
    return false;
  }
}

function compactServer(serverUrl: string) {
  return serverUrl ? serverUrl.replace(/^https?:\/\//, "") : "未配对";
}

function connectionLabel(connection: "checking" | "connected" | "offline") {
  switch (connection) {
    case "connected":
      return "在线";
    case "checking":
      return "检查中";
    case "offline":
      return "离线";
  }
}

function clampPercent(value: number) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function rateLimitProgressColor(remainingPercent: number) {
  if (remainingPercent <= 10) {
    return "#FF9B8D";
  }
  if (remainingPercent <= 30) {
    return "#F2B84B";
  }
  return "#93E1B6";
}

function settingsErrorMessage(error: unknown) {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "无法连接到所选服务器地址。";
}

function appliedHotUpdateBundleSuffix() {
  try {
    const bundleId = HotUpdater.getBundleId();
    if (!bundleId || bundleId === HotUpdater.getMinBundleId()) {
      return undefined;
    }
    return bundleId.slice(-8);
  } catch {
    return undefined;
  }
}

type AppUpdateInfo = Awaited<ReturnType<typeof HotUpdater.checkForUpdate>>;

type AppUpdateState = {
  status: "checking" | "current" | "downloading" | "ready" | "updating" | "error";
  updateInfo: AppUpdateInfo;
};

const settingsLayoutTransition = LinearTransition.duration(180);
const settingsFastLayoutTransition = LinearTransition.duration(120);
const settingsEnterTransition = FadeIn.duration(120);
const settingsExitTransition = FadeOut.duration(90);

function useSettingsStyles() {
  const theme = useTheme();

  return StyleSheet.create({
    screen: {
      alignItems: "center",
      backgroundColor: theme.background,
      flex: 1,
    },
    container: {
      flex: 1,
      maxWidth: MaxContentWidth,
      width: "100%",
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      gap: 10,
      paddingBottom: 8,
      paddingHorizontal: 18,
      paddingTop: 6,
    },
    headerButton: {
      alignItems: "center",
      backgroundColor: theme.backgroundSelected,
      borderColor: theme.overlayBorder,
      borderRadius: 20,
      borderWidth: 1,
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    headerButtonPlaceholder: {
      height: 40,
      width: 40,
    },
    titleGroup: {
      alignItems: "center",
      flex: 1,
      minWidth: 0,
    },
    title: {
      fontSize: 17,
      lineHeight: 22,
      textAlign: "center",
    },
    subtitle: {
      fontSize: 10,
      lineHeight: 14,
      opacity: 0.84,
      textAlign: "center",
    },
    content: {
      gap: Spacing.four,
      paddingBottom: Spacing.five,
      paddingHorizontal: 18,
      paddingTop: Spacing.three,
    },
    scroll: {
      flex: 1,
    },
    section: {
      gap: Spacing.two,
    },
    sectionLabel: {
      fontFamily: Fonts.sansMedium,
      fontSize: 11,
      lineHeight: 16,
      opacity: 0.68,
    },
    versionFooter: {
      gap: 3,
      paddingTop: Spacing.two,
    },
    versionRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 7,
      minHeight: 26,
    },
    versionIcon: {
      alignItems: "center",
      height: 16,
      justifyContent: "center",
      width: 16,
    },
    versionTapTarget: {
      alignItems: "center",
      flex: 1,
      flexDirection: "row",
      gap: 7,
      minHeight: 26,
      minWidth: 0,
    },
    versionText: {
      flex: 1,
      fontSize: 10,
      lineHeight: 14,
      minWidth: 0,
    },
    versionButton: {
      alignItems: "center",
      backgroundColor: "rgba(44, 163, 111, 0.13)",
      borderColor: "rgba(44, 163, 111, 0.28)",
      borderRadius: 6,
      borderWidth: 1,
      flexShrink: 0,
      justifyContent: "center",
      minHeight: 26,
      paddingHorizontal: 9,
    },
    versionButtonDisabled: {
      opacity: 0.62,
    },
    versionButtonText: {
      color: "#93E1B6",
      fontFamily: Fonts.monoMedium,
      fontSize: 10,
      lineHeight: 13,
    },
    versionMessage: {
      fontSize: 11,
      lineHeight: 15,
    },
    hotUpdaterLogPanel: {
      backgroundColor: "rgba(255, 255, 255, 0.05)",
      borderColor: "rgba(255, 255, 255, 0.1)",
      borderRadius: 8,
      borderWidth: 1,
      gap: Spacing.two,
      marginTop: Spacing.two,
      padding: Spacing.three,
    },
    hotUpdaterLogHeader: {
      alignItems: "center",
      flexDirection: "row",
      gap: Spacing.two,
    },
    hotUpdaterLogTitle: {
      flex: 1,
      fontSize: 13,
      lineHeight: 18,
    },
    hotUpdaterLogActions: {
      flexDirection: "row",
      gap: Spacing.one,
    },
    hotUpdaterLogButton: {
      borderColor: "rgba(255, 255, 255, 0.12)",
      borderRadius: 6,
      borderWidth: 1,
      paddingHorizontal: 7,
      paddingVertical: 4,
    },
    hotUpdaterLogButtonText: {
      color: theme.textSecondary,
      fontFamily: Fonts.monoMedium,
      fontSize: 9,
      lineHeight: 12,
    },
    hotUpdaterConfigRow: {
      backgroundColor: "rgba(140, 199, 255, 0.07)",
      borderColor: "rgba(140, 199, 255, 0.14)",
      borderRadius: 6,
      borderWidth: 1,
      gap: 3,
      paddingHorizontal: 8,
      paddingVertical: 7,
    },
    hotUpdaterConfigLabel: {
      color: "#8CC7FF",
      fontFamily: Fonts.monoMedium,
      fontSize: 9,
      lineHeight: 12,
    },
    hotUpdaterConfigValue: {
      color: theme.text,
      fontFamily: Fonts.monoMedium,
      fontSize: 10,
      lineHeight: 14,
    },
    hotUpdaterConfigValueMissing: {
      color: "#FFB4A8",
    },
    hotUpdaterLogRow: {
      borderTopColor: "rgba(255, 255, 255, 0.08)",
      borderTopWidth: 1,
      gap: 2,
      paddingTop: Spacing.two,
    },
    hotUpdaterLogMeta: {
      color: theme.textSecondary,
      fontFamily: Fonts.monoMedium,
      fontSize: 9,
      lineHeight: 12,
    },
    hotUpdaterLogMessage: {
      color: theme.text,
      fontSize: 12,
      lineHeight: 16,
    },
    hotUpdaterLogDetails: {
      fontSize: 10,
      lineHeight: 14,
    },
    connectionPanel: {
      backgroundColor: theme.backgroundElement,
      borderColor: theme.overlayBorder,
      borderRadius: 8,
      borderWidth: 1,
      gap: Spacing.two,
      padding: Spacing.three,
    },
    notificationPanel: {
      backgroundColor: theme.backgroundElement,
      borderColor: theme.overlayBorder,
      borderRadius: 8,
      borderWidth: 1,
      overflow: "hidden",
    },
    notificationIntro: {
      fontSize: 12,
      lineHeight: 17,
      paddingHorizontal: Spacing.three,
      paddingTop: Spacing.three,
    },
    notificationRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: Spacing.two,
      minHeight: 70,
      paddingHorizontal: Spacing.three,
      paddingVertical: 10,
    },
    notificationRowDivider: {
      borderBottomColor: theme.overlayBorder,
      borderBottomWidth: 1,
    },
    notificationCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    notificationTitle: {
      fontSize: 14,
      lineHeight: 19,
    },
    notificationSubtitle: {
      fontSize: 12,
      lineHeight: 16,
    },
    webhookChannelList: {
      gap: Spacing.one,
      paddingHorizontal: Spacing.three,
      paddingTop: Spacing.two,
    },
    webhookChannelRow: {
      alignItems: "center",
      backgroundColor: theme.overlaySoft,
      borderColor: theme.overlayBorder,
      borderRadius: 8,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: Spacing.two,
      minHeight: 48,
      paddingLeft: Spacing.two,
      paddingRight: Spacing.two,
    },
    webhookChannelRowTitle: {
      fontSize: 13,
      lineHeight: 18,
    },
    webhookChannelRowStatus: {
      fontSize: 11,
      lineHeight: 15,
    },
    webhookEditButton: {
      alignItems: "center",
      backgroundColor: theme.backgroundSelected,
      borderColor: theme.overlayBorder,
      borderRadius: 8,
      borderWidth: 1,
      height: 34,
      justifyContent: "center",
      minWidth: 52,
      paddingHorizontal: 10,
    },
    webhookSwitchSlot: {
      height: 34,
      justifyContent: "center",
    },
    webhookEditButtonText: {
      color: theme.textSecondaryStrong,
      fontSize: 12,
      lineHeight: 16,
    },
    webhookEditorFields: {
      gap: Spacing.one,
      paddingBottom: Spacing.two,
    },
    webhookConfirmButton: {
      alignSelf: "stretch",
      marginTop: Spacing.two,
    },
    primaryActionText: {
      color: "#141414",
      fontSize: 13,
      lineHeight: 17,
    },
    webhookFieldLabel: {
      fontSize: 10,
      lineHeight: 14,
      marginTop: 10,
      opacity: 0.68,
    },
    webhookInput: {
      backgroundColor: theme.overlaySoft,
      borderColor: theme.overlayBorder,
      borderRadius: 8,
      borderWidth: 1,
      color: theme.text,
      fontFamily: Fonts.monoMedium,
      fontSize: 11,
      lineHeight: 15,
      marginTop: 6,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    usageCard: {
      backgroundColor: theme.backgroundElement,
      borderColor: theme.overlayBorder,
      borderRadius: 8,
      borderWidth: 1,
      overflow: "hidden",
    },
    languageRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: Spacing.two,
      justifyContent: "space-between",
      minHeight: 72,
      paddingHorizontal: Spacing.three,
      paddingVertical: 12,
    },
    proBadge: {
      alignItems: "center",
      borderRadius: 999,
      borderWidth: 1,
      justifyContent: "center",
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    proBadgeActive: {
      backgroundColor: "rgba(252, 196, 62, 0.14)",
      borderColor: "rgba(252, 196, 62, 0.55)",
    },
    proBadgeInactive: {
      backgroundColor: theme.overlaySoft,
      borderColor: theme.overlayBorder,
    },
    proBadgeRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
    },
    proBadgeText: {
      fontSize: 11,
      lineHeight: 15,
    },
    proActionButton: {
      alignItems: "center",
      borderRadius: 10,
      borderWidth: 1,
      flex: 1,
      justifyContent: "center",
      minHeight: 42,
      paddingHorizontal: 10,
    },
    proActionButtonPrimary: {
      backgroundColor: theme.agentCyan,
      borderColor: theme.agentCyan,
    },
    proActionText: {
      color: theme.text,
    },
    proActionTextPrimary: {
      color: "#FFFFFF",
    },
    proActionsRow: {
      flexDirection: "row",
      gap: 10,
      paddingBottom: 12,
      paddingHorizontal: Spacing.three,
    },
    languageValueRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 6,
    },
    languageValue: {
      color: theme.textSecondary,
      fontSize: 13,
      lineHeight: 17,
    },
    languageOption: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      minHeight: 48,
      paddingHorizontal: Spacing.three,
    },
    languageOptionText: {
      fontSize: 15,
      lineHeight: 20,
    },
    aiModeSwitchButton: {
      alignItems: "center",
      backgroundColor: "rgba(44, 163, 111, 0.12)",
      borderColor: "rgba(44, 163, 111, 0.38)",
      borderRadius: 8,
      borderWidth: 1,
      justifyContent: "center",
      marginBottom: 12,
      marginHorizontal: Spacing.three,
      minHeight: 44,
      paddingHorizontal: 12,
    },
    aiModeSwitchButtonText: {
      color: "#3BB27E",
      fontSize: 13,
      lineHeight: 17,
    },
    aiModeSwitchButtonDisabled: {
      opacity: 0.45,
    },
    usageRow: {
      gap: Spacing.two,
      minHeight: 84,
      paddingHorizontal: Spacing.three,
      paddingVertical: 12,
    },
    usageRowDivider: {
      borderBottomColor: theme.overlayBorder,
      borderBottomWidth: 1,
    },
    usageHeader: {
      alignItems: "center",
      flexDirection: "row",
      gap: Spacing.two,
    },
    usageCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    usageTitle: {
      fontSize: 14,
      lineHeight: 19,
    },
    usageSubtitle: {
      fontSize: 12,
      lineHeight: 16,
    },
    usagePercentBadge: {
      alignItems: "center",
      backgroundColor: theme.overlaySoft,
      borderRadius: 6,
      borderWidth: 1,
      flexShrink: 0,
      justifyContent: "center",
      minWidth: 48,
      paddingHorizontal: 8,
      paddingVertical: 4,
    },
    usagePercentText: {
      fontFamily: Fonts.monoMedium,
      fontSize: 12,
      lineHeight: 15,
    },
    usageProgressTrack: {
      backgroundColor: theme.overlaySoft,
      borderRadius: 999,
      height: 8,
      overflow: "hidden",
      width: "100%",
    },
    usageProgressFill: {
      borderRadius: 999,
      height: "100%",
    },
    usageMetaRow: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      minHeight: 14,
    },
    usageMetaText: {
      fontFamily: Fonts.monoMedium,
      fontSize: 10,
      lineHeight: 13,
    },
    connectionHeader: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      minHeight: 24,
    },
    connectionDot: {
      backgroundColor: "#f2b84b",
      borderRadius: 4,
      height: 8,
      width: 8,
    },
    connectionDotConnected: {
      backgroundColor: "#2ca36f",
    },
    connectionDotOffline: {
      backgroundColor: "#d84f4f",
    },
    connectionTitle: {
      flex: 1,
      fontSize: 14,
      lineHeight: 19,
      minWidth: 0,
    },
    unpairedCopy: {
      fontSize: 13,
      lineHeight: 18,
    },
    connectionBadge: {
      backgroundColor: "rgba(255, 255, 255, 0.06)",
      borderColor: "rgba(255, 255, 255, 0.1)",
      borderRadius: 6,
      borderWidth: 1,
      flexShrink: 0,
      paddingHorizontal: 7,
      paddingVertical: 3,
    },
    connectionBadgeText: {
      color: theme.textSecondary,
      fontFamily: Fonts.monoMedium,
      fontSize: 9,
      lineHeight: 12,
    },
    infoLine: {
      gap: 2,
      minHeight: 20,
    },
    infoLineLabel: {
      fontSize: 12,
      lineHeight: 16,
    },
    infoLineValue: {
      color: theme.text,
      fontSize: 12,
      lineHeight: 16,
    },
    serverAddressList: {
      gap: 7,
      paddingTop: 2,
    },
    serverAddressRow: {
      alignItems: "center",
      backgroundColor: "rgba(255, 255, 255, 0.04)",
      borderColor: "rgba(255, 255, 255, 0.08)",
      borderRadius: 7,
      borderWidth: 1,
      flexDirection: "row",
      gap: Spacing.two,
      minHeight: 54,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    serverAddressRowSelected: {
      backgroundColor: "rgba(44, 163, 111, 0.12)",
      borderColor: "rgba(147, 225, 182, 0.24)",
    },
    serverAddressCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    serverAddressLabel: {
      fontSize: 13,
      lineHeight: 17,
    },
    serverAddressValue: {
      fontSize: 11,
      lineHeight: 15,
    },
    serverAddressStatus: {
      alignItems: "center",
      backgroundColor: "rgba(255, 255, 255, 0.05)",
      borderColor: "rgba(255, 255, 255, 0.1)",
      borderRadius: 6,
      borderWidth: 1,
      flexShrink: 0,
      justifyContent: "center",
      minWidth: 62,
      paddingHorizontal: 7,
      paddingVertical: 4,
    },
    serverAddressStatusSelected: {
      backgroundColor: "rgba(44, 163, 111, 0.16)",
      borderColor: "rgba(147, 225, 182, 0.28)",
    },
    serverAddressStatusText: {
      color: theme.textSecondary,
      fontFamily: Fonts.monoMedium,
      fontSize: 9,
      lineHeight: 12,
    },
    serverAddressStatusTextSelected: {
      color: "#93E1B6",
    },
    signOutRow: {
      backgroundColor: "rgba(216, 79, 79, 0.08)",
      borderColor: "rgba(255, 180, 168, 0.14)",
      borderRadius: 8,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 64,
      paddingHorizontal: Spacing.three,
    },
    signOutContent: {
      alignItems: "center",
      flexDirection: "row",
      minHeight: 62,
      width: "100%",
    },
    signOutIconSlot: {
      alignItems: "center",
      backgroundColor: "rgba(216, 79, 79, 0.16)",
      borderRadius: 15,
      flexShrink: 0,
      height: 30,
      justifyContent: "center",
      marginRight: 12,
      width: 30,
    },
    signOutCopy: {
      flex: 1,
      justifyContent: "center",
      minWidth: 0,
    },
    signOutTitle: {
      fontSize: 14,
      lineHeight: 19,
    },
    signOutSubtitle: {
      fontSize: 12,
      lineHeight: 16,
    },
    pressed: {
      opacity: 0.7,
    },
  });
}

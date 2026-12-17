import { observable } from "@legendapp/state";
import { Platform } from "react-native";

import { deepseekRemoteStorage } from "@/lib/deepseek-remote-server-url-storage";

import {
  activateLicense as activateLicenseRequest,
  getLicenseStatus,
  type Entitlement,
} from "@/lib/deepseek-remote-api";

export type ProGateAction = "remote_control" | "bot_notify" | "device_bind";

export type ProPayStep = "overview" | "activate";

export type LicenseState = {
  entitlement: Entitlement | null;
  loading: boolean;
  error: string | null;
  activated: boolean;
};

export const licenseState$ = observable<LicenseState>({
  entitlement: null,
  loading: false,
  error: null,
  activated: false,
});

/** 卡密购买店铺（安卓端跳转，iOS 走苹果内购）。 */
export const LICENSE_STORE_URL = "https://example.org";

/** iOS 暂无收费接口：默认直接是专业版（保留收费 UI 与逻辑，后续接入内购后移除）。*/
const iOS_PRO_ENTITLEMENT: Entitlement = {
  tier: "pro",
  status: "active",
  features: {
    remoteControl: true,
    botNotify: true,
  },
  maxDevices: 99,
  expiresAt: null,
};

function isIosProByDefault() {
  return Platform.OS === "ios";
}

function applyIosProEntitlement() {
  licenseState$.entitlement.set(iOS_PRO_ENTITLEMENT);
  licenseState$.activated.set(true);
  licenseState$.error.set(null);
  saveLicenseEntitlementToStorage(iOS_PRO_ENTITLEMENT);
}

const licenseEntitlementStorageKey = "deepseek-remote.license-entitlement";

export function saveLicenseEntitlementToStorage(entitlement: Entitlement) {
  try {
    deepseekRemoteStorage.set(licenseEntitlementStorageKey, JSON.stringify(entitlement));
  } catch {
    // 存储失败不影响内存态。
  }
}

export function clearLicenseEntitlementFromStorage() {
  try {
    deepseekRemoteStorage.remove(licenseEntitlementStorageKey);
  } catch {
    // ignore
  }
}

/** App 启动时先恢复上次的授权状态，避免重启后短暂显示未激活。 */
export function restoreLicenseFromStorage() {
  if (isIosProByDefault()) {
    applyIosProEntitlement();
    return;
  }
  try {
    const raw = deepseekRemoteStorage.getString(licenseEntitlementStorageKey);
    if (!raw) {
      return;
    }
    const parsed = JSON.parse(raw) as Entitlement;
    if (parsed && typeof parsed.tier === "string") {
      licenseState$.entitlement.set(parsed);
      licenseState$.activated.set(parsed.tier === "pro");
    }
  } catch {
    // ignore
  }
}

export const proPaySheet$ = observable<{
  visible: boolean;
  action: ProGateAction | null;
  title: string;
  message: string;
  step: ProPayStep;
}>({
  visible: false,
  action: null,
  title: "升级专业版",
  message: "",
  step: "overview",
});

/** 专业版过期/降级后，在聊天页面弹一次提示。 */
export const proDowngradeNotice$ = observable<{ message: string | null }>({
  message: null,
});

export function setProDowngradeNotice(message: string) {
  proDowngradeNotice$.message.set(message);
}

export function clearProDowngradeNotice() {
  proDowngradeNotice$.message.set(null);
}

let proPaySuccessCallback: (() => void) | undefined;

export function setProPaySuccessCallback(callback: (() => void) | undefined) {
  proPaySuccessCallback = callback;
}

export function runProPaySuccessCallback() {
  const callback = proPaySuccessCallback;
  proPaySuccessCallback = undefined;
  callback?.();
}

export async function refreshLicense(options: { force?: boolean } = {}): Promise<Entitlement | null> {
  const current = licenseState$.entitlement.get();
  if (!options.force && current) {
    return current;
  }
  if (isIosProByDefault()) {
    applyIosProEntitlement();
    return iOS_PRO_ENTITLEMENT;
  }
  licenseState$.loading.set(true);
  licenseState$.error.set(null);
  try {
    const entitlement = await getLicenseStatus();
    licenseState$.entitlement.set(entitlement);
    saveLicenseEntitlementToStorage(entitlement);
    return entitlement;
  } catch (error) {
    licenseState$.error.set(error instanceof Error ? error.message : "无法获取授权状态。");
    return null;
  } finally {
    licenseState$.loading.set(false);
  }
}

export async function activateLicenseWithCode(code: string): Promise<{ ok: boolean; error?: string }> {
  licenseState$.loading.set(true);
  licenseState$.error.set(null);
  try {
    const result = await activateLicenseRequest(code);
    if (!result.ok) {
      licenseState$.error.set(result.error ?? "激活失败。");
      return { ok: false, error: result.error };
    }
    if (result.entitlement) {
      licenseState$.entitlement.set(result.entitlement);
      saveLicenseEntitlementToStorage(result.entitlement);
    }
    licenseState$.activated.set(true);
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "激活失败，请检查卡密后重试。";
    licenseState$.error.set(message);
    return { ok: false, error: message };
  } finally {
    licenseState$.loading.set(false);
  }
}

export function openProPaySheet(
  action: ProGateAction,
  options: {
    onSuccess?: () => void;
    title?: string;
    message?: string;
    step?: ProPayStep;
  } = {},
) {
  setProPaySuccessCallback(options.onSuccess);
  const labels: Record<ProGateAction, { title: string; message: string }> = {
    remote_control: {
      title: "远程控制是专业版功能",
      message: "开通专业版后，可随时随地通过远程中继连接电脑上的 AI。",
    },
    bot_notify: {
      title: "机器人通知是专业版功能",
      message: "开通专业版后，任务完成时可通过企业微信、飞书、钉钉、Telegram 接收通知。",
    },
    device_bind: {
      title: "已达到电脑绑定上限",
      message: "免费版最多绑定 1 台电脑，升级专业版后可绑定更多电脑。",
    },
  };
  const label = labels[action];
  proPaySheet$.set({
    visible: true,
    action,
    title: options.title ?? label.title,
    message: options.message ?? label.message,
    step: options.step ?? "overview",
  });
}

export function closeProPaySheet() {
  setProPaySuccessCallback(undefined);
  proPaySheet$.set({
    visible: false,
    action: null,
    title: "升级专业版",
    message: "",
    step: "overview",
  });
}

export function isProEntitlement(entitlement: Entitlement | null): boolean {
  if (isIosProByDefault()) {
    return true;
  }
  return entitlement?.tier === "pro" && entitlement.status === "active";
}

export function formatLicenseExpiry(entitlement: Entitlement | null): string {
  if (!entitlement?.expiresAt) {
    return "永久";
  }
  const date = new Date(entitlement.expiresAt);
  if (Number.isNaN(date.getTime())) {
    return "永久";
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

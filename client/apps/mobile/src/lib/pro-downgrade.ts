import {
  dedupeServerUrls,
  getDeepSeekRemoteServerUrl,
  isLocalWifiServerUrl,
  setDeepSeekRemoteServerUrl,
} from "@/lib/deepseek-remote-server-url-storage";
import {
  getStatus,
  getWebhookSettings,
  hasDeepSeekRemoteSession,
  setWebhookSettings,
} from "@/lib/deepseek-remote-api";
import {
  clearLicenseEntitlementFromStorage,
  isProEntitlement,
  licenseState$,
  setProDowngradeNotice,
} from "@/lib/license-store";

const downgradeNoticeKey = "pro.downgradedNotice";

/**
 * 监听授权状态从专业版变为非专业版（过期/被撤销），
 * 一旦确认立即降级：清缓存、关机器人通知、切回局域网模式。
 */
export function observeLicenseDowngrades() {
  let wasPro = isProEntitlement(licenseState$.entitlement.get());
  licenseState$.entitlement.onChange(({ value }) => {
    const nowPro = isProEntitlement(value);
    if (wasPro && !nowPro) {
      void runProDowngrade();
    }
    wasPro = nowPro;
  });
}

/** 降级副作用：清授权缓存、关闭服务端机器人通知、切回本地 WiFi 地址。 */
export async function runProDowngrade() {
  clearLicenseEntitlementFromStorage();
  licenseState$.activated.set(false);
  setProDowngradeNotice(downgradeNoticeKey);

  if (!hasDeepSeekRemoteSession()) {
    return;
  }

  // 1. 关闭服务端机器人通知（开关真正决定是否发送）。
  try {
    const settings = await getWebhookSettings();
    await setWebhookSettings({
      wecom: { ...settings.wecom, enabled: false },
      feishu: { ...settings.feishu, enabled: false },
      dingtalk: { ...settings.dingtalk, enabled: false },
      telegram: { ...settings.telegram, enabled: false },
    });
  } catch {
    // 服务端不可达时忽略，服务端发送前也有专业版硬校验兜底。
  }

  // 2. 当前若走远程地址，自动切回局域网地址（切不回去就保持离线，提示升级）。
  try {
    const current = getDeepSeekRemoteServerUrl();
    if (isLocalWifiServerUrl(current)) {
      return;
    }
    const status = await getStatus();
    const localUrls = dedupeServerUrls(
      (status.connectUrlCandidates ?? []).filter(isLocalWifiServerUrl),
    );
    for (const url of localUrls) {
      setDeepSeekRemoteServerUrl(url);
      try {
        await getStatus();
        return;
      } catch {
        // 尝试下一个局域网地址。
      }
    }
  } catch {
    // 当前连接不可用，保持现状；付费入口仍会被客户端拦截。
  }
}

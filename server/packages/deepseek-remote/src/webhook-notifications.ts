import { createHmac, createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { UpdateWebhookSettingsRequest, WebhookChannelSettings, WebhookSettings } from "./api-schema.js";
import { WebhookSettingsSchema } from "./api-schema.js";
import { relayDebugLog } from "./debug-log.js";
import { requirePro } from "./license-client.js";
import { deepseekRemoteDataPath } from "./paths.js";

const webhookSettingsFileName = "webhook-settings.json";
const defaultWebhookSettings: WebhookSettings = {
  wecom: { enabled: false },
  feishu: { enabled: false },
  dingtalk: { enabled: false },
  telegram: { enabled: false },
};

let webhookSettingsLoaded: Promise<void> | undefined;
let webhookSettings: WebhookSettings = defaultWebhookSettings;

async function ensureWebhookSettingsLoaded() {
  if (webhookSettingsLoaded) {
    return webhookSettingsLoaded;
  }
  webhookSettingsLoaded = (async () => {
    try {
      const raw = JSON.parse(await readFile(deepseekRemoteDataPath(webhookSettingsFileName), "utf8"));
      const parsed = WebhookSettingsSchema.safeParse({
        ...defaultWebhookSettings,
        ...(raw && typeof raw === "object" ? raw : {}),
      });
      if (parsed.success) {
        webhookSettings = parsed.data;
      }
    } catch {
      // No persisted settings yet.
    }
  })();
  return webhookSettingsLoaded;
}

export async function getWebhookSettings(): Promise<WebhookSettings> {
  await ensureWebhookSettingsLoaded();
  return webhookSettings;
}

export async function saveWebhookSettings(settings: UpdateWebhookSettingsRequest) {
  await ensureWebhookSettingsLoaded();
  webhookSettings = WebhookSettingsSchema.parse(settings);
  const path = deepseekRemoteDataPath(webhookSettingsFileName);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(webhookSettings, null, 2)}\n`, { mode: 0o600 });
  relayDebugLog("webhook_notification.settings_saved", {
    wecom: Boolean(webhookSettings.wecom.enabled && webhookSettings.wecom.webhookUrl),
    feishu: Boolean(webhookSettings.feishu.enabled && webhookSettings.feishu.webhookUrl),
    dingtalk: Boolean(webhookSettings.dingtalk.enabled && webhookSettings.dingtalk.webhookUrl),
    telegram: Boolean(
      webhookSettings.telegram.enabled &&
        webhookSettings.telegram.botToken &&
        webhookSettings.telegram.chatId,
    ),
  });
}

function notificationBodyForIntent(intent: string) {
  switch (intent) {
    case "action_required":
      return "需要你的操作。";
    default:
      return "您的任务已完成 请尽快查看";
  }
}

function signedWebhookUrl(url: string, secret: string | undefined, channel: "feishu" | "dingtalk") {
  if (!secret) {
    return url;
  }
  const timestamp = Math.round(Date.now() / 1000);
  const stringToSign = `${timestamp}\n${secret}`;
  if (channel === "dingtalk") {
    const sign = encodeURIComponent(
      createHmac("sha256", secret).update(stringToSign, "utf8").digest("base64"),
    );
    return `${url}${url.includes("?") ? "&" : "?"}timestamp=${timestamp}&sign=${sign}`;
  }
  const sign = createHash("sha256").update(stringToSign, "utf8").digest("hex");
  return `${url}${url.includes("?") ? "&" : "?"}timestamp=${timestamp}&sign=${sign}`;
}

export async function sendChannelWebhook(
  channel: "wecom" | "feishu" | "dingtalk" | "telegram",
  settings: WebhookChannelSettings,
  message: string,
  fetchImpl: typeof fetch = fetch,
) {
  if (!settings.enabled) {
    return;
  }
  let payload: string;
  let targetUrl: string;
  if (channel === "telegram") {
    if (!settings.botToken || !settings.chatId) {
      return;
    }
    targetUrl = `https://api.telegram.org/bot${settings.botToken}/sendMessage`;
    payload = JSON.stringify({ chat_id: settings.chatId, text: message });
  } else if (channel === "feishu") {
    if (!settings.webhookUrl) {
      return;
    }
    targetUrl = settings.webhookUrl;
    payload = JSON.stringify({ msg_type: "text", content: { text: message } });
    targetUrl = signedWebhookUrl(targetUrl, settings.secret, "feishu");
  } else {
    if (!settings.webhookUrl) {
      return;
    }
    targetUrl = settings.webhookUrl;
    payload = JSON.stringify({ msgtype: "text", text: { content: message } });
    targetUrl = signedWebhookUrl(targetUrl, settings.secret, "dingtalk");
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetchImpl(targetUrl, {
      body: payload,
      headers: { "content-type": "application/json" },
      method: "POST",
      signal: controller.signal,
    });
    const body: unknown = await response.json().catch(() => undefined);
    relayDebugLog("webhook_notification.sent", {
      channel,
      responseStatus: response.status,
      responseBody: body,
    });
  } catch (error) {
    relayDebugLog("webhook_notification.failed", {
      channel,
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    clearTimeout(timeout);
  }
}

export async function dispatchWebhookNotification(input: {
  intent: string;
  threadId: string;
  turnId?: string;
  title?: string;
  source?: "codex" | "dsh";
}) {
  if (process.env.VITEST) {
    return;
  }
  // 专业版硬闸门：免费/过期用户即使配置过机器人也不发送。
  try {
    await requirePro("bot_notify");
  } catch (error) {
    relayDebugLog("webhook_notification.skipped_pro_gate", {
      intent: input.intent,
      threadId: input.threadId,
      reason: error instanceof Error ? error.message : String(error),
    });
    return;
  }
  const settings = await getWebhookSettings();
  const label = input.source === "dsh" ? "【DeepSeek】" : "【Codex】";
  const message = input.title
    ? `${label}${notificationBodyForIntent(input.intent)}\n「${input.title}」`
    : `${label}${notificationBodyForIntent(input.intent)}`;
  await Promise.all([
    sendChannelWebhook("wecom", settings.wecom, message),
    sendChannelWebhook("feishu", settings.feishu, message),
    sendChannelWebhook("dingtalk", settings.dingtalk, message),
    sendChannelWebhook("telegram", settings.telegram, message),
  ]);
}

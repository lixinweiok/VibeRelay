import { useSelector } from "@legendapp/state/react";
import { useEffect, useRef } from "react";
import { Alert } from "react-native";

import { useI18n } from "@/i18n/use-i18n";
import type { TranslationKey } from "@/i18n/strings";
import { clearProDowngradeNotice, proDowngradeNotice$ } from "@/lib/license-store";

/** 专业版过期/降级时，在聊天页面（全局）弹一次提示引导升级。 */
export function ProDowngradeNotifier() {
  const { t } = useI18n();
  const messageKey = useSelector(() => proDowngradeNotice$.message.get());
  const handledRef = useRef<string | null>(null);

  useEffect(() => {
    if (!messageKey || messageKey === handledRef.current) {
      return;
    }
    handledRef.current = messageKey;
    Alert.alert(t("pro.downgradedTitle"), t(messageKey as TranslationKey), [
      { text: t("common.ok"), onPress: clearProDowngradeNotice },
    ]);
  }, [messageKey, t]);

  return null;
}

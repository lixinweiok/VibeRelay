import { Modal, Pressable, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { SafeAreaView } from "react-native-safe-area-context";

import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { Fonts } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useI18n } from "@/i18n/use-i18n";
import type { RelayBackend } from "@/lib/deepseek-remote-api";

export function BackendPickerSheet({
  currentBackend,
  onBackendSelect,
  onClose,
  subtitle,
  title,
  visible,
}: {
  currentBackend: RelayBackend;
  onBackendSelect: (backend: RelayBackend) => void;
  onClose: () => void;
  subtitle?: string;
  title?: string;
  visible: boolean;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const resolvedTitle = title ?? t("backendPicker.title");
  const resolvedSubtitle = subtitle ?? t("backendPicker.subtitle");
  return (
    <Modal
      animationType="fade"
      onRequestClose={onClose}
      presentationStyle="fullScreen"
      visible={visible}
    >
      <SafeAreaView style={[styles.screen, { backgroundColor: theme.background }]}>
        <View style={styles.header}>
          <View style={styles.headerTop}>
            <Text style={[styles.title, { color: theme.text }]}>{resolvedTitle}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("backendPicker.closeLabel")}
              hitSlop={10}
              onPress={onClose}
              style={({ pressed }) => [
                styles.closeButton,
                { backgroundColor: theme.backgroundElement, borderColor: theme.overlayBorder },
                pressed && styles.pressed,
              ]}
            >
              <Icon name="x" size={16} tintColor={theme.textSecondary} />
            </Pressable>
          </View>
          <Text style={[styles.subtitle, { color: theme.textSecondary }]}>{resolvedSubtitle}</Text>
        </View>

        <View style={styles.optionList}>
          <BackendOption
            active={currentBackend === "codex"}
            badge={t("common.current")}
            description={t("backendPicker.codexDescription")}
            icon="terminal"
            label="Codex"
            onPress={() => onBackendSelect("codex")}
            theme={theme}
          />
          <BackendOption
            active={currentBackend === "dsh"}
            badge={t("common.current")}
            description={t("backendPicker.dshDescription")}
            icon="agentGem"
            label="DeepSeek Harness"
            onPress={() => onBackendSelect("dsh")}
            theme={theme}
          />
        </View>

        <Text style={[styles.footerHint, { color: theme.textSecondary }]}>
          {t("backendPicker.currentMode", {
            backend: currentBackend === "dsh" ? "DeepSeek Harness" : "Codex",
          })}
        </Text>
      </SafeAreaView>
    </Modal>
  );
}

function BackendOption({
  active,
  badge,
  description,
  icon,
  label,
  onPress,
  theme,
}: {
  active: boolean;
  badge?: string;
  description: string;
  icon: "terminal" | "agentGem";
  label: string;
  onPress: () => void;
  theme: ReturnType<typeof useTheme>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}${active ? `（${badge ?? "当前"}）` : ""}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.option,
        { backgroundColor: theme.backgroundElement, borderColor: theme.overlayBorder },
        active && { borderColor: theme.agentCyan, backgroundColor: theme.backgroundSelected },
        pressed && styles.pressed,
      ]}
    >
      <View style={[styles.optionIcon, { backgroundColor: theme.backgroundSelected }]}>
        <Icon name={icon} size={22} tintColor={theme.agentCyan} />
      </View>
      <View style={styles.optionCopy}>
        <View style={styles.optionTitleRow}>
          <Text style={[styles.optionTitle, { color: theme.text }]}>{label}</Text>
          {active ? (
            <Text style={[styles.optionBadge, { color: theme.agentCyan }]}>{badge}</Text>
          ) : null}
        </View>
        <Text style={[styles.optionDescription, { color: theme.textSecondary }]}>
          {description}
        </Text>
      </View>
      <Icon name="chevronRight" size={18} tintColor={theme.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    paddingHorizontal: 20,
  },
  header: {
    gap: 8,
    paddingBottom: 24,
    paddingTop: 18,
  },
  headerTop: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  title: {
    fontFamily: Fonts.sansBold,
    fontSize: 24,
    lineHeight: 30,
  },
  closeButton: {
    alignItems: "center",
    borderRadius: 14,
    borderWidth: 1,
    height: 32,
    justifyContent: "center",
    width: 32,
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 19,
    maxWidth: "85%",
  },
  optionList: {
    gap: 14,
  },
  option: {
    alignItems: "center",
    borderRadius: 20,
    borderWidth: 1,
    flexDirection: "row",
    gap: 14,
    padding: 18,
  },
  optionIcon: {
    alignItems: "center",
    borderRadius: 14,
    height: 46,
    justifyContent: "center",
    width: 46,
  },
  optionCopy: {
    flex: 1,
    gap: 4,
    minWidth: 0,
  },
  optionTitleRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  optionTitle: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 17,
    lineHeight: 22,
  },
  optionBadge: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11,
    lineHeight: 14,
  },
  optionDescription: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  footerHint: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 24,
    textAlign: "center",
  },
  pressed: {
    opacity: 0.72,
  },
});

import type { RuntimeMode } from "deepseek-remote/api-schema";

import { AppBottomSheet, SheetActionRow, SheetSelectedDot } from "@/components/ui/bottom-sheet";
import type { AppIconName } from "@/components/ui/icon";
import { useTheme } from "@/hooks/use-theme";

export type RuntimePickerOption = {
  compactLabel: string;
  icon: AppIconName;
  label: string;
  subtitle: string;
  value: RuntimeMode;
};

export function RuntimeModeSheet({
  onClose,
  onSelect,
  runtimeMode,
  visible,
}: {
  onClose: () => void;
  onSelect: (mode: RuntimeMode) => void;
  runtimeMode: RuntimeMode;
  visible: boolean;
}) {
  const theme = useTheme();
  const selectedMode = normalizeRuntimeMode(runtimeMode);
  const isLight = theme.background === "#FFFFFF";

  return (
    <AppBottomSheet
      title="权限"
      subtitle="设置 Codex 可使用多少权限。"
      onClose={onClose}
      visible={visible}
    >
      {runtimeDisplayOptions.map((option) => {
        const selected = option.value === selectedMode;
        const colors = runtimeOptionColors(option.value, theme, isLight);
        return (
          <SheetActionRow
            key={option.value}
            accessibilityLabel={option.label}
            icon={option.icon}
            iconBackgroundColor={colors.iconBackgroundColor}
            iconTintColor={colors.iconTintColor}
            onPress={() => onSelect(option.value)}
            selected={selected}
            selectedTitleColor={colors.selectedTitleColor}
            subtitle={option.subtitle}
            title={option.label}
            trailing={<SheetSelectedDot selected={selected} />}
          />
        );
      })}
    </AppBottomSheet>
  );
}

export function runtimeOptionForMode(runtimeMode: RuntimeMode) {
  const normalized = normalizeRuntimeMode(runtimeMode);
  return (
    runtimeDisplayOptions.find((option) => option.value === normalized) ?? runtimeDisplayOptions[0]
  );
}

export function normalizeRuntimeMode(runtimeMode: RuntimeMode): RuntimeMode {
  return runtimeMode === "on-request" ? "default" : runtimeMode;
}

function runtimeOptionColors(
  value: RuntimeMode,
  theme: ReturnType<typeof useTheme>,
  isLight: boolean,
) {
  if (value === "auto") {
    return {
      iconBackgroundColor: isLight ? "rgba(46, 150, 184, 0.12)" : "rgba(125, 211, 252, 0.1)",
      iconTintColor: isLight ? theme.agentCyan : "rgba(125, 211, 252, 0.76)",
      selectedTitleColor: isLight ? theme.agentCyan : "rgba(125, 211, 252, 0.9)",
    };
  }
  if (value === "full-access") {
    return {
      iconBackgroundColor: isLight ? "rgba(196, 106, 24, 0.12)" : "rgba(255, 138, 69, 0.1)",
      iconTintColor: isLight ? "#C26A18" : "rgba(255, 171, 116, 0.76)",
      selectedTitleColor: isLight ? "#C26A18" : "rgba(255, 171, 116, 0.9)",
    };
  }
  return {
    iconBackgroundColor: theme.overlaySoft,
    iconTintColor: theme.textSecondaryStrong,
    selectedTitleColor: theme.text,
  };
}

const runtimeDisplayOptions: RuntimePickerOption[] = [
  {
    compactLabel: "默认",
    icon: "permissionsDefault",
    label: "默认权限",
    subtitle: "敏感操作前询问",
    value: "default",
  },
  {
    compactLabel: "自动",
    icon: "permissionsAuto",
    label: "自动",
    subtitle: "在工作区中运行，沙盒失败后询问",
    value: "auto",
  },
  {
    compactLabel: "完全访问",
    icon: "permissionsFull",
    label: "完全访问",
    subtitle: "无需权限提示即可运行",
    value: "full-access",
  },
];

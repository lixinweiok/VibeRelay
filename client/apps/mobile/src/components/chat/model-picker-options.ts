import type { CodexModel, ReasoningEffort, RuntimePreferences } from "deepseek-remote/api-schema";

export type ModelPickerOption<Value extends string = string> = {
  label: string;
  subtitle?: string;
  value: Value;
};

export type PowerSelection = {
  id: string;
  model: string;
  modelLabel: string;
  powerSettingIndex: number;
  reasoningEffort: ReasoningEffort;
};

export type SpeedDisplayOption = Omit<ModelPickerOption, "value"> & {
  subtitle: string;
  value: string | undefined;
};

export function modelPickerSheetPresentation(showAdvanced: boolean, hasCompactPower = false) {
  return showAdvanced
    ? {
        enableDynamicSizing: true,
        expandedSnapPercent: 94,
        initialSnapIndex: 0,
        scrollable: true,
        showBackButton: hasCompactPower,
      }
    : {
        enableDynamicSizing: true,
        expandedSnapPercent: undefined,
        initialSnapIndex: 0,
        scrollable: false,
        showBackButton: false,
      };
}

const genericReasoningEfforts: ReasoningEffort[] = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];
const reasoningSubtitles = new Map<ReasoningEffort, string>([
  ["minimal", "最小推理量，回复最快"],
  ["low", "轻量推理，快速回复"],
  ["medium", "日常任务的均衡推理"],
  ["high", "复杂任务的深入推理"],
  ["xhigh", "困难问题的额外推理"],
  ["max", "最难问题的最大推理深度"],
  ["ultra", "最大推理并自动委派子任务"],
]);

export function powerSelectionsForModels(models: CodexModel[]) {
  const model =
    models.find((candidate) => candidate.isDefault && hasCompactPower(candidate)) ??
    models.find(hasCompactPower);
  if (!model) {
    return [];
  }

  return model.supportedReasoningEfforts.map((reasoningEffort, powerSettingIndex) => ({
    id: `${model.model}:${reasoningEffort}`,
    model: model.model,
    modelLabel: model.displayName,
    powerSettingIndex,
    reasoningEffort,
  }));
}

export function selectedPowerSelection(
  selections: PowerSelection[],
  model: string | undefined,
  reasoningEffort: ReasoningEffort | undefined,
) {
  return selections.find(
    (selection) => selection.model === model && selection.reasoningEffort === reasoningEffort,
  );
}

export function defaultPowerSelection(selections: PowerSelection[]) {
  return selections.find((selection) => selection.reasoningEffort === "medium") ?? selections[0];
}

export function powerSelectionLabel(selection: PowerSelection) {
  return reasoningTitle(selection.reasoningEffort);
}

export function powerSelectionAccessibilityLabel(selection: PowerSelection) {
  return `${selection.modelLabel} ${powerSelectionLabel(selection)}`;
}

export function modelButtonLabel(
  model: CodexModel | undefined,
  reasoningEffort: ReasoningEffort | undefined,
  fallbackModelLabel?: string,
) {
  const modelLabel = model?.displayName ?? fallbackModelLabel ?? "无模型";
  return modelLabel !== "无模型" && reasoningEffort
    ? `${modelLabel} ${reasoningTitle(reasoningEffort)}`
    : modelLabel;
}

export function modelForSelection(models: CodexModel[], selectedModel: string | undefined) {
  if (selectedModel) {
    return (
      models.find((model) => model.model === selectedModel) ??
      models.find((model) => model.isDefault) ??
      models[0]
    );
  }
  return models.find((model) => model.isDefault) ?? models[0];
}

export function normalizeRuntimePreferencesForModels(
  models: CodexModel[],
  preferences: RuntimePreferences,
) {
  const model = modelForSelection(models, preferences.model);
  if (!model) {
    return preferences;
  }
  return {
    ...preferences,
    model: model.model,
    reasoningEffort:
      preferences.reasoningEffort ?? reasoningEffortForModel(model, preferences.reasoningEffort),
  };
}

export function fastServiceTierForModel(model: CodexModel | undefined) {
  return model?.serviceTiers.find((tier) => {
    const label = `${tier.id} ${tier.name}`.toLowerCase();
    return label.includes("fast") || label.includes("priority");
  });
}

export function reasoningEffortForModel(
  model: CodexModel | undefined,
  selectedReasoningEffort: ReasoningEffort | undefined,
) {
  const supported = model?.supportedReasoningEfforts ?? [];
  if (supported.length === 0) {
    return undefined;
  }
  if (selectedReasoningEffort && supported.includes(selectedReasoningEffort)) {
    return selectedReasoningEffort;
  }
  if (model?.defaultReasoningEffort && supported.includes(model.defaultReasoningEffort)) {
    return model.defaultReasoningEffort;
  }
  return supported.includes("medium") ? "medium" : supported[0];
}

export function reasoningDisplayOptions(
  model: CodexModel | undefined,
  useGenericFallback = false,
): ModelPickerOption<ReasoningEffort>[] {
  const efforts =
    model?.supportedReasoningEfforts ?? (useGenericFallback ? genericReasoningEfforts : []);
  return efforts.map((effort) => ({
    label: reasoningTitle(effort),
    subtitle:
      effort === "ultra"
        ? "消耗用量更快"
        : (model?.reasoningEffortOptions.find((option) => option.reasoningEffort === effort)
            ?.description ?? reasoningSubtitle(effort)),
    value: effort,
  }));
}

export function speedDisplayOptions(
  model: CodexModel | undefined,
  selectedServiceTier?: string,
): SpeedDisplayOption[] {
  const fastServiceTier = fastServiceTierForModel(model);
  const options: SpeedDisplayOption[] = [
    {
      label: "标准",
      subtitle: "标准速度与用量",
      value: undefined,
    },
  ];
  if (fastServiceTier) {
    options.push({
      label: "快速",
      subtitle: "1.5 倍速度，更多用量",
      value: fastServiceTier.id,
    });
  }
  if (selectedServiceTier && !options.some((option) => option.value === selectedServiceTier)) {
    options.push({
      label: "自定义",
      subtitle: `服务层级：${selectedServiceTier}`,
      value: selectedServiceTier,
    });
  }
  return options;
}

export function shortModelLabel(model: CodexModel | undefined, fallback?: string) {
  return (model?.displayName ?? fallback ?? "默认")
    .replace(/^GPT-/u, "")
    .replace(/-(?=[A-Z])/gu, " ");
}

export function reasoningTitle(effort: ReasoningEffort) {
  const title = effort
    .replace(/^x[-_\s]*(?=high(?:[-_\s]|$))/u, "extra-")
    .split(/[-_\s]+/u)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
  return title || effort;
}

function reasoningSubtitle(effort: ReasoningEffort) {
  return reasoningSubtitles.get(effort) ?? `使用 ${reasoningTitle(effort)} 推理`;
}

function hasCompactPower(model: CodexModel) {
  return model.supportedReasoningEfforts.length >= 4;
}

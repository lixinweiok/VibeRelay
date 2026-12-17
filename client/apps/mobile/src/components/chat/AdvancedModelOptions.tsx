import type { CodexModel, ReasoningEffort } from "deepseek-remote/api-schema";

import { SheetActionRow, SheetSelectedDot } from "@/components/ui/bottom-sheet";
import { useTheme } from "@/hooks/use-theme";

import { AdvancedSummaryRow } from "./AdvancedSummaryRow";
import {
  reasoningDisplayOptions,
  reasoningEffortForModel,
  reasoningTitle,
  shortModelLabel,
  speedDisplayOptions,
} from "./model-picker-options";

export type AdvancedSection = "effort" | "model" | "speed";

export function AdvancedModelOptions({
  activeSection,
  activeModel,
  models,
  onModelSelect,
  onReasoningSelect,
  onSectionChange,
  onServiceTierChange,
  selectedModel,
  selectedReasoningEffort,
  selectedServiceTier,
}: {
  activeSection: AdvancedSection | undefined;
  activeModel: CodexModel | undefined;
  models: CodexModel[];
  onModelSelect: (model: string, reasoningEffort?: ReasoningEffort) => void;
  onReasoningSelect: (reasoningEffort: ReasoningEffort) => void;
  onSectionChange: (section: AdvancedSection | undefined) => void;
  onServiceTierChange: (serviceTier: string | undefined) => void;
  selectedModel: string | undefined;
  selectedReasoningEffort: ReasoningEffort | undefined;
  selectedServiceTier: string | undefined;
}) {
  const theme = useTheme();
  const isLight = theme.background === "#FFFFFF";
  const priorityIconBackgroundColor = isLight ? "rgba(176, 130, 0, 0.12)" : "rgba(255, 214, 102, 0.11)";
  const priorityTintColor = isLight ? "#8A6D00" : "rgba(255, 214, 102, 0.88)";
  const prioritySelectedTitleColor = isLight ? "#8A6D00" : "rgba(255, 214, 102, 0.95)";
  const reasoningOptions = reasoningDisplayOptions(
    activeModel,
    Boolean(selectedModel && !activeModel),
  );
  const speedOptions = speedDisplayOptions(activeModel, selectedServiceTier);
  const speedLabel =
    speedOptions.find((option) => option.value === selectedServiceTier)?.label ?? "标准";

  function toggleSection(section: AdvancedSection) {
    onSectionChange(activeSection === section ? undefined : section);
  }

  return (
    <>
      <AdvancedSummaryRow
        expanded={activeSection === "model"}
        label="模型"
        onPress={() => toggleSection("model")}
        value={shortModelLabel(activeModel, selectedModel)}
      />
      {activeSection === "model"
        ? models.map((model) => {
            const selected = model.model === activeModel?.model;
            return (
              <SheetActionRow
                key={model.model}
                accessibilityLabel={`Model ${model.displayName}`}
                icon="model"
                onPress={() =>
                  onModelSelect(
                    model.model,
                    reasoningEffortForModel(model, selectedReasoningEffort),
                  )
                }
                selected={selected}
                subtitle={model.description ?? model.model}
                subtitleNumberOfLines={2}
                title={model.displayName}
                trailing={<SheetSelectedDot selected={selected} />}
              />
            );
          })
        : null}

      <AdvancedSummaryRow
        expanded={activeSection === "effort"}
        label="推理强度"
        onPress={() => toggleSection("effort")}
        value={selectedReasoningEffort ? reasoningTitle(selectedReasoningEffort) : "默认"}
      />
      {activeSection === "effort" && reasoningOptions.length > 0 ? (
        <>
          {reasoningOptions.map((option) => {
            const selected = option.value === selectedReasoningEffort;
            return (
              <SheetActionRow
                key={option.value}
                accessibilityLabel={`推理强度 ${option.label}`}
                icon="controls"
                onPress={() => onReasoningSelect(option.value)}
                selected={selected}
                subtitle={option.subtitle}
                subtitleNumberOfLines={2}
                title={option.label}
                trailing={<SheetSelectedDot selected={selected} />}
              />
            );
          })}
        </>
      ) : null}

      <AdvancedSummaryRow
        expanded={activeSection === "speed"}
        label="速度"
        onPress={() => toggleSection("speed")}
        value={speedLabel}
      />
      {activeSection === "speed"
        ? speedOptions.map((option) => {
            const selected = option.value === selectedServiceTier;
            return (
              <SheetActionRow
                key={option.value ?? "standard"}
                accessibilityLabel={`Speed ${option.label}`}
                icon={option.value ? "fast" : "controls"}
                iconBackgroundColor={option.value ? priorityIconBackgroundColor : undefined}
                iconTintColor={option.value ? priorityTintColor : undefined}
                onPress={() => onServiceTierChange(option.value)}
                selected={selected}
                selectedTitleColor={option.value ? prioritySelectedTitleColor : undefined}
                subtitle={option.subtitle}
                subtitleNumberOfLines={2}
                title={option.label}
                trailing={<SheetSelectedDot selected={selected} />}
              />
            );
          })
        : null}
    </>
  );
}

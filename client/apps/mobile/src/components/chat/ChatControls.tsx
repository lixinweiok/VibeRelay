import type { CodexModel, ReasoningEffort } from "deepseek-remote/api-schema";
import { useState } from "react";

import type { RelayBackend } from "@/lib/deepseek-remote-api";
import { hapticSelection } from "@/lib/haptics";
import { chatStore$ } from "@/state/chat-store";
import { setComposerDraft } from "@/state/chat-store";

import { ChatControlRail } from "./ChatControlRail";
import { ChatModelPickerSheet } from "./ChatModelPickerSheet";
import {
  fastServiceTierForModel,
  modelButtonLabel,
  modelForSelection,
  reasoningEffortForModel,
} from "./model-picker-options";

export function ChatControls({
  backend = "codex",
  dshActiveModel,
  models,
  onSelectedModelChange,
  onSelectedReasoningEffortChange,
  onSelectedServiceTierChange,
  selectedModel,
  selectedReasoningEffort,
  selectedServiceTier,
}: {
  backend?: RelayBackend;
  dshActiveModel?: string;
  models: CodexModel[];
  onSelectedModelChange: (model: string, reasoningEffort?: ReasoningEffort) => void;
  onSelectedReasoningEffortChange: (reasoningEffort: ReasoningEffort | undefined) => void;
  onSelectedServiceTierChange: (serviceTier: string | undefined) => void;
  selectedModel?: string;
  selectedReasoningEffort?: ReasoningEffort;
  selectedServiceTier?: string;
}) {
  const [activePicker, setActivePicker] = useState<"model" | undefined>();
  const activeModel = modelForSelection(models, selectedModel);
  const fastServiceTier = fastServiceTierForModel(activeModel);
  const isFastModeEnabled = Boolean(fastServiceTier && selectedServiceTier === fastServiceTier.id);
  const effectiveReasoningEffort = activeModel
    ? reasoningEffortForModel(activeModel, selectedReasoningEffort)
    : selectedReasoningEffort;
  const isDshBackend = backend === "dsh";
  const modelLabel = isDshBackend
    ? dshActiveModel?.trim() || "DeepSeek"
    : modelButtonLabel(activeModel, effectiveReasoningEffort, selectedModel);

  function closePicker() {
    setActivePicker(undefined);
  }

  function handleClearInput() {
    hapticSelection();
    setComposerDraft("", chatStore$.activeThreadId.peek());
  }

  return (
    <>
      <ChatControlRail
        isFastModeEnabled={isFastModeEnabled}
        modelDisabled
        modelLabel={modelLabel}
        onClearPress={handleClearInput}
        onModelPress={() => undefined}
      />
      <ChatModelPickerSheet
        activeModel={activeModel}
        models={models}
        onClose={closePicker}
        onModelSelect={onSelectedModelChange}
        onReasoningSelect={onSelectedReasoningEffortChange}
        onServiceTierChange={onSelectedServiceTierChange}
        selectedModel={selectedModel}
        selectedReasoningEffort={effectiveReasoningEffort}
        selectedServiceTier={selectedServiceTier}
        visible={activePicker === "model"}
      />
    </>
  );
}

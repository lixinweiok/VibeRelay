import { useSelector } from "@legendapp/state/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AgentSkill,
  ChatMessage,
  PromptAttachment as ApiPromptAttachment,
  PromptSkill as ApiPromptSkill,
  PendingInputRequest,
  ReasoningEffort,
  RuntimePreferences,
  ThreadDetailResponse,
  ThreadCollaborationMode,
  ThreadSummary,
  WebPreviewTarget,
  WorkspaceChangesResponse,
  WorkspacePreviewNavigationRequest,
} from "deepseek-remote/api-schema";
import {
  WORKSPACE_PREVIEW_OPEN_PROTOCOL,
  WorkspacePreviewNavigationRequestSchema,
  promptMarkdownWithSkills,
  promptSkillDisplayName,
  promptSkillMentionTextCandidates,
} from "deepseek-remote/api-schema";
import {
  CameraView,
  useCameraPermissions,
  type BarcodeScanningResult,
  type ScanningResult,
} from "expo-camera";
import * as ImagePicker from "expo-image-picker";
import { useFocusEffect, useNavigation } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  AppState,
  Linking,
  Modal,
  Pressable,
  type LayoutChangeEvent,
  useWindowDimensions,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { KeyboardController } from "react-native-keyboard-controller";
import PagerView from "react-native-pager-view";
import Animated, { LinearTransition } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { StyleSheet } from "react-native-unistyles";

import { ThemedText } from "@/components/themed-text";
import { AppToast } from "@/components/ui/toast";
import { Fonts, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useI18n } from "@/i18n/use-i18n";
import { activeThreadAfterRefresh } from "@/lib/active-thread-selection";
import {
  isLocalWifiServerUrl,
  refreshLocalServerUrlCandidates,
  setDeepSeekRemoteServerUrl,
} from "@/lib/deepseek-remote-server-url-storage";
import {
  canScanForRelayNow,
  noteRelayScan,
  resetRelayScanBudget,
  scanForRelayOnLocalNetwork,
} from "@/lib/lan-relay-discovery";
import { stripAmbientContextBlocks } from "@/lib/ambient-context";
import {
  getDeepSeekRemoteServerUrl,
  getSessionBackend,
  hasDeepSeekRemoteSession,
  interruptThreadRun,
  isPairingQrPayloadError,
  answerDshQuestion,
  listSkills,
  isProRequiredError,
  pairWithQrPayload,
  refreshSession,
  resolveApproval,
  resolveDeepSeekRemoteUrl,
  sendDesktopCommand,
  streamThreadRun,
  uploadImageAttachments,
  type RelayBackend,
} from "@/lib/deepseek-remote-api";
import { openProPaySheet } from "@/lib/license-store";
import {
  getCachedSessionBackend,
} from "@/lib/session-backend-store";
import { switchRelayBackend } from "@/lib/switch-backend";
import {
  backendMode$,
  backendPickerRequest$,
  setBackendModeState,
} from "@/state/backend-store";
import {
  hapticLightImpact,
  hapticMediumImpact,
  hapticSelection,
  hapticSuccess,
  hapticWarning,
} from "@/lib/haptics";
import { runtimePreferencesForWorkspace } from "@/lib/runtime-preferences";
import {
  applyStreamEventToServerState,
  checkoutWorkspaceBranchServerState,
  clearThreadGoalServerState,
  clearServerState,
  commitPushWorkspaceServerState,
  createThreadServerState,
  fetchContextWindowState,
  fetchModelsState,
  fetchQueuedInputsState,
  fetchRateLimitsState,
  fetchStatusState,
  fetchThreadGoalState,
  fetchThreadState,
  fetchThreadsState,
  fetchWorkspaceChangesState,
  optimisticallySteerQueuedInputState,
  removePendingInputRequestState,
  removeQueuedThreadInputServerState,
  rewindThreadServerState,
  restoreOptimisticSteerQueuedInputState,
  serverStateKeys,
  serverStateQueryFns,
  setQueuedInputsState,
  setRuntimePreferencesResponseState,
  setStatusState,
  setThreadDetailState,
  setThreadRunningState,
  setThreadsState,
  steerQueuedThreadInputServerState,
  submitThreadInputServerState,
  updateThreadGoalServerState,
  updateRuntimePreferencesServerState,
} from "@/lib/server-state";
import { recordSuccessfulAiConversationForReviewPrompt } from "@/lib/store-review-prompt";
import { completeThreadRunSession, handleThreadRunStreamEvent } from "@/lib/thread-run-stream";
import { readCachedWorkspaceRuntimePreferences } from "@/lib/workspace-runtime-preferences-cache";
import {
  appendComposerAttachments,
  chatStore$,
  clearComposerDraft,
  clearThreadStreamReconnectRequest,
  composerThreadKey,
  getCollaborationMode,
  getComposerAttachments,
  getComposerDraft,
  getComposerSkills,
  moveNewThreadCollaborationMode,
  requestThreadStreamReconnect,
  resetChatSessionState,
  setActiveThread,
  setComposerAttachments,
  setComposerDraft,
  setComposerSkills,
  setConnection,
  setHasPairedSession,
  setNewConversationDraft,
  setServerUrl,
  setThreadCollaborationMode,
  setThreadMessagesLoading,
  type LocalPromptAttachment,
  type QueuedComposerPrompt,
} from "@/state/chat-store";
import { isRemoteControlEnabled, remoteControlSettings$ } from "@/state/remote-control-store";
import { addWorkspacePreviewTab } from "@/state/workspace-preview-store";

import { ChatControls } from "./ChatControls";
import { BackendPickerSheet } from "./BackendPickerSheet";
import { runConnectionRefresh } from "./connection-refresh";
import {
  modelForSelection,
  normalizeRuntimePreferencesForModels,
  reasoningEffortForModel as resolveReasoningEffortForModel,
} from "./model-picker-options";
import {
  createRuntimePreferencesCoordinator,
  type RuntimePreferencesStage,
} from "./runtime-preferences-coordinator";
import { ChatShell } from "./ChatShell";
import type { ChatShellAction } from "./ChatShellHeader";
import { ConnectionBanner } from "./ConnectionBanner";
import {
  EXPANDED_DRAWER_BREAKPOINT,
  THREE_PANE_LAYOUT_BREAKPOINT,
  useIpadSplitLayout,
} from "./ipad-split-layout";
import { WorkspacePreviewSurface } from "./WorkspacePreviewSurface";
import type { WorkspaceMarkdownPreviewTarget } from "./workspace-preview/markdown-target";

const MAX_IMAGE_ATTACHMENTS = 3;
const MAX_ATTACHMENT_PAYLOAD_BYTES = 8 * 1024 * 1024;
const CHAT_INPUT_NATIVE_ID = "chat-composer-input";
const CONNECTION_HEALTH_CHECK_MS = 5000;
const CONNECTION_RETRY_MS = 2500;
const REMOTE_SYNC_POLL_MS = 10_000;
const THREAD_DETAIL_STALE_MS = 30_000;
const STREAM_STALL_RECONNECT_MS = 45_000;
const STREAM_WATCHDOG_INTERVAL_MS = 10_000;
const SCANNER_TO_APPROVAL_SHEET_DELAY_MS = 450;
const COPY_TOAST_VISIBLE_MS = 1800;
const PREVIEW_RESIZE_HANDLE_WIDTH = 14;
const DEFAULT_PREVIEW_PANE_WIDTH = 540;
const MIN_CHAT_PANE_WIDTH = 420;
const MIN_PREVIEW_PANE_WIDTH = 360;
const EMPTY_SKILLS: AgentSkill[] = [];
const EMPTY_THREADS: ThreadSummary[] = [];
let isHandlingPairingLink = false;
let lastHandledPairingUrl: string | undefined;

type ChatScreenProps = {
  initialPairingUrl?: string | null;
};

export function ChatScreen({ initialPairingUrl }: ChatScreenProps = {}) {
  const { width } = useWindowDimensions();
  const { isSidebarVisible, toggleSidebar } = useIpadSplitLayout();
  const theme = useTheme();
  const styles = useMemo(() => createChatScreenStyles(theme), [theme]);
  const [pasteApprovalCode, setPasteApprovalCode] = useState<string | undefined>(undefined);
  const [pasteApprovalServerUrl, setPasteApprovalServerUrl] = useState<string | undefined>(
    undefined,
  );
  const [isBackendPickerOpen, setBackendPickerOpen] = useState(false);
  const backendMode = useSelector(() => backendMode$.get());
  const backendModeRef = useRef<RelayBackend>(getCachedSessionBackend());
  const { t } = useI18n();
  const [isPastePairOpen, setPastePairOpen] = useState(false);
  const [isPastePairing, setPastePairing] = useState(false);
  const [isAttachingImages, setAttachingImages] = useState(false);
  const composerFocusRequestKey = 0;
  const [isScannerOpen, setScannerOpen] = useState(false);
  const [isLoadingChanges, setLoadingChanges] = useState(false);
  const [workspaceChanges, setWorkspaceChanges] = useState<WorkspaceChangesResponse | undefined>(
    undefined,
  );
  const [workspaceChangesError, setWorkspaceChangesError] = useState<string | undefined>(undefined);
  const [
    optimisticRuntimePreferencesByWorkspacePath,
    setOptimisticRuntimePreferencesByWorkspacePath,
  ] = useState<Record<string, RuntimePreferences>>({});
  const [optimisticRuntimePreferences, setOptimisticRuntimePreferences] = useState<
    RuntimePreferences | undefined
  >(undefined);
  const [markdownPreviewTarget, setMarkdownPreviewTarget] = useState<
    WorkspaceMarkdownPreviewTarget | undefined
  >(undefined);
  const [isHandlingScan, setHandlingScan] = useState(false);
  const [activePagerPage, setActivePagerPage] = useState(0);
  const [isWidePreviewVisible, setWidePreviewVisible] = useState(true);
  const [wideLayoutWidth, setWideLayoutWidth] = useState(0);
  const [previewPaneWidth, setPreviewPaneWidth] = useState(DEFAULT_PREVIEW_PANE_WIDTH);
  const [scannerMessage, setScannerMessage] = useState("将相机对准连接二维码。");
  const copyToastIdRef = useRef(0);
  const runtimePreferencesCoordinator = useMemo(createRuntimePreferencesCoordinator, []);
  const [copyToast, setCopyToast] = useState<{ id: number } | undefined>(undefined);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const usesExpandedSidebar = width >= EXPANDED_DRAWER_BREAKPOINT;
  const usesWideLayout = width >= THREE_PANE_LAYOUT_BREAKPOINT;
  const drawerNavigation = useNavigation<{
    closeDrawer?: () => void;
    getState?: () => { history?: Array<{ status?: string; type?: string }> };
    openDrawer?: () => void;
  }>();
  const queryClient = useQueryClient();
  const fetchCurrentStatus = useCallback(async () => {
    await runtimePreferencesCoordinator.afterUpdates();
    return fetchStatusState(queryClient);
  }, [queryClient, runtimePreferencesCoordinator]);
  const checkoutWorkspaceBranchMutation = useMutation({
    mutationFn: (body: Parameters<typeof checkoutWorkspaceBranchServerState>[1]) =>
      checkoutWorkspaceBranchServerState(queryClient, body),
    onSuccess: (_response, body) => {
      void queryClient
        .invalidateQueries({
          queryKey: serverStateKeys.workspaceChanges(body.workspacePath),
        })
        .catch(() => undefined);
    },
  });
  const commitPushWorkspaceMutation = useMutation({
    mutationFn: (body: Parameters<typeof commitPushWorkspaceServerState>[1]) =>
      commitPushWorkspaceServerState(queryClient, body),
    onSuccess: (_response, body) => {
      void queryClient
        .invalidateQueries({
          queryKey: serverStateKeys.workspaceChanges(body.workspacePath),
        })
        .catch(() => undefined);
    },
  });
  const createThreadMutation = useMutation({
    mutationFn: (body: Parameters<typeof createThreadServerState>[1]) =>
      createThreadServerState(queryClient, body),
    onSuccess: () => {
      void queryClient
        .invalidateQueries({ queryKey: serverStateKeys.threads() })
        .catch(() => undefined);
    },
  });
  const rewindThreadMutation = useMutation({
    mutationFn: ({ threadId, turnId }: { threadId: string; turnId: string }) =>
      rewindThreadServerState(queryClient, threadId, { turnId }),
  });
  const removeQueuedThreadInputMutation = useMutation({
    mutationFn: (input: { inputId: string; threadId: string }) =>
      removeQueuedThreadInputServerState(queryClient, input.threadId, input.inputId),
    onSuccess: (_response, input) => {
      void queryClient
        .invalidateQueries({
          queryKey: serverStateKeys.queuedInputs(input.threadId),
        })
        .catch(() => undefined);
      void queryClient
        .invalidateQueries({ queryKey: serverStateKeys.thread(input.threadId) })
        .catch(() => undefined);
    },
  });
  const steerQueuedThreadInputMutation = useMutation({
    mutationFn: (input: { inputId: string; threadId: string }) =>
      steerQueuedThreadInputServerState(queryClient, input.threadId, input.inputId),
    onMutate: async (input) => {
      const queuedInput = queryClient
        .getQueryData<Awaited<ReturnType<typeof serverStateQueryFns.queuedInputs>>>(
          serverStateKeys.queuedInputs(input.threadId),
        )
        ?.inputs.find((candidate) => candidate.id === input.inputId);
      if (!queuedInput) {
        return undefined;
      }
      const snapshot = await optimisticallySteerQueuedInputState(
        queryClient,
        input.threadId,
        queuedInput,
      );
      return { snapshot };
    },
    onError: (_caught, input, context) => {
      restoreOptimisticSteerQueuedInputState(queryClient, input.threadId, context?.snapshot);
    },
    onSuccess: (_response, input) => {
      void queryClient
        .invalidateQueries({
          queryKey: serverStateKeys.queuedInputs(input.threadId),
        })
        .catch(() => undefined);
      void queryClient
        .invalidateQueries({ queryKey: serverStateKeys.thread(input.threadId) })
        .catch(() => undefined);
    },
  });
  const updateThreadGoalMutation = useMutation({
    mutationFn: (input: { objective?: string; status?: "active" | "paused"; threadId: string }) =>
      updateThreadGoalServerState(queryClient, input.threadId, {
        objective: input.objective,
        status: input.status,
      }),
    onSuccess: (_response, input) => {
      void queryClient
        .invalidateQueries({ queryKey: serverStateKeys.thread(input.threadId) })
        .catch(() => undefined);
    },
  });
  const clearThreadGoalMutation = useMutation({
    mutationFn: (input: { threadId: string }) =>
      clearThreadGoalServerState(queryClient, input.threadId),
    onSuccess: (_response, input) => {
      void queryClient
        .invalidateQueries({ queryKey: serverStateKeys.thread(input.threadId) })
        .catch(() => undefined);
    },
  });
  const submitThreadInputMutation = useMutation({
    mutationFn: (input: {
      body: Parameters<typeof submitThreadInputServerState>[2];
      threadId: string;
    }) => submitThreadInputServerState(queryClient, input.threadId, input.body),
    onSuccess: (_response, input) => {
      queryClient.setQueryData(serverStateKeys.thread(input.threadId), (current) => current);
      queryClient.setQueryData(serverStateKeys.threads(), (current) => current);
    },
  });
  const updateRuntimePreferencesMutation = useMutation({
    mutationFn(input: {
      body: Parameters<typeof updateRuntimePreferencesServerState>[0];
      stage: RuntimePreferencesStage;
    }) {
      return runtimePreferencesCoordinator.enqueue(async () => {
        await queryClient.cancelQueries({ queryKey: serverStateKeys.status() });
        return updateRuntimePreferencesServerState(input.body);
      });
    },
    onSuccess(response, input) {
      setRuntimePreferencesResponseState(queryClient, response);
      if (!runtimePreferencesCoordinator.settle(input.stage)) {
        return;
      }
      const targetWorkspacePath = input.body.workspacePath;
      if (targetWorkspacePath) {
        setOptimisticRuntimePreferencesByWorkspacePath((current) => {
          const next = { ...current };
          delete next[targetWorkspacePath];
          return next;
        });
      } else {
        setOptimisticRuntimePreferences(undefined);
      }
    },
    onError(caught, input) {
      if (!runtimePreferencesCoordinator.settle(input.stage)) {
        return;
      }
      const targetWorkspacePath = input.body.workspacePath;
      if (targetWorkspacePath) {
        setOptimisticRuntimePreferencesByWorkspacePath((current) => {
          const next = { ...current };
          delete next[targetWorkspacePath];
          return next;
        });
      } else {
        setOptimisticRuntimePreferences(undefined);
      }
      if (syncPairedSessionState()) {
        void fetchCurrentStatus().catch(() => undefined);
      }
      setConnection("offline", errorMessage(caught));
    },
  });
  const pagerRef = useRef<PagerView>(null);
  const isAttachingImagesRef = useRef(false);
  const isHandlingScanRef = useRef(false);
  const isModernScannerOpenRef = useRef(false);
  const previewResizeStartWidthRef = useRef(DEFAULT_PREVIEW_PANE_WIDTH);
  const scanPairingGenerationRef = useRef(0);
  const closeStreamRef = useRef<(() => void) | undefined>(undefined);
  const refreshPromiseRef = useRef<Promise<void> | undefined>(undefined);
  const lastStreamActivityAtRef = useRef(0);
  const healthCheckInflightRef = useRef(false);
  const healthCheckFailureCountRef = useRef(0);
  const streamGenerationRef = useRef(0);
  const threadStatusPollRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const activeThreadId = useSelector(() => chatStore$.activeThreadId.get());
  const isNewConversationDraft = useSelector(() => chatStore$.isNewConversationDraft.get());
  const connection = useSelector(() => chatStore$.connection.get());
  const error = useSelector(() => chatStore$.error.get());
  const hasPairedSession = useSelector(() => chatStore$.hasPairedSession.get());
  const collaborationMode = useSelector(
    () =>
      chatStore$.collaborationModeByThreadId[composerThreadKey(activeThreadId)].get() ??
      (activeThreadId
        ? chatStore$.threadsById[activeThreadId].collaborationMode.get()
        : undefined) ??
      "default",
  );
  const serverUrl = useSelector(() => chatStore$.serverUrl.get());
  const threadMessagesLoadingByThreadId = useSelector(() =>
    chatStore$.threadMessagesLoadingByThreadId.get(),
  );
  const threadStreamReconnectRequest = useSelector(() =>
    chatStore$.threadStreamReconnectRequest.get(),
  );
  const remoteControlEnabled = useSelector(() => remoteControlSettings$.enabled.get());
  const composerDraft = useSelector(() => {
    const key = composerThreadKey(chatStore$.activeThreadId.peek());
    return chatStore$.composerDraftByThreadId[key].get() ?? "";
  });
  const lastSyncedDesktopDraftRef = useRef<string | undefined>(undefined);
  const desktopSyncTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastUserTypingAtRef = useRef(0);
  const lastDesktopPollSetRef = useRef<string | undefined>(undefined);
  const [composerInputFocused, setComposerInputFocused] = useState(false);

  useEffect(() => {
    if (remoteControlEnabled || backendMode === "dsh") {
      return;
    }
    const text = composerDraft;
    if (
      !text ||
      text === lastSyncedDesktopDraftRef.current ||
      text === lastDesktopPollSetRef.current
    ) {
      return;
    }
    lastUserTypingAtRef.current = Date.now();
    const timer = setTimeout(() => {
      void sendDesktopCommand({ action: "type", text })
        .then(() => {
          lastSyncedDesktopDraftRef.current = text;
        })
        .catch(() => undefined);
    }, 600);
    desktopSyncTimerRef.current = timer;
    return () => clearTimeout(timer);
  }, [composerDraft, remoteControlEnabled, backendMode]);

  useEffect(() => {
    if (remoteControlEnabled || backendMode === "dsh" || !hasPairedSession || !composerInputFocused) {
      return;
    }
    let disposed = false;
    let pollInflight = false;
    const poll = async () => {
      if (pollInflight) {
        return;
      }
      pollInflight = true;
      try {
        const result = await sendDesktopCommand({ action: "read_input" });
        if (disposed || !result.ok) {
          return;
        }
        const text = stripAmbientContextBlocks(result.text ?? "");
        const composerThreadId = chatStore$.activeThreadId.peek();
        const currentDraft = getComposerDraft(composerThreadId);
        if (
          text === currentDraft ||
          text === lastSyncedDesktopDraftRef.current ||
          text === lastDesktopPollSetRef.current
        ) {
          return;
        }
        // 手机草稿还没同步到桌面时，手机是当前编辑方，不要用桌面读回的内容覆盖。
        if (currentDraft !== "" && lastSyncedDesktopDraftRef.current !== currentDraft) {
          return;
        }
        // 已同步过却读到空文本，说明桌面读取不可信（CDP 失联/应用失焦/读错元素），不要清空手机草稿。
        if (currentDraft !== "" && text === "") {
          return;
        }
        if (Date.now() - lastUserTypingAtRef.current < 1_500) {
          return;
        }
        lastDesktopPollSetRef.current = text;
        lastSyncedDesktopDraftRef.current = text;
        setComposerDraft(text, composerThreadId);
      } catch {
        // Reading the desktop input is best-effort; ignore failures.
      } finally {
        pollInflight = false;
      }
    };
    const timer = setInterval(poll, 2_000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [composerInputFocused, remoteControlEnabled, hasPairedSession, backendMode]);

  const statusQuery = useQuery({
    queryKey: serverStateKeys.status(),
    queryFn: serverStateQueryFns.status,
    enabled: false,
  });
  const threadsQuery = useQuery({
    queryKey: serverStateKeys.threads(),
    queryFn: serverStateQueryFns.threads,
    enabled: false,
  });
  const modelsQuery = useQuery({
    queryKey: serverStateKeys.models(),
    queryFn: serverStateQueryFns.models,
    enabled: false,
  });
  const rateLimitsQuery = useQuery({
    queryKey: serverStateKeys.rateLimits(),
    queryFn: serverStateQueryFns.rateLimits,
    enabled: false,
  });
  const activeThreadDetailQuery = useQuery({
    queryKey: activeThreadId
      ? serverStateKeys.thread(activeThreadId)
      : [...serverStateKeys.threads(), "__inactive__", "detail"],
    queryFn: ({ queryKey }) => serverStateQueryFns.thread(String(queryKey[3] ?? "")),
    enabled: Boolean(activeThreadId),
    staleTime: THREAD_DETAIL_STALE_MS,
  });
  const queuedInputsQuery = useQuery({
    queryKey: activeThreadId
      ? serverStateKeys.queuedInputs(activeThreadId)
      : [...serverStateKeys.threads(), "__inactive__", "queued-inputs"],
    queryFn: ({ queryKey }) => serverStateQueryFns.queuedInputs(String(queryKey[3] ?? "")),
    enabled: Boolean(activeThreadId),
  });
  const contextWindowQuery = useQuery({
    queryKey: activeThreadId
      ? serverStateKeys.contextWindow(activeThreadId)
      : [...serverStateKeys.threads(), "__inactive__", "context-window"],
    queryFn: ({ queryKey }) => serverStateQueryFns.contextWindow(String(queryKey[3] ?? "")),
    enabled: Boolean(activeThreadId) && backendMode !== "dsh",
  });

  const workspacePath = statusQuery.data?.workspacePath;
  const threads = useMemo(
    () => threadsQuery.data?.threads ?? EMPTY_THREADS,
    [threadsQuery.data?.threads],
  );
  const threadsById = useMemo(() => indexThreadsById(threads), [threads]);
  const models = useMemo(() => modelsQuery.data?.models ?? [], [modelsQuery.data?.models]);
  const activeThread =
    activeThreadDetailQuery.data?.thread ??
    (activeThreadId ? threadsById[activeThreadId] : undefined);
  const canMutateActiveThread =
    statusQuery.data?.appServerAvailable === true &&
    threadsQuery.data?.source === "app-server" &&
    Boolean(activeThreadId && threadsById[activeThreadId]);
  const isRunningAppThread = activeThread?.source === "app" && activeThread.state === "running";
  const activeWorkspacePath = activeThread?.cwd ?? workspacePath;
  const skillsQuery = useQuery({
    queryKey: ["deepseek-remote-skills", serverUrl, activeWorkspacePath ?? null],
    queryFn: () => listSkills(activeWorkspacePath),
    enabled: Boolean(activeWorkspacePath && hasPairedSession),
    staleTime: 30_000,
  });
  const skills = useMemo(
    () => skillsQuery.data?.skills ?? EMPTY_SKILLS,
    [skillsQuery.data?.skills],
  );
  const skillsLoadState = skillQueryLoadState(skillsQuery);
  const statusPreferences = statusQuery.data?.preferences ?? { runtimeMode: "default" };
  const workspacePreferences = workspacePreferencesForPath(activeWorkspacePath, statusQuery.data);
  const optimisticWorkspacePreferences = activeWorkspacePath
    ? optimisticRuntimePreferencesByWorkspacePath[activeWorkspacePath]
    : optimisticRuntimePreferences;
  const activeRuntimePreferences = runtimePreferencesWithAvailableServiceTier(
    runtimePreferencesForWorkspace(
      optimisticWorkspacePreferences ?? workspacePreferences,
      statusPreferences,
    ),
  );
  const selectedModel = activeRuntimePreferences.model;
  const selectedServiceTier = activeRuntimePreferences.serviceTier;
  const selectedReasoningEffort = activeRuntimePreferences.reasoningEffort;
  const changeCollaborationMode = useCallback(
    (mode: ThreadCollaborationMode) => {
      setThreadCollaborationMode(activeThreadId, mode);
    },
    [activeThreadId],
  );
  const messages = activeThreadDetailQuery.data?.messages ?? [];
  const isLoadingSelectedThreadMessages = activeThreadId
    ? threadMessagesLoadingByThreadId[activeThreadId] === true
    : false;
  const isLoadingMessages =
    !!activeThreadId &&
    !activeThreadDetailQuery.data &&
    !isRunningAppThread &&
    (isLoadingSelectedThreadMessages || (activeThread?.messageCount ?? 0) > 0);
  const contextWindowUsage =
    backendMode === "dsh" ? undefined : (contextWindowQuery.data?.usage ?? undefined);
  const queuedPrompts = useMemo(
    () => queuedInputsQuery.data?.inputs ?? [],
    [queuedInputsQuery.data?.inputs],
  );
  const pendingInputRequest = activeThreadDetailQuery.data?.pendingInputRequests?.[0];
  const isRunning = activeThread?.state === "running";
  const [webPreviewTargetsByThreadId, setWebPreviewTargetsByThreadId] = useState<
    Record<string, WebPreviewTarget | undefined>
  >({});
  const activeWebPreviewTarget = activeThreadId
    ? webPreviewTargetsByThreadId[activeThreadId]
    : undefined;
  const applyStatusFromServer = useCallback(
    (status: Awaited<ReturnType<typeof serverStateQueryFns.status>>) => {
      setStatusState(queryClient, status);
      // 这条轮询每 5 秒跑一次（见下面的 healthCheck），走隧道也能拿到状态。
      // 顺手把服务器上报的局域网候选刷进本地：Mac 的 DHCP 地址变了之后，
      // 手机最多 5 秒就知道新地址，不需要用户做任何事（iOS / 安卓同理）。
      const freshLocalUrls = (status.connectUrlCandidates ?? []).filter(isLocalWifiServerUrl);
      if (freshLocalUrls.length > 0) {
        refreshLocalServerUrlCandidates(freshLocalUrls);
      }
    },
    [queryClient],
  );

  const clearQueuedPrompts = useCallback(
    (threadId = chatStore$.activeThreadId.peek()) => {
      if (threadId) {
        setQueuedInputsState(queryClient, threadId, []);
      }
    },
    [queryClient],
  );

  function markQueuedPromptStarted(threadId: string, prompt?: string) {
    const queuedPrompts =
      queryClient.getQueryData<Awaited<ReturnType<typeof serverStateQueryFns.queuedInputs>>>(
        serverStateKeys.queuedInputs(threadId),
      )?.inputs ?? [];
    if (!prompt || queuedPrompts.length === 0) {
      return;
    }
    const index = queuedPrompts.findIndex(
      (item) => prompt === item.prompt || prompt.startsWith(item.prompt),
    );
    if (index === -1) {
      return;
    }
    const next = queuedPrompts.filter((_, itemIndex) => itemIndex !== index);
    setQueuedInputsState(queryClient, threadId, next);
  }

  function removeQueuedPromptFromState(item: QueuedComposerPrompt) {
    if (!activeThreadId) {
      return;
    }
    const current =
      queryClient.getQueryData<Awaited<ReturnType<typeof serverStateQueryFns.queuedInputs>>>(
        serverStateKeys.queuedInputs(activeThreadId),
      )?.inputs ?? [];
    const next = current.filter((queued) => queued.id !== item.id);
    setQueuedInputsState(queryClient, activeThreadId, next);
  }

  const syncPairedSessionState = useCallback(() => {
    const hasSession = hasDeepSeekRemoteSession();
    setHasPairedSession(hasSession);
    if (!hasSession) {
      clearServerState(queryClient);
      resetChatSessionState();
    }
    return hasSession;
  }, [queryClient]);

  const clearThreadStatusPoll = useCallback(() => {
    if (!threadStatusPollRef.current) {
      return;
    }
    clearTimeout(threadStatusPollRef.current);
    threadStatusPollRef.current = undefined;
  }, []);

  const detachCurrentStream = useCallback(() => {
    streamGenerationRef.current += 1;
    closeStreamRef.current?.();
    closeStreamRef.current = undefined;
  }, []);

  const markStreamActivity = useCallback(() => {
    lastStreamActivityAtRef.current = Date.now();
  }, []);

  const syncThreadSnapshot = useCallback(
    async (threadId: string, options: { refresh?: boolean; setOfflineOnError?: boolean } = {}) => {
      const setOfflineOnError = options.setOfflineOnError ?? true;
      setThreadMessagesLoading(threadId, true);
      try {
        const response = await fetchThreadState(queryClient, threadId, {
          refresh: options.refresh,
        });
        syncPairedSessionState();
        if (chatStore$.activeThreadId.peek() !== threadId) {
          return response.thread.state;
        }
        setThreadDetailState(
          queryClient,
          response.thread,
          response.messages,
          response.pendingInputRequests,
          { replaceMessages: options.refresh },
        );
        await Promise.all([
          fetchQueuedInputsState(queryClient, threadId).catch(() => undefined),
          fetchContextWindowState(queryClient, threadId).catch(() => undefined),
          fetchThreadGoalState(queryClient, threadId).catch(() => undefined),
        ]);
        setConnection("connected");
        return response.thread.state;
      } catch (caught) {
        syncPairedSessionState();
        if (setOfflineOnError && chatStore$.activeThreadId.peek() === threadId) {
          setConnection("offline", errorMessage(caught));
        }
        return undefined;
      } finally {
        setThreadMessagesLoading(threadId, false);
      }
    },
    [queryClient, syncPairedSessionState],
  );

  const scheduleThreadStatusPoll = useCallback(
    (threadId: string) => {
      clearThreadStatusPoll();
      threadStatusPollRef.current = setTimeout(() => {
        threadStatusPollRef.current = undefined;
        if (chatStore$.activeThreadId.peek() !== threadId) {
          return;
        }
        void syncThreadSnapshot(threadId).then((state) => {
          if (chatStore$.activeThreadId.peek() !== threadId) {
            return;
          }
          if (state === "running") {
            scheduleThreadStatusPoll(threadId);
            return;
          }
          if (state) {
            clearThreadStatusPoll();
            setThreadRunningState(queryClient, threadId, false);
          }
        });
      }, 1500);
    },
    [clearThreadStatusPoll, queryClient, syncThreadSnapshot],
  );

  const loadThread = useCallback(
    async (threadId: string, options: { refresh?: boolean } = {}) => {
      setActiveThread(threadId);
      const state = await syncThreadSnapshot(threadId, { refresh: options.refresh });
      if (state === "running") {
        requestThreadStreamReconnect(threadId);
        return;
      }
      clearThreadStatusPoll();
      if (chatStore$.activeThreadId.peek() === threadId) {
        setThreadRunningState(queryClient, threadId, false);
      }
    },
    [clearThreadStatusPoll, queryClient, syncThreadSnapshot],
  );

  const [isLoadingEarlierMessages, setIsLoadingEarlierMessages] = useState(false);
  const earlierMessagesHasMoreRef = useRef<Record<string, boolean>>({});

  const loadEarlierMessages = useCallback(
    async (threadId: string) => {
      if (earlierMessagesHasMoreRef.current[threadId] === false) {
        return;
      }
      const currentDetail = queryClient.getQueryData<ThreadDetailResponse>(
        serverStateKeys.thread(threadId),
      );
      const anchorId = currentDetail?.messages[0]?.id;
      if (!anchorId) {
        return;
      }
      setIsLoadingEarlierMessages(true);
      try {
        const response = await fetchThreadState(queryClient, threadId, {
          before: anchorId,
        });
        earlierMessagesHasMoreRef.current[threadId] = response.messages.length >= 100;
      } catch {
        // Keep hasMore as-is so a later scroll retries loading earlier messages.
      } finally {
        setIsLoadingEarlierMessages(false);
      }
    },
    [queryClient],
  );

  const refreshUsageStatus = useCallback(
    async (threadId = chatStore$.activeThreadId.peek()) => {
      const rateLimitsResponse = await safeAsyncValue(() => fetchRateLimitsState(queryClient));
      const contextResponse = threadId
        ? await safeAsyncValue(() => fetchContextWindowState(queryClient, threadId))
        : undefined;
      if (rateLimitsResponse) {
        queryClient.setQueryData(serverStateKeys.rateLimits(), rateLimitsResponse);
      }
      if (threadId && contextResponse) {
        queryClient.setQueryData(serverStateKeys.contextWindow(threadId), contextResponse);
      }
    },
    [queryClient],
  );

  // 设置页也可以切换 AI，这里保持 ref 与 observable 同步，
  // 避免在设置里切完返回后发送消息仍走旧的 backend 路径。
  useEffect(() => {
    backendModeRef.current = backendMode;
  }, [backendMode]);

  const updateBackendMode = useCallback((backend: RelayBackend) => {
    backendModeRef.current = backend;
    setBackendModeState(backend);
  }, []);

  const syncSessionBackend = useCallback(async () => {
    if (!hasDeepSeekRemoteSession()) {
      return;
    }
    try {
      const backend = await getSessionBackend();
      if (backendModeRef.current !== backend) {
        updateBackendMode(backend);
      }
    } catch {
      // 服务端暂不可达时保持本地缓存，下一次刷新会再同步。
    }
  }, [updateBackendMode]);

  const refresh = useCallback(async () => {
    if (refreshPromiseRef.current) {
      return refreshPromiseRef.current;
    }

    const request = (async () => {
      await syncSessionBackend();
      if (chatStore$.connection.peek() !== "checking") {
        setConnection("checking");
      }
      syncPairedSessionState();
      setServerUrl(getDeepSeekRemoteServerUrl());
      try {
        await refreshSession().catch(() => false);
        syncPairedSessionState();
        const [response, modelsResponse, rateLimitsResponse] = await runConnectionRefresh(
          fetchCurrentStatus(),
          Promise.all([
            fetchThreadsState(queryClient),
            fetchModelsState(queryClient),
            fetchRateLimitsState(queryClient).catch(() => undefined),
          ]),
          (status) => {
            applyStatusFromServer(status);
            healthCheckFailureCountRef.current = 0;
            setConnection("connected");
          },
        );
        setThreadsState(queryClient, response.threads, response.source);
        queryClient.setQueryData(serverStateKeys.models(), modelsResponse);
        if (rateLimitsResponse) {
          queryClient.setQueryData(serverStateKeys.rateLimits(), rateLimitsResponse);
        }
        const currentActiveThreadId = chatStore$.activeThreadId.peek();
        const hasCurrentActiveThread =
          !!currentActiveThreadId &&
          response.threads.some((thread) => thread.id === currentActiveThreadId);
        const missingActiveThreadState =
          currentActiveThreadId && !hasCurrentActiveThread
            ? await syncThreadSnapshot(currentActiveThreadId, {
                refresh: true,
                setOfflineOnError: false,
              })
            : undefined;
        if (chatStore$.activeThreadId.peek() !== currentActiveThreadId) {
          return;
        }
        const missingActiveThreadRestored = Boolean(missingActiveThreadState);
        const nextActiveThreadId = activeThreadAfterRefresh({
          currentActiveThreadId,
          isNewConversationDraft,
          missingActiveThreadRestored,
          threads: response.threads,
        });

        if (nextActiveThreadId !== currentActiveThreadId) {
          setActiveThread(nextActiveThreadId);
        }
        if (nextActiveThreadId && !missingActiveThreadRestored) {
          await loadThread(nextActiveThreadId, { refresh: true });
        } else if (nextActiveThreadId && missingActiveThreadState === "running") {
          requestThreadStreamReconnect(nextActiveThreadId);
        }
      } catch (caught) {
        syncPairedSessionState();
        setConnection("offline", errorMessage(caught));
      }
    })();
    refreshPromiseRef.current = request;
    void request.finally(() => {
      if (refreshPromiseRef.current === request) {
        refreshPromiseRef.current = undefined;
      }
    });
    return request;
  }, [
    applyStatusFromServer,
    fetchCurrentStatus,
    isNewConversationDraft,
    loadThread,
    queryClient,
    syncSessionBackend,
    syncPairedSessionState,
    syncThreadSnapshot,
  ]);

  const chooseBackend = useCallback(
    async (backend: RelayBackend) => {
      setBackendPickerOpen(false);
      const switched = await switchRelayBackend(backend, queryClient);
      if (!switched) {
        Alert.alert("设置失败", "无法切换 Agent，请检查连接后重试。");
        return;
      }
      await refresh();
    },
    [queryClient, refresh],
  );

  const keepConnectionIfSessionIsValid = useCallback(
    async (fallbackError: string) => {
      if (healthCheckInflightRef.current) {
        return;
      }
      healthCheckInflightRef.current = true;
      try {
        await refreshSession().catch(() => false);
        syncPairedSessionState();
        const status = await fetchCurrentStatus();
        applyStatusFromServer(status);
        healthCheckFailureCountRef.current = 0;
        setConnection("connected");
      } catch (caught) {
        syncPairedSessionState();
        healthCheckFailureCountRef.current += 1;
        if (healthCheckFailureCountRef.current >= 2) {
          setConnection("offline", caught instanceof Error ? caught.message : fallbackError);
        }
      } finally {
        healthCheckInflightRef.current = false;
      }
    },
    [applyStatusFromServer, fetchCurrentStatus, syncPairedSessionState],
  );

  const recoverThreadAfterStreamLoss = useCallback(
    async (threadId: string, fallbackError: string) => {
      if (hasDeepSeekRemoteSession()) {
        setConnection("checking");
      }
      await refreshSession().catch(() => false);
      syncPairedSessionState();
      const state = await syncThreadSnapshot(threadId);
      if (state === "running" && chatStore$.activeThreadId.peek() === threadId) {
        const thread = queryClient.getQueryData<
          Awaited<ReturnType<typeof serverStateQueryFns.thread>>
        >(serverStateKeys.thread(threadId))?.thread;
        if (thread?.source === "app") {
          requestThreadStreamReconnect(threadId);
          return;
        }
        scheduleThreadStatusPoll(threadId);
        return;
      }
      if (state) {
        clearThreadStatusPoll();
        return;
      }
      setConnection("offline", fallbackError);
    },
    [
      clearThreadStatusPoll,
      queryClient,
      scheduleThreadStatusPoll,
      syncPairedSessionState,
      syncThreadSnapshot,
    ],
  );

  const recoverPromptRunAfterEarlyStreamLoss = useCallback(
    async (threadId: string, fallbackError: string, restorePrompt: () => void) => {
      const state = await syncThreadSnapshot(threadId);
      if (state === "running") {
        requestThreadStreamReconnect(threadId);
        return;
      }

      setThreadRunningState(queryClient, threadId, false);
      clearQueuedPrompts(threadId);
      setQueuedInputsState(queryClient, threadId, []);
      restorePrompt();

      if (state) {
        setConnection("connected");
        return;
      }

      void keepConnectionIfSessionIsValid(fallbackError);
    },
    [clearQueuedPrompts, keepConnectionIfSessionIsValid, queryClient, syncThreadSnapshot],
  );

  const attachRunningThreadStream = useCallback(
    (threadId: string) => {
      detachCurrentStream();
      const streamGeneration = streamGenerationRef.current + 1;
      streamGenerationRef.current = streamGeneration;
      let receivedStreamEvent = false;
      let sawTerminalStreamEvent = false;
      markStreamActivity();
      setThreadRunningState(queryClient, threadId, true);
      setConnection("connected");
      clearThreadStatusPoll();

      closeStreamRef.current = streamThreadRun(
        threadId,
        {},
        {
          onEvent(event) {
            if (streamGeneration !== streamGenerationRef.current) {
              return;
            }
            markStreamActivity();
            receivedStreamEvent = true;
            handleThreadRunStreamEvent(event, {
              fallbackThreadId: threadId,
              applyEvent: (streamEvent) => {
                applyStreamEventToServerState(queryClient, streamEvent);
              },
              onPreviewTarget(previewThreadId, target) {
                setWebPreviewTargetsByThreadId((current) => ({
                  ...current,
                  [previewThreadId]: target,
                }));
              },
              onTerminal(terminalThreadId, terminalEvent) {
                sawTerminalStreamEvent = true;
                completeThreadRunSession({
                  threadId: terminalThreadId,
                  clearQueuedPrompts,
                  onSuccessfulCompletion: recordSuccessfulAiConversationForReviewPrompt,
                  setQueuedInputs: (queuedThreadId, inputs) =>
                    setQueuedInputsState(queryClient, queuedThreadId, inputs),
                  setRunning: (isRunning) =>
                    setThreadRunningState(queryClient, terminalThreadId, isRunning),
                  terminalEvent,
                  refreshUsageStatus,
                });
              },
            });
          },
          onError(caught) {
            if (streamGeneration !== streamGenerationRef.current) {
              return;
            }
            closeStreamRef.current?.();
            closeStreamRef.current = undefined;
            if (receivedStreamEvent) {
              void recoverThreadAfterStreamLoss(threadId, caught.message);
              return;
            }
            void recoverThreadAfterStreamLoss(threadId, caught.message);
          },
          onClose() {
            if (streamGeneration !== streamGenerationRef.current) {
              return;
            }
            closeStreamRef.current = undefined;
            if (!receivedStreamEvent) {
              void recoverThreadAfterStreamLoss(
                threadId,
                "deepseek遥控器 流在运行中的会话连接前关闭。",
              );
              return;
            }
            if (!sawTerminalStreamEvent) {
              void recoverThreadAfterStreamLoss(
                threadId,
                "deepseek遥控器 流在运行中的会话完成前关闭。",
              );
              return;
            }
            void refreshUsageStatus(threadId).catch(() => undefined);
          },
        },
      );
    },
    [
      clearThreadStatusPoll,
      clearQueuedPrompts,
      detachCurrentStream,
      markStreamActivity,
      recoverThreadAfterStreamLoss,
      refreshUsageStatus,
      queryClient,
    ],
  );

  useEffect(() => {
    if (!threadStreamReconnectRequest) {
      return;
    }
    clearThreadStreamReconnectRequest(threadStreamReconnectRequest.requestId);
    attachRunningThreadStream(threadStreamReconnectRequest.threadId);
  }, [attachRunningThreadStream, threadStreamReconnectRequest]);

  useEffect(() => {
    if (
      !activeThreadId ||
      activeThread?.state !== "running" ||
      activeThread.source !== "app" ||
      closeStreamRef.current ||
      threadStreamReconnectRequest
    ) {
      return;
    }

    requestThreadStreamReconnect(activeThreadId);
  }, [activeThread?.source, activeThread?.state, activeThreadId, threadStreamReconnectRequest]);

  const loadWorkspaceChanges = useCallback(
    async (options: { staleTime?: number } = {}) => {
      setLoadingChanges(true);
      setWorkspaceChangesError(undefined);
      try {
        const changes = await fetchWorkspaceChangesState(queryClient, activeWorkspacePath, options);
        setWorkspaceChanges(changes);
        setConnection("connected");
      } catch (caught) {
        syncPairedSessionState();
        setWorkspaceChangesError(errorMessage(caught));
      } finally {
        setLoadingChanges(false);
      }
    },
    [activeWorkspacePath, queryClient, syncPairedSessionState],
  );

  useEffect(() => {
    setWorkspaceChanges(undefined);
    setWorkspaceChangesError(undefined);
  }, [activeWorkspacePath]);

  const showPagerPage = useCallback((page: number) => {
    setActivePagerPage(page);
    requestAnimationFrame(() => {
      pagerRef.current?.setPage(page);
    });
  }, []);

  const guardWorkspacePreviewAction = useCallback(async () => true, []);

  const openWorkspacePreview = useCallback(
    (request: WorkspacePreviewNavigationRequest) => {
      const parsedRequest = WorkspacePreviewNavigationRequestSchema.safeParse({
        ...request,
        workspacePath: request.workspacePath ?? activeWorkspacePath,
      });

      if (!parsedRequest.success) {
        Alert.alert("无法打开预览", "此工作区预览请求无效。");
        return;
      }

      const previewRequest = parsedRequest.data;
      const workspacePath = previewRequest.workspacePath ?? activeWorkspacePath;

      if (previewRequest.tab === "markdown") {
        const path = workspaceRelativeMarkdownPath(previewRequest.target.path, workspacePath);
        if (!path) {
          Alert.alert("无法打开 Markdown", "此文档不在当前工作区内。");
          return;
        }

        setMarkdownPreviewTarget({
          name: previewRequest.target.name,
          path,
          workspacePath,
        });
      }

      if (previewRequest.tab === "web" && previewRequest.target && activeThreadId) {
        setWebPreviewTargetsByThreadId((current) => ({
          ...current,
          [activeThreadId]: previewRequest.target,
        }));
      }

      dismissKeyboardForWorkspacePreview();
      addWorkspacePreviewTab(workspacePath, previewRequest.tab);
      hapticMediumImpact();
      if (usesWideLayout) {
        setWidePreviewVisible(true);
        setActivePagerPage(1);
      } else {
        requestAnimationFrame(() => {
          showPagerPage(1);
        });
      }
    },
    [activeThreadId, activeWorkspacePath, showPagerPage, usesWideLayout],
  );

  const openMarkdownAttachmentPreview = useCallback(
    (target: WorkspaceMarkdownPreviewTarget) => {
      openWorkspacePreview({
        protocol: WORKSPACE_PREVIEW_OPEN_PROTOCOL,
        tab: "markdown",
        target,
        workspacePath: activeWorkspacePath,
      });
    },
    [activeWorkspacePath, openWorkspacePreview],
  );

  const openWebPreviewForLink = useCallback(
    (url: string) => {
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(url);
      } catch {
        void Linking.openURL(url).catch(() => undefined);
        return;
      }
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        void Linking.openURL(url).catch(() => undefined);
        return;
      }
      openWorkspacePreview({
        protocol: WORKSPACE_PREVIEW_OPEN_PROTOCOL,
        tab: "web",
        target: {
          kind: "web",
          url,
          port: parsedUrl.port
            ? Number(parsedUrl.port)
            : parsedUrl.protocol === "https:"
              ? 443
              : 80,
          source: "user-entered",
          confidence: "high",
          detectedAt: new Date().toISOString(),
        },
        workspacePath: activeWorkspacePath,
      });
    },
    [activeWorkspacePath, openWorkspacePreview],
  );

  const closeWorkspacePreview = useCallback(() => {
    hapticSelection();
    if (usesWideLayout) {
      setWidePreviewVisible(false);
      setActivePagerPage(0);
      return;
    }
    showPagerPage(0);
  }, [showPagerPage, usesWideLayout]);

  const checkoutBranch = useCallback(
    async (branch: string) => {
      if (!(await guardWorkspacePreviewAction())) {
        return;
      }

      await checkoutWorkspaceBranchMutation.mutateAsync({
        branch,
        workspacePath: activeWorkspacePath,
      });
      await loadWorkspaceChanges();
    },
    [
      activeWorkspacePath,
      checkoutWorkspaceBranchMutation,
      guardWorkspacePreviewAction,
      loadWorkspaceChanges,
    ],
  );

  async function commitPush() {
    if (!(await guardWorkspacePreviewAction())) {
      return;
    }

    const changes = await fetchWorkspaceChangesState(queryClient, activeWorkspacePath);
    setWorkspaceChanges(changes);
    await commitPushWorkspaceMutation.mutateAsync({
      message: commitMessageForWorkspaceChanges(changes),
      workspacePath: activeWorkspacePath,
    });
    hapticSuccess();
    await loadWorkspaceChanges();
  }

  async function createPullRequest() {
    if (!(await guardWorkspacePreviewAction())) {
      return;
    }

    await sendPrompt(
      [
        "$github:yeet",
        "",
        "Create a draft pull request for the current workspace changes.",
        "Use the repository PR conventions, include the relevant context from this thread, and refresh the workspace diff before writing the PR description.",
      ].join("\n"),
    );
  }

  useEffect(() => {
    setServerUrl(getDeepSeekRemoteServerUrl());
    syncPairedSessionState();
    void refresh();
    return () => {
      clearThreadStatusPoll();
      detachCurrentStream();
      isModernScannerOpenRef.current = false;
      void CameraView.dismissScanner().catch(() => undefined);
    };
  }, [clearThreadStatusPoll, detachCurrentStream, refresh, syncPairedSessionState]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
      return () => {
        detachCurrentStream();
      };
    }, [detachCurrentStream, refresh]),
  );

  useEffect(() => {
    let previousAppState = AppState.currentState;
    const appStateListener = AppState.addEventListener("change", (nextAppState) => {
      const wasInactive = previousAppState !== "active";
      previousAppState = nextAppState;

      if (nextAppState === "active") {
        if (wasInactive) {
          detachCurrentStream();
          void refresh();
        }
        return;
      }

      detachCurrentStream();
    });

    return () => appStateListener.remove();
  }, [detachCurrentStream, refresh]);

  useEffect(() => {
    if (!activeThreadId || !isRunning || connection !== "connected") {
      return undefined;
    }

    const watchdog = setInterval(() => {
      const lastActivityAt = lastStreamActivityAtRef.current;
      if (lastActivityAt && Date.now() - lastActivityAt < STREAM_STALL_RECONNECT_MS) {
        return;
      }

      void syncThreadSnapshot(activeThreadId).then((state) => {
        if (state === "running" && chatStore$.activeThreadId.peek() === activeThreadId) {
          detachCurrentStream();
          requestThreadStreamReconnect(activeThreadId);
        }
      });
    }, STREAM_WATCHDOG_INTERVAL_MS);

    return () => clearInterval(watchdog);
  }, [activeThreadId, connection, detachCurrentStream, isRunning, syncThreadSnapshot]);

  useEffect(() => {
    if (connection !== "offline" || !hasPairedSession) {
      return undefined;
    }

    const retry = setTimeout(() => {
      void refresh();
    }, CONNECTION_RETRY_MS);
    return () => clearTimeout(retry);
  }, [connection, hasPairedSession, refresh]);

  /**
   * 掉线时扫一遍当前网段找 relay。
   *
   * 电脑重新拿到 DHCP 租约（换了 IP）后，手机记得的地址就全是死的，而它又连不上
   * relay、问不到新地址 —— 只能主动去找。次数受限（一个断线周期最多 3 次、间隔
   * 30 秒），否则聊天页每 5 秒轮询会变成每 5 秒扫 254 个地址。
   */
  useEffect(() => {
    if (connection !== "offline" || !hasPairedSession) {
      return undefined;
    }
    if (!canScanForRelayNow()) {
      return undefined;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        if (cancelled) {
          return;
        }
        noteRelayScan();
        let found: string[] = [];
        try {
          found = await scanForRelayOnLocalNetwork();
        } catch {
          return;
        }
        if (cancelled || found.length === 0) {
          return;
        }
        // 找到就记下来（合并保留隧道候选），再切过去。
        refreshLocalServerUrlCandidates(found);
        const current = getDeepSeekRemoteServerUrl();
        const next = found.find((url) => url !== current);
        if (!next || cancelled) {
          return;
        }
        setDeepSeekRemoteServerUrl(next);
        void refresh();
      })();
    }, CONNECTION_RETRY_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [connection, hasPairedSession, refresh]);

  // 连上一次就把扫描配额补满，下次断线又是完整的 3 次机会。
  useEffect(() => {
    if (connection === "connected") {
      resetRelayScanBudget();
    }
  }, [connection]);

  useEffect(() => {
    if (connection !== "connected" || isRunning) {
      return undefined;
    }

    const healthCheck = setInterval(() => {
      void keepConnectionIfSessionIsValid("deepseek遥控器 连接已断开。");
    }, CONNECTION_HEALTH_CHECK_MS);
    return () => clearInterval(healthCheck);
  }, [connection, isRunning, keepConnectionIfSessionIsValid]);

  useEffect(() => {
    if (connection !== "connected" || !hasPairedSession || !activeThreadId) {
      return undefined;
    }
    let pollInflight = false;
    const poll = setInterval(() => {
      if (pollInflight) {
        return;
      }
      if (AppState.currentState !== "active") {
        return;
      }
      const threadId = chatStore$.activeThreadId.peek();
      if (!threadId) {
        return;
      }
      pollInflight = true;
      const cached =
        queryClient.getQueryData<Awaited<ReturnType<typeof serverStateQueryFns.thread>>>(
          serverStateKeys.thread(threadId),
        );
      const threadState = cached?.thread?.state;
      const cachedMessages = cached?.messages ?? [];
      const lastMessageId = cachedMessages[cachedMessages.length - 1]?.id;
      const needsFullSync = threadState === "running" && !closeStreamRef.current;
      // An empty cached list may mean the server snapshot was incomplete (e.g.
      // right after a relay restart while history loads in the background).
      // Force a real refresh instead of skipping the sync so the conversation
      // heals itself instead of staying blank.
      const syncTask = cachedMessages.length === 0
        ? syncThreadSnapshot(threadId, { refresh: true }).catch(() => undefined)
        : needsFullSync
          ? syncThreadSnapshot(threadId)
          : fetchThreadState(queryClient, threadId, { after: lastMessageId }).catch(
              () => undefined,
            );
      void syncTask
        .then(() => {
          if (chatStore$.activeThreadId.peek() === threadId) {
            void fetchThreadsState(queryClient).catch(() => undefined);
          }
        })
        .finally(() => {
          pollInflight = false;
        });
    }, REMOTE_SYNC_POLL_MS);
    return () => clearInterval(poll);
  }, [activeThreadId, connection, hasPairedSession, queryClient, syncThreadSnapshot]);

  async function openScanner() {
    if (!cameraPermission?.granted) {
      const permission = await requestCameraPermission();
      if (!permission.granted) {
        setScannerMessage("相机权限已关闭。请允许相机权限以扫描连接二维码。");
        setScannerOpen(true);
        return;
      }
    }

    setHandlingScan(false);
    isHandlingScanRef.current = false;
    setScannerMessage("将相机对准连接二维码。");

    if (CameraView.isModernBarcodeScannerAvailable) {
      isModernScannerOpenRef.current = true;
      try {
        await CameraView.launchScanner({
          barcodeTypes: ["qr"],
          isHighlightingEnabled: true,
        });
        return;
      } catch (caught) {
        isModernScannerOpenRef.current = false;
        if (isBarcodeScannerCancellation(caught)) {
          return;
        }
      }
    }

    setScannerOpen(true);
  }

  async function retryCameraPermission() {
    const permission = await requestCameraPermission();
    setScannerMessage(
      permission.granted
        ? "将相机对准连接二维码。"
        : "相机权限已关闭。请允许相机权限以扫描连接二维码。",
    );
  }

  const handlePairingLink = useCallback(
    async (url: string | null) => {
      const pairingUrl = url?.trim();
      if (
        !pairingUrl?.startsWith("deepseek-remote://pair") ||
        pairingUrl === lastHandledPairingUrl ||
        isHandlingPairingLink
      ) {
        return;
      }

      isHandlingPairingLink = true;
      setPastePairing(true);
      setPasteApprovalCode(undefined);
      setPasteApprovalServerUrl(undefined);
      try {
        const pairing = await pairWithQrPayload(pairingUrl, {
          onApprovalCode(approvalCode, serverUrl) {
            setPasteApprovalCode(approvalCode);
            setPasteApprovalServerUrl(serverUrl);
            setPastePairOpen(true);
          },
        });
        setServerUrl(pairing.serverUrl);
        clearServerState(queryClient);
        syncPairedSessionState();
        setPastePairOpen(false);
        lastHandledPairingUrl = pairingUrl;
        setPasteApprovalCode(undefined);
        setPasteApprovalServerUrl(undefined);
        hapticSuccess();
        updateBackendMode(getCachedSessionBackend());
        setBackendPickerOpen(true);
      } catch (caught) {
        if (isProRequiredError(caught)) {
          openProPaySheet("device_bind", {
            onSuccess: () => void handlePairingLinkRef.current(url),
          });
          return;
        }
        Alert.alert("配对失败", pairingFailureAlertMessage);
      } finally {
        isHandlingPairingLink = false;
        setPastePairing(false);
      }
    },
    [queryClient, syncPairedSessionState, updateBackendMode],
  );

  const handlePairingLinkRef = useRef(handlePairingLink);
  handlePairingLinkRef.current = handlePairingLink;

  useEffect(() => {
    let isMounted = true;
    if (initialPairingUrl) {
      void handlePairingLink(initialPairingUrl);
    }
    void Linking.getInitialURL().then((url) => {
      if (isMounted) {
        void handlePairingLink(url);
      }
    });
    const unsubscribe = subscribeToPairingLinks(handlePairingLink);

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [handlePairingLink, initialPairingUrl]);

  const closeScannerSurface = useCallback(async () => {
    const wasModernScannerOpen = isModernScannerOpenRef.current;
    isModernScannerOpenRef.current = false;
    setScannerOpen(false);
    if (wasModernScannerOpen) {
      await CameraView.dismissScanner().catch(() => undefined);
    }
  }, []);

  const presentScannedPairingApproval = useCallback(
    async (scanPairingGeneration: number, approvalCode: string, serverUrl: string) => {
      setPasteApprovalCode(approvalCode);
      setPasteApprovalServerUrl(serverUrl);
      setScannerMessage(approvalMessage(serverUrl));
      await closeScannerSurface();
      await delay(SCANNER_TO_APPROVAL_SHEET_DELAY_MS);
      if (scanPairingGenerationRef.current === scanPairingGeneration && isHandlingScanRef.current) {
        setPastePairOpen(true);
      }
    },
    [closeScannerSurface],
  );

  const handleScanPayload = useCallback(
    async (payload: unknown) => {
      if (isHandlingScanRef.current) {
        return;
      }

      const scanPairingGeneration = scanPairingGenerationRef.current + 1;
      scanPairingGenerationRef.current = scanPairingGeneration;
      isHandlingScanRef.current = true;
      setHandlingScan(true);
      setPasteApprovalCode(undefined);
      setPasteApprovalServerUrl(undefined);
      setScannerMessage("已识别二维码，正在配对…");
      await closeScannerSurface();
      setPastePairOpen(true);
      try {
        const pairing = await pairWithQrPayload(payload, {
          onApprovalCode(approvalCode, serverUrl) {
            void presentScannedPairingApproval(scanPairingGeneration, approvalCode, serverUrl);
          },
        });
        scanPairingGenerationRef.current += 1;
        isHandlingScanRef.current = false;
        setHandlingScan(false);
        setServerUrl(pairing.serverUrl);
        clearServerState(queryClient);
        syncPairedSessionState();
        setPastePairOpen(false);
        setPasteApprovalCode(undefined);
        setPasteApprovalServerUrl(undefined);
        await closeScannerSurface();
        hapticSuccess();
        updateBackendMode(getCachedSessionBackend());
        setBackendPickerOpen(true);
      } catch (caught) {
        scanPairingGenerationRef.current += 1;
        await closeScannerSurface();
        isHandlingScanRef.current = false;
        setHandlingScan(false);
        setPastePairOpen(false);
        setPasteApprovalCode(undefined);
        setPasteApprovalServerUrl(undefined);
        if (isProRequiredError(caught)) {
          openProPaySheet("device_bind", {
            onSuccess: () => void handleScanPayloadRef.current(payload),
          });
          return;
        }
        const isInvalidPairingQr = isPairingQrPayloadError(caught);
        setScannerMessage(scannerPairingFailureMessage(caught));
        Alert.alert(
          isInvalidPairingQr ? "无效的二维码" : "配对失败",
          isInvalidPairingQr ? invalidPairingQrAlertMessage : pairingFailureAlertMessage,
        );
      }
    },
    [
      closeScannerSurface,
      presentScannedPairingApproval,
      queryClient,
      syncPairedSessionState,
      updateBackendMode,
    ],
  );

  const handleScanPayloadRef = useRef(handleScanPayload);
  handleScanPayloadRef.current = handleScanPayload;

  function handleBarcodeScanned(result: BarcodeScanningResult | ScanningResult) {
    void handleScanPayload(readScannedPayload(result));
  }

  useEffect(() => {
    const barcodeScanListener = CameraView.onModernBarcodeScanned((result) => {
      if (!isModernScannerOpenRef.current) {
        return;
      }

      void handleScanPayload(readScannedPayload(result));
    });

    return () => barcodeScanListener.remove();
  }, [handleScanPayload]);

  useEffect(() => {
    return backendPickerRequest$.requestId.onChange(() => {
      setBackendPickerOpen(true);
    });
  }, []);

  async function sendPrompt(
    promptOverride?: string,
    collaborationModeOverride?: ThreadCollaborationMode,
  ) {
    const isDraftPrompt = promptOverride === undefined;
    const composerThreadId = chatStore$.activeThreadId.peek();
    const draft = getComposerDraft(composerThreadId);
    const attachments = getComposerAttachments(composerThreadId);
    const selectedSkills = getComposerSkills(composerThreadId);
    const pendingAttachments = isDraftPrompt ? attachments : [];
    const pendingSkills = isDraftPrompt ? selectedSkills : [];
    const rawTextPrompt = (promptOverride ?? draft).trim();
    const isDshBackend = backendModeRef.current === "dsh";
    if (!isRemoteControlEnabled() && !isDshBackend) {
      const imageAttachments = pendingAttachments.filter(
        (attachment) => attachment.mimeType?.startsWith("image/") && Boolean(attachment.path),
      );
      if (!rawTextPrompt && imageAttachments.length === 0) {
        return;
      }
      const textAlreadySynced =
        rawTextPrompt !== "" && lastSyncedDesktopDraftRef.current === rawTextPrompt;
      if (desktopSyncTimerRef.current) {
        clearTimeout(desktopSyncTimerRef.current);
        desktopSyncTimerRef.current = undefined;
      }
      void KeyboardController.dismiss().catch(() => undefined);
      hapticLightImpact();
      try {
        if (rawTextPrompt && !textAlreadySynced) {
          await sendDesktopCommand({ action: "type", text: rawTextPrompt });
        }
        for (const attachment of imageAttachments) {
          await sendDesktopCommand({
            action: "paste_image",
            path: attachment.path,
            mimeType: attachment.mimeType,
          });
        }
        await sendDesktopCommand({ action: "send" });
        lastSyncedDesktopDraftRef.current = undefined;
        clearComposerDraft(composerThreadId);
        hapticSuccess();
        const syncedThreadId = chatStore$.activeThreadId.peek();
        if (syncedThreadId) {
          void Promise.all([
            fetchThreadsState(queryClient).catch(() => undefined),
            syncThreadSnapshot(syncedThreadId, {
              refresh: true,
              setOfflineOnError: false,
            }).then((state) => {
              if (
                state === "running" &&
                chatStore$.activeThreadId.peek() === syncedThreadId
              ) {
                requestThreadStreamReconnect(syncedThreadId);
              }
            }),
          ]);
        }
      } catch (caught) {
        hapticWarning();
        setConnection("offline", caught instanceof Error ? caught.message : "无法连接到电脑。");
      }
      return;
    }
    const textPrompt = rawTextPrompt;
    const requestCollaborationMode =
      collaborationModeOverride ?? getCollaborationMode(composerThreadId);
    if (!textPrompt && pendingAttachments.length === 0 && pendingSkills.length === 0) {
      return;
    }

    const fallbackPrompt =
      pendingAttachments.length > 0 ? "请使用附加的图片作为上下文。" : "使用所选技能。";
    const requestAttachments = promptAttachmentsForRequest(pendingAttachments);
    const requestSkills = promptSkillsForRequestFromPrompt(textPrompt, pendingSkills, skills);
    const prompt = promptMarkdownWithSkills(textPrompt || fallbackPrompt, requestSkills);
    const runPreferences = currentRuntimePreferences();
    if (isDraftPrompt) {
      clearComposerDraft(composerThreadId);
    }

    const shouldSubmitRunningInput =
      isRunning && activeThread?.state === "running" && !isDshBackend;
    if (shouldSubmitRunningInput) {
      if (!isDraftPrompt || !activeThreadId) {
        return;
      }

      void KeyboardController.dismiss().catch(() => undefined);
      hapticLightImpact();

      try {
        const response = await submitThreadInputMutation.mutateAsync({
          threadId: activeThreadId,
          body: {
            attachments: requestAttachments,
            prompt,
            skills: requestSkills,
            model: runPreferences.model,
            serviceTier: runPreferences.serviceTier,
            reasoningEffort: runPreferences.reasoningEffort,
            runtimeMode: runPreferences.runtimeMode,
            collaborationMode: requestCollaborationMode,
          },
        });
        const current =
          queryClient.getQueryData<Awaited<ReturnType<typeof serverStateQueryFns.queuedInputs>>>(
            serverStateKeys.queuedInputs(activeThreadId),
          )?.inputs ?? [];
        {
          const next = [
            ...current,
            response.input ?? {
              attachments: requestAttachments,
              id: `${Date.now()}`,
              prompt,
              skills: requestSkills,
            },
          ];
          const extra = next.length - response.queueLength;
          const visibleQueue = extra > 0 ? next.slice(extra) : next;
          setQueuedInputsState(queryClient, activeThreadId, visibleQueue, response.queueLength);
        }
        setConnection("connected");
        if (!closeStreamRef.current && activeThread?.source === "app") {
          requestThreadStreamReconnect(activeThreadId);
        }
      } catch (caught) {
        syncPairedSessionState();
        setComposerDraft(textPrompt, composerThreadId);
        setComposerAttachments(pendingAttachments, composerThreadId);
        setComposerSkills(pendingSkills, composerThreadId);
        setConnection("offline", errorMessage(caught));
      }
      return;
    }

    await startPromptRun({
      attachments: requestAttachments,
      collaborationMode: requestCollaborationMode,
      prompt,
      restoreDraftOnFailure: isDraftPrompt,
      restoreAttachments: pendingAttachments,
      restoreSkills: pendingSkills,
      restoreText: textPrompt,
      skills: requestSkills,
      threadId: composerThreadId,
    });
  }

  async function startPromptRun(input: {
    attachments: ApiPromptAttachment[];
    collaborationMode: ThreadCollaborationMode;
    prompt: string;
    restoreAttachments?: LocalPromptAttachment[];
    restoreDraftOnFailure?: boolean;
    restoreSkills?: AgentSkill[];
    restoreText?: string;
    skills: ApiPromptSkill[];
    threadId?: string;
  }) {
    const runPreferences = currentRuntimePreferences();
    const queuedThreadId = input.threadId ?? chatStore$.activeThreadId.peek();
    setThreadRunningState(queryClient, queuedThreadId, true);
    let threadId = input.threadId;
    clearQueuedPrompts(queuedThreadId);
    if (queuedThreadId) {
      setQueuedInputsState(queryClient, queuedThreadId, []);
    }
    setConnection("connected");
    clearThreadStatusPoll();
    hapticLightImpact();
    void KeyboardController.dismiss().catch(() => undefined);

    try {
      if (!threadId) {
        const response = await createThreadMutation.mutateAsync({
          title: titleFromPrompt(input.prompt),
          collaborationMode: input.collaborationMode,
          workspacePath: activeWorkspacePath,
        });
        moveNewThreadCollaborationMode(response.thread.id, input.collaborationMode);
        setThreadDetailState(queryClient, response.thread, response.messages);
        setThreadRunningState(queryClient, response.thread.id, true);
        setActiveThread(response.thread.id);
        threadId = response.thread.id;
      }

      const runThreadId = threadId;
      setThreadCollaborationMode(runThreadId, input.collaborationMode);
      detachCurrentStream();
      const streamGeneration = streamGenerationRef.current + 1;
      streamGenerationRef.current = streamGeneration;
      let receivedStreamEvent = false;
      let sawTerminalStreamEvent = false;
      markStreamActivity();
      const restorePrompt = () => {
        if (!input.restoreDraftOnFailure) {
          return;
        }
        setComposerDraft(input.restoreText ?? input.prompt, runThreadId);
        setComposerAttachments(input.restoreAttachments ?? [], runThreadId);
        setComposerSkills(input.restoreSkills ?? [], runThreadId);
      };
      closeStreamRef.current = streamThreadRun(
        runThreadId,
        {
          attachments: input.attachments,
          prompt: input.prompt,
          skills: input.skills,
          model: runPreferences.model,
          serviceTier: runPreferences.serviceTier,
          reasoningEffort: runPreferences.reasoningEffort,
          runtimeMode: runPreferences.runtimeMode,
          collaborationMode: input.collaborationMode,
        },
        {
          onEvent(event) {
            if (streamGeneration !== streamGenerationRef.current) {
              return;
            }
            markStreamActivity();
            receivedStreamEvent = true;
            if (event.type === "thread.state.changed" && event.thread.state === "running") {
              markQueuedPromptStarted(runThreadId, event.thread.lastPrompt);
            }
            handleThreadRunStreamEvent(event, {
              fallbackThreadId: runThreadId,
              applyEvent: (streamEvent) => {
                applyStreamEventToServerState(queryClient, streamEvent);
              },
              onPreviewTarget(previewThreadId, target) {
                setWebPreviewTargetsByThreadId((current) => ({
                  ...current,
                  [previewThreadId]: target,
                }));
              },
              onTerminal(terminalThreadId, terminalEvent) {
                sawTerminalStreamEvent = true;
                completeThreadRunSession({
                  threadId: terminalThreadId,
                  clearQueuedPrompts,
                  onSuccessfulCompletion: recordSuccessfulAiConversationForReviewPrompt,
                  setQueuedInputs: (queuedThreadId, inputs) =>
                    setQueuedInputsState(queryClient, queuedThreadId, inputs),
                  setRunning: (isRunning) =>
                    setThreadRunningState(queryClient, terminalThreadId, isRunning),
                  terminalEvent,
                  refreshUsageStatus,
                });
              },
            });
          },
          onError(caught) {
            if (streamGeneration !== streamGenerationRef.current) {
              return;
            }
            closeStreamRef.current?.();
            closeStreamRef.current = undefined;
            if (receivedStreamEvent) {
              clearQueuedPrompts(runThreadId);
              setQueuedInputsState(queryClient, runThreadId, []);
              void recoverThreadAfterStreamLoss(runThreadId, caught.message);
              return;
            }
            void recoverPromptRunAfterEarlyStreamLoss(runThreadId, caught.message, restorePrompt);
          },
          onClose() {
            if (streamGeneration !== streamGenerationRef.current) {
              return;
            }
            closeStreamRef.current = undefined;
            if (!receivedStreamEvent) {
              void recoverPromptRunAfterEarlyStreamLoss(
                runThreadId,
                "deepseek遥控器 流在请求开始前关闭。",
                restorePrompt,
              );
              return;
            }
            if (!sawTerminalStreamEvent) {
              clearQueuedPrompts(runThreadId);
              setQueuedInputsState(queryClient, runThreadId, []);
              void recoverThreadAfterStreamLoss(runThreadId, "deepseek遥控器 流在请求完成前关闭。");
              return;
            }
            void refreshUsageStatus(runThreadId).catch(() => undefined);
          },
        },
      );
    } catch (caught) {
      syncPairedSessionState();
      if (input.restoreDraftOnFailure) {
        setComposerDraft(input.restoreText ?? input.prompt, threadId);
        setComposerAttachments(input.restoreAttachments ?? [], threadId);
        setComposerSkills(input.restoreSkills ?? [], threadId);
      }
      setConnection("offline", errorMessage(caught));
      setThreadRunningState(queryClient, threadId, false);
      clearQueuedPrompts(input.threadId);
    }
  }

  function implementPlan() {
    if (isRunning) {
      return;
    }

    changeCollaborationMode("default");
    void sendPrompt("实现计划", "default");
  }

  function addPlanContext(context: string) {
    if (isRunning) {
      return;
    }

    changeCollaborationMode("plan");
    void sendPrompt(context, "plan");
  }

  async function submitInputRequest(request: PendingInputRequest, answers: string[]) {
    hapticLightImpact();
    try {
      if (backendModeRef.current === "dsh") {
        await answerDshQuestion(request.id, answers);
      } else {
        await resolveApproval(request.id, {
          answers,
          decision: "approve",
        });
      }
      removePendingInputRequestState(queryClient, request.threadId, request.id);
      setConnection("connected");
      if (!closeStreamRef.current && chatStore$.activeThreadId.peek() === request.threadId) {
        requestThreadStreamReconnect(request.threadId);
      }
    } catch (caught) {
      syncPairedSessionState();
      setConnection("offline", errorMessage(caught));
    }
  }

  async function ignoreInputRequest(request: PendingInputRequest) {
    hapticSelection();
    try {
      if (backendModeRef.current === "dsh") {
        await answerDshQuestion(request.id, []);
      } else {
        await resolveApproval(request.id, {
          decision: "cancel",
        });
      }
      removePendingInputRequestState(queryClient, request.threadId, request.id);
      setConnection("connected");
      if (!closeStreamRef.current && chatStore$.activeThreadId.peek() === request.threadId) {
        requestThreadStreamReconnect(request.threadId);
      }
    } catch (caught) {
      syncPairedSessionState();
      setConnection("offline", errorMessage(caught));
    }
  }

  async function attachImagesFromGallery() {
    if (isAttachingImagesRef.current) {
      return;
    }

    const composerThreadId = activeThreadId;
    isAttachingImagesRef.current = true;
    setAttachingImages(true);
    try {
      const attachments = getComposerAttachments(composerThreadId);
      const remainingSlots = MAX_IMAGE_ATTACHMENTS - attachments.length;
      if (remainingSlots <= 0) {
        Alert.alert("已达图片数量上限", `每次最多附加 ${MAX_IMAGE_ATTACHMENTS} 张图片。`);
        return;
      }

      await ImagePicker.requestMediaLibraryPermissionsAsync();

      const result = await ImagePicker.launchImageLibraryAsync({
        allowsMultipleSelection: true,
        mediaTypes: ["images"],
        preferredAssetRepresentationMode:
          ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
        quality: 0.72,
        selectionLimit: remainingSlots,
        shouldDownloadFromNetwork: true,
      });

      if (result.canceled) {
        return;
      }

      let acceptedPayloadBytes = 0;
      let skippedImages = 0;
      const selectedAssets = result.assets.flatMap((asset) => {
        const payloadBytes = asset.fileSize ?? 0;
        if (acceptedPayloadBytes + payloadBytes > MAX_ATTACHMENT_PAYLOAD_BYTES) {
          skippedImages += 1;
          return [];
        }

        acceptedPayloadBytes += payloadBytes;
        return [asset];
      });

      if (selectedAssets.length === 0) {
        Alert.alert("图片附加失败", "无法读取所选图片。");
        return;
      }

      const uploaded = await uploadImageAttachments(
        selectedAssets.map((asset, index) => ({
          mimeType: asset.mimeType ?? "image/jpeg",
          name: asset.fileName ?? `image-${index + 1}.jpg`,
          uri: asset.uri,
        })),
      );

      const nextAttachments = uploaded.attachments.flatMap((attachment, index) => {
        const asset = selectedAssets[index];
        if (!asset) {
          skippedImages += 1;
          return [];
        }
        const mimeType = asset.mimeType ?? "image/jpeg";
        return {
          id: `${Date.now()}-${index}-${asset.assetId ?? asset.uri}`,
          mimeType: attachment.mimeType ?? mimeType,
          name: attachment.name ?? asset.fileName ?? undefined,
          path: attachment.path,
          uri: asset.uri,
          url: attachment.url,
        };
      });

      if (nextAttachments.length === 0) {
        Alert.alert("图片附加失败", "无法读取所选图片。");
        return;
      }

      appendComposerAttachments(nextAttachments, composerThreadId);
      if (skippedImages > 0) {
        Alert.alert("部分图片已跳过", "请选择更少或更小的图片，以保证聊天稳定。");
      }
    } catch (caught) {
      Alert.alert("图片附加失败", errorMessage(caught));
    } finally {
      isAttachingImagesRef.current = false;
      setAttachingImages(false);
    }
  }

  async function removeQueuedPrompt(item: QueuedComposerPrompt) {
    if (!activeThreadId) {
      return;
    }
    try {
      await removeQueuedThreadInputMutation.mutateAsync({
        inputId: item.id,
        threadId: activeThreadId,
      });
      removeQueuedPromptFromState(item);
    } catch (caught) {
      syncPairedSessionState();
      setConnection("offline", errorMessage(caught));
    }
  }

  async function restoreQueuedPrompt(item: QueuedComposerPrompt) {
    if (!activeThreadId) {
      return;
    }
    try {
      await removeQueuedThreadInputMutation.mutateAsync({
        inputId: item.id,
        threadId: activeThreadId,
      });
      removeQueuedPromptFromState(item);
      const draft = getComposerDraft(activeThreadId);
      setComposerDraft(
        draft.trim() ? `${draft.trim()}\n${item.prompt}` : item.prompt,
        activeThreadId,
      );
      if (item.attachments.length > 0) {
        setComposerAttachments(
          [
            ...getComposerAttachments(activeThreadId),
            ...item.attachments.map(localAttachmentFromPromptAttachment),
          ],
          activeThreadId,
        );
      }
      if (item.skills.length > 0) {
        setComposerSkills(
          mergeAgentSkills(
            getComposerSkills(activeThreadId),
            agentSkillsFromPromptSkills(item.skills, skillsQuery.data?.skills ?? []),
          ),
          activeThreadId,
        );
      }
    } catch (caught) {
      syncPairedSessionState();
      setConnection("offline", errorMessage(caught));
    }
  }

  async function steerQueuedPrompt(item: QueuedComposerPrompt) {
    if (!activeThreadId) {
      return;
    }
    try {
      await steerQueuedThreadInputMutation.mutateAsync({
        inputId: item.id,
        threadId: activeThreadId,
      });
      setConnection("connected");
      hapticMediumImpact();
    } catch (caught) {
      syncPairedSessionState();
      setConnection("offline", errorMessage(caught));
    }
  }

  function stopRun() {
    clearThreadStatusPoll();
    detachCurrentStream();
    if (activeThreadId) {
      interruptThreadRun(activeThreadId).catch(() => undefined);
    }
    setThreadRunningState(queryClient, activeThreadId, false);
    clearQueuedPrompts();
    if (activeThreadId) {
      setQueuedInputsState(queryClient, activeThreadId, []);
    }
    hapticWarning();
  }

  function confirmRewind(message: ChatMessage) {
    if (
      !canMutateActiveThread ||
      !activeThreadId ||
      !message.turnId ||
      isRunning ||
      rewindThreadMutation.isPending
    ) {
      return;
    }

    Alert.alert("回退会话？", "这将会话中该提示及其之后的所有内容移除。", [
      { style: "cancel", text: "取消" },
      {
        style: "destructive",
        text: "回退",
        onPress: () => void rewindFromMessage(message),
      },
    ]);
  }

  async function rewindFromMessage(message: ChatMessage) {
    if (
      !canMutateActiveThread ||
      !activeThreadId ||
      !message.turnId ||
      rewindThreadMutation.isPending
    ) {
      return;
    }

    clearThreadStatusPoll();
    detachCurrentStream();
    try {
      await rewindThreadMutation.mutateAsync({
        threadId: activeThreadId,
        turnId: message.turnId,
      });
      clearQueuedPrompts(activeThreadId);
      setConnection("connected");
      hapticSuccess();
      await refreshUsageStatus(activeThreadId);
    } catch (caught) {
      syncPairedSessionState();
      Alert.alert("Couldn’t rewind chat", errorMessage(caught));
    }
  }

  function saveThreadGoalObjective(objective: string) {
    if (!activeThreadId) {
      return;
    }
    updateThreadGoalMutation.mutate({ threadId: activeThreadId, objective });
    hapticSelection();
  }

  function toggleThreadGoalPause() {
    if (!activeThreadId || !activeThread?.goal) {
      return;
    }
    updateThreadGoalMutation.mutate({
      threadId: activeThreadId,
      status: activeThread.goal.status === "paused" ? "active" : "paused",
    });
    hapticMediumImpact();
  }

  function clearThreadGoal() {
    if (!activeThreadId) {
      return;
    }
    clearThreadGoalMutation.mutate({ threadId: activeThreadId });
    hapticWarning();
  }

  function currentRuntimePreferences(): RuntimePreferences {
    const thread = activeThread;
    const targetWorkspacePath = thread?.cwd ?? workspacePath;
    const stagedPreferences = runtimePreferencesCoordinator.current(targetWorkspacePath ?? "");
    if (stagedPreferences) {
      return runtimePreferencesWithAvailableServiceTier(stagedPreferences);
    }
    const cachedStatus =
      queryClient.getQueryData<Awaited<ReturnType<typeof serverStateQueryFns.status>>>(
        serverStateKeys.status(),
      ) ?? statusQuery.data;
    const cachedWorkspacePreferences = workspacePreferencesForPath(
      targetWorkspacePath,
      cachedStatus,
    );
    const optimisticWorkspacePreferences = targetWorkspacePath
      ? optimisticRuntimePreferencesByWorkspacePath[targetWorkspacePath]
      : optimisticRuntimePreferences;
    return runtimePreferencesWithAvailableServiceTier(
      runtimePreferencesForWorkspace(
        optimisticWorkspacePreferences ?? cachedWorkspacePreferences,
        cachedStatus?.preferences ?? { runtimeMode: "default" },
      ),
    );
  }

  function reasoningEffortForModel(
    modelId: string | undefined,
    preferredReasoningEffort: ReasoningEffort | undefined,
  ) {
    return resolveReasoningEffortForModel(
      models.find((candidate) => candidate.model === modelId),
      preferredReasoningEffort,
    );
  }

  function serviceTierForModel(
    modelId: string | undefined,
    preferredServiceTier: string | undefined,
  ) {
    const model = models.find((candidate) => candidate.model === modelId);
    if (!model?.serviceTiers.some((tier) => tier.id === preferredServiceTier)) {
      return undefined;
    }
    return preferredServiceTier;
  }

  function runtimePreferencesWithAvailableServiceTier(preferences: RuntimePreferences) {
    return normalizeRuntimePreferencesForModels(models, preferences);
  }

  function commitRuntimePreferences(preferences: RuntimePreferences) {
    const targetWorkspacePath = activeWorkspacePath ?? workspacePath;
    if (targetWorkspacePath) {
      setOptimisticRuntimePreferencesByWorkspacePath((current) => ({
        ...current,
        [targetWorkspacePath]: preferences,
      }));
    } else {
      setOptimisticRuntimePreferences(preferences);
    }
    const scopeKey = targetWorkspacePath ?? "";
    const stage = runtimePreferencesCoordinator.stage(scopeKey, preferences);
    updateRuntimePreferencesMutation.mutate({
      body: {
        model: preferences.model ?? null,
        serviceTier: preferences.serviceTier ?? null,
        reasoningEffort: preferences.reasoningEffort ?? null,
        runtimeMode: preferences.runtimeMode,
        ...(targetWorkspacePath ? { workspacePath: targetWorkspacePath } : {}),
      },
      stage,
    });
  }

  function changeSelectedModel(model: string, reasoningEffort?: ReasoningEffort) {
    const currentPreferences = currentRuntimePreferences();
    const serviceTier = serviceTierForModel(model, currentPreferences.serviceTier);
    commitRuntimePreferences({
      ...currentPreferences,
      model,
      serviceTier,
      reasoningEffort: reasoningEffortForModel(
        model,
        reasoningEffort ?? currentPreferences.reasoningEffort,
      ),
    });
  }

  function changeSelectedServiceTier(serviceTier: string | undefined) {
    const currentPreferences = currentRuntimePreferences();
    const selectedModel = currentPreferences.model;
    const catalogModel = modelForSelection(models, selectedModel);
    const model = serviceTier ? (selectedModel ?? catalogModel?.model) : selectedModel;
    const hasUnknownSelectedModel = Boolean(selectedModel && !catalogModel);
    const isCurrentCustomServiceTier = Boolean(
      serviceTier && serviceTier === currentPreferences.serviceTier,
    );
    commitRuntimePreferences({
      ...currentPreferences,
      ...(model ? { model } : {}),
      serviceTier:
        hasUnknownSelectedModel || isCurrentCustomServiceTier
          ? serviceTier
          : serviceTierForModel(model, serviceTier),
    });
  }

  function changeSelectedReasoningEffort(reasoningEffort: ReasoningEffort | undefined) {
    const currentPreferences = currentRuntimePreferences();
    commitRuntimePreferences({
      ...currentPreferences,
      reasoningEffort,
    });
  }

  function workspacePreferencesForPath(
    targetWorkspacePath: string | undefined,
    status: Awaited<ReturnType<typeof serverStateQueryFns.status>> | undefined,
  ) {
    if (!targetWorkspacePath) {
      return undefined;
    }
    const workspacePreferences =
      status?.runtimePreferencesByWorkspacePath[targetWorkspacePath] ??
      (status?.workspacePath === targetWorkspacePath ? status.preferences : undefined) ??
      readCachedWorkspaceRuntimePreferences(getDeepSeekRemoteServerUrl(), targetWorkspacePath);
    return workspacePreferences;
  }

  function openThreadDrawer() {
    void KeyboardController.dismiss().catch(() => undefined);
    requestAnimationFrame(() => {
      const history = drawerNavigation.getState?.()?.history;
      let isOpen = false;
      if (history) {
        for (let index = history.length - 1; index >= 0; index -= 1) {
          const entry = history[index];
          if (entry?.type === "drawer") {
            isOpen = entry.status === "open";
            break;
          }
        }
      }
      if (isOpen) {
        drawerNavigation.closeDrawer?.();
      } else {
        drawerNavigation.openDrawer?.();
      }
    });
    hapticMediumImpact();
  }

  function toggleThreadSidebar() {
    void KeyboardController.dismiss().catch(() => undefined);
    toggleSidebar();
    hapticMediumImpact();
  }

  function toggleWorkspacePreview() {
    void KeyboardController.dismiss().catch(() => undefined);
    const nextVisible = !isWidePreviewVisible;
    setWidePreviewVisible(nextVisible);
    setActivePagerPage(nextVisible ? 1 : 0);
    hapticMediumImpact();
  }

  const onWideLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    setWideLayoutWidth((current) => (current === nextWidth ? current : nextWidth));
  }, []);

  useEffect(() => {
    if (wideLayoutWidth <= 0) {
      return;
    }

    setPreviewPaneWidth((current) => clampPreviewPaneWidth(current, wideLayoutWidth));
  }, [wideLayoutWidth]);

  const clampedPreviewPaneWidth = clampPreviewPaneWidth(previewPaneWidth, wideLayoutWidth);
  const showsWidePreviewPane = hasPairedSession && usesWideLayout && isWidePreviewVisible;
  const wideChatPaneWidth =
    wideLayoutWidth > 0
      ? Math.max(
          MIN_CHAT_PANE_WIDTH,
          wideLayoutWidth -
            (showsWidePreviewPane ? clampedPreviewPaneWidth + PREVIEW_RESIZE_HANDLE_WIDTH : 0),
        )
      : 0;

  const beginPreviewResize = useCallback(() => {
    previewResizeStartWidthRef.current = clampedPreviewPaneWidth;
    hapticSelection();
  }, [clampedPreviewPaneWidth]);

  const resizePreview = useCallback(
    (translationX: number) => {
      setPreviewPaneWidth(
        clampPreviewPaneWidth(previewResizeStartWidthRef.current - translationX, wideLayoutWidth),
      );
    },
    [wideLayoutWidth],
  );

  const previewResizeGesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .onBegin(beginPreviewResize)
        .onUpdate((event) => resizePreview(event.translationX)),
    [beginPreviewResize, resizePreview],
  );

  const showMessageCopiedToast = useCallback(() => {
    copyToastIdRef.current += 1;
    setCopyToast({ id: copyToastIdRef.current });
  }, []);

  const isPairing = isPastePairing || isHandlingScan;
  const isWorkspacePreviewVisible = usesWideLayout
    ? showsWidePreviewPane
    : hasPairedSession && activePagerPage === 1;
  const chatTrailingActions: ChatShellAction[] = hasPairedSession
    ? [
        {
          icon: "refresh",
          label: "刷新会话",
          onPress: refresh,
        },
        {
          icon: usesWideLayout ? (isWidePreviewVisible ? "previewHide" : "preview") : "preview",
          label: usesWideLayout
            ? isWidePreviewVisible
              ? "隐藏工作区预览"
              : "显示工作区预览"
            : "工作区预览",
          onPress: usesWideLayout
            ? toggleWorkspacePreview
            : () =>
                openWorkspacePreview({
                  protocol: WORKSPACE_PREVIEW_OPEN_PROTOCOL,
                  tab: "git",
                  workspacePath: activeWorkspacePath,
                }),
        },
      ]
    : [];
  const chatPane = (
    <ChatShell
      banner={
        <Animated.View layout={chatBannerLayoutTransition} style={styles.bannerStack}>
          <ConnectionBanner
            connection={connection}
            error={error}
            hasPairedSession={hasPairedSession}
            serverUrl={serverUrl}
            workspacePath={workspacePath}
            onRefresh={refresh}
            onScanConnect={openScanner}
          />
        </Animated.View>
      }
      composerDisabled={connection === "offline"}
      composerInputEditable={connection !== "offline" || hasPairedSession}
      composerFocusRecoveryKey={connection}
      collaborationMode={collaborationMode}
      composerFocusRequestKey={composerFocusRequestKey}
      composerFooter={
        <ChatControls
          backend={backendMode}
          dshActiveModel={backendMode === "dsh" ? statusQuery.data?.activeModel : undefined}
          models={models}
          selectedReasoningEffort={selectedReasoningEffort}
          selectedServiceTier={selectedServiceTier}
          selectedModel={selectedModel}
          onSelectedReasoningEffortChange={changeSelectedReasoningEffort}
          onSelectedServiceTierChange={changeSelectedServiceTier}
          onSelectedModelChange={changeSelectedModel}
        />
      }
      contextWindowUsage={contextWindowUsage}
      showContextUsageRing={backendMode !== "dsh"}
      goal={activeThread?.goal ?? null}
      inputNativeID={CHAT_INPUT_NATIVE_ID}
      isAttachingImage={isAttachingImages}
      isLoadingEarlier={isLoadingEarlierMessages}
      isLoadingMessages={isLoadingMessages}
      isRunning={isRunning}
      onInputFocusChange={setComposerInputFocused}
      leadingAction={{
        icon: usesExpandedSidebar ? (isSidebarVisible ? "sidebarHide" : "sidebarShow") : "menu",
        label: usesExpandedSidebar
          ? isSidebarVisible
            ? t("drawer.hideConversations")
            : t("drawer.showConversations")
          : t("drawer.openConversations"),
        onPress: usesExpandedSidebar ? toggleThreadSidebar : openThreadDrawer,
      }}
      messages={messages}
      onAttachImage={attachImagesFromGallery}
      onCancel={stopRun}
      onCollaborationModeChange={changeCollaborationMode}
      onAddPlanContext={addPlanContext}
      onImplementPlan={implementPlan}
      onIgnoreInputRequest={(request) => void ignoreInputRequest(request)}
      onMessageCopied={showMessageCopiedToast}
      onMessageRewind={
        canMutateActiveThread && !isRunning && !rewindThreadMutation.isPending
          ? confirmRewind
          : undefined
      }
      onLinkPress={openWebPreviewForLink}
      onLoadEarlier={activeThreadId ? () => void loadEarlierMessages(activeThreadId) : undefined}
      onOpenMarkdownAttachment={openMarkdownAttachmentPreview}
      onRefreshUsageStatus={() => refreshUsageStatus()}
      onSubmitInputRequest={(request, answers) => void submitInputRequest(request, answers)}
      onRemoveQueuedPrompt={(item) => void removeQueuedPrompt(item)}
      onRestoreQueuedPrompt={(item) => void restoreQueuedPrompt(item)}
      onSend={() => sendPrompt()}
      onSteerQueuedPrompt={(item) => void steerQueuedPrompt(item)}
      onClearGoal={clearThreadGoal}
      onSaveGoal={saveThreadGoalObjective}
      onToggleGoalPause={toggleThreadGoalPause}
      pendingInputRequest={pendingInputRequest}
      queuedPrompts={queuedPrompts}
      skills={skills}
      skillsLoadState={skillsLoadState}
      subtitle={activeWorkspacePath ?? "deepseek-remote"}
      threadId={activeThreadId}
      title={activeThread?.title ?? "deepseek遥控器"}
      trailingActions={chatTrailingActions}
      workspacePath={activeWorkspacePath}
    />
  );
  const workspacePreviewPane = (
    <WorkspacePreviewSurface
      key={activeThreadId ?? "no-thread"}
      isFocused={isWorkspacePreviewVisible}
      isRunning={isRunning}
      isLoadingChanges={isLoadingChanges}
      serverUrl={serverUrl}
      workspaceChanges={workspaceChanges}
      workspaceChangesError={workspaceChangesError}
      workspacePath={activeWorkspacePath}
      markdownPreviewTarget={markdownPreviewTarget}
      webPreviewTarget={activeWebPreviewTarget}
      onClose={closeWorkspacePreview}
      showCloseButton
      onCheckoutBranch={checkoutBranch}
      onCommitPush={commitPush}
      onCreatePullRequest={createPullRequest}
      onRefreshChanges={loadWorkspaceChanges}
    />
  );

  return (
    <>
      {usesWideLayout ? (
        <View onLayout={onWideLayout} style={styles.wideLayout}>
          <View
            style={[
              styles.wideChatPane,
              wideLayoutWidth > 0 ? { width: wideChatPaneWidth } : styles.wideChatPaneInitial,
            ]}
          >
            {chatPane}
          </View>
          {showsWidePreviewPane ? (
            <>
              <GestureDetector gesture={previewResizeGesture}>
                <Animated.View
                  accessibilityLabel="调整工作区预览大小"
                  style={styles.previewResizeHandle}
                >
                  <View style={styles.previewResizeGrip} />
                </Animated.View>
              </GestureDetector>
              <View
                style={[
                  styles.widePreviewPane,
                  wideLayoutWidth > 0
                    ? { width: clampedPreviewPaneWidth }
                    : styles.widePreviewPaneInitial,
                ]}
              >
                {workspacePreviewPane}
              </View>
            </>
          ) : null}
        </View>
      ) : hasPairedSession ? (
        <PagerView
          ref={pagerRef}
          initialPage={activePagerPage}
          onPageSelected={(event) => setActivePagerPage(event.nativeEvent.position)}
          style={styles.pager}
        >
          <View key="chat" collapsable={false} style={styles.pagerPage}>
            {chatPane}
          </View>
          <View key="changes" collapsable={false} style={styles.pagerPage}>
            {workspacePreviewPane}
          </View>
        </PagerView>
      ) : (
        <View style={styles.pagerPage}>{chatPane}</View>
      )}
      {copyToast ? (
        <AppToast
          key={copyToast.id}
          durationMs={COPY_TOAST_VISIBLE_MS}
          title="已复制到剪贴板"
          message="消息 Markdown 已复制。"
          visible
          onDismiss={() =>
            setCopyToast((current) => (current?.id === copyToast.id ? undefined : current))
          }
        />
      ) : null}
      <Modal
        animationType="slide"
        onRequestClose={() => setPastePairOpen(false)}
        presentationStyle="pageSheet"
        visible={isPastePairOpen}
      >
        <SafeAreaView edges={["top", "left", "right"]} style={styles.manualScreen}>
          <View style={styles.manualPanel}>
            <View style={styles.manualHeader}>
              <ThemedText type="smallBold" style={styles.manualTitle}>
                {pasteApprovalCode ? "批准此手机" : "配对"}
              </ThemedText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="关闭配对状态"
                onPress={() => setPastePairOpen(false)}
                style={({ pressed }) => [styles.manualButtonSecondary, pressed && styles.pressed]}
              >
                <ThemedText type="smallBold">关闭</ThemedText>
              </Pressable>
            </View>
            <View style={styles.manualFields}>
              <ThemedText type="small" themeColor="textSecondary">
                {pasteApprovalCode
                  ? "请在电脑的服务面板上批准此手机。"
                  : "已识别二维码，正在连接中继服务器…"}
              </ThemedText>
              {pasteApprovalCode ? (
                <View style={styles.manualApproval}>
                  <ThemedText type="smallBold">批准码</ThemedText>
                  <ThemedText style={styles.manualApprovalCode}>{pasteApprovalCode}</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    请在电脑浏览器打开服务面板并点击「批准」：
                  </ThemedText>
                  {pasteApprovalServerUrl ? (
                    <ThemedText style={styles.manualApprovalCommand}>
                      {pasteApprovalServerUrl}
                    </ThemedText>
                  ) : null}
                </View>
              ) : null}
            </View>
            <View style={styles.manualStatus}>
              <ThemedText type="smallBold" style={styles.manualStatusText}>
                {pasteApprovalCode ? "等待批准" : isPairing ? "配对中" : "就绪"}
              </ThemedText>
            </View>
          </View>
        </SafeAreaView>
      </Modal>
      <Modal
        animationType="slide"
        onRequestClose={() => setScannerOpen(false)}
        presentationStyle="fullScreen"
        visible={isScannerOpen}
      >
        <View style={styles.scannerScreen}>
          {cameraPermission?.granted ? (
            <CameraView
              active={isScannerOpen}
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              facing="back"
              onBarcodeScanned={isHandlingScan ? undefined : handleBarcodeScanned}
              style={styles.camera}
            />
          ) : (
            <View style={styles.scannerPermissionPanel}>
              <View
                accessible
                accessibilityLabel="相机权限已关闭，请允许以扫描连接二维码。"
                style={styles.scannerPermissionCard}
              >
                <ThemedText type="smallBold" style={styles.scannerPermissionTitle}>
                  相机权限已关闭
                </ThemedText>
                <ThemedText
                  type="small"
                  themeColor="textSecondary"
                  style={styles.scannerPermissionCopy}
                >
                  允许相机权限以扫描连接二维码，或关闭此界面改用其他方式配对。
                </ThemedText>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    cameraPermission?.canAskAgain === false
                      ? "打开应用设置以开启相机权限"
                      : "重新尝试相机权限"
                  }
                  onPress={
                    cameraPermission?.canAskAgain === false
                      ? () => void Linking.openSettings()
                      : () => void retryCameraPermission()
                  }
                  style={({ pressed }) => [
                    styles.scannerPermissionAction,
                    pressed && styles.pressed,
                  ]}
                >
                  <ThemedText type="smallBold" style={styles.scannerPermissionActionText}>
                    {cameraPermission?.canAskAgain === false ? "打开设置" : "重试"}
                  </ThemedText>
                </Pressable>
              </View>
            </View>
          )}
          <SafeAreaView edges={["top", "left", "right"]} style={styles.scannerOverlay}>
            <View style={styles.scannerHeader}>
              <ThemedText type="smallBold" style={styles.scannerTitle}>
                {isHandlingScan ? "配对中" : "扫描连接二维码"}
              </ThemedText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="关闭二维码扫描"
                onPress={() => setScannerOpen(false)}
                style={({ pressed }) => [styles.scannerClose, pressed && styles.pressed]}
              >
                <ThemedText type="smallBold">关闭</ThemedText>
              </Pressable>
            </View>
            <View style={styles.scannerFooter}>
              <ThemedText type="smallBold" style={styles.scannerMessage}>
                {scannerMessage}
              </ThemedText>
            </View>
          </SafeAreaView>
        </View>
      </Modal>
      <BackendPickerSheet
        currentBackend={backendMode}
        onBackendSelect={(backend) => void chooseBackend(backend)}
        onClose={() => {
          setBackendPickerOpen(false);
          void refresh();
        }}
        visible={isBackendPickerOpen}
      />
    </>
  );
}

function dismissKeyboardForWorkspacePreview() {
  void KeyboardController.dismiss().catch(() => undefined);
}

function promptAttachmentsForRequest(attachments: LocalPromptAttachment[]): ApiPromptAttachment[] {
  return attachments.map(({ mimeType, name, path, url }) => ({
    mimeType,
    name,
    path,
    type: "image" as const,
    url,
  }));
}

function workspaceRelativeMarkdownPath(path: string, workspacePath: string | undefined) {
  const normalizedPath = decodeAttachmentPath(path)
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "");
  const normalizedWorkspacePath = workspacePath?.replace(/\\/g, "/").replace(/\/+$/, "");

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(normalizedPath)) {
    return undefined;
  }

  if (!normalizedPath.startsWith("/")) {
    return normalizedPath;
  }

  if (normalizedWorkspacePath && normalizedPath.startsWith(`${normalizedWorkspacePath}/`)) {
    return normalizedPath.slice(normalizedWorkspacePath.length + 1);
  }

  return undefined;
}

function decodeAttachmentPath(path: string) {
  if (!path.startsWith("file://")) {
    return path;
  }

  try {
    return decodeURIComponent(new URL(path).pathname);
  } catch {
    return path;
  }
}

function localAttachmentFromPromptAttachment(
  attachment: ApiPromptAttachment,
  index: number,
): LocalPromptAttachment {
  const uri = attachment.url ? resolveDeepSeekRemoteUrl(attachment.url) : (attachment.path ?? "");
  return {
    id: `queued-${Date.now()}-${index}`,
    mimeType: attachment.mimeType,
    name: attachment.name,
    path: attachment.path ?? uri,
    uri,
    url: attachment.url,
  };
}

function promptSkillsForRequest(skills: AgentSkill[]): ApiPromptSkill[] {
  return skills.map(({ name, path }) => ({ name, path }));
}

function promptSkillsForRequestFromPrompt(
  prompt: string,
  selectedSkills: AgentSkill[],
  availableSkills: AgentSkill[],
): ApiPromptSkill[] {
  const candidates = mergeAgentSkills(selectedSkills, availableSkills);
  const skillsInPrompt = agentSkillsFromPromptMarkdown(prompt, candidates, selectedSkills);
  return promptSkillsForRequest(mergeAgentSkills(skillsInPrompt, selectedSkills));
}

function agentSkillsFromPromptMarkdown(
  prompt: string,
  availableSkills: AgentSkill[],
  selectedSkills: AgentSkill[],
) {
  const orderedMatches: Array<{ index: number; skill: AgentSkill }> = [];
  const skillByPath = new Map(availableSkills.map((skill) => [skill.path, skill]));
  const linkRegex = /\[((?:\\.|[^\]\\])*)\]\(([^)]*)\)/g;
  let cursor = 0;
  let linkMatch: RegExpExecArray | null;
  while ((linkMatch = linkRegex.exec(prompt))) {
    orderedMatches.push(
      ...agentSkillTextMatches(prompt.slice(cursor, linkMatch.index), cursor, selectedSkills),
    );
    const label = linkMatch[1] ?? "";
    const url = linkMatch[2] ?? "";
    const skill = skillFromMarkdownMention(label, url, skillByPath);
    if (skill) {
      orderedMatches.push({ index: linkMatch.index, skill });
    }
    cursor = linkMatch.index + linkMatch[0].length;
  }
  orderedMatches.push(...agentSkillTextMatches(prompt.slice(cursor), cursor, selectedSkills));

  const seen = new Set<string>();
  return orderedMatches
    .sort((left, right) => left.index - right.index)
    .flatMap(({ skill }) => {
      const key = agentSkillKey(skill);
      if (seen.has(key)) {
        return [];
      }
      seen.add(key);
      return [skill];
    });
}

function agentSkillTextMatches(segment: string, offset: number, skills: AgentSkill[]) {
  const matches: Array<{ index: number; skill: AgentSkill }> = [];
  for (const skill of skills) {
    for (const candidate of promptSkillMentionTextCandidates(skill)) {
      if (!candidate.startsWith("$")) {
        continue;
      }
      const index = findStandaloneToken(segment, candidate);
      if (index !== -1) {
        matches.push({ index: offset + index, skill });
        break;
      }
    }
  }
  return matches;
}

function skillFromMarkdownMention(
  label: string,
  url: string,
  skillByPath: Map<string, AgentSkill>,
) {
  const skill = skillByPath.get(safeDecodeMarkdownUrl(url));
  if (!skill) {
    return undefined;
  }
  return promptSkillMentionTextCandidates(skill).includes(unescapeMarkdownText(label).trim())
    ? skill
    : undefined;
}

function safeDecodeMarkdownUrl(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function unescapeMarkdownText(value: string) {
  return value.replace(/\\([\\[\]])/g, "$1");
}

function findStandaloneToken(value: string, token: string) {
  const match = new RegExp(`(^|\\s)${escapeRegExp(token)}(?=$|\\s)`).exec(value);
  return match ? match.index + (match[1]?.length ?? 0) : -1;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function agentSkillsFromPromptSkills(skills: ApiPromptSkill[], availableSkills: AgentSkill[]) {
  return skills.map((skill) => {
    const availableSkill = availableSkills.find(
      (candidate) => candidate.path === skill.path || candidate.name === skill.name,
    );
    if (availableSkill) {
      return availableSkill;
    }
    return {
      description: undefined,
      displayName: promptSkillDisplayName(skill),
      id: skill.path,
      name: skill.name,
      path: skill.path,
      source: "workspace" as const,
      sourceLabel: "skill",
    };
  });
}

function subscribeToPairingLinks(onUrl: (url: string) => void) {
  const urlListener = Linking.addEventListener("url", (event) => {
    onUrl(event.url);
  });
  return () => urlListener.remove();
}

function mergeAgentSkills(currentSkills: AgentSkill[], nextSkills: AgentSkill[]) {
  const seen = new Set(currentSkills.map(agentSkillKey));
  const merged = [...currentSkills];
  for (const skill of nextSkills) {
    const key = agentSkillKey(skill);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    merged.push(skill);
  }
  return merged;
}

function agentSkillKey(skill: Pick<AgentSkill, "name" | "path">) {
  return `${skill.name}:${skill.path}`;
}

function titleFromPrompt(prompt: string) {
  const firstLine = prompt.split(/\r?\n/, 1)[0].trim();
  return firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine;
}

function skillQueryLoadState(query: {
  data?: { skills: AgentSkill[] };
  error: unknown;
  isError: boolean;
  isFetching: boolean;
  isLoading: boolean;
}) {
  if (query.data) {
    return "loaded" as const;
  }
  if (query.isError || query.error) {
    return "failed" as const;
  }
  return query.isLoading || query.isFetching ? ("loading" as const) : ("idle" as const);
}

function indexThreadsById(threads: ThreadSummary[]) {
  const threadsById: Record<string, ThreadSummary> = {};
  for (const thread of threads) {
    threadsById[thread.id] = thread;
  }
  return threadsById;
}

function commitMessageForWorkspaceChanges(changes: WorkspaceChangesResponse) {
  const changedFileCount =
    changes.files.length > 0 ? changes.files.length : changes.stats.filesChanged;

  if (changedFileCount === 1) {
    const filePath = changes.files[0]?.path;
    if (filePath) {
      return `chore: update ${basename(filePath)}`.slice(0, 240);
    }
  }

  if (changedFileCount > 1) {
    return `chore: update ${changedFileCount} workspace files`;
  }

  return "chore: update workspace changes";
}

function basename(path: string) {
  return path.split("/").filter(Boolean).at(-1) ?? path;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "无法连接到 deepseek遥控器 服务器。";
}

function scannerPairingFailureMessage(error: unknown) {
  return isPairingQrPayloadError(error)
    ? "这不是 deepseek遥控器 二维码。请扫描电脑上显示的二维码。"
    : "无法连接。请使用同一 Wi-Fi 或开启 Tailscale 后重新扫描。";
}

const invalidPairingQrAlertMessage =
  "这不是有效的配对二维码。请在电脑浏览器打开服务面板，扫描页面中显示的二维码。";

const pairingFailureAlertMessage =
  "请让手机和电脑使用同一 Wi-Fi。如果无法实现，请在两个设备上开启 Tailscale 后重新扫描。";

async function safeAsyncValue<T>(callback: () => Promise<T>) {
  try {
    return await callback();
  } catch {
    return undefined;
  }
}

function delay(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function approvalMessage(serverUrl?: string) {
  return `请在电脑浏览器打开服务面板 ${serverUrl ?? ""} 并点击「批准」完成配对。`;
}

function readScannedPayload(result: unknown) {
  if (!result || typeof result !== "object") {
    return undefined;
  }

  const record = result as Record<string, unknown>;
  const nativeEvent = record.nativeEvent;
  if (nativeEvent && typeof nativeEvent === "object") {
    return readScannedPayload(nativeEvent);
  }

  return typeof record.data === "string"
    ? record.data
    : typeof record.raw === "string"
      ? record.raw
      : undefined;
}

function isBarcodeScannerCancellation(error: unknown) {
  return error instanceof Error && error.message.toLowerCase().includes("cancel");
}

function clampPreviewPaneWidth(value: number, layoutWidth: number) {
  if (layoutWidth <= 0) {
    return value;
  }

  const availableWidth = Math.max(0, layoutWidth - PREVIEW_RESIZE_HANDLE_WIDTH);
  const minPreviewWidth = Math.min(MIN_PREVIEW_PANE_WIDTH, availableWidth * 0.45);
  const minChatWidth = Math.min(MIN_CHAT_PANE_WIDTH, availableWidth * 0.55);
  const maxPreviewWidth = Math.max(minPreviewWidth, availableWidth - minChatWidth);
  return Math.min(maxPreviewWidth, Math.max(minPreviewWidth, value));
}

const chatBannerLayoutTransition = LinearTransition.duration(180);

function createChatScreenStyles(theme: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
  pressed: {
    opacity: 0.7,
  },
  pager: {
    flex: 1,
  },
  pagerPage: {
    flex: 1,
  },
  wideLayout: {
    backgroundColor: theme.background,
    flex: 1,
    flexDirection: "row",
  },
  wideChatPane: {
    minWidth: 0,
  },
  wideChatPaneInitial: {
    flex: 1,
  },
  widePreviewPane: {
    minWidth: 0,
  },
  widePreviewPaneInitial: {
    flex: 1.08,
  },
  previewResizeGrip: {
    backgroundColor: theme.overlayStrong,
    borderRadius: 1,
    height: 44,
    marginLeft: -1,
    opacity: 0.72,
    width: 2,
  },
  previewResizeHandle: {
    alignItems: "flex-start",
    borderLeftColor: theme.overlayBorder,
    borderLeftWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
    width: PREVIEW_RESIZE_HANDLE_WIDTH,
  },
  bannerStack: {
    flexShrink: 0,
  },
  scannerScreen: {
    backgroundColor: theme.background,
    flex: 1,
  },
  camera: {
    ...StyleSheet.absoluteFillObject,
  },
  scannerOverlay: {
    flex: 1,
    justifyContent: "space-between",
  },
  scannerHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.three,
  },
  scannerTitle: {
    backgroundColor: theme.backgroundElement,
    borderColor: "rgba(255, 255, 255, 0.14)",
    borderRadius: 18,
    borderWidth: 1,
    overflow: "hidden",
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  scannerClose: {
    backgroundColor: theme.backgroundElement,
    borderColor: "rgba(255, 255, 255, 0.14)",
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  scannerFooter: {
    alignItems: "center",
    gap: Spacing.three,
    paddingBottom: Spacing.four,
    paddingHorizontal: Spacing.four,
  },
  scannerMessage: {
    backgroundColor: theme.backgroundElement,
    borderColor: "rgba(255, 255, 255, 0.14)",
    borderRadius: 18,
    borderWidth: 1,
    overflow: "hidden",
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    textAlign: "center",
  },
  scannerPermissionPanel: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    padding: Spacing.four,
  },
  scannerPermissionCard: {
    backgroundColor: theme.backgroundElement,
    borderColor: "rgba(255, 255, 255, 0.14)",
    borderRadius: 8,
    borderWidth: 1,
    gap: Spacing.three,
    maxWidth: 340,
    padding: Spacing.four,
    width: "100%",
  },
  scannerPermissionTitle: {
    fontSize: 17,
    lineHeight: 22,
    textAlign: "center",
  },
  scannerPermissionCopy: {
    textAlign: "center",
  },
  scannerPermissionAction: {
    alignItems: "center",
    backgroundColor: theme.backgroundSelected,
    borderColor: "rgba(132, 145, 165, 0.24)",
    borderRadius: 8,
    borderWidth: 1,
    minHeight: 40,
    justifyContent: "center",
    paddingHorizontal: Spacing.three,
  },
  scannerPermissionActionText: {
    color: theme.text,
  },
  manualScreen: {
    backgroundColor: theme.background,
    flex: 1,
  },
  manualPanel: {
    gap: Spacing.three,
    padding: Spacing.four,
  },
  manualHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  manualTitle: {
    fontSize: 20,
    lineHeight: 26,
  },
  manualFields: {
    gap: Spacing.two,
  },
  manualApproval: {
    backgroundColor: theme.backgroundElement,
    borderColor: "rgba(255, 255, 255, 0.12)",
    borderRadius: 8,
    borderWidth: 1,
    gap: Spacing.two,
    padding: Spacing.three,
  },
  manualApprovalCode: {
    color: theme.text,
    fontFamily: Fonts.monoMedium,
    fontSize: 24,
    lineHeight: 30,
  },
  manualApprovalCommand: {
    color: theme.text,
    fontFamily: Fonts.monoMedium,
    fontSize: 13,
    lineHeight: 18,
  },
  manualButtonSecondary: {
    backgroundColor: theme.backgroundSelected,
    borderColor: "rgba(132, 145, 165, 0.24)",
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
  },
  manualStatus: {
    alignItems: "center",
    backgroundColor: theme.backgroundElement,
    borderColor: "rgba(255, 255, 255, 0.12)",
    borderRadius: 8,
    borderWidth: 1,
    minHeight: 48,
    justifyContent: "center",
  },
  manualStatusText: {
    fontSize: 14,
    lineHeight: 18,
  },
  });
}

import { LegendList, type LegendListRenderItemProps } from "@legendapp/list/react-native";
import { useSelector } from "@legendapp/state/react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { ThreadSummary } from "deepseek-remote/api-schema";
import { router } from "expo-router";
import type { Drawer } from "expo-router/drawer";
import type { ComponentProps } from "react";
import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  Alert,
  InteractionManager,
  Keyboard,
  Modal,
  Pressable,
  TextInput,
  View,
  type ViewStyle,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { StyleSheet } from "react-native-unistyles";

import {
  AppBottomSheet,
  AppBottomSheetTextInput,
  SheetActionRow,
} from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { Fonts } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useI18n } from "@/i18n/use-i18n";
import {
  DeepSeekRemoteApiError,
  hasDeepSeekRemoteSession,
  sendDesktopCommand,
  type RelayBackend,
} from "@/lib/deepseek-remote-api";
import {
  hapticLightImpact,
  hapticSelection,
  hapticSuccess,
  hapticWarning,
} from "@/lib/haptics";
import {
  archiveThreadServerState,
  createThreadServerState,
  fetchThreadState,
  fetchThreadsState,
  fetchWorkspaceDirectoriesState,
  optimisticallyArchiveThreadState,
  renameThreadServerState,
  restoreOptimisticArchiveThreadState,
  serverStateKeys,
  serverStateQueryFns,
  setThreadDetailState,
  setThreadRunningState,
  setThreadsState,
} from "@/lib/server-state";
import { workspaceName } from "@/lib/workspace-name";
import {
  chatStore$,
  requestThreadStreamReconnect,
  setActiveThread,
  setConnection,
  setHasPairedSession,
  setNewConversationDraft,
  setThreadMessagesLoading,
} from "@/state/chat-store";
import { pinnedThreadStore$, togglePinnedThread, unpinThread } from "@/state/pinned-thread-store";
import {
  isRemoteControlEnabled,
  remoteControlSettings$,
  setRemoteControlEnabled,
} from "@/state/remote-control-store";
import { themeMode$, toggleThemeMode } from "@/state/theme-store";
import { buildDrawerRows, type DrawerRow } from "./thread-drawer-rows";

type WorkspaceBrowser = {
  directories: { name: string; path: string }[];
  parentPath: string | null;
  path: string;
  rootPath: string;
};

type WorkspaceBrowserRow =
  | { id: string; kind: "parent"; path: string }
  | { id: string; kind: "directory"; name: string; path: string };

type ThreadDrawerUiState = {
  canRenderThreadList: boolean;
  expandedProjects: Record<string, boolean>;
  isCreatingThread: boolean;
  isLoadingWorkspaces: boolean;
  isRefreshingProjects: boolean;
  isWorkspaceSheetVisible: boolean;
  searchQuery: string;
  workspaceBrowser?: WorkspaceBrowser;
};

type ThreadDrawerUiAction =
  | { type: "set-can-render-thread-list"; value: boolean }
  | { type: "set-creating-thread"; value: boolean }
  | { type: "set-loading-workspaces"; value: boolean }
  | { type: "set-refreshing-projects"; value: boolean }
  | { type: "set-search-query"; value: string }
  | { type: "set-workspace-browser"; value: WorkspaceBrowser }
  | { type: "set-workspace-sheet-visible"; value: boolean }
  | { type: "toggle-project"; projectKey: string };

type ThreadDrawerContentProps = Parameters<
  NonNullable<ComponentProps<typeof Drawer>["drawerContent"]>
>[0] & {
  backendMode?: RelayBackend;
  isPermanent?: boolean;
  onSidebarResize?: (translationX: number) => void;
  onSidebarResizeStart?: () => void;
  showResizeHandle?: boolean;
};

type ThreadDrawerNavigation = ThreadDrawerContentProps["navigation"];

const drawerListDrawDistance = 96;
const drawerRowEstimatedSize = 40;
const drawerListIdleTimeoutMs = 180;
const workspaceBrowserRowEstimatedSize = 42;
const initialThreadDrawerUiState: ThreadDrawerUiState = {
  canRenderThreadList: false,
  expandedProjects: {},
  isCreatingThread: false,
  isLoadingWorkspaces: false,
  isRefreshingProjects: false,
  isWorkspaceSheetVisible: false,
  searchQuery: "",
};

function threadDrawerUiReducer(
  state: ThreadDrawerUiState,
  action: ThreadDrawerUiAction,
): ThreadDrawerUiState {
  switch (action.type) {
    case "set-can-render-thread-list":
      return { ...state, canRenderThreadList: action.value };
    case "set-creating-thread":
      return { ...state, isCreatingThread: action.value };
    case "set-loading-workspaces":
      return { ...state, isLoadingWorkspaces: action.value };
    case "set-refreshing-projects":
      return { ...state, isRefreshingProjects: action.value };
    case "set-search-query":
      return { ...state, searchQuery: action.value };
    case "set-workspace-browser":
      return { ...state, workspaceBrowser: action.value };
    case "set-workspace-sheet-visible":
      return { ...state, isWorkspaceSheetVisible: action.value };
    case "toggle-project":
      return {
        ...state,
        expandedProjects: {
          ...state.expandedProjects,
          [action.projectKey]: !state.expandedProjects[action.projectKey],
        },
      };
  }
}

export function ThreadDrawerContent(props: ThreadDrawerContentProps) {
  const drawerStatus = getDrawerStatus(props.state);
  const isDrawerVisible = props.isPermanent || drawerStatus === "open";
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const { t } = useI18n();
  const styles = useThreadDrawerStyles();
  const queryClient = useQueryClient();
  const createThreadMutation = useMutation({
    mutationFn: (body: Parameters<typeof createThreadServerState>[1]) =>
      createThreadServerState(queryClient, body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: serverStateKeys.threads() });
    },
  });
  const archiveThreadMutation = useMutation({
    mutationFn: (threadId: string) => archiveThreadServerState(queryClient, threadId),
    onMutate: async (threadId) => {
      const previousActiveThreadId = chatStore$.activeThreadId.peek();
      const currentThreads =
        queryClient.getQueryData<Awaited<ReturnType<typeof serverStateQueryFns.threads>>>(
          serverStateKeys.threads(),
        )?.threads ?? [];
      const nextActiveThreadId = currentThreads.find((thread) => thread.id !== threadId)?.id;
      const snapshot = await optimisticallyArchiveThreadState(queryClient, threadId);
      if (previousActiveThreadId === threadId) {
        setActiveThread(nextActiveThreadId);
      }
      return { nextActiveThreadId, previousActiveThreadId, snapshot };
    },
    onError: (_caught, _threadId, context) => {
      restoreOptimisticArchiveThreadState(queryClient, context?.snapshot);
      if (
        context?.previousActiveThreadId &&
        chatStore$.activeThreadId.peek() === context.nextActiveThreadId
      ) {
        setActiveThread(context.previousActiveThreadId);
      }
    },
    onSuccess: async (_response, threadId) => {
      unpinThread(threadId);
      await queryClient.invalidateQueries({ queryKey: serverStateKeys.threads() });
    },
  });
  const renameThreadMutation = useMutation({
    mutationFn: ({ threadId, title }: { threadId: string; title: string }) =>
      renameThreadServerState(queryClient, threadId, { title }),
  });
  const activeThreadId = useSelector(() => chatStore$.activeThreadId.get());
  const remoteControlEnabled = useSelector(() => remoteControlSettings$.enabled.get());
  const pinnedThreadIds = useSelector(() => pinnedThreadStore$.threadIds.get());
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
  const workspacePath = statusQuery.data?.workspacePath;
  const canMutateAppServerThreads =
    statusQuery.data?.appServerAvailable === true && threadsQuery.data?.source === "app-server";
  const [uiState, dispatchUi] = useReducer(threadDrawerUiReducer, initialThreadDrawerUiState);
  const [renameDraft, setRenameDraft] = useState("");
  const [threadWithActions, setThreadWithActions] = useState<ThreadSummary | undefined>(undefined);
  const [threadToRename, setThreadToRename] = useState<ThreadSummary | undefined>(undefined);
  const {
    canRenderThreadList,
    expandedProjects,
    isCreatingThread,
    isLoadingWorkspaces,
    isRefreshingProjects,
    isWorkspaceSheetVisible,
    searchQuery,
    workspaceBrowser,
  } = uiState;
  const normalizedSearchQuery = normalizeSearchValue(searchQuery);
  const searchProgress = useSharedValue(0);
  const threads = useMemo(() => threadsQuery.data?.threads ?? [], [threadsQuery.data?.threads]);
  const threadsById = useMemo(() => indexThreadsById(threads), [threads]);
  const visibleThreads = useMemo(
    () =>
      normalizedSearchQuery
        ? threads.filter((thread) => threadMatchesSearch(thread, normalizedSearchQuery))
        : threads,
    [normalizedSearchQuery, threads],
  );
  const activeThread = activeThreadId ? threadsById[activeThreadId] : undefined;
  const currentBrowserPath = workspaceBrowser?.path ?? activeThread?.cwd ?? workspacePath;
  const rows = useMemo(
    () =>
      buildDrawerRows(
        visibleThreads,
        expandedProjects,
        activeThreadId,
        pinnedThreadIds,
        Boolean(normalizedSearchQuery),
      ),
    [activeThreadId, expandedProjects, normalizedSearchQuery, pinnedThreadIds, visibleThreads],
  );
  const workspaceRows = useMemo(() => workspaceBrowserRows(workspaceBrowser), [workspaceBrowser]);
  const threadWithActionsIsPinned = Boolean(
    threadWithActions && pinnedThreadIds.includes(threadWithActions.id),
  );
  const canSaveRenamedThread = Boolean(
    canMutateAppServerThreads &&
    threadToRename &&
    renameDraft.trim() &&
    renameDraft.trim() !== threadToRename.title &&
    !renameThreadMutation.isPending,
  );
  const openThreadActions = useCallback((thread: ThreadSummary) => {
    hapticSelection();
    setThreadWithActions(thread);
  }, []);
  const openRenameThread = useCallback(() => {
    if (!threadWithActions) {
      return;
    }
    setThreadToRename(threadWithActions);
    setRenameDraft(threadWithActions.title);
  }, [threadWithActions]);
  const closeThreadActions = useCallback(() => {
    setThreadWithActions(undefined);
    setThreadToRename(undefined);
    setRenameDraft("");
  }, []);
  const handleTogglePinnedThread = useCallback(
    (thread: ThreadSummary) => {
      togglePinnedThread(thread.id);
      hapticSelection();
      if (threadWithActions?.id === thread.id) {
        closeThreadActions();
      }
    },
    [closeThreadActions, threadWithActions?.id],
  );
  const returnToThreadActions = useCallback(() => {
    setThreadToRename(undefined);
    setRenameDraft("");
  }, []);
  const saveRenamedThread = useCallback(async () => {
    const title = renameDraft.trim();
    if (!canMutateAppServerThreads || !threadToRename || !title || renameThreadMutation.isPending) {
      return;
    }

    try {
      await renameThreadMutation.mutateAsync({ threadId: threadToRename.id, title });
      setConnection("connected");
      hapticSuccess();
      setThreadWithActions(undefined);
      setThreadToRename(undefined);
      setRenameDraft("");
    } catch (caught) {
      setHasPairedSession(hasDeepSeekRemoteSession());
      Alert.alert(
        "无法重命名会话",
        caught instanceof Error ? caught.message : "无法重命名此会话。",
      );
    }
  }, [canMutateAppServerThreads, renameDraft, renameThreadMutation, threadToRename]);
  const searchClearAnimatedStyle = useAnimatedStyle<ViewStyle>(() => ({
    opacity: searchProgress.value,
    transform: [
      { translateX: (1 - searchProgress.value) * 6 },
      { scale: 0.86 + searchProgress.value * 0.14 },
    ],
  }));
  const emptySearchAnimatedStyle = useAnimatedStyle(() => ({
    opacity: searchProgress.value,
    transform: [{ translateY: (1 - searchProgress.value) * -4 }],
  }));
  const sidebarResizeGesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .onBegin(() => {
          props.onSidebarResizeStart?.();
          hapticSelection();
        })
        .onUpdate((event) => {
          props.onSidebarResize?.(event.translationX);
        }),
    [props],
  );

  useEffect(() => {
    const idleTask = requestIdleTask(
      () =>
        dispatchUi({
          type: "set-can-render-thread-list",
          value: isDrawerVisible,
        }),
      drawerListIdleTimeoutMs,
    );
    return () => cancelIdleTask(idleTask);
  }, [isDrawerVisible]);

  useEffect(() => {
    if (isDrawerVisible) {
      Keyboard.dismiss();
    }
  }, [isDrawerVisible]);

  useEffect(() => {
    searchProgress.value = withTiming(normalizedSearchQuery ? 1 : 0, {
      duration: 160,
      easing: Easing.out(Easing.cubic),
    });
  }, [normalizedSearchQuery, searchProgress]);

  const {
    confirmArchiveThread,
    createNewThread,
    loadWorkspaceDirectories,
    openNewThreadWorkspacePicker,
    openSettings,
    refreshProjects,
    selectThread,
    toggleProject,
  } = useThreadDrawerActions({
    activeThread,
    archiveThreadIsPending: archiveThreadMutation.isPending,
    archiveThreadMutateAsync: archiveThreadMutation.mutateAsync,
    backendMode: props.backendMode ?? "codex",
    createThreadMutateAsync: createThreadMutation.mutateAsync,
    dispatchUi,
    isCreatingThread,
    isLoadingWorkspaces,
    isRefreshingProjects,
    navigation: props.navigation,
    queryClient,
    threadsById,
    workspacePath,
  });

  const switchThreadMode = useCallback(
    (phoneWorkEnabled: boolean) => {
      if (phoneWorkEnabled === remoteControlEnabled) {
        return;
      }
      hapticSelection();
      setRemoteControlEnabled(phoneWorkEnabled);
      setNewConversationDraft(false);
      setActiveThread(undefined);
      void fetchThreadsState(queryClient)
        .then((response) => {
          setThreadsState(queryClient, response.threads, response.source);
          setConnection("connected");
        })
        .catch(() => undefined);
    },
    [queryClient, remoteControlEnabled],
  );

  const renderDrawerRow = useCallback(
    ({ item }: LegendListRenderItemProps<DrawerRow>) => (
      <DrawerRowItem
        archiveThreadPending={archiveThreadMutation.isPending}
        canRenameThread={canMutateAppServerThreads}
        isCreatingThread={isCreatingThread}
        item={item}
        onArchiveThread={confirmArchiveThread}
        onCreateThread={createNewThread}
        onOpenThreadActions={openThreadActions}
        onSelectThread={selectThread}
        onTogglePinnedThread={handleTogglePinnedThread}
        onToggleProject={toggleProject}
        pinned={item.kind === "thread" && pinnedThreadIds.includes(item.thread.id)}
        selected={item.kind === "thread" && item.thread.id === activeThreadId}
        workspacePath={workspacePath}
      />
    ),
    [
      activeThreadId,
      archiveThreadMutation.isPending,
      canMutateAppServerThreads,
      confirmArchiveThread,
      createNewThread,
      handleTogglePinnedThread,
      isCreatingThread,
      openThreadActions,
      pinnedThreadIds,
      selectThread,
      toggleProject,
      workspacePath,
    ],
  );

  const listHeader = (
    <DrawerListHeader
      backendMode={props.backendMode ?? "codex"}
      isRefreshingProjects={isRefreshingProjects}
      onCloseMenu={() => {
        hapticSelection();
        props.navigation.closeDrawer();
      }}
      onSwitchMode={switchThreadMode}
      remoteControlEnabled={remoteControlEnabled}
      showCloseButton={!props.isPermanent}
      onNewChat={() => void openNewThreadWorkspacePicker()}
      onRefreshProjects={() => void refreshProjects()}
      onSearchChange={(value) => dispatchUi({ type: "set-search-query", value })}
      onSearchClear={() => dispatchUi({ type: "set-search-query", value: "" })}
      searchClearAnimatedStyle={searchClearAnimatedStyle}
      searchQuery={searchQuery}
    />
  );

  const emptyList = normalizedSearchQuery ? (
    <Animated.View style={[styles.emptySearchState, emptySearchAnimatedStyle]}>
      <Text style={styles.emptySearchText}>No matching conversations</Text>
    </Animated.View>
  ) : (
    <View style={styles.emptySearchState}>
      <Text style={styles.emptySearchText}>No chats in this workspace</Text>
    </View>
  );

  return (
    <View style={styles.drawerRoot}>
      {canRenderThreadList ? (
        <LegendList
          contentContainerStyle={[styles.listContent, { paddingBottom: 8, paddingTop: insets.top }]}
          data={rows}
          drawDistance={drawerListDrawDistance}
          estimatedItemSize={drawerRowEstimatedSize}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(item) => item.id}
          ListEmptyComponent={emptyList}
          ListHeaderComponent={listHeader}
          maintainVisibleContentPosition={false}
          recycleItems={false}
          renderItem={renderDrawerRow}
          scrollEventThrottle={16}
          style={styles.list}
        />
      ) : (
        <View
          style={[styles.listContent, styles.list, { paddingBottom: 8, paddingTop: insets.top }]}
        >
          {listHeader}
        </View>
      )}
      <DrawerFooter bottomInset={insets.bottom} onOpenSettings={openSettings} />
      <WorkspaceBrowserModal
        currentBrowserPath={currentBrowserPath}
        isCreatingThread={isCreatingThread}
        isLoadingWorkspaces={isLoadingWorkspaces}
        onClose={() => dispatchUi({ type: "set-workspace-sheet-visible", value: false })}
        onCreateThread={createNewThread}
        onLoadWorkspaceDirectories={loadWorkspaceDirectories}
        visible={isWorkspaceSheetVisible}
        workspaceBrowser={workspaceBrowser}
        workspaceRows={workspaceRows}
      />
      <AppBottomSheet
        onBack={threadToRename ? returnToThreadActions : undefined}
        onClose={closeThreadActions}
        scrollable={false}
        subtitle={
          threadToRename ? t("drawer.renameThreadSubtitle") : threadWithActions?.title
        }
        title={threadToRename ? t("drawer.renameThread") : t("drawer.threadActions")}
        visible={Boolean(threadWithActions)}
      >
        {threadToRename ? (
          <View style={styles.renameSheet}>
            <AppBottomSheetTextInput
              autoCapitalize="sentences"
              autoCorrect
              cursorColor={theme.text}
              editable={!renameThreadMutation.isPending}
              onChangeText={setRenameDraft}
              onSubmitEditing={() => void saveRenamedThread()}
              placeholder={t("drawer.renameThreadPlaceholder")}
              placeholderTextColor={theme.textSecondary}
              returnKeyType="done"
              selectionColor="rgba(124, 199, 255, 0.28)"
              style={[
                styles.renameSheetInput,
                { borderColor: "rgba(255, 255, 255, 0.14)", color: theme.text },
              ]}
              value={renameDraft}
            />
            <View style={styles.renameSheetActions}>
              <Button
                accessibilityLabel={t("drawer.cancelRename")}
                disabled={renameThreadMutation.isPending}
                onPress={returnToThreadActions}
                size="default"
                variant="ghost"
              >
                <Text style={{ color: theme.textSecondary }}>{t("common.cancel")}</Text>
              </Button>
              <Button
                accessibilityLabel={t("drawer.saveName")}
                disabled={!canSaveRenamedThread}
                onPress={() => void saveRenamedThread()}
                size="default"
              >
                <Text>{t("common.save")}</Text>
              </Button>
            </View>
          </View>
        ) : threadWithActions ? (
          <>
            <SheetActionRow
              accessibilityLabel={
                threadWithActionsIsPinned ? t("drawer.unpinThread") : t("drawer.pinThread")
              }
              icon="pin"
              onPress={() => handleTogglePinnedThread(threadWithActions)}
              title={threadWithActionsIsPinned ? t("drawer.unpinThread") : t("drawer.pinThread")}
            />
            {canMutateAppServerThreads ? (
              <SheetActionRow
                accessibilityLabel={t("drawer.renameThread")}
                icon="newChat"
                onPress={openRenameThread}
                title={t("drawer.renameThread")}
              />
            ) : null}
          </>
        ) : null}
      </AppBottomSheet>
      {props.showResizeHandle ? (
        <GestureDetector gesture={sidebarResizeGesture}>
          <Animated.View accessibilityLabel="调整会话侧栏大小" style={styles.sidebarResizeHandle}>
            <View style={styles.sidebarResizeGrip} />
          </Animated.View>
        </GestureDetector>
      ) : null}
    </View>
  );
}

function useThreadDrawerActions({
  activeThread,
  archiveThreadIsPending,
  archiveThreadMutateAsync,
  backendMode,
  createThreadMutateAsync,
  dispatchUi,
  isCreatingThread,
  isLoadingWorkspaces,
  isRefreshingProjects,
  navigation,
  queryClient,
  threadsById,
  workspacePath,
}: {
  activeThread: ThreadSummary | undefined;
  archiveThreadIsPending: boolean;
  backendMode: RelayBackend;
  archiveThreadMutateAsync: (
    threadId: string,
  ) => Promise<Awaited<ReturnType<typeof archiveThreadServerState>>>;
  createThreadMutateAsync: (
    body: Parameters<typeof createThreadServerState>[1],
  ) => Promise<Awaited<ReturnType<typeof createThreadServerState>>>;
  dispatchUi: (action: ThreadDrawerUiAction) => void;
  isCreatingThread: boolean;
  isLoadingWorkspaces: boolean;
  isRefreshingProjects: boolean;
  navigation: ThreadDrawerNavigation;
  queryClient: QueryClient;
  threadsById: Record<string, ThreadSummary>;
  workspacePath: string | undefined;
}) {
  const { t } = useI18n();
  const pendingDrawerActionTaskRef = useRef<{ cancel: () => void } | undefined>(undefined);

  useEffect(
    () => () => {
      pendingDrawerActionTaskRef.current?.cancel();
    },
    [],
  );

  const syncPairedSessionState = useCallback(() => {
    setHasPairedSession(hasDeepSeekRemoteSession());
  }, []);

  const startDesktopNewThread = useCallback(async () => {
    navigation.closeDrawer();
    setConnection("checking");
    try {
      const result = await sendDesktopCommand({ action: "new_thread" });
      if (!result.ok) {
        setConnection("offline", result.message ?? "无法在电脑上新建会话。");
        return;
      }
      setNewConversationDraft(true);
      // The desktop opens a fresh chat; show a blank new conversation here
      // instead of keeping the previous thread's history on screen.
      setActiveThread(undefined);
      const response = await fetchThreadsState(queryClient);
      setThreadsState(queryClient, response.threads, response.source);
      setConnection("connected");
      hapticSuccess();
    } catch (caught) {
      syncPairedSessionState();
      setConnection("offline", caught instanceof Error ? caught.message : "无法在电脑上新建会话。");
    }
  }, [navigation, queryClient, syncPairedSessionState]);

  const activateSelectedThread = useCallback(
    async (threadId: string) => {
      const selectedThread = threadsById[threadId];
      setNewConversationDraft(false);
      setActiveThread(threadId);
      setThreadMessagesLoading(threadId, true);
      try {
        const response = await fetchThreadState(queryClient, threadId);
        setThreadDetailState(
          queryClient,
          response.thread,
          response.messages,
          response.pendingInputRequests,
        );
        setActiveThread(response.thread.id);
        if (response.thread.state === "running") {
          requestThreadStreamReconnect(threadId);
        }
        setConnection("connected");
      } catch (caught) {
        syncPairedSessionState();
        setThreadRunningState(queryClient, selectedThread?.id ?? threadId, false);
        setConnection(
          "offline",
          caught instanceof Error ? caught.message : "无法加载此 Codex 会话。",
        );
      } finally {
        setThreadMessagesLoading(threadId, false);
      }
    },
    [queryClient, syncPairedSessionState, threadsById],
  );

  const syncDesktopActiveThread = useCallback((threadId: string) => {
    if (backendMode === "dsh") {
      // dsh 会话通过隧道交互，不做桌面聚焦。
      return;
    }
    void sendDesktopCommand({ action: "open_thread", threadId }).catch((caught) => {
      // 桌面 Codex 调试端口（CDP）不可用时聚焦只是锦上添花：
      // 连接电脑模式下会话本来就是电脑的会话，直接静默，不要弹误导性的
      // "找不到会话"提示。只有 CDP 正常但会话真的不在桌面列表里才提示。
      if (caught instanceof DeepSeekRemoteApiError && caught.code === "cdp_unavailable") {
        return;
      }
      Alert.alert(
        "无法在电脑上打开会话",
        caught instanceof Error ? caught.message : "电脑上没有找到该会话。",
      );
    });
  }, [backendMode]);

  const selectThread = useCallback(
    (threadId: string) => {
      hapticSelection();
      navigation.closeDrawer();
      pendingDrawerActionTaskRef.current?.cancel();
      if (chatStore$.activeThreadId.peek() === threadId) {
        return;
      }
      // 手机工作模式下会话与电脑完全解绑，不要尝试在电脑上打开该会话。
      // dsh 模式不区分手机工作/连接电脑，始终聚焦 dsh 网页窗口。
      if (backendMode === "dsh" || !isRemoteControlEnabled()) {
        syncDesktopActiveThread(threadId);
      }
      pendingDrawerActionTaskRef.current = InteractionManager.runAfterInteractions(() => {
        void activateSelectedThread(threadId);
      });
    },
    [activateSelectedThread, backendMode, navigation, syncDesktopActiveThread],
  );

  const loadWorkspaceDirectories = useCallback(
    async (path?: string) => {
      if (isLoadingWorkspaces) {
        return;
      }

      dispatchUi({ type: "set-loading-workspaces", value: true });
      setConnection("checking");
      try {
        const response = await fetchWorkspaceDirectoriesState(queryClient, path);
        dispatchUi({ type: "set-workspace-browser", value: response });
        setConnection("connected");
      } catch (caught) {
        syncPairedSessionState();
        setConnection(
          "offline",
          caught instanceof Error ? caught.message : "无法加载工作区文件夹。",
        );
      } finally {
        dispatchUi({ type: "set-loading-workspaces", value: false });
      }
    },
    [dispatchUi, isLoadingWorkspaces, queryClient, syncPairedSessionState],
  );

  const createNewThread = useCallback(
    async (selectedWorkspacePath: string | undefined) => {
      if (isCreatingThread) {
        return;
      }
      if (!isRemoteControlEnabled() && backendMode !== "dsh") {
        hapticSelection();
        await startDesktopNewThread();
        return;
      }

      dispatchUi({ type: "set-creating-thread", value: true });
      try {
        const response = await createThreadMutateAsync({
          title: "新建会话",
          workspacePath: selectedWorkspacePath,
        });
        setThreadDetailState(queryClient, response.thread, response.messages);
        setNewConversationDraft(false);
        setActiveThread(response.thread.id);
        setConnection("connected");
        hapticSuccess();
        dispatchUi({ type: "set-workspace-sheet-visible", value: false });
        navigation.closeDrawer();
      } catch (caught) {
        syncPairedSessionState();
        setConnection(
          "offline",
          caught instanceof Error ? caught.message : "无法创建新的 deepseek遥控器 会话。",
        );
      } finally {
        dispatchUi({ type: "set-creating-thread", value: false });
      }
    },
    [
      createThreadMutateAsync,
      dispatchUi,
      isCreatingThread,
      navigation,
      queryClient,
      backendMode,
      startDesktopNewThread,
      syncPairedSessionState,
    ],
  );

  const openNewThreadWorkspacePicker = useCallback(async () => {
    hapticSelection();
    if (backendMode === "dsh") {
      // dsh 新建会话：先让用户选择工作目录，再创建（Codex 手机工作模式固定目录）。
      await loadWorkspaceDirectories();
      dispatchUi({ type: "set-workspace-sheet-visible", value: true });
      return;
    }
    if (!isRemoteControlEnabled()) {
      await startDesktopNewThread();
      return;
    }
    // 手机工作模式：会话固定创建在手机专用目录（~/Codex-Mobile），无需选择工作区。
    await createNewThread(undefined);
  }, [
    backendMode,
    createNewThread,
    dispatchUi,
    isRemoteControlEnabled,
    loadWorkspaceDirectories,
    startDesktopNewThread,
  ]);

  const toggleProject = useCallback(
    (projectKey: string) => {
      hapticSelection();
      dispatchUi({ type: "toggle-project", projectKey });
    },
    [dispatchUi],
  );

  const refreshProjects = useCallback(async () => {
    if (isRefreshingProjects) {
      return;
    }

    dispatchUi({ type: "set-refreshing-projects", value: true });
    setConnection("checking");
    hapticLightImpact();
    try {
      const response = await fetchThreadsState(queryClient);
      setThreadsState(queryClient, response.threads, response.source);
      const currentActiveThreadId = chatStore$.activeThreadId.peek();
      if (
        currentActiveThreadId &&
        !response.threads.some((thread) => thread.id === currentActiveThreadId)
      ) {
        setActiveThread(response.threads[0]?.id);
      }
      setConnection("connected");
    } catch (caught) {
      syncPairedSessionState();
      setConnection("offline", caught instanceof Error ? caught.message : "无法刷新项目。");
    } finally {
      dispatchUi({ type: "set-refreshing-projects", value: false });
    }
  }, [dispatchUi, isRefreshingProjects, queryClient, syncPairedSessionState]);

  const archiveThread = useCallback(
    async (threadId: string) => {
      if (archiveThreadIsPending) {
        return;
      }

      try {
        const response = await archiveThreadMutateAsync(threadId);
        if (chatStore$.activeThreadId.peek() === threadId) {
          setActiveThread(response.threads[0]?.id);
        }
        hapticSuccess();
      } catch (caught) {
        syncPairedSessionState();
        setConnection(
          "offline",
          caught instanceof Error ? caught.message : "无法归档此 Codex 会话。",
        );
      }
    },
    [archiveThreadIsPending, archiveThreadMutateAsync, syncPairedSessionState],
  );

  const confirmArchiveThread = useCallback(
    (thread: ThreadSummary) => {
      hapticSelection();
      Alert.alert(
        t("drawer.archiveThreadConfirmTitle"),
        t("drawer.archiveThreadConfirmBody", { title: thread.title }),
        [
          { style: "cancel", text: t("common.cancel") },
        {
          onPress: () => void archiveThread(thread.id),
          style: "destructive",
          text: t("drawer.archiveThread"),
        },
        ],
      );
    },
    [archiveThread, t],
  );

  const openSettings = useCallback(() => {
    hapticSelection();
    navigation.closeDrawer();
    pendingDrawerActionTaskRef.current?.cancel();
    pendingDrawerActionTaskRef.current = InteractionManager.runAfterInteractions(() => {
      requestAnimationFrame(() => router.push("/settings"));
    });
  }, [navigation]);

  return {
    confirmArchiveThread,
    createNewThread,
    loadWorkspaceDirectories,
    openNewThreadWorkspacePicker,
    openSettings,
    refreshProjects,
    selectThread,
    toggleProject,
  };
}

function DrawerFooter({
  bottomInset,
  onOpenSettings,
}: {
  bottomInset: number;
  onOpenSettings: () => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const styles = useThreadDrawerStyles();

  return (
    <View style={[styles.footerBlock, { paddingBottom: Math.max(bottomInset, 8) }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("common.settings")}
        onPress={onOpenSettings}
        style={styles.footer}
      >
        {({ pressed }) => (
          <>
            <View style={[styles.rowIconSlot, pressed && styles.drawerPressedContent]}>
              <Icon name="settings" size={16} tintColor={theme.text} />
            </View>
            <Text style={[styles.footerText, pressed && styles.drawerPressedContent]}>
              {t("common.settings")}
            </Text>
          </>
        )}
      </Pressable>
    </View>
  );
}

type DrawerRowItemProps = {
  archiveThreadPending: boolean;
  canRenameThread: boolean;
  isCreatingThread: boolean;
  item: DrawerRow;
  onArchiveThread: (thread: ThreadSummary) => void;
  onCreateThread: (workspacePath: string | undefined) => Promise<void>;
  onOpenThreadActions: (thread: ThreadSummary) => void;
  onSelectThread: (threadId: string) => void;
  onTogglePinnedThread: (thread: ThreadSummary) => void;
  onToggleProject: (projectKey: string) => void;
  pinned: boolean;
  selected: boolean;
  workspacePath: string | undefined;
};

const DrawerRowItem = memo(function DrawerRowItem({
  archiveThreadPending,
  canRenameThread,
  isCreatingThread,
  item,
  onArchiveThread,
  onCreateThread,
  onOpenThreadActions,
  onSelectThread,
  onTogglePinnedThread,
  onToggleProject,
  pinned,
  selected,
  workspacePath,
}: DrawerRowItemProps) {
  const theme = useTheme();
  const { t } = useI18n();
  const styles = useThreadDrawerStyles();

  if (item.kind === "pinned") {
    return (
      <View style={styles.projectHeader}>
        <View style={styles.rowIconSlot}>
          <Icon name="pin" size={15} tintColor={theme.textSecondary} />
        </View>
        <Text style={styles.projectTitle}>Pinned</Text>
      </View>
    );
  }

  if (item.kind === "project") {
    return (
      <View style={styles.projectHeader}>
        <View style={styles.rowIconSlot}>
          <Icon name="folder" size={15} tintColor={theme.textSecondary} />
        </View>
        <Text style={styles.projectTitle}>{item.title}</Text>
        <View style={styles.projectActions}>
          <Button
            accessibilityLabel={`Create new chat in ${item.title}`}
            disabled={isCreatingThread}
            onPress={() => {
              hapticSelection();
              void onCreateThread(item.workspacePath ?? workspacePath);
            }}
            size="icon"
            variant="ghost"
            className="size-7 rounded-md"
          >
            <Icon name="newThread" size={13} tintColor={theme.textSecondary} />
          </Button>
        </View>
      </View>
    );
  }

  if (item.kind === "more") {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Show ${item.hiddenCount} more conversations`}
        onPress={() => onToggleProject(item.projectKey)}
        style={styles.moreRow}
      >
        {({ pressed }) => (
          <>
            <View style={styles.rowIconSlot} />
            <Text style={[styles.moreText, pressed && styles.drawerPressedContent]}>
              {t("drawer.showMore")}
            </Text>
          </>
        )}
      </Pressable>
    );
  }

  const running = item.thread.state === "running";
  const relativeTime = formatRelativeTime(item.thread.lastActivityAt ?? item.thread.updatedAt);
  return (
    <View style={[styles.thread, selected && styles.threadSelected]}>
      <Pressable
        accessibilityActions={[
          { label: pinned ? t("drawer.unpinThread") : t("drawer.pinThread"), name: "toggle-pin" },
          ...(canRenameThread ? [{ label: t("drawer.renameThread"), name: "rename" }] : []),
        ]}
        accessibilityHint="长按查看会话操作"
        accessibilityRole="button"
        accessibilityLabel={`打开会话 ${item.thread.title}`}
        accessibilityState={{ selected }}
        delayLongPress={350}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "toggle-pin") {
            onTogglePinnedThread(item.thread);
          } else if (event.nativeEvent.actionName === "rename" && canRenameThread) {
            onOpenThreadActions(item.thread);
          }
        }}
        onLongPress={() => onOpenThreadActions(item.thread)}
        onPress={() => void onSelectThread(item.thread.id)}
        style={styles.threadOpenButton}
      >
        {({ pressed }) => (
          <>
            <View style={[styles.rowIconSlot, pressed && styles.drawerPressedContent]}>
              {running ? (
                <RunningThreadIndicator color={theme.textSecondary} />
              ) : (
                <View style={[styles.activeDot, selected && styles.activeDotSelected]} />
              )}
            </View>
            <View style={[styles.threadContent, pressed && styles.drawerPressedContent]}>
              <Text style={styles.threadTitle}>{item.thread.title}</Text>
              <Text
                ellipsizeMode={item.workspaceTitle ? "middle" : "tail"}
                numberOfLines={1}
                style={styles.threadTime}
              >
                {item.workspaceTitle ? `${item.workspaceTitle} · ${relativeTime}` : relativeTime}
              </Text>
            </View>
          </>
        )}
      </Pressable>
      <Button
        accessibilityLabel={`Archive thread ${item.thread.title}`}
        disabled={archiveThreadPending}
        onPress={() => onArchiveThread(item.thread)}
        size="icon"
        variant="ghost"
        className="size-8 rounded-md"
      >
        <Icon name="archive" size={14} tintColor={theme.textSecondary} />
      </Button>
    </View>
  );
}, areDrawerRowItemsEqual);

function areDrawerRowItemsEqual(previous: DrawerRowItemProps, next: DrawerRowItemProps) {
  if (
    previous.archiveThreadPending !== next.archiveThreadPending ||
    previous.canRenameThread !== next.canRenameThread ||
    previous.isCreatingThread !== next.isCreatingThread ||
    previous.item.kind !== next.item.kind ||
    previous.item.id !== next.item.id ||
    previous.onArchiveThread !== next.onArchiveThread ||
    previous.onCreateThread !== next.onCreateThread ||
    previous.onOpenThreadActions !== next.onOpenThreadActions ||
    previous.onSelectThread !== next.onSelectThread ||
    previous.onTogglePinnedThread !== next.onTogglePinnedThread ||
    previous.onToggleProject !== next.onToggleProject ||
    previous.pinned !== next.pinned ||
    previous.selected !== next.selected ||
    previous.workspacePath !== next.workspacePath
  ) {
    return false;
  }

  if (previous.item.kind === "thread" && next.item.kind === "thread") {
    return (
      previous.item.workspaceTitle === next.item.workspaceTitle &&
      (previous.item.thread === next.item.thread ||
        (previous.item.thread.title === next.item.thread.title &&
          previous.item.thread.state === next.item.thread.state &&
          previous.item.thread.lastActivityAt === next.item.thread.lastActivityAt &&
          previous.item.thread.updatedAt === next.item.thread.updatedAt))
    );
  }

  if (previous.item.kind === "project" && next.item.kind === "project") {
    return (
      previous.item.title === next.item.title &&
      previous.item.workspacePath === next.item.workspacePath
    );
  }

  if (previous.item.kind === "more" && next.item.kind === "more") {
    return previous.item.hiddenCount === next.item.hiddenCount;
  }

  return true;
}

function ThemeToggleButton() {
  const theme = useTheme();
  const { t } = useI18n();
  const mode = useSelector(() => themeMode$.mode.get());

  const onToggle = useCallback(() => {
    hapticSelection();
    toggleThemeMode();
  }, []);

  return (
    <Button
      accessibilityLabel={mode === "dark" ? t("settings.lightMode") : t("settings.darkMode")}
      onPress={onToggle}
      size="icon"
      variant="ghost"
      className="size-8 rounded-md active:bg-accent/70"
    >
      <Icon
        name={mode === "dark" ? "sun" : "moon"}
        size={17}
        tintColor={theme.textSecondary}
      />
    </Button>
  );
}

function DrawerListHeader({
  backendMode,
  isRefreshingProjects,
  onCloseMenu,
  onNewChat,
  onRefreshProjects,
  onSearchChange,
  onSearchClear,
  onSwitchMode,
  remoteControlEnabled,
  searchClearAnimatedStyle,
  searchQuery,
  showCloseButton,
}: {
  backendMode: RelayBackend;
  isRefreshingProjects: boolean;
  onCloseMenu: () => void;
  onNewChat: () => void;
  onRefreshProjects: () => void;
  onSearchChange: (value: string) => void;
  onSearchClear: () => void;
  onSwitchMode: (phoneWorkEnabled: boolean) => void;
  remoteControlEnabled: boolean;
  searchClearAnimatedStyle: ReturnType<typeof useAnimatedStyle<ViewStyle>>;
  searchQuery: string;
  showCloseButton: boolean;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const styles = useThreadDrawerStyles();

  return (
    <View style={styles.header}>
      <View style={styles.brandRow}>
        <Text style={styles.brandText}>deepseek遥控器</Text>
        <View style={styles.brandActions}>
          <ThemeToggleButton />
          {showCloseButton ? (
            <Button
              accessibilityLabel={t("drawer.closeMenu")}
              onPress={onCloseMenu}
              size="icon"
              variant="ghost"
              className="size-8 rounded-md active:bg-accent/70"
            >
              <Icon name="closeMenu" size={17} tintColor={theme.textSecondary} />
            </Button>
          ) : null}
        </View>
      </View>
      {backendMode !== "dsh" ? (
        <View style={styles.modeSwitchRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("drawer.connectedComputer")}
            onPress={() => onSwitchMode(false)}
            style={({ pressed }) => [
              styles.modeSwitchItem,
              !remoteControlEnabled && styles.modeSwitchItemActive,
              pressed && styles.drawerPressedContent,
            ]}
          >
            <Text
              style={[
                styles.modeSwitchText,
                !remoteControlEnabled && styles.modeSwitchTextActive,
              ]}
            >
              {t("drawer.connectedComputer")}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("drawer.phoneWork")}
            onPress={() => onSwitchMode(true)}
            style={({ pressed }) => [
              styles.modeSwitchItem,
              remoteControlEnabled && styles.modeSwitchItemActive,
              pressed && styles.drawerPressedContent,
            ]}
          >
            <Text
              style={[
                styles.modeSwitchText,
                remoteControlEnabled && styles.modeSwitchTextActive,
              ]}
            >
              {t("drawer.phoneWork")}
            </Text>
          </Pressable>
        </View>
      ) : null}
      <View style={styles.searchShell}>
        <Icon name="search" size={14} tintColor={theme.textSecondary} />
        <TextInput
          accessibilityLabel={t("drawer.openSearch")}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={onSearchChange}
          placeholder={t("drawer.openSearch")}
          placeholderTextColor={theme.textSecondary}
          returnKeyType="search"
          selectionColor={theme.text}
          style={[styles.searchInput, { color: theme.text }]}
          value={searchQuery}
        />
        <Animated.View
          pointerEvents={searchQuery ? "auto" : "none"}
          style={[styles.searchClearSlot, searchClearAnimatedStyle]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("drawer.openSearch")}
            disabled={!searchQuery}
            hitSlop={8}
            onPress={onSearchClear}
            style={({ pressed }) => [
              styles.searchClearButton,
              pressed && styles.drawerPressedContent,
            ]}
          >
            <Icon name="closeMenu" size={13} tintColor={theme.textSecondary} />
          </Pressable>
        </Animated.View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("drawer.newChat")}
        onPress={onNewChat}
        style={styles.newChatRow}
      >
        {({ pressed }) => (
          <>
            <View style={[styles.newChatIcon, pressed && styles.drawerPressedContent]}>
              <Icon name="newChat" size={14} tintColor={theme.text} />
            </View>
            <Text style={[styles.newChatText, pressed && styles.drawerPressedContent]}>
              {t("drawer.newChat")}
            </Text>
          </>
        )}
      </Pressable>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>{t("drawer.projects")}</Text>
        <View style={styles.sectionActions}>
          <Button
            accessibilityLabel={t("drawer.refreshList")}
            disabled={isRefreshingProjects}
            onPress={onRefreshProjects}
            size="icon"
            variant="ghost"
            className="size-7 rounded-md"
          >
            <Icon name="refresh" size={13} tintColor={theme.textSecondary} />
          </Button>
        </View>
      </View>
    </View>
  );
}

function WorkspaceBrowserModal({
  currentBrowserPath,
  isCreatingThread,
  isLoadingWorkspaces,
  onClose,
  onCreateThread,
  onLoadWorkspaceDirectories,
  visible,
  workspaceBrowser,
  workspaceRows,
}: {
  currentBrowserPath: string | undefined;
  isCreatingThread: boolean;
  isLoadingWorkspaces: boolean;
  onClose: () => void;
  onCreateThread: (workspacePath: string | undefined) => Promise<void>;
  onLoadWorkspaceDirectories: (path?: string) => Promise<void>;
  visible: boolean;
  workspaceBrowser: WorkspaceBrowser | undefined;
  workspaceRows: WorkspaceBrowserRow[];
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const styles = useThreadDrawerStyles();

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      presentationStyle="pageSheet"
      visible={visible}
    >
      <SafeAreaView edges={["top", "left", "right"]} style={styles.workspaceDrawer}>
        <View style={styles.workspaceDrawerPanel}>
          <View style={styles.workspaceDrawerHeader}>
            <View style={styles.workspaceDrawerTitleBlock}>
              <Text style={styles.workspaceDrawerTitle}>{t("drawer.newChat")}</Text>
              <Text style={styles.workspaceDrawerSubtitle} numberOfLines={1}>
                {currentBrowserPath ?? "deepseek-remote"}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("drawer.closeSheet")}
              onPress={onClose}
              style={({ pressed }) => [
                styles.workspaceCloseButton,
                pressed && styles.drawerPressedContent,
              ]}
            >
              <Text style={styles.workspaceCloseText}>{t("common.close")}</Text>
            </Pressable>
          </View>

          <View style={styles.workspaceExplorer}>
            <View style={styles.workspaceToolbar}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("drawer.parentFolder")}
                accessibilityState={{
                  disabled: !workspaceBrowser?.parentPath || isLoadingWorkspaces,
                }}
                disabled={!workspaceBrowser?.parentPath || isLoadingWorkspaces}
                onPress={() =>
                  void onLoadWorkspaceDirectories(workspaceBrowser?.parentPath ?? undefined)
                }
                style={({ pressed }) => [
                  styles.workspaceUpButton,
                  pressed && styles.drawerPressedContent,
                  (!workspaceBrowser?.parentPath || isLoadingWorkspaces) &&
                    styles.workspaceDisabled,
                ]}
              >
                <Icon name="up" size={16} tintColor={theme.text} />
              </Pressable>
              <View style={styles.workspaceLocation}>
                <Text style={styles.workspaceLocationTitle} numberOfLines={1}>
                  {workspaceName(currentBrowserPath) ?? "deepseek-remote"}
                </Text>
                <Text style={styles.workspaceLocationPath} numberOfLines={1}>
                  {currentBrowserPath ?? "deepseek-remote"}
                </Text>
              </View>
            </View>

            <LegendList
              ListEmptyComponent={
                isLoadingWorkspaces && !workspaceBrowser ? (
                  <Text style={styles.workspaceEmptyText}>{t("drawer.loadingFolders")}</Text>
                ) : (
                  <View style={styles.workspaceEmptyState}>
                    <Icon name="folder" size={18} tintColor={theme.textSecondary} />
                    <Text style={styles.workspaceEmptyText}>{t("drawer.noFolders")}</Text>
                  </View>
                )
              }
              contentContainerStyle={styles.workspaceList}
              data={workspaceRows}
              estimatedItemSize={workspaceBrowserRowEstimatedSize}
              getFixedItemSize={() => workspaceBrowserRowEstimatedSize}
              keyExtractor={(item) => item.id}
              recycleItems={false}
              renderItem={({ item }) => (
                <WorkspaceBrowserListRow
                  item={item}
                  onOpenDirectory={onLoadWorkspaceDirectories}
                  pressedColor={theme.backgroundSelected}
                  textSecondaryColor={theme.textSecondary}
                />
              )}
              style={styles.workspaceListViewport}
            />
          </View>

          <View style={styles.workspaceDrawerFooter}>
            <SheetActionRow
              accessibilityLabel={t("drawer.createHere")}
              disabled={isCreatingThread || isLoadingWorkspaces || !currentBrowserPath}
              icon="newChat"
              onPress={() => void onCreateThread(currentBrowserPath)}
              selected
              title={t("drawer.createHere")}
              subtitle={workspaceName(currentBrowserPath) ?? "deepseek-remote"}
            />
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const WorkspaceBrowserListRow = memo(function WorkspaceBrowserListRow({
  item,
  onOpenDirectory,
  pressedColor,
  textSecondaryColor,
}: {
  item: WorkspaceBrowserRow;
  onOpenDirectory: (path?: string) => Promise<void>;
  pressedColor: string;
  textSecondaryColor: string;
}) {
  const isParent = item.kind === "parent";
  const { t } = useI18n();
  const styles = useThreadDrawerStyles();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        isParent ? t("drawer.parentFolder") : `${t("drawer.openFolder")} ${item.name}`
      }
      onPress={() => void onOpenDirectory(item.path)}
      style={styles.workspaceFolderButton}
    >
      {({ pressed }) => (
        <View
          style={[
            styles.workspaceFolderRow,
            pressed && {
              backgroundColor: pressedColor,
            },
          ]}
        >
          <View style={styles.workspaceFolderDisclosure}>
            {isParent ? null : (
              <Icon name="chevronRight" size={14} tintColor={textSecondaryColor} />
            )}
          </View>
          <View style={styles.workspaceFolderIcon}>
            <Icon
              name={isParent ? "up" : "folder"}
              size={isParent ? 16 : 17}
              tintColor={textSecondaryColor}
            />
          </View>
          <View style={styles.workspaceFolderCopy}>
            <Text style={styles.workspaceFolderTitle} numberOfLines={1}>
              {isParent ? t("drawer.parentFolder") : item.name}
            </Text>
            {isParent ? (
              <Text style={styles.workspaceFolderSubtitle} numberOfLines={1}>
                ..
              </Text>
            ) : null}
          </View>
        </View>
      )}
    </Pressable>
  );
});

function RunningThreadIndicator({ color }: { color: string }) {
  const rotation = useSharedValue(0);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  useEffect(() => {
    rotation.value = withRepeat(
      withTiming(360, { duration: 950, easing: Easing.linear }),
      -1,
      false,
    );
  }, [rotation]);

  return (
    <Animated.View style={animatedStyle}>
      <Icon name="running" size={13} tintColor={color} />
    </Animated.View>
  );
}

function workspaceBrowserRows(browser: WorkspaceBrowser | undefined): WorkspaceBrowserRow[] {
  if (!browser) {
    return [];
  }

  const rows: WorkspaceBrowserRow[] = [];
  if (browser.parentPath) {
    rows.push({
      id: `parent:${browser.parentPath}`,
      kind: "parent",
      path: browser.parentPath,
    });
  }
  for (const directory of browser.directories) {
    rows.push({
      id: `directory:${directory.path}`,
      kind: "directory",
      name: directory.name,
      path: directory.path,
    });
  }
  return rows;
}

function indexThreadsById(threads: ThreadSummary[]) {
  const threadsById: Record<string, ThreadSummary> = {};
  for (const thread of threads) {
    threadsById[thread.id] = thread;
  }
  return threadsById;
}

function getDrawerStatus(state: ThreadDrawerContentProps["state"]) {
  const drawerHistoryEntry = state.history.find(
    (entry): entry is { status: "closed" | "open"; type: "drawer" } => entry.type === "drawer",
  );
  return drawerHistoryEntry?.status ?? "closed";
}

type IdleTask =
  | { kind: "idle"; id: number }
  | { kind: "timeout"; id: ReturnType<typeof setTimeout> };

function requestIdleTask(callback: () => void, timeout: number): IdleTask {
  const idleScheduler = (
    globalThis as typeof globalThis & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    }
  ).requestIdleCallback;

  if (idleScheduler) {
    return { id: idleScheduler(callback, { timeout }), kind: "idle" };
  }

  return { id: setTimeout(callback, timeout), kind: "timeout" };
}

function cancelIdleTask(task: IdleTask) {
  if (task.kind === "idle") {
    (
      globalThis as typeof globalThis & {
        cancelIdleCallback?: (id: number) => void;
      }
    ).cancelIdleCallback?.(task.id);
    return;
  }

  clearTimeout(task.id);
}

function threadMatchesSearch(thread: ThreadSummary, normalizedQuery: string) {
  return [
    thread.title,
    thread.cwd,
    thread.lastMessagePreview,
    thread.lastPrompt,
    thread.lastResult,
    thread.lastError,
    thread.model,
  ].some((value) => normalizeSearchValue(value).includes(normalizedQuery));
}

function normalizeSearchValue(value: string | undefined) {
  return (value ?? "").trim().toLocaleLowerCase();
}

function formatRelativeTime(value: string) {
  const then = new Date(value).getTime();
  const diffMs = Date.now() - then;
  if (!Number.isFinite(then) || diffMs < 0) {
    return "";
  }

  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diffMs < minute) {
    return "now";
  }
  if (diffMs < hour) {
    return `${Math.floor(diffMs / minute)}m`;
  }
  if (diffMs < day) {
    return `${Math.floor(diffMs / hour)}h`;
  }
  return `${Math.floor(diffMs / day)}d`;
}

function useThreadDrawerStyles() {
  const theme = useTheme();

  return StyleSheet.create({
  drawerRoot: {
    flex: 1,
    position: "relative",
  },
  listContent: {
    flexGrow: 1,
    paddingHorizontal: 12,
  },
  list: {
    flex: 1,
  },
  header: {
    gap: 8,
    paddingBottom: 8,
    paddingTop: 12,
  },
  brandRow: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 32,
  },
  brandText: {
    fontSize: 14,
    fontWeight: "600",
    lineHeight: 18,
  },
  brandActions: {
    alignItems: "center",
    flexDirection: "row",
    gap: 2,
    marginLeft: "auto",
  },
  modeSwitchRow: {
    backgroundColor: theme.overlaySoft,
    borderColor: theme.overlayBorder,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 2,
    marginHorizontal: 4,
    padding: 2,
  },
  modeSwitchItem: {
    alignItems: "center",
    borderRadius: 6,
    flex: 1,
    paddingVertical: 5,
  },
  modeSwitchItemActive: {
    backgroundColor: theme.backgroundSelected,
  },
  modeSwitchText: {
    color: theme.textSecondary,
    fontSize: 12,
    fontWeight: "500",
    lineHeight: 16,
  },
  modeSwitchTextActive: {
    color: theme.text,
    fontWeight: "600",
  },
  searchShell: {
    alignItems: "center",
    backgroundColor: theme.overlaySoft,
    borderColor: theme.overlayBorder,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    height: 32,
    marginHorizontal: 4,
    paddingHorizontal: 9,
  },
  searchInput: {
    flex: 1,
    fontSize: 12,
    height: "100%",
    lineHeight: 15,
    marginLeft: 8,
    minWidth: 0,
    padding: 0,
  },
  searchClearSlot: {
    alignItems: "flex-end",
    overflow: "hidden",
    width: 28,
  },
  searchClearButton: {
    alignItems: "center",
    height: 22,
    justifyContent: "center",
    width: 22,
  },
  newChatRow: {
    alignItems: "center",
    borderRadius: 7,
    flexDirection: "row",
    minHeight: 36,
    paddingHorizontal: 8,
  },
  newChatIcon: {
    alignItems: "center",
    height: 24,
    justifyContent: "center",
    marginRight: 10,
    width: 24,
  },
  newChatText: {
    fontSize: 12,
    fontWeight: "600",
    lineHeight: 16,
  },
  sectionActions: {
    flexDirection: "row",
    gap: 2,
    marginLeft: "auto",
    marginRight: 10,
  },
  sectionHeader: {
    alignItems: "center",
    flexDirection: "row",
    marginTop: 8,
    minHeight: 28,
    paddingLeft: 8,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: "500",
    letterSpacing: 0.2,
    lineHeight: 16,
    opacity: 0.68,
  },
  projectHeader: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 32,
    paddingRight: 2,
    paddingVertical: 4,
  },
  projectTitle: {
    flex: 1,
    flexShrink: 1,
    fontSize: 12,
    fontWeight: "500",
    lineHeight: 16,
    minWidth: 0,
  },
  projectActions: {
    alignItems: "center",
    flexDirection: "row",
    marginLeft: "auto",
  },
  rowIconSlot: {
    alignItems: "center",
    height: 24,
    justifyContent: "center",
    marginRight: 10,
    width: 24,
  },
  thread: {
    alignItems: "center",
    borderRadius: 6,
    flexDirection: "row",
    minHeight: 44,
    paddingLeft: 0,
    paddingRight: 4,
    paddingVertical: 5,
  },
  threadOpenButton: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    minHeight: 34,
    minWidth: 0,
  },
  threadContent: {
    flex: 1,
    minWidth: 0,
  },
  threadTitle: {
    fontSize: 12,
    fontWeight: "500",
    lineHeight: 16,
  },
  threadTime: {
    fontSize: 11,
    lineHeight: 14,
    opacity: 0.62,
  },
  renameSheet: {
    gap: 14,
  },
  renameSheetInput: {
    borderRadius: 12,
    borderWidth: 1,
    fontFamily: Fonts.sansMedium,
    fontSize: 15,
    lineHeight: 20,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  renameSheetActions: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "flex-end",
  },
  threadSelected: {
    backgroundColor: theme.overlaySoft,
  },
  drawerPressedContent: {
    opacity: 0.68,
  },
  sidebarResizeGrip: {
    backgroundColor: "rgba(255, 255, 255, 0.2)",
    borderRadius: 1,
    height: 44,
    opacity: 0.72,
    width: 2,
  },
  sidebarResizeHandle: {
    alignItems: "center",
    bottom: 0,
    justifyContent: "center",
    position: "absolute",
    right: -8,
    top: 0,
    width: 16,
    zIndex: 40,
  },
  emptySearchState: {
    alignItems: "center",
    minHeight: 72,
    paddingHorizontal: 12,
    paddingVertical: 18,
  },
  emptySearchText: {
    fontSize: 12,
    lineHeight: 16,
    opacity: 0.62,
    textAlign: "center",
  },
  activeDot: {
    backgroundColor: "transparent",
    borderRadius: 3,
    height: 6,
    transform: [{ translateX: 2 }],
    width: 6,
  },
  activeDotSelected: {
    backgroundColor: "#8CC7FF",
  },
  moreRow: {
    alignItems: "center",
    borderRadius: 6,
    flexDirection: "row",
    minHeight: 32,
    paddingLeft: 0,
    paddingRight: 8,
  },
  moreText: {
    fontSize: 12,
    fontWeight: "500",
    lineHeight: 16,
    opacity: 0.68,
  },
  footer: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 42,
    paddingHorizontal: 0,
  },
  footerBlock: {
    backgroundColor: theme.backgroundSelected,
    borderTopColor: theme.overlayBorder,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  footerText: {
    fontSize: 12,
    fontWeight: "500",
    lineHeight: 16,
  },
  workspaceDisabled: {
    opacity: 0.42,
  },
  workspaceDrawer: {
    backgroundColor: theme.background,
    flex: 1,
  },
  workspaceDrawerFooter: {
    borderTopColor: theme.overlayBorder,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
  },
  workspaceDrawerHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  workspaceDrawerPanel: {
    flex: 1,
    gap: 14,
    padding: 24,
  },
  workspaceDrawerSubtitle: {
    fontSize: 12,
    lineHeight: 16,
    opacity: 0.62,
  },
  workspaceDrawerTitle: {
    fontSize: 20,
    fontWeight: "700",
    lineHeight: 26,
  },
  workspaceDrawerTitleBlock: {
    flex: 1,
    minWidth: 0,
    paddingRight: 12,
  },
  workspaceCloseButton: {
    alignItems: "center",
    backgroundColor: theme.overlaySoft,
    borderColor: theme.overlayBorder,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  workspaceCloseText: {
    fontSize: 12,
    fontWeight: "700",
    lineHeight: 16,
  },
  workspaceEmptyState: {
    alignItems: "center",
    gap: 7,
    justifyContent: "center",
    minHeight: 72,
    paddingVertical: 12,
  },
  workspaceEmptyText: {
    fontSize: 12,
    lineHeight: 16,
    opacity: 0.62,
  },
  workspaceExplorer: {
    flex: 1,
    gap: 6,
    minHeight: 0,
  },
  workspaceFolderButton: {
    borderRadius: 7,
    width: "100%",
  },
  workspaceFolderRow: {
    alignItems: "center",
    borderRadius: 7,
    flexDirection: "row",
    minHeight: 40,
    paddingHorizontal: 6,
    paddingVertical: 5,
    width: "100%",
  },
  workspaceFolderDisclosure: {
    alignItems: "center",
    height: 24,
    justifyContent: "center",
    width: 18,
  },
  workspaceFolderIcon: {
    alignItems: "center",
    height: 24,
    justifyContent: "center",
    marginLeft: 2,
    marginRight: 8,
    width: 22,
  },
  workspaceFolderCopy: {
    flex: 1,
    justifyContent: "center",
    minWidth: 0,
  },
  workspaceFolderSubtitle: {
    fontSize: 11,
    lineHeight: 14,
    opacity: 0.56,
  },
  workspaceFolderTitle: {
    fontSize: 13,
    fontWeight: "600",
    lineHeight: 17,
  },
  workspaceList: {
    gap: 1,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  workspaceListViewport: {
    flex: 1,
  },
  workspaceLocation: {
    flex: 1,
    minWidth: 0,
  },
  workspaceLocationPath: {
    fontSize: 11,
    lineHeight: 14,
    opacity: 0.58,
  },
  workspaceLocationTitle: {
    fontSize: 13,
    fontWeight: "700",
    lineHeight: 17,
  },
  workspaceToolbar: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    minHeight: 38,
    paddingHorizontal: 4,
  },
  workspaceUpButton: {
    alignItems: "center",
    borderRadius: 8,
    height: 32,
    justifyContent: "center",
    width: 32,
  },
  });
}

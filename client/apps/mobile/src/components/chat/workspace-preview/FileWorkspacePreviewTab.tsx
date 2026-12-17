import type { ListWorkspaceFilesResponse } from "deepseek-remote/api-schema";
import { router } from "expo-router";
import { LegendList, type LegendListRenderItemProps } from "@legendapp/list/react-native";
import { useQuery } from "@tanstack/react-query";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  RefreshControl,
  ScrollView,
  TextInput,
  View,
} from "react-native";
import { StyleSheet } from "react-native-unistyles";

import { ThemedText } from "@/components/themed-text";
import { Icon } from "@/components/ui/icon";
import { Fonts, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { getWorkspaceFileContent, listWorkspaceFiles } from "@/lib/deepseek-remote-api";
import { hapticSelection } from "@/lib/haptics";
import { workspaceFileContentQueryKey } from "@/lib/workspace-file-queries";

import { WorkspaceCodeWebView } from "./WorkspaceCodeWebView";

type WorkspaceFile = ListWorkspaceFilesResponse["files"][number];
type ParentDirectoryEntry = {
  directory: string;
  kind: "parent";
  name: "..";
  path: string;
};
type ExplorerEntry = WorkspaceFile | ParentDirectoryEntry;

const EMPTY_WORKSPACE_FILES: WorkspaceFile[] = [];
const FILE_ROW_HEIGHT = 36;
const FILE_ROW_GAP = Spacing.half;
const FILE_ROW_ESTIMATED_SIZE = FILE_ROW_HEIGHT + FILE_ROW_GAP;
const FILE_LIST_VISIBLE_ROWS = 5;
const FILE_LIST_VIEWPORT_HEIGHT =
  FILE_ROW_HEIGHT * FILE_LIST_VISIBLE_ROWS +
  FILE_ROW_GAP * (FILE_LIST_VISIBLE_ROWS - 1) +
  Spacing.one;
const FILE_SEARCH_BAR_HEIGHT = 34;
const FILE_EXPLORER_BODY_HEIGHT = FILE_SEARCH_BAR_HEIGHT + Spacing.one + FILE_LIST_VIEWPORT_HEIGHT;
const folderAccentColor = "#7AB7FF";
const fileAccentColor = "#A9B4C2";

export const FileWorkspacePreviewTab = memo(function FileWorkspacePreviewTab({
  workspacePath,
}: {
  workspacePath?: string;
}) {
  const theme = useTheme();
  const styles = useFileWorkspacePreviewTabStyles();
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 180);
  const [currentDirectory, setCurrentDirectory] = useState("");
  const [isExplorerExpanded, setExplorerExpanded] = useState(true);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [isPullRefreshing, setPullRefreshing] = useState(false);
  const fileListQueryKey = [
    "deepseek-remote-workspace-preview-files",
    workspacePath ?? null,
    currentDirectory,
    debouncedQuery,
  ];
  const filesQuery = useQuery({
    queryFn: () =>
      listWorkspaceFiles({
        directory: currentDirectory,
        query: debouncedQuery,
        workspacePath,
      }),
    queryKey: fileListQueryKey,
    staleTime: 10_000,
  });
  const fileEntries = filesQuery.data?.files ?? EMPTY_WORKSPACE_FILES;
  const parentDirectory = filesQuery.data?.parentDirectory ?? null;
  const canGoUp = parentDirectory !== null;
  const explorerEntries = useMemo<ExplorerEntry[]>(() => {
    if (!canGoUp) {
      return fileEntries;
    }
    return [
      {
        directory: parentDirectory ?? "",
        kind: "parent",
        name: "..",
        path: parentDirectory ?? "",
      },
      ...fileEntries,
    ];
  }, [canGoUp, fileEntries, parentDirectory]);
  const selectedFile = useMemo(
    () => fileEntries.find((file) => file.kind === "file" && file.path === selectedPath),
    [fileEntries, selectedPath],
  );
  const fileContentQueryKey = useMemo(
    () => workspaceFileContentQueryKey(workspacePath, selectedPath),
    [selectedPath, workspacePath],
  );
  const fileContentQuery = useQuery({
    enabled: Boolean(selectedPath),
    queryFn: () => getWorkspaceFileContent({ path: selectedPath ?? "", workspacePath }),
    queryKey: fileContentQueryKey,
    staleTime: 10_000,
  });
  const fileContent = fileContentQuery.data;
  const editorLanguage = fileContent?.language || languageFromPath(fileContent?.path ?? "");
  const canEditFile = Boolean(fileContent && !fileContent.binary && !fileContent.truncated);

  useEffect(() => {
    if (
      selectedPath &&
      fileEntries.some((file) => file.kind === "file" && file.path === selectedPath)
    ) {
      return;
    }

    const nextFile = fileEntries.find((file) => file.kind === "file");
    setSelectedPath(nextFile?.path ?? null);
  }, [fileEntries, selectedPath]);

  const selectEntry = useCallback((file: ExplorerEntry) => {
    hapticSelection();
    Keyboard.dismiss();
    if (file.kind === "parent") {
      setCurrentDirectory(file.path);
      setExplorerExpanded(true);
      setQuery("");
      return;
    }
    if (file.kind === "directory") {
      setCurrentDirectory(file.path);
      setExplorerExpanded(true);
      setQuery("");
      return;
    }
    setSelectedPath(file.path);
  }, []);

  const toggleExplorer = useCallback(() => {
    hapticSelection();
    setExplorerExpanded((value) => !value);
  }, []);

  const clearQuery = useCallback(() => {
    hapticSelection();
    setQuery("");
  }, []);

  const openEditor = useCallback(() => {
    if (!canEditFile || !selectedPath) {
      return;
    }
    hapticSelection();
    Keyboard.dismiss();
    router.push({
      pathname: "/workspace-file-editor",
      params: {
        path: selectedPath,
        workspacePath: workspacePath ?? "",
      },
    });
  }, [canEditFile, selectedPath, workspacePath]);

  const refreshPreview = useCallback(async () => {
    hapticSelection();
    setPullRefreshing(true);
    try {
      await Promise.all([
        filesQuery.refetch(),
        selectedPath ? fileContentQuery.refetch() : Promise.resolve(),
      ]);
    } finally {
      setPullRefreshing(false);
    }
  }, [fileContentQuery, filesQuery, selectedPath]);

  const renderFileEntry = useCallback(
    ({ item }: LegendListRenderItemProps<ExplorerEntry>) => (
      <FileEntryRow
        file={item}
        selected={item.kind === "file" && item.path === selectedPath}
        onSelect={selectEntry}
      />
    ),
    [selectedPath, selectEntry],
  );

  const isInitialLoading = filesQuery.isLoading && !filesQuery.data;
  const hasQuery = query.trim().length > 0;

  return (
    <ScrollView
      contentContainerStyle={styles.contentPaneContent}
      keyboardShouldPersistTaps="always"
      refreshControl={
        <RefreshControl
          colors={[theme.text]}
          progressBackgroundColor={theme.backgroundElement}
          refreshing={isPullRefreshing}
          tintColor={theme.text}
          onRefresh={() => void refreshPreview()}
        />
      }
      showsVerticalScrollIndicator
      style={styles.contentPane}
    >
      <View style={styles.fileListFrame}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: isExplorerExpanded }}
          accessibilityLabel={isExplorerExpanded ? "折叠文件浏览器" : "展开文件浏览器"}
          onPress={toggleExplorer}
          style={({ pressed }) => [styles.fileListHeader, pressed && styles.pressed]}
        >
          <View style={styles.fileListTitleButton}>
            <ThemedText type="smallBold" style={styles.fileListTitle}>
              文件浏览器
            </ThemedText>
            <ThemedText type="code" themeColor="textSecondary" numberOfLines={1}>
              {currentDirectory || "工作区根目录"}
            </ThemedText>
          </View>
          <View style={styles.fileCountBadge}>
            <ThemedText type="code" themeColor="textSecondary">
              {explorerEntries.length}
            </ThemedText>
          </View>
          <View style={styles.explorerToggleButton}>
            <Icon
              name={isExplorerExpanded ? "expand" : "chevronRight"}
              size={15}
              tintColor={theme.textSecondary}
            />
          </View>
        </Pressable>
        {isExplorerExpanded ? (
          <View style={styles.explorerBody}>
            <View style={styles.searchBar}>
              <Icon name="search" size={15} tintColor={theme.textSecondary} />
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={setQuery}
                placeholder="筛选当前文件夹"
                placeholderTextColor="#7A8493"
                returnKeyType="search"
                style={styles.searchInput}
                value={query}
              />
              {hasQuery ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="清除文件搜索"
                  hitSlop={8}
                  onPress={clearQuery}
                  style={({ pressed }) => [styles.searchClearButton, pressed && styles.pressed]}
                >
                  <Icon name="x" size={14} tintColor={theme.textSecondary} />
                </Pressable>
              ) : null}
            </View>
            {isInitialLoading ? (
              <View style={styles.fileListViewportFrame}>
                <View style={styles.loadingRow}>
                  <ActivityIndicator color={theme.textSecondary} size="small" />
                  <ThemedText type="small" themeColor="textSecondary">
                    正在加载文件
                  </ThemedText>
                </View>
              </View>
            ) : filesQuery.error ? (
              <View style={styles.fileListViewportFrame}>
                <View style={styles.emptyState}>
                  <ThemedText type="smallBold">无法加载文件</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {errorMessage(filesQuery.error)}
                  </ThemedText>
                </View>
              </View>
            ) : explorerEntries.length > 0 ? (
              <View style={styles.fileListViewportFrame}>
                <LegendList
                  contentContainerStyle={styles.fileListContent}
                  data={explorerEntries}
                  estimatedItemSize={FILE_ROW_ESTIMATED_SIZE}
                  getFixedItemSize={() => FILE_ROW_ESTIMATED_SIZE}
                  keyboardShouldPersistTaps="handled"
                  keyExtractor={fileEntryKeyExtractor}
                  nestedScrollEnabled
                  recycleItems={false}
                  renderItem={renderFileEntry}
                  showsVerticalScrollIndicator
                  style={styles.fileListViewport}
                />
              </View>
            ) : (
              <View style={styles.fileListViewportFrame}>
                <View style={styles.emptyState}>
                  <ThemedText type="smallBold">未找到文件</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    试试其他目录或搜索词。
                  </ThemedText>
                </View>
              </View>
            )}
          </View>
        ) : null}
      </View>

      <View style={styles.editorFrame}>
        <View style={styles.editorHeader}>
          <View style={styles.editorTitleGroup}>
            <ThemedText type="smallBold" numberOfLines={1} style={styles.editorTitle}>
              {fileContent?.name ?? selectedFile?.name ?? "选择文件"}
            </ThemedText>
            <ThemedText type="code" themeColor="textSecondary" numberOfLines={1}>
              {fileContent?.path ?? selectedPath ?? "工作区"}
            </ThemedText>
          </View>
          <View style={styles.editorActions}>
            <HeaderActionButton disabled={!canEditFile} label="编辑" onPress={openEditor} />
          </View>
        </View>
        <View style={styles.editorMetaRow}>
          <ThemedText type="code" themeColor="textSecondary" numberOfLines={1}>
            {fileContent ? fileMeta(fileContent) : "未选择文件"}
          </ThemedText>
        </View>
        <View style={styles.editorPreviewContent}>
          {fileContentQuery.isLoading && selectedPath ? (
            <View style={styles.editorLoading}>
              <ActivityIndicator color={theme.textSecondary} size="small" />
              <ThemedText type="small" themeColor="textSecondary">
                正在加载文件
              </ThemedText>
            </View>
          ) : fileContentQuery.error ? (
            <View style={styles.emptyState}>
              <ThemedText type="smallBold">无法加载文件</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {errorMessage(fileContentQuery.error)}
              </ThemedText>
            </View>
          ) : fileContent?.binary ? (
            <View style={styles.emptyState}>
              <ThemedText type="smallBold">二进制文件</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                此预览仅支持文本文件。
              </ThemedText>
            </View>
          ) : fileContent ? (
            <>
              {fileContent.truncated ? (
                <View style={styles.notice}>
                  <ThemedText type="small" themeColor="textSecondary">
                    正在预览前 {formatBytes(Math.min(fileContent.size, 256 * 1024))}。
                  </ThemedText>
                </View>
              ) : null}
              <WorkspaceCodeWebView
                key={`${selectedPath ?? "none"}:viewer:${fileContent.size}`}
                language={editorLanguage}
                mode="viewer"
                value={fileContent.content}
              />
            </>
          ) : (
            <View style={styles.emptyState}>
              <ThemedText type="smallBold">选择文件</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                搜索或选择文件以在此预览。
              </ThemedText>
            </View>
          )}
        </View>
      </View>
    </ScrollView>
  );
});

const FileEntryRow = memo(function FileEntryRow({
  file,
  selected,
  onSelect,
}: {
  file: ExplorerEntry;
  selected: boolean;
  onSelect: (file: ExplorerEntry) => void;
}) {
  const theme = useTheme();
  const styles = useFileWorkspacePreviewTabStyles();
  const handlePress = useCallback(() => onSelect(file), [file, onSelect]);
  const isParentEntry = file.kind === "parent";
  const isDirectory = file.kind === "directory";
  const iconName = isDirectory ? "folder" : "file";
  const accentColor = isParentEntry || isDirectory ? folderAccentColor : fileAccentColor;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={isParentEntry ? "返回上级文件夹" : `打开 ${file.path}`}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.filePill,
        isParentEntry && styles.parentFilePill,
        selected && styles.filePillSelected,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.fileIconSlot}>
        {isParentEntry ? null : (
          <Icon name={iconName} size={15} tintColor={selected ? theme.text : accentColor} />
        )}
      </View>
      <View style={styles.fileRowTextGroup}>
        <ThemedText type="smallBold" numberOfLines={1} style={styles.fileRowName}>
          {file.name}
        </ThemedText>
      </View>
      <View
        style={[styles.fileKindBadge, (isParentEntry || isDirectory) && styles.folderKindBadge]}
      >
        <ThemedText
          type="code"
          style={[styles.fileKindText, (isParentEntry || isDirectory) && styles.folderKindText]}
          numberOfLines={1}
        >
          {isParentEntry ? "UP" : isDirectory ? "DIR" : fileExtensionLabel(file.path)}
        </ThemedText>
      </View>
      <View style={styles.fileChevronSlot}>
        {isDirectory ? <Icon name="chevronRight" size={13} tintColor={folderAccentColor} /> : null}
      </View>
    </Pressable>
  );
});

function HeaderActionButton({
  disabled,
  label,
  selected,
  onPress,
}: {
  disabled?: boolean;
  label: string;
  selected?: boolean;
  onPress: () => void;
}) {
  const styles = useFileWorkspacePreviewTabStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.headerActionButton,
        selected && styles.headerActionButtonSelected,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <ThemedText
        type="smallBold"
        style={[styles.headerActionText, selected && styles.headerActionTextSelected]}
      >
        {label}
      </ThemedText>
    </Pressable>
  );
}

function useDebouncedValue(value: string, delayMs: number) {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedValue(value), delayMs);
    return () => clearTimeout(timeout);
  }, [delayMs, value]);

  return debouncedValue;
}

function fileMeta(file: { language: string; size: number; truncated: boolean }) {
  return [file.language || "text", formatBytes(file.size), file.truncated ? "truncated" : ""]
    .filter(Boolean)
    .join(" / ");
}

function formatBytes(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "未知错误";
}

function languageFromPath(path: string) {
  const extension = path.split(".").pop()?.toLowerCase();
  return extension || "text";
}

function fileExtensionLabel(path: string) {
  const name = path.split("/").pop() ?? path;
  const extension = name.includes(".") ? name.split(".").pop()?.toUpperCase() : "";
  return extension || "FILE";
}

function fileEntryKeyExtractor(file: ExplorerEntry) {
  return `${file.kind}:${file.path}`;
}

function useFileWorkspacePreviewTabStyles() {
  const theme = useTheme();

  return StyleSheet.create({
  contentPane: {
    flex: 1,
  },
  contentPaneContent: {
    gap: Spacing.two,
    paddingBottom: Spacing.two,
    paddingHorizontal: Spacing.three,
  },
  searchBar: {
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.07)",
    borderColor: "rgba(132, 145, 165, 0.22)",
    borderCurve: "continuous",
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: "row",
    gap: Spacing.one,
    height: FILE_SEARCH_BAR_HEIGHT,
    paddingHorizontal: Spacing.two,
  },
  searchInput: {
    color: theme.text,
    flex: 1,
    fontFamily: Fonts.sansMedium,
    fontSize: 13,
    minHeight: 32,
    paddingVertical: 0,
  },
  searchClearButton: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 14,
    height: 24,
    justifyContent: "center",
    width: 24,
  },
  fileListFrame: {
    backgroundColor: "rgba(255, 255, 255, 0.055)",
    borderColor: "rgba(132, 145, 165, 0.2)",
    borderCurve: "continuous",
    borderRadius: 8,
    borderWidth: 1,
    gap: Spacing.one,
    overflow: "hidden",
    padding: Spacing.two,
  },
  fileListHeader: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 6,
    flexDirection: "row",
    gap: Spacing.one,
    justifyContent: "space-between",
    marginHorizontal: -Spacing.one,
    marginTop: -Spacing.one,
    padding: Spacing.one,
  },
  fileListTitleButton: {
    borderCurve: "continuous",
    borderRadius: 6,
    flex: 1,
    minWidth: 0,
    paddingHorizontal: Spacing.one,
    paddingVertical: Spacing.half,
  },
  fileListTitle: {
    fontSize: 13,
    lineHeight: 16,
  },
  fileCountBadge: {
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.065)",
    borderColor: "rgba(132, 145, 165, 0.18)",
    borderCurve: "continuous",
    borderRadius: 12,
    borderWidth: 1,
    height: 24,
    justifyContent: "center",
    minWidth: 34,
    paddingHorizontal: Spacing.two,
  },
  fileListViewport: {
    flex: 1,
    minHeight: 0,
  },
  fileListViewportFrame: {
    height: FILE_LIST_VIEWPORT_HEIGHT,
    minHeight: 0,
  },
  fileListContent: {
    gap: FILE_ROW_GAP,
    paddingBottom: Spacing.one,
  },
  explorerBody: {
    height: FILE_EXPLORER_BODY_HEIGHT,
    gap: Spacing.one,
  },
  explorerToggleButton: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 13,
    height: 26,
    justifyContent: "center",
    width: 26,
  },
  filePill: {
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.045)",
    borderColor: "rgba(132, 145, 165, 0.18)",
    borderCurve: "continuous",
    borderRadius: 6,
    borderWidth: 1,
    flexDirection: "row",
    gap: Spacing.one,
    height: FILE_ROW_HEIGHT,
    paddingHorizontal: Spacing.two,
  },
  filePillSelected: {
    backgroundColor: "rgba(95, 167, 255, 0.14)",
    borderColor: "rgba(95, 167, 255, 0.45)",
  },
  parentFilePill: {
    backgroundColor: "rgba(122, 183, 255, 0.075)",
  },
  fileRowTextGroup: {
    flex: 1,
    minWidth: 0,
  },
  fileIconSlot: {
    alignItems: "center",
    flexShrink: 0,
    justifyContent: "center",
    width: 15,
  },
  fileRowName: {
    fontSize: 13,
    lineHeight: 16,
  },
  fileKindBadge: {
    alignItems: "center",
    backgroundColor: "rgba(169, 180, 194, 0.08)",
    borderColor: "rgba(169, 180, 194, 0.16)",
    borderCurve: "continuous",
    borderRadius: 5,
    borderWidth: 1,
    height: 20,
    justifyContent: "center",
    width: 38,
    paddingHorizontal: Spacing.one,
  },
  fileChevronSlot: {
    alignItems: "center",
    flexShrink: 0,
    justifyContent: "center",
    width: 13,
  },
  folderKindBadge: {
    backgroundColor: "rgba(122, 183, 255, 0.1)",
    borderColor: "rgba(122, 183, 255, 0.24)",
  },
  fileKindText: {
    color: fileAccentColor,
    fontSize: 10,
    lineHeight: 12,
  },
  folderKindText: {
    color: folderAccentColor,
  },
  editorFrame: {
    backgroundColor: "rgba(255, 255, 255, 0.045)",
    borderColor: "rgba(132, 145, 165, 0.2)",
    borderCurve: "continuous",
    borderRadius: 8,
    borderWidth: 1,
    gap: Spacing.two,
    overflow: "hidden",
    padding: Spacing.two,
  },
  editorHeader: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: Spacing.two,
  },
  editorTitleGroup: {
    flex: 1,
    minWidth: 0,
  },
  editorTitle: {
    lineHeight: 19,
  },
  editorActions: {
    flexDirection: "row",
    flexShrink: 0,
    gap: Spacing.one,
  },
  headerActionButton: {
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.07)",
    borderColor: "rgba(132, 145, 165, 0.2)",
    borderCurve: "continuous",
    borderRadius: 7,
    borderWidth: 1,
    height: 34,
    justifyContent: "center",
    minWidth: 58,
    paddingHorizontal: Spacing.two,
  },
  headerActionButtonSelected: {
    backgroundColor: "rgba(95, 167, 255, 0.18)",
    borderColor: "rgba(95, 167, 255, 0.45)",
  },
  headerActionText: {
    color: theme.textSecondary,
    fontSize: 12,
    lineHeight: 16,
  },
  headerActionTextSelected: {
    color: theme.text,
  },
  editorMetaRow: {
    borderBottomColor: "rgba(132, 145, 165, 0.16)",
    borderBottomWidth: 1,
    paddingBottom: Spacing.two,
  },
  editorPreviewContent: {
    gap: Spacing.two,
    paddingBottom: Spacing.two,
  },
  loadingRow: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: Spacing.two,
    justifyContent: "center",
  },
  editorLoading: {
    alignItems: "center",
    gap: Spacing.two,
    justifyContent: "center",
    minHeight: 160,
  },
  emptyState: {
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    borderColor: "rgba(132, 145, 165, 0.2)",
    borderCurve: "continuous",
    borderRadius: 8,
    borderWidth: 1,
    gap: Spacing.one,
    padding: Spacing.three,
  },
  notice: {
    backgroundColor: "rgba(95, 167, 255, 0.08)",
    borderColor: "rgba(95, 167, 255, 0.22)",
    borderCurve: "continuous",
    borderRadius: 7,
    borderWidth: 1,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.7,
  },
  });
}

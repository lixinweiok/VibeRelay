import type { WorkspaceFileContentResponse } from "deepseek-remote/api-schema";
import { router, useLocalSearchParams } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Pressable, View } from "react-native";
import {
  KeyboardAvoidingView,
  KeyboardController,
  useKeyboardState,
} from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import { StyleSheet } from "react-native-unistyles";

import { ThemedText } from "@/components/themed-text";
import { Icon } from "@/components/ui/icon";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { WorkspaceCodeWebView } from "@/components/chat/workspace-preview/WorkspaceCodeWebView";
import { Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { getWorkspaceFileContent, updateWorkspaceFileContent } from "@/lib/deepseek-remote-api";
import { hapticSelection } from "@/lib/haptics";
import {
  workspaceFileContentQueryKey,
  workspaceFilesQueryKeyPrefix,
} from "@/lib/workspace-file-queries";

export default function WorkspaceFileEditorScreen() {
  const theme = useTheme();
  const styles = useWorkspaceFileEditorStyles();
  const params = useLocalSearchParams<{ path?: string; workspacePath?: string }>();
  const path = normalizedParam(params.path);
  const workspacePath = normalizedParam(params.workspacePath);
  const queryClient = useQueryClient();
  const keyboardAvoidingEnabled = useKeyboardState(
    (state) => state.isVisible && state.height > 120,
  );
  const [draftContent, setDraftContent] = useState("");
  const fileContentQueryKey = useMemo(
    () => workspaceFileContentQueryKey(workspacePath, path ?? null),
    [path, workspacePath],
  );
  const fileContentQuery = useQuery({
    enabled: Boolean(path),
    queryFn: () => getWorkspaceFileContent({ path: path ?? "", workspacePath }),
    queryKey: fileContentQueryKey,
    staleTime: 10_000,
  });
  const fileContent = fileContentQuery.data;
  const canEditFile = Boolean(fileContent && !fileContent.binary && !fileContent.truncated);
  const savedContent = fileContent?.content ?? "";
  const isDirty = canEditFile && draftContent !== savedContent;
  const editorLanguage = fileContent?.language || languageFromPath(fileContent?.path ?? path ?? "");
  const lineCount = lineCountFor(draftContent || fileContent?.content || "");
  const saveFileMutation = useMutation({
    mutationFn: (input: { content: string; path: string }) =>
      updateWorkspaceFileContent({
        content: input.content,
        path: input.path,
        workspacePath,
      }),
    onSuccess: (nextFile, input) => {
      const nextFileContentQueryKey = workspaceFileContentQueryKey(workspacePath, input.path);
      queryClient.setQueryData(nextFileContentQueryKey, nextFile);
      void queryClient.invalidateQueries({ queryKey: nextFileContentQueryKey });
      void queryClient.invalidateQueries({ queryKey: workspaceFilesQueryKeyPrefix(workspacePath) });
      setDraftContent(nextFile.content);
      hapticSelection();
    },
  });
  const saveFileError = saveFileMutation.error;
  const isSavingFile = saveFileMutation.isPending;
  const canSaveFile = isDirty && !isSavingFile;
  const mutateSaveFile = saveFileMutation.mutate;

  useEffect(() => {
    setDraftContent(fileContent?.content ?? "");
  }, [fileContent?.content, fileContent?.path]);

  const closeEditor = useCallback(() => {
    void KeyboardController.dismiss().catch(() => undefined);
    if (!isDirty) {
      router.back();
      return;
    }
    Alert.alert("放弃更改？", "未保存的编辑将丢失。", [
      {
        text: "继续编辑",
        style: "cancel",
      },
      {
        onPress: () => router.back(),
        style: "destructive",
        text: "放弃",
      },
    ]);
  }, [isDirty]);

  const saveEditing = useCallback(() => {
    if (!path || !canEditFile || !canSaveFile) {
      return;
    }
    void KeyboardController.dismiss().catch(() => undefined);
    mutateSaveFile({ content: draftContent, path });
  }, [canEditFile, canSaveFile, draftContent, mutateSaveFile, path]);

  return (
    <SafeAreaView edges={["top", "left", "right", "bottom"]} style={styles.screen}>
      <KeyboardAvoidingView
        automaticOffset
        behavior="height"
        enabled={keyboardAvoidingEnabled}
        keyboardVerticalOffset={0}
        style={styles.keyboardAwareContent}
      >
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="关闭文件编辑器"
            onPress={closeEditor}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          >
            <Icon name="back" size={18} tintColor={theme.text} />
          </Pressable>
          <View style={styles.titleGroup}>
            <ThemedText type="smallBold" numberOfLines={1} style={styles.title}>
              {fileContent?.name ?? path?.split("/").pop() ?? "文件编辑器"}
            </ThemedText>
            <ThemedText type="code" themeColor="textSecondary" numberOfLines={1}>
              {fileContent?.path ?? path ?? "工作区"}
            </ThemedText>
          </View>
          <Button
            accessibilityRole="button"
            accessibilityState={{ disabled: !canSaveFile }}
            disabled={!canSaveFile}
            onPress={saveEditing}
            size="sm"
            variant="default"
            className="h-9 min-w-[62px] rounded-md px-3"
          >
            <Text variant="small">{isSavingFile ? "保存中" : "保存"}</Text>
          </Button>
        </View>

        <View style={styles.metaBar}>
          <ThemedText type="code" themeColor="textSecondary" numberOfLines={1}>
            {fileContent ? `${fileMeta(fileContent)} / ${lineCount} lines` : (workspacePath ?? "")}
          </ThemedText>
        </View>

        {saveFileError ? (
          <View style={styles.noticeError}>
            <ThemedText type="small" themeColor="textSecondary">
              {errorMessage(saveFileError)}
            </ThemedText>
          </View>
        ) : null}

        <View style={styles.editorShell}>
          {!path ? (
            <EditorState title="缺少文件" message="未提供工作区文件路径。" />
          ) : fileContentQuery.isLoading ? (
            <View style={styles.loadingState}>
              <ActivityIndicator color={theme.textSecondary} size="small" />
              <ThemedText type="small" themeColor="textSecondary">
                Loading file
              </ThemedText>
            </View>
          ) : fileContentQuery.error ? (
            <EditorState title="无法加载文件" message={errorMessage(fileContentQuery.error)} />
          ) : fileContent?.binary ? (
            <EditorState title="二进制文件" message="此编辑器仅支持文本文件。" />
          ) : fileContent?.truncated ? (
            <EditorState title="文件过大" message="被截断的大文件预览无法编辑。" />
          ) : fileContent ? (
            <WorkspaceCodeWebView
              key={`${fileContent.path}:editor:${fileContent.size}`}
              fill
              language={editorLanguage}
              lineNumbers
              mode="editor"
              value={draftContent}
              onChangeText={setDraftContent}
            />
          ) : (
            <EditorState title="文件未找到" message="请从工作区预览中选择其他文件。" />
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function EditorState({ message, title }: { message: string; title: string }) {
  const styles = useWorkspaceFileEditorStyles();

  return (
    <View style={styles.emptyState}>
      <ThemedText type="smallBold">{title}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {message}
      </ThemedText>
    </View>
  );
}

function normalizedParam(value: string | string[] | undefined) {
  const rawValue = Array.isArray(value) ? value[0] : value;
  const normalized = rawValue?.trim();
  return normalized ? normalized : undefined;
}

function lineCountFor(value: string) {
  if (!value) {
    return 1;
  }
  return value.split(/\r\n|\r|\n/).length;
}

function fileMeta(file: WorkspaceFileContentResponse) {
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

function useWorkspaceFileEditorStyles() {
  const theme = useTheme();

  return StyleSheet.create({
  screen: {
    backgroundColor: theme.background,
    flex: 1,
  },
  keyboardAwareContent: {
    flex: 1,
    minHeight: 0,
  },
  header: {
    alignItems: "center",
    borderBottomColor: "rgba(132, 145, 165, 0.16)",
    borderBottomWidth: 1,
    flexDirection: "row",
    gap: Spacing.two,
    minHeight: 58,
    paddingHorizontal: Spacing.three,
  },
  iconButton: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 17,
    height: 34,
    justifyContent: "center",
    width: 34,
  },
  titleGroup: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    lineHeight: 19,
  },
  metaBar: {
    borderBottomColor: "rgba(132, 145, 165, 0.12)",
    borderBottomWidth: 1,
    minHeight: 34,
    justifyContent: "center",
    paddingHorizontal: Spacing.three,
  },
  editorShell: {
    flex: 1,
    minHeight: 0,
    padding: Spacing.two,
  },
  loadingState: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: Spacing.two,
    justifyContent: "center",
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
  noticeError: {
    backgroundColor: "rgba(255, 107, 107, 0.1)",
    borderColor: "rgba(255, 107, 107, 0.24)",
    borderCurve: "continuous",
    borderRadius: 7,
    borderWidth: 1,
    marginHorizontal: Spacing.three,
    marginTop: Spacing.two,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
  },
  pressed: {
    opacity: 0.7,
  },
  });
}

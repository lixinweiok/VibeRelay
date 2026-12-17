export const workspaceFileContentQueryKey = (
  workspacePath: string | undefined,
  path: string | null,
) => ["deepseek-remote-workspace-preview-file", workspacePath ?? null, path] as const;

export const workspaceFilesQueryKeyPrefix = (workspacePath: string | undefined) =>
  ["deepseek-remote-workspace-preview-files", workspacePath ?? null] as const;

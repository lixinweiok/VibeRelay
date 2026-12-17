import { getDeepSeekRemoteServerUrl, deepseekRemoteStorage } from "./deepseek-remote-server-url-storage";
import type { RelayBackend } from "./deepseek-remote-api";

function backendStorageKey(serverUrl: string) {
  return `deepseek-remote.session-backend.${serverUrl}`;
}

export function getCachedSessionBackend(): RelayBackend {
  const value = deepseekRemoteStorage.getString(backendStorageKey(getDeepSeekRemoteServerUrl()));
  return value === "dsh" ? "dsh" : "codex";
}

export function hasCachedSessionBackend(): boolean {
  return deepseekRemoteStorage.getString(backendStorageKey(getDeepSeekRemoteServerUrl())) !== undefined;
}

export function setCachedSessionBackend(backend: RelayBackend) {
  deepseekRemoteStorage.set(backendStorageKey(getDeepSeekRemoteServerUrl()), backend);
  return backend;
}

export function clearCachedSessionBackend() {
  deepseekRemoteStorage.remove(backendStorageKey(getDeepSeekRemoteServerUrl()));
}

import "react-native-get-random-values";

import {
  ActivateLicenseResponseSchema,
  ArchiveThreadResponseSchema,
  AnswerDshQuestionResponseSchema,
  DeviceQuotaResponseSchema,
  CheckoutWorkspaceBranchRequestSchema,
  CommitPushWorkspaceRequestSchema,
  CreateThreadResponseSchema,
  DesktopAutoFocusResponseSchema,
  DesktopCommandResponseSchema,
  InterruptThreadRunResponseSchema,
  ImageAttachmentUploadResponseSchema,
  ListModelsResponseSchema,
  ListQueuedThreadInputsResponseSchema,
  ListSkillsResponseSchema,
  ListThreadsResponseSchema,
  LicenseStatusResponseSchema,
  ListWorkspaceFilesResponseSchema,
  ListWorkspaceDirectoriesResponseSchema,
  PairResponseSchema,
  PushEventsResponseSchema,
  PushNotificationSettingsResponseSchema,
  QueuedThreadInputActionResponseSchema,
  RateLimitsResponseSchema,
  RemoteTunnelSettingsResponseSchema,
  RemoteTunnelSettingsSchema,
  RenameThreadRequestSchema,
  RenameThreadResponseSchema,
  ResolveApprovalResponseSchema,
  RewindThreadRequestSchema,
  RuntimePreferencesResponseSchema,
  RunThreadResponseSchema,
  StatusResponseSchema,
  SubmitThreadInputResponseSchema,
  ThreadContextWindowResponseSchema,
  ThreadDetailResponseSchema,
  ThreadGoalResponseSchema,
  ThreadMessageDetailResponseSchema,
  RegisterPushNotificationRequestSchema,
  SessionBackendResponseSchema,
  SetSessionBackendRequestSchema,
  UpdateThreadGoalRequestSchema,
  UpdateWebhookSettingsRequestSchema,
  UpdateWorkspaceFileContentRequestSchema,
  UpdateRuntimePreferencesRequestSchema,
  VersionResponseSchema,
  WorkspaceFileContentResponseSchema,
  WorkspaceChangesResponseSchema,
  WorkspaceGitActionResponseSchema,
  WorkspaceTailscaleServeRequestSchema,
  WorkspaceTailscaleServeResponseSchema,
  WebhookSettingsResponseSchema,
  WorkspaceTerminalOutputResponseSchema,
  WorkspaceTerminalSessionResponseSchema,
  apiPaths,
  type ArchiveThreadResponse,
  type ActivateLicenseResponse,
  type CheckoutWorkspaceBranchRequest,
  type CommitPushWorkspaceRequest,
  type CreateThreadRequest,
  type CreateThreadResponse,
  type DesktopAutoFocusResponse,
  type DesktopCommandRequest,
  type DesktopCommandResponse,
  type Entitlement,
  type ImageAttachmentUploadResponse,
  type LanPushEvent,
  type ListModelsResponse,
  type ListQueuedThreadInputsResponse,
  type ListSkillsResponse,
  type ListThreadsResponse,
  type ListWorkspaceFilesResponse,
  type ListWorkspaceDirectoriesResponse,
  type PushNotificationSettingsResponse,
  type QueuedThreadInputActionResponse,
  type RateLimitsResponse,
  type RemoteTunnelSettings,
  type RemoteTunnelSettingsResponse,
  type RenameThreadRequest,
  type RenameThreadResponse,
  type ResolveApprovalRequest,
  type ResolveApprovalResponse,
  type RewindThreadRequest,
  type RuntimePreferencesResponse,
  type RegisterPushNotificationRequest,
  type RunThreadRequest,
  type RunThreadResponse,
  type StatusResponse,
  type StreamThreadRunRequest,
  type StreamThreadRunEvent,
  type SubmitThreadInputResponse,
  type ThreadContextWindowResponse,
  type ThreadDetailResponse,
  type ThreadGoalResponse,
  type ThreadMessageDetailField,
  type ThreadMessageDetailResponse,
  type UpdateThreadGoalRequest,
  type UpdateWebhookSettingsRequest,
  type UpdateWorkspaceFileContentRequest,
  type UpdateRuntimePreferencesRequest,
  type VersionResponse,
  type WorkspaceFileContentResponse,
  type WorkspaceChangesResponse,
  type WorkspaceGitActionResponse,
  type WorkspaceSelectionRequest,
  type WorkspaceTailscaleServeRequest,
  type WorkspaceTailscaleServeResponse,
  type WebhookSettingsResponse,
  type WorkspaceTerminalOutputResponse,
  type WorkspaceTerminalSessionResponse,
} from "deepseek-remote/api-schema";
import { Platform } from "react-native";
import { dfetch, dfetchStream } from "react-native-direct-fetch";

function getPairedDeviceName() {
  if (Platform.OS === "android") {
    const constants = Platform.constants as {
      Brand?: string;
      Manufacturer?: string;
      Model?: string;
    };
    const name = [constants.Manufacturer || constants.Brand, constants.Model]
      .filter(Boolean)
      .join(" ")
      .trim();
    return name || "安卓设备";
  }
  return Platform.OS === "ios" ? "iOS 设备" : "移动设备";
}
import { fetch as nitroFetch } from "react-native-nitro-fetch";
import EventSource from "react-native-sse";
import {
  attachApprovalCode,
  clearSecureSession,
  completeSecurePairing,
  createSecurePairingAttempt,
  decryptResponsePayload,
  encryptRequestPayload,
} from "./secure-transport";
import { startPairingTrialIfNeeded } from "./pairing-trial";
import {
  createThreadRunSseDispatcher,
  parseThreadRunStreamPayload,
  threadRunStreamEventTypes,
} from "./thread-run-stream";
import { requestWithNetworkTimeout, withTimeout } from "./network-timeout";
import {
  clearDeepSeekRemoteServerUrlState,
  deepseekRemoteStorage as storage,
  dedupeServerUrls,
  fallbackDeepSeekRemoteServerUrl,
  getDeepSeekRemoteServerUrl,
  getDeepSeekRemoteServerUrlCandidates,
  isCarrierGradePrivateIPv4Host,
  isLocalIPv6Host,
  isPrivateIPv4Host,
  normalizeServerUrl,
  saveDeepSeekRemoteServerUrlCandidates,
  setDeepSeekRemoteServerUrl,
  type DeepSeekRemoteServerUrlCandidate,
} from "./deepseek-remote-server-url-storage";

const skillsPath = "/v1/skills";
const skillsRequestTimeoutMs = 8000;
const clientSessionIdStorageKey = "deepseek-remote.client-session-id";
const legacyClientTokenExpiresAtStorageKey = "deepseek-remote.client-token-expires-at";
const clientTokenStorageKey = "deepseek-remote.client-token";
const clientDeviceIdStorageKey = "deepseek-remote.client-device-id";
const pairingConnectTimeoutMs = 2500;
const streamRequestTimeoutMs = 10 * 60 * 1000;
const terminalStreamRequestTimeoutMs = 24 * 60 * 60 * 1000;

type NetworkRequestInit = RequestInit & {
  timeoutMs?: number;
};

type PairingQrPayload = {
  serverPublicKey: string;
  serverUrl: string;
  serverUrls: string[];
};

export {
  fallbackDeepSeekRemoteServerUrl,
  getDeepSeekRemoteServerUrl,
  getDeepSeekRemoteServerUrlCandidates,
  normalizeServerUrl,
  setDeepSeekRemoteServerUrl,
};
export type { DeepSeekRemoteServerUrlCandidate, RemoteTunnelSettings, RemoteTunnelSettingsResponse };
export type { Entitlement };

export class DeepSeekRemoteApiError extends Error {
  code: string | undefined;
  status: number;

  constructor(message: string, status: number, code: string | undefined) {
    super(message);
    this.name = "DeepSeekRemoteApiError";
    this.status = status;
    this.code = code;
  }
}

class PairingCandidateConnectionError extends Error {
  serverUrl: string;

  constructor(serverUrl: string, cause: unknown) {
    super(`Could not reach ${serverUrl}: ${errorMessage(cause, "network error")}`);
    this.name = "PairingCandidateConnectionError";
    this.serverUrl = serverUrl;
  }
}

class PairingQrPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PairingQrPayloadError";
  }
}

export function isPairingQrPayloadError(error: unknown) {
  return error instanceof PairingQrPayloadError;
}

export function resolveDeepSeekRemoteUrl(url: string) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
    return url;
  }
  return `${getDeepSeekRemoteServerUrl()}${url.startsWith("/") ? "" : "/"}${url}`;
}

export function resolveDeepSeekRemoteImageUrl(url: string) {
  return resolveDeepSeekRemoteUrl(url);
}

export function deepseekRemoteImageRequestHeaders() {
  const headers: Record<string, string> = {
    accept: "image/*",
    "x-deepseek-remote-client-session-id": getClientSessionId(),
  };
  const clientToken = storage.getString(clientTokenStorageKey);
  if (clientToken) {
    headers.authorization = `Bearer ${clientToken}`;
  }
  return headers;
}

export function signOutDeepSeekRemoteSession() {
  storage.remove(clientTokenStorageKey);
  storage.remove(legacyClientTokenExpiresAtStorageKey);
  clearSecureSession();
  clearDeepSeekRemoteServerUrlState();
}

export function hasDeepSeekRemoteSession() {
  return Boolean(storage.getString(clientTokenStorageKey));
}

export async function pairWithQrPayload(
  payload: unknown,
  handlers?: { onApprovalCode?: (approvalCode: string, serverUrl: string) => void },
) {
  const pairingPayload = parsePairingQrPayload(payload);
  const connectionErrors: PairingCandidateConnectionError[] = [];

  for (const serverUrl of pairingPayload.serverUrls) {
    try {
      const paired = await pairWithApproval(serverUrl, pairingPayload.serverPublicKey, handlers);
      saveDeepSeekRemoteServerUrlCandidates([paired.serverUrl, ...pairingPayload.serverUrls]);
      return {
        ...pairingPayload,
        serverUrl: paired.serverUrl,
      };
    } catch (error) {
      if (!(error instanceof PairingCandidateConnectionError)) {
        throw error;
      }
      connectionErrors.push(error);
    }
  }

  throw new Error(pairingCandidateFailureMessage(connectionErrors));
}

async function pairWithApproval(
  serverUrl: string,
  serverPublicKey: string,
  handlers?: { onApprovalCode?: (approvalCode: string, serverUrl: string) => void },
) {
  const normalizedServerUrl = normalizeServerUrl(serverUrl);
  const securePairing = createSecurePairingAttempt({
    serverPublicKey,
    serverUrl: normalizedServerUrl,
  });

  const pairUrl = `${normalizedServerUrl}${apiPaths.pair}`;
  const response = await fetchWithNetworkContext(pairUrl, {
    method: "POST",
    timeoutMs: pairingConnectTimeoutMs,
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      clientSessionId: getClientSessionId(),
      clientName: getPairedDeviceName(),
      clientDeviceId: getClientDeviceId(),
      secure: {
        clientEphemeralPublicKey: securePairing.clientEphemeralPublicKey,
        clientNonce: securePairing.clientNonce,
        protocolVersion: 1,
      },
    }),
  }).catch((error) => {
    throw new PairingCandidateConnectionError(normalizedServerUrl, error);
  });
  const responsePayload = await response.json().catch(() => undefined);

  if (!response.ok) {
    throw new DeepSeekRemoteApiError(
      errorMessage(responsePayload, `DeepSeek Remote server returned ${response.status}`),
      response.status,
      errorCode(responsePayload),
    );
  }

  const parsed = PairResponseSchema.parse(responsePayload);
  if (!parsed.approvalCode) {
    throw new Error("配对响应未包含批准码。");
  }

  attachApprovalCode(securePairing, parsed.approvalCode);
  handlers?.onApprovalCode?.(parsed.approvalCode, normalizedServerUrl);
  const approved = await waitForPairingApproval(normalizedServerUrl, parsed.approvalCode);
  const session = completeSecurePairing(securePairing, approved);
  saveSession(normalizedServerUrl, session.clientToken);
  await startPairingTrialIfNeeded();
  return { approvalCode: parsed.approvalCode, serverUrl: normalizedServerUrl };
}

async function waitForPairingApproval(serverUrl: string, approvalCode: string) {
  const deadline = Date.now() + 5 * 60 * 1000;
  while (Date.now() < deadline) {
    const response = await fetchWithNetworkContext(
      `${serverUrl}${apiPaths.pairApproval(approvalCode)}`,
      {
        headers: {
          accept: "application/json",
        },
      },
    );
    const responsePayload = await response.json().catch(() => undefined);
    if (response.status === 202) {
      await sleep(1000);
      continue;
    }
    if (!response.ok) {
      throw new Error(
        errorMessage(responsePayload, `DeepSeek Remote server returned ${response.status}`),
      );
    }
    return PairResponseSchema.parse(responsePayload);
  }

  throw new Error("配对批准超时。");
}

async function fetchWithNetworkContext(url: string, init?: NetworkRequestInit) {
  if (isLocalhostUrl(url)) {
    try {
      return await requestWithNetworkTimeout(fetch(url, init), init?.timeoutMs);
    } catch (error) {
      throw new Error(
        `Network request failed via fetch for ${url}: ${errorMessage(error, "network error")}`,
      );
    }
  }

  const useDirectFetch = shouldUseDirectFetch(url, init);
  const transport = useDirectFetch ? "dfetch" : "nitroFetch";
  try {
    if (useDirectFetch) {
      return await requestWithNetworkTimeout(dfetch(url, init), init?.timeoutMs);
    }
    return await requestWithNetworkTimeout(nitroFetch(url, init), init?.timeoutMs);
  } catch (error) {
    throw new Error(
      `Network request failed via ${transport} for ${url}: ${errorMessage(error, "network error")}`,
    );
  }
}

function shouldUseDirectFetch(url: string, init?: NetworkRequestInit) {
  if (Platform.OS !== "ios") {
    return false;
  }
  if (!isDirectFetchSupportedBody(init?.body)) {
    return false;
  }

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    // iOS 上明文 http 一律走直连（原生 TCP 套接字，不经过 URLSession/ATS），
    // 避免 nitroFetch 对公网明文 HTTP 在本地失败导致远程控制连不上。
    if (parsed.protocol === "http:") {
      return true;
    }
    return (
      host.endsWith(".local") ||
      host.endsWith(".ts.net") ||
      host.endsWith(".beta.tailscale.net") ||
      isPrivateIPv4Host(host) ||
      isCarrierGradePrivateIPv4Host(host) ||
      isLocalIPv6Host(host)
    );
  } catch {
    return false;
  }
}

function isDirectFetchSupportedBody(body: NetworkRequestInit["body"] | undefined) {
  if (body == null || typeof body === "string") {
    return true;
  }
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    return true;
  }
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
    return true;
  }
  if (typeof Blob !== "undefined" && body instanceof Blob) {
    return true;
  }
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
    return true;
  }
  return false;
}

function isLocalhostUrl(url: string) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

export async function refreshSession() {
  storage.remove(legacyClientTokenExpiresAtStorageKey);
  return hasDeepSeekRemoteSession();
}

function parsePairingQrPayload(payload: unknown): PairingQrPayload {
  if (typeof payload !== "string" || !payload.trim()) {
    throw new PairingQrPayloadError(`Pairing QR payload was empty (${String(payload)}).`);
  }

  let parsed: URL;
  try {
    parsed = new URL(payload.trim());
  } catch {
    throw new PairingQrPayloadError("请扫描 DeepSeek Remote 服务器上的配对二维码。");
  }
  if (parsed.protocol !== "deepseek-remote:" || parsed.hostname !== "pair") {
    throw new PairingQrPayloadError("请扫描 DeepSeek Remote 服务器上的配对二维码。");
  }

  const serverUrl = parsed.searchParams.get("serverUrl");
  const serverPublicKey = parsed.searchParams.get("serverPublicKey")?.trim();
  if (!serverUrl || !serverPublicKey) {
    throw new PairingQrPayloadError("配对二维码缺少连接信息。");
  }

  let normalizedServerUrl: string;
  try {
    normalizedServerUrl = normalizeServerUrl(serverUrl);
  } catch {
    throw new PairingQrPayloadError("配对二维码中的服务器地址无效。");
  }

  return {
    serverPublicKey,
    serverUrl: normalizedServerUrl,
    serverUrls: parsePairingServerUrls(parsed, normalizedServerUrl),
  };
}

function parsePairingServerUrls(parsed: URL, fallbackServerUrl: string) {
  const urls = [
    fallbackServerUrl,
    ...parseCompactPairingHosts(parsed.searchParams.get("h"), fallbackServerUrl),
    ...parseCompactPairingHosts(parsed.searchParams.get("serverHosts"), fallbackServerUrl),
    ...parsePairingServerUrlsParam(parsed.searchParams.get("serverUrls")),
  ];
  return dedupeServerUrls(urls);
}

function parseCompactPairingHosts(value: string | null, fallbackServerUrl: string) {
  if (!value) {
    return [];
  }

  try {
    const fallback = new URL(fallbackServerUrl);
    const port = fallback.port ? `:${fallback.port}` : "";
    return value
      .split(",")
      .map((host) => host.trim())
      .filter(Boolean)
      .map((host) => `${fallback.protocol}//${host}${port}`);
  } catch {
    return [];
  }
}

function parsePairingServerUrlsParam(value: string | null) {
  if (!value) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((url): url is string => typeof url === "string")
      : [];
  } catch {
    return [];
  }
}

function pairingCandidateFailureMessage(errors: PairingCandidateConnectionError[]) {
  const attemptedUrls = errors.map((error) => error.serverUrl).join(", ");
  return attemptedUrls
    ? `Could not reach any server URL from the pairing QR. Tried: ${attemptedUrls}. Make sure this device is on the same network or Tailscale is connected.`
    : "无法访问配对二维码中的服务器地址。";
}

export async function getStatus(): Promise<StatusResponse> {
  return request(apiPaths.status, undefined, StatusResponseSchema.parse);
}

export async function getVersion(): Promise<VersionResponse> {
  return request(apiPaths.version, undefined, VersionResponseSchema.parse);
}

export async function updateRuntimePreferences(
  body: UpdateRuntimePreferencesRequest,
): Promise<RuntimePreferencesResponse> {
  return request(
    apiPaths.preferences,
    {
      method: "PATCH",
      body: encryptRequestPayload(UpdateRuntimePreferencesRequestSchema.parse(body)),
    },
    RuntimePreferencesResponseSchema.parse,
  );
}

export async function getPushNotificationSettings(): Promise<PushNotificationSettingsResponse> {
  return request(
    apiPaths.pushNotifications,
    undefined,
    PushNotificationSettingsResponseSchema.parse,
  );
}

export async function registerPushNotifications(
  body: RegisterPushNotificationRequest,
): Promise<PushNotificationSettingsResponse> {
  return request(
    apiPaths.pushNotifications,
    {
      body: encryptRequestPayload(RegisterPushNotificationRequestSchema.parse(body)),
      method: "PUT",
    },
    PushNotificationSettingsResponseSchema.parse,
  );
}

export async function fetchLanPushEvents(afterEventId: number): Promise<LanPushEvent[]> {
  const query = afterEventId > 0 ? `?after=${afterEventId}` : "";
  return request(
    `${apiPaths.pushEvents}${query}`,
    undefined,
    (payload) => PushEventsResponseSchema.parse(payload).events,
  );
}

export async function unregisterPushNotifications(): Promise<PushNotificationSettingsResponse> {
  return request(
    apiPaths.pushNotifications,
    { method: "DELETE" },
    PushNotificationSettingsResponseSchema.parse,
  );
}

export type ThreadListScope = "remote" | "local";

export type RelayBackend = "codex" | "dsh";

export async function getSessionBackend(): Promise<RelayBackend> {
  return request(apiPaths.sessionBackend, undefined, (payload) =>
    SessionBackendResponseSchema.parse(payload).backend,
  );
}

export async function setSessionBackend(backend: RelayBackend): Promise<RelayBackend> {
  return request(
    apiPaths.sessionBackend,
    {
      method: "PUT",
      body: encryptRequestPayload(SetSessionBackendRequestSchema.parse({ backend })),
    },
    (payload) => SessionBackendResponseSchema.parse(payload).backend,
  );
}

export async function listThreads(scope?: ThreadListScope): Promise<ListThreadsResponse> {
  const path = scope ? `${apiPaths.threads}?scope=${scope}` : apiPaths.threads;
  return request(path, undefined, ListThreadsResponseSchema.parse);
}

export async function archiveThread(
  threadId: string,
  scope?: ThreadListScope,
): Promise<ArchiveThreadResponse> {
  const path = scope ? `${apiPaths.threadArchive(threadId)}?scope=${scope}` : apiPaths.threadArchive(threadId);
  return request(path, { method: "DELETE" }, ArchiveThreadResponseSchema.parse);
}

export async function renameThread(
  threadId: string,
  body: RenameThreadRequest,
): Promise<RenameThreadResponse> {
  return request(
    apiPaths.threadName(threadId),
    {
      method: "POST",
      body: encryptRequestPayload(RenameThreadRequestSchema.parse(body)),
    },
    RenameThreadResponseSchema.parse,
  );
}

export async function listModels(): Promise<ListModelsResponse> {
  return request(apiPaths.models, undefined, ListModelsResponseSchema.parse);
}

export async function listSkills(workspacePath?: string): Promise<ListSkillsResponse> {
  const query = workspacePath ? `?workspacePath=${encodeURIComponent(workspacePath)}` : "";
  return withTimeout(
    request(`${skillsPath}${query}`, undefined, ListSkillsResponseSchema.parse),
    skillsRequestTimeoutMs,
  );
}

export async function listWorkspaceFiles(
  input: { directory?: string; query?: string; workspacePath?: string } = {},
): Promise<ListWorkspaceFilesResponse> {
  const params = new URLSearchParams();
  if (input.directory) {
    params.set("directory", input.directory);
  }
  if (input.query) {
    params.set("query", input.query);
  }
  if (input.workspacePath) {
    params.set("workspacePath", input.workspacePath);
  }
  const query = params.toString();
  return request(
    `${apiPaths.workspaceFiles}${query ? `?${query}` : ""}`,
    undefined,
    ListWorkspaceFilesResponseSchema.parse,
  );
}

export async function getWorkspaceFileContent(input: {
  path: string;
  workspacePath?: string;
}): Promise<WorkspaceFileContentResponse> {
  const params = new URLSearchParams();
  params.set("path", input.path);
  if (input.workspacePath) {
    params.set("workspacePath", input.workspacePath);
  }
  return request(
    `${apiPaths.workspaceFileContent}?${params.toString()}`,
    undefined,
    WorkspaceFileContentResponseSchema.parse,
  );
}

export async function updateWorkspaceFileContent(
  body: UpdateWorkspaceFileContentRequest,
): Promise<WorkspaceFileContentResponse> {
  return request(
    apiPaths.workspaceFileContent,
    {
      body: encryptRequestPayload(UpdateWorkspaceFileContentRequestSchema.parse(body)),
      method: "PUT",
    },
    WorkspaceFileContentResponseSchema.parse,
  );
}

export async function listWorkspaceDirectories(
  path?: string,
): Promise<ListWorkspaceDirectoriesResponse> {
  const query = path ? `?path=${encodeURIComponent(path)}` : "";
  return request(
    `${apiPaths.workspaceDirectories}${query}`,
    undefined,
    ListWorkspaceDirectoriesResponseSchema.parse,
  );
}

export async function getWorkspaceChanges(
  input?: WorkspaceSelectionRequest,
): Promise<WorkspaceChangesResponse> {
  const workspacePath = input?.workspacePath?.trim();
  const query = workspacePath ? `?workspacePath=${encodeURIComponent(workspacePath)}` : "";
  return request(
    `${apiPaths.workspaceChanges}${query}`,
    undefined,
    WorkspaceChangesResponseSchema.parse,
  );
}

export async function checkoutWorkspaceBranch(
  body: CheckoutWorkspaceBranchRequest,
): Promise<WorkspaceGitActionResponse> {
  return request(
    apiPaths.workspaceCheckout,
    {
      method: "POST",
      body: encryptRequestPayload(CheckoutWorkspaceBranchRequestSchema.parse(body)),
    },
    WorkspaceGitActionResponseSchema.parse,
  );
}

export async function commitPushWorkspace(
  body: CommitPushWorkspaceRequest,
): Promise<WorkspaceGitActionResponse> {
  return request(
    apiPaths.workspaceCommitPush,
    {
      method: "POST",
      body: encryptRequestPayload(CommitPushWorkspaceRequestSchema.parse(body)),
    },
    WorkspaceGitActionResponseSchema.parse,
  );
}

export async function startWorkspaceTailscaleServe(
  body: WorkspaceTailscaleServeRequest,
): Promise<WorkspaceTailscaleServeResponse> {
  return request(
    apiPaths.workspaceTailscaleServe,
    {
      method: "POST",
      body: encryptRequestPayload(WorkspaceTailscaleServeRequestSchema.parse(body)),
    },
    WorkspaceTailscaleServeResponseSchema.parse,
  );
}

export async function createWorkspaceTerminalSession(body: {
  cols: number;
  rows: number;
  workspacePath?: string;
}): Promise<WorkspaceTerminalSessionResponse> {
  return request(
    apiPaths.workspaceTerminalSessions,
    {
      method: "POST",
      body: encryptRequestPayload(body),
    },
    WorkspaceTerminalSessionResponseSchema.parse,
  );
}

export async function readWorkspaceTerminalOutput(
  sessionId: string,
  since: number,
): Promise<WorkspaceTerminalOutputResponse> {
  return request(
    `${apiPaths.workspaceTerminalOutput(sessionId)}?since=${encodeURIComponent(String(since))}`,
    undefined,
    WorkspaceTerminalOutputResponseSchema.parse,
  );
}

export function streamWorkspaceTerminalOutput(
  sessionId: string,
  since: number,
  handlers: {
    onOutput: (response: WorkspaceTerminalOutputResponse) => void;
    onError: (error: Error) => void;
  },
) {
  const requestUrl =
    `${getDeepSeekRemoteServerUrl()}${apiPaths.workspaceTerminalOutputStream(sessionId)}` +
    `?since=${encodeURIComponent(String(since))}`;
  let closed = false;
  const dispatcher = createTerminalOutputSseDispatcher(handlers);

  function fail(error: Error) {
    if (closed) {
      return;
    }
    closed = true;
    handlers.onError(error);
  }

  dfetchStream(
    requestUrl,
    {
      method: "GET",
      headers: streamRequestHeaders({ jsonContentType: false }),
      timeoutMs: terminalStreamRequestTimeoutMs,
    },
    (text) => {
      if (closed || !dispatcher.push(text)) {
        closed = true;
      }
    },
  )
    .then((response) => {
      if (closed) {
        return;
      }
      if (!response.ok) {
        void response.text().then((text) => {
          let payload: unknown = text;
          try {
            payload = decryptResponsePayload(JSON.parse(text));
          } catch {}
          fail(new Error(errorMessage(payload, `DeepSeek Remote server returned ${response.status}`)));
        });
        return;
      }
      if (!dispatcher.flush()) {
        closed = true;
      }
    })
    .catch((error: unknown) => {
      fail(new Error(errorMessage(error, "DeepSeek Remote terminal stream failed.")));
    });

  return () => {
    closed = true;
  };
}

function createTerminalOutputSseDispatcher(handlers: {
  onOutput: (response: WorkspaceTerminalOutputResponse) => void;
  onError: (error: Error) => void;
}) {
  let pendingChunk = "";
  let closed = false;

  return {
    push(text: string) {
      if (closed) {
        return false;
      }
      pendingChunk += text;
      const parts = pendingChunk.split(/\r?\n\r?\n/);
      pendingChunk = parts.pop() ?? "";
      for (const part of parts) {
        if (!dispatchTerminalOutputSseChunk(part, handlers)) {
          closed = true;
          return false;
        }
      }
      return true;
    },
    flush() {
      if (closed) {
        return false;
      }
      if (pendingChunk.trim() && !dispatchTerminalOutputSseChunk(pendingChunk, handlers)) {
        closed = true;
        return false;
      }
      pendingChunk = "";
      return true;
    },
  };
}

function dispatchTerminalOutputSseChunk(
  chunk: string,
  handlers: {
    onOutput: (response: WorkspaceTerminalOutputResponse) => void;
    onError: (error: Error) => void;
  },
) {
  const data = chunk
    .split(/\r?\n/)
    .reduce<string[]>((lines, line) => {
      if (line.startsWith("data:")) {
        lines.push(line.slice("data:".length).trimStart());
      }
      return lines;
    }, [])
    .join("\n");
  if (!data) {
    return true;
  }

  try {
    const payload = decryptResponsePayload(JSON.parse(data));
    handlers.onOutput(WorkspaceTerminalOutputResponseSchema.parse(payload));
    return true;
  } catch {
    handlers.onError(new Error("DeepSeek Remote server returned invalid terminal output."));
    return false;
  }
}

export async function writeWorkspaceTerminalInput(sessionId: string, data: string) {
  if (!data) {
    return { ok: true };
  }
  await requestNoContent(apiPaths.workspaceTerminalInput(sessionId), {
    method: "POST",
    body: encryptRequestPayload({ data, input: data }),
  });
  return { ok: true };
}

export async function resizeWorkspaceTerminalSession(
  sessionId: string,
  size: { cols: number; rows: number },
) {
  await requestNoContent(apiPaths.workspaceTerminalResize(sessionId), {
    method: "POST",
    body: encryptRequestPayload(size),
  });
  return { ok: true };
}

export async function closeWorkspaceTerminalSession(sessionId: string) {
  await requestNoContent(apiPaths.workspaceTerminalSession(sessionId), {
    method: "DELETE",
  });
  return { ok: true };
}

async function requestNoContent(path: string, init: RequestInit) {
  const headers = requestHeaders(init.headers);
  const serverRequestUrl = `${getDeepSeekRemoteServerUrl()}${path}`;
  const response = await fetchWithNetworkContext(serverRequestUrl, {
    ...init,
    headers,
  });
  if (response.ok) {
    return;
  }

  const payload = decryptResponsePayload(await response.json().catch(() => undefined));
  const message = errorMessage(payload, `DeepSeek Remote server returned ${response.status}`);
  throw new DeepSeekRemoteApiError(message, response.status, errorCode(payload));
}

export async function getRateLimits(): Promise<RateLimitsResponse> {
  return request(apiPaths.rateLimits, undefined, RateLimitsResponseSchema.parse);
}

export async function getThread(
  threadId: string,
  options: { refresh?: boolean; after?: string; before?: string } = {},
): Promise<ThreadDetailResponse> {
  const params = new URLSearchParams();
  if (options.refresh) {
    params.set("refresh", "true");
  }
  if (options.after) {
    params.set("after", options.after);
  }
  if (options.before) {
    params.set("before", options.before);
    params.set("limit", "100");
  }
  const query = params.toString();
  const path = query ? `${apiPaths.thread(threadId)}?${query}` : apiPaths.thread(threadId);
  return request(path, undefined, ThreadDetailResponseSchema.parse);
}

export async function rewindThread(
  threadId: string,
  body: RewindThreadRequest,
): Promise<ThreadDetailResponse> {
  return request(
    apiPaths.threadRollback(threadId),
    {
      method: "POST",
      body: encryptRequestPayload(RewindThreadRequestSchema.parse(body)),
    },
    ThreadDetailResponseSchema.parse,
  );
}

export async function getThreadMessageDetail(
  threadId: string,
  messageId: string,
  field: ThreadMessageDetailField,
): Promise<ThreadMessageDetailResponse> {
  return request(
    apiPaths.threadMessageDetail(threadId, messageId, field),
    undefined,
    ThreadMessageDetailResponseSchema.parse,
  );
}

export async function getThreadContextWindow(
  threadId: string,
): Promise<ThreadContextWindowResponse> {
  return request(
    apiPaths.threadContextWindow(threadId),
    undefined,
    ThreadContextWindowResponseSchema.parse,
  );
}

export async function getThreadGoal(threadId: string): Promise<ThreadGoalResponse> {
  return request(apiPaths.threadGoal(threadId), undefined, ThreadGoalResponseSchema.parse);
}

export async function updateThreadGoal(
  threadId: string,
  body: UpdateThreadGoalRequest,
): Promise<ThreadGoalResponse> {
  return request(
    apiPaths.threadGoal(threadId),
    {
      method: "POST",
      body: encryptRequestPayload(UpdateThreadGoalRequestSchema.parse(body)),
    },
    ThreadGoalResponseSchema.parse,
  );
}

export async function clearThreadGoal(threadId: string): Promise<ThreadGoalResponse> {
  return request(
    apiPaths.threadGoal(threadId),
    {
      method: "DELETE",
    },
    ThreadGoalResponseSchema.parse,
  );
}

export async function createThread(body: CreateThreadRequest): Promise<CreateThreadResponse> {
  return request(
    apiPaths.threads,
    {
      method: "POST",
      body: encryptRequestPayload(body),
    },
    CreateThreadResponseSchema.parse,
  );
}

export function streamThreadRun(
  threadId: string,
  body: StreamThreadRunRequest,
  handlers: {
    onEvent: (event: StreamThreadRunEvent) => void;
    onError: (error: Error) => void;
    onClose?: () => void;
  },
) {
  const requestUrl = `${getDeepSeekRemoteServerUrl()}${apiPaths.threadRunStream(threadId)}`;
  const requestBody = encryptRequestPayload(body);
  if (shouldUseDirectFetch(requestUrl, { body: requestBody })) {
    return streamThreadRunWithDirectFetch(requestUrl, requestBody, handlers);
  }

  const source = new EventSource<StreamThreadRunEvent["type"]>(requestUrl, {
    method: "POST",
    headers: {
      accept: "text/event-stream",
      ...authorizationHeader(),
      "content-type": "application/json",
    },
    body: requestBody,
    pollingInterval: 0,
  });

  for (const type of threadRunStreamEventTypes) {
    source.addEventListener(type, (event) => {
      if (!event.data) {
        return;
      }

      try {
        handlers.onEvent(parseThreadRunStreamPayload(event.data, decryptResponsePayload));
      } catch {
        handlers.onError(new Error("DeepSeek Remote server returned an invalid stream event."));
      }
    });
  }

  source.addEventListener("error", (event) => {
    const message = "message" in event ? event.message : "DeepSeek Remote stream failed.";
    handlers.onError(new Error(message));
  });
  source.addEventListener("close", () => {
    handlers.onClose?.();
  });

  return () => {
    source.close();
  };
}

function streamThreadRunWithDirectFetch(
  requestUrl: string,
  requestBody: string,
  handlers: {
    onEvent: (event: StreamThreadRunEvent) => void;
    onError: (error: Error) => void;
    onClose?: () => void;
  },
) {
  let closed = false;
  const dispatcher = createThreadRunSseDispatcher(handlers, decryptResponsePayload);

  function close() {
    if (closed) {
      return;
    }
    closed = true;
    handlers.onClose?.();
  }

  function fail(error: Error) {
    if (closed) {
      return;
    }
    closed = true;
    handlers.onError(error);
  }

  function processText(text: string) {
    if (closed) {
      return;
    }
    if (!dispatcher.push(text)) {
      closed = true;
    }
  }

  dfetchStream(
    requestUrl,
    {
      method: "POST",
      headers: streamRequestHeaders(),
      body: requestBody,
      timeoutMs: streamRequestTimeoutMs,
    },
    processText,
  )
    .then((response) => {
      if (closed) {
        return;
      }
      if (!response.ok) {
        void response.text().then((text) => {
          let payload: unknown = text;
          try {
            payload = decryptResponsePayload(JSON.parse(text));
          } catch {}
          fail(new Error(errorMessage(payload, `DeepSeek Remote server returned ${response.status}`)));
        });
        return;
      }
      if (!dispatcher.flush()) {
        closed = true;
        return;
      }
      close();
    })
    .catch((error: unknown) => {
      fail(new Error(errorMessage(error, "DeepSeek Remote stream failed.")));
    });

  return () => {
    closed = true;
  };
}

function streamRequestHeaders(options: { jsonContentType?: boolean } = {}) {
  const headers = new Headers({
    accept: "text/event-stream",
  });
  if (options.jsonContentType !== false) {
    headers.set("content-type", "application/json");
  }
  const authorization = authorizationHeader().authorization;
  if (authorization) {
    headers.set("authorization", authorization);
  }
  return headers;
}

export async function runThread(
  threadId: string,
  body: RunThreadRequest,
): Promise<RunThreadResponse> {
  return request(
    apiPaths.threadRuns(threadId),
    {
      method: "POST",
      body: encryptRequestPayload(body),
    },
    RunThreadResponseSchema.parse,
  );
}

export async function sendDesktopCommand(
  body: DesktopCommandRequest,
): Promise<DesktopCommandResponse> {
  return request(
    apiPaths.desktopCommand,
    {
      method: "POST",
      body: encryptRequestPayload(body),
    },
    DesktopCommandResponseSchema.parse,
  );
}

export async function getDesktopAutoFocus(): Promise<DesktopAutoFocusResponse> {
  return request(apiPaths.desktopAutoFocus, undefined, DesktopAutoFocusResponseSchema.parse);
}

export async function setDesktopAutoFocus(enabled: boolean): Promise<DesktopAutoFocusResponse> {
  return request(
    apiPaths.desktopAutoFocus,
    {
      method: "PUT",
      body: encryptRequestPayload({ enabled }),
    },
    DesktopAutoFocusResponseSchema.parse,
  );
}

export async function getWebhookSettings(): Promise<WebhookSettingsResponse> {
  return request(apiPaths.webhookSettings, undefined, WebhookSettingsResponseSchema.parse);
}

export async function setWebhookSettings(
  settings: UpdateWebhookSettingsRequest,
): Promise<WebhookSettingsResponse> {
  return request(
    apiPaths.webhookSettings,
    {
      method: "PUT",
      body: encryptRequestPayload(UpdateWebhookSettingsRequestSchema.parse(settings)),
    },
    WebhookSettingsResponseSchema.parse,
  );
}

export async function getRemoteTunnelSettings(
  options: { timeoutMs?: number } = {},
): Promise<RemoteTunnelSettingsResponse> {
  return request(
    apiPaths.remoteTunnelSettings,
    options.timeoutMs ? { timeoutMs: options.timeoutMs } : undefined,
    RemoteTunnelSettingsResponseSchema.parse,
  );
}

export async function setRemoteTunnelSettings(
  settings: RemoteTunnelSettings,
  options: { timeoutMs?: number } = {},
): Promise<RemoteTunnelSettingsResponse> {
  return request(
    apiPaths.remoteTunnelSettings,
    {
      method: "PUT",
      body: encryptRequestPayload(RemoteTunnelSettingsSchema.parse(settings)),
      timeoutMs: options.timeoutMs,
    },
    RemoteTunnelSettingsResponseSchema.parse,
  );
}

/** 当前电脑的专业版授权状态（免费 / 专业版 + 到期时间）。 */
export async function getLicenseStatus(): Promise<Entitlement> {
  return request(apiPaths.licenseStatus, undefined, LicenseStatusResponseSchema.parse);
}

/** 输入卡密激活专业版（安卓卡密 / iOS 兜底）。 */
export async function activateLicense(code: string): Promise<ActivateLicenseResponse> {
  return request(
    apiPaths.licenseActivate,
    {
      method: "POST",
      body: encryptRequestPayload({
        code: code.trim().toUpperCase(),
        deviceId: getClientDeviceId(),
        clientName: getPairedDeviceName(),
      }),
    },
    ActivateLicenseResponseSchema.parse,
  );
}

/** 查询本手机已绑定电脑数与配额（决定是否弹付费窗）。 */
export async function getDeviceQuota() {
  return request(
    apiPaths.deviceQuota,
    {
      method: "POST",
      body: encryptRequestPayload({ deviceId: getClientDeviceId() }),
    },
    DeviceQuotaResponseSchema.parse,
  );
}

export function isProRequiredError(error: unknown): boolean {
  if (Platform.OS === "ios") {
    // iOS 默认直接是专业版，服务端偶发的 pro_required 不再弹收费页。
    return false;
  }
  return error instanceof DeepSeekRemoteApiError && (error.code === "pro_required" || error.status === 402);
}

export async function uploadImageAttachments(
  images: Array<{ mimeType?: string; name?: string; uri: string }>,
): Promise<ImageAttachmentUploadResponse> {
  const formData = new FormData();
  images.forEach((image, index) => {
    formData.append("images", {
      name: image.name ?? `image-${index + 1}.jpg`,
      type: image.mimeType ?? "image/jpeg",
      uri: image.uri,
    } as never);
  });

  return request(
    apiPaths.imageAttachments,
    {
      method: "POST",
      body: formData as never,
    },
    ImageAttachmentUploadResponseSchema.parse,
    { jsonContentType: false },
  );
}

export async function submitThreadInput(
  threadId: string,
  body: RunThreadRequest,
): Promise<SubmitThreadInputResponse> {
  return request(
    apiPaths.threadInput(threadId),
    {
      method: "POST",
      body: encryptRequestPayload(body),
    },
    SubmitThreadInputResponseSchema.parse,
  );
}

export async function interruptThreadRun(threadId: string) {
  return request(
    apiPaths.threadRunInterrupt(threadId),
    {
      method: "POST",
    },
    InterruptThreadRunResponseSchema.parse,
  );
}

export async function listQueuedThreadInputs(
  threadId: string,
): Promise<ListQueuedThreadInputsResponse> {
  return request(
    apiPaths.threadInput(threadId),
    undefined,
    ListQueuedThreadInputsResponseSchema.parse,
  );
}

export async function removeQueuedThreadInput(
  threadId: string,
  inputId: string,
): Promise<QueuedThreadInputActionResponse> {
  return request(
    apiPaths.threadQueuedInput(threadId, inputId),
    {
      method: "DELETE",
    },
    QueuedThreadInputActionResponseSchema.parse,
  );
}

export async function steerQueuedThreadInput(
  threadId: string,
  inputId: string,
): Promise<QueuedThreadInputActionResponse> {
  return request(
    apiPaths.threadQueuedInputSteer(threadId, inputId),
    {
      method: "POST",
    },
    QueuedThreadInputActionResponseSchema.parse,
  );
}

export async function resolveApproval(
  approvalId: string,
  body: ResolveApprovalRequest,
): Promise<ResolveApprovalResponse> {
  try {
    return await request(
      apiPaths.approval(approvalId),
      {
        method: "POST",
        body: encryptRequestPayload(body),
      },
      ResolveApprovalResponseSchema.parse,
    );
  } catch (error) {
    if (isResolvedApprovalRace(error)) {
      return ResolveApprovalResponseSchema.parse({ ok: true });
    }
    throw error;
  }
}

export async function answerDshQuestion(
  requestId: string,
  answers: string[],
): Promise<{ ok: boolean }> {
  return request(
    apiPaths.dshQuestionAnswer(requestId),
    {
      method: "POST",
      body: encryptRequestPayload({ answers }),
    },
    AnswerDshQuestionResponseSchema.parse,
  );
}

async function request<T>(
  path: string,
  init: NetworkRequestInit | undefined,
  parse: (payload: unknown) => T,
  options?: { jsonContentType?: boolean },
) {
  const headers = requestHeaders(init?.headers, options);
  const serverRequestUrl = `${getDeepSeekRemoteServerUrl()}${path}`;
  const response = await fetchWithNetworkContext(serverRequestUrl, {
    ...init,
    headers,
  });
  const payload = decryptResponsePayload(await response.json().catch(() => undefined));

  if (!response.ok) {
    const message = errorMessage(payload, `DeepSeek Remote server returned ${response.status}`);
    throw new DeepSeekRemoteApiError(message, response.status, errorCode(payload));
  }

  return parse(payload);
}

function requestHeaders(
  initHeaders: HeadersInit | undefined,
  options: { jsonContentType?: boolean } = {},
) {
  const headers = new Headers({
    accept: "application/json",
  });
  if (options.jsonContentType !== false) {
    headers.set("content-type", "application/json");
  }
  for (const [key, value] of new Headers(initHeaders)) {
    headers.set(key, value);
  }

  const clientToken = storage.getString(clientTokenStorageKey);
  if (clientToken && !headers.has("authorization")) {
    headers.set("authorization", `Bearer ${clientToken}`);
  }
  if (!headers.has("x-deepseek-remote-client-session-id")) {
    headers.set("x-deepseek-remote-client-session-id", getClientSessionId());
  }

  return headers;
}

function saveSession(serverUrl: string, clientToken: string) {
  setDeepSeekRemoteServerUrl(serverUrl);
  storage.set(clientTokenStorageKey, clientToken);
  storage.remove(legacyClientTokenExpiresAtStorageKey);
}

export function getClientSessionId() {
  const existing = storage.getString(clientSessionIdStorageKey);
  if (existing) {
    return existing;
  }

  const next = createUuidV4();
  storage.set(clientSessionIdStorageKey, next);
  return next;
}

/** 手机端设备 ID：用于授权服务登记"手机 -> 电脑"绑定与配额。 */
export function getClientDeviceId() {
  const existing = storage.getString(clientDeviceIdStorageKey);
  if (existing) {
    return existing;
  }
  const next = `vibepad-${createUuidV4().slice(0, 8)}`;
  storage.set(clientDeviceIdStorageKey, next);
  return next;
}

function createUuidV4() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex
    .slice(6, 8)
    .join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
}

function authorizationHeader() {
  const clientToken = storage.getString(clientTokenStorageKey);
  return clientToken ? { authorization: `Bearer ${clientToken}` } : {};
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorMessage(payload: unknown, fallback: string) {
  const nestedMessage =
    payload &&
    typeof payload === "object" &&
    "error" in payload &&
    payload.error &&
    typeof payload.error === "object" &&
    "message" in payload.error
      ? String(payload.error.message)
      : undefined;
  const topLevelMessage =
    payload &&
    typeof payload === "object" &&
    "message" in payload &&
    typeof payload.message === "string"
      ? payload.message
      : undefined;
  const message = nestedMessage ?? topLevelMessage ?? fallback;
  if (/already has an active writer/i.test(message)) {
    return "该会话正在电脑端使用中，必须新建会话才能使用。";
  }
  return message;
}

function errorCode(payload: unknown) {
  return payload &&
    typeof payload === "object" &&
    "error" in payload &&
    payload.error &&
    typeof payload.error === "object" &&
    "code" in payload.error
    ? String(payload.error.code)
    : undefined;
}

function isResolvedApprovalRace(error: unknown) {
  return (
    error instanceof DeepSeekRemoteApiError &&
    error.status === 404 &&
    error.code === "not_found" &&
    error.message.includes("no longer pending")
  );
}

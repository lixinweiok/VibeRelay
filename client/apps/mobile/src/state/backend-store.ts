import { observable } from "@legendapp/state";

import type { RelayBackend } from "@/lib/deepseek-remote-api";
import {
  getCachedSessionBackend,
  setCachedSessionBackend,
} from "@/lib/session-backend-store";

export const backendMode$ = observable<RelayBackend>(getCachedSessionBackend());

export const backendPickerRequest$ = observable({ requestId: 0 });

export function setBackendModeState(backend: RelayBackend) {
  setCachedSessionBackend(backend);
  backendMode$.set(backend);
}

export function requestBackendPicker() {
  backendPickerRequest$.requestId.set(Date.now());
}

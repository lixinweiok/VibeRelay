import { observable } from "@legendapp/state";

import { persistLocalObservable } from "./persistence";

/**
 * Remote control mode makes the phone a read-only mirror plus a keyboard
 * remote for the desktop Codex app: new chat, typing, and send are forwarded
 * as desktop keyboard commands instead of writing to the thread directly.
 */
export const remoteControlSettings$ = observable({ enabled: false });

persistLocalObservable(remoteControlSettings$, "remote-control-settings");

export function isRemoteControlEnabled(): boolean {
  return remoteControlSettings$.enabled.peek();
}

export function setRemoteControlEnabled(enabled: boolean) {
  remoteControlSettings$.enabled.set(enabled);
}

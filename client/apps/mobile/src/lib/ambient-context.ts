/**
 * Strips ambient-context blocks that the Codex desktop app injects into user
 * messages (browser tab state, environment context, and the trailing
 * `## My request:` heading). Display-only: never modifies stored message data.
 */
const AMBIENT_CONTEXT_BLOCK_PATTERN =
  /<(in-app-browser-context|environment_context)\b[^>]*>[\s\S]*?<\/\1>/g;
const MY_REQUEST_HEADING_PATTERN = /^[\s\n]*##\s+My request:\s*/;

export function stripAmbientContextBlocks(text: string): string {
  const withoutBlocks = text.replace(AMBIENT_CONTEXT_BLOCK_PATTERN, "");
  if (withoutBlocks === text) {
    return text;
  }
  // The desktop app joins the ambient context with a `## My request:`
  // heading; drop it (and surrounding blank lines) for display.
  return withoutBlocks.replace(MY_REQUEST_HEADING_PATTERN, "").trimStart();
}
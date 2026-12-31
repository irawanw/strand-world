/* hudClipboard.ts - the clipboard write behind the perf HUD's copy action
 * (see hud.ts for the button and the key, hudReport.ts for the line).
 * Purpose: the modern async clipboard, with a hidden-textarea execCommand
 * fallback for pages opened without a secure context.
 * Invariants: the caller ALSO logs the line to the console before calling -
 * that is not a fallback, it is a SECOND delivery: the shot/bench harnesses
 * read console output, and a headless run has no clipboard.
 * Outputs: whether the clipboard itself accepted the text. */

/** Write `line` to the clipboard; returns true when it landed there. */
export async function writeClipboard(line: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(line);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = line;
    document.body.appendChild(ta);
    ta.select();
    let ok: boolean;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

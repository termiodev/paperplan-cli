import { gitInfo } from "./git.ts";
import { answersFromEvent, planFilesEnabled, recordAnswers } from "./planfile.ts";
import { readStdin } from "./stdin.ts";

// PostToolUse hook for AskUserQuestion: keeps the user's answers so they go along
// with the plan and end up in the plan file. Silent, and never blocks Claude.
export async function record(): Promise<void> {
  let event: { session_id?: string; cwd?: string; tool_name?: string; tool_input?: unknown; tool_response?: unknown };
  try {
    event = JSON.parse((await readStdin(3000)) || "{}");
  } catch {
    return;
  }
  if (!event.session_id || (event.tool_name && !/AskUserQuestion$/.test(event.tool_name))) return;
  const { root } = gitInfo(event.cwd || process.cwd());
  if (!planFilesEnabled(root)) return;
  recordAnswers(root, event.session_id, answersFromEvent(event));
}

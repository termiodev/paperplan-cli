import { gitInfo } from "./git.js";
import { answersFromEvent, planFilesEnabled, recordAnswers } from "./planfile.js";
import { readStdin } from "./stdin.js";
// PostToolUse hook for AskUserQuestion: keeps the user's answers so they go along
// with the plan and end up in the plan file. Silent, and never blocks Claude.
export async function record() {
    let event;
    try {
        event = JSON.parse((await readStdin(3000)) || "{}");
    }
    catch {
        return;
    }
    if (!event.session_id || (event.tool_name && !/AskUserQuestion$/.test(event.tool_name)))
        return;
    const { root } = gitInfo(event.cwd || process.cwd());
    if (!planFilesEnabled(root))
        return;
    recordAnswers(root, event.session_id, answersFromEvent(event));
}

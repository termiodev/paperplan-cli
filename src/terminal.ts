// Claude Code shows its own approval prompt while the paperplan hook waits. When the person at the
// keyboard answers it first, Claude Code stops the hook and paperplan never hears about it. These
// hooks close that gap:
//
//   PostToolUse ExitPlanMode   approved at the keyboard: record it in paperplan, or, if the team
//                              requires a teammate, block edits until one approves
//   PreToolUse  Edit|Write...  the block for those teams
//   Stop                       the turn ended with the plan still waiting: it wasn't approved
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { api } from "./api.ts";
import { configPath, readConfig, type Config } from "./config.ts";
import { feedbackMessage } from "./output.ts";
import { planFilesEnabled, writePlanFile } from "./planfile.ts";
import { readStdin } from "./stdin.ts";

export type Waiting = {
  session: string;
  id: string;
  version: number;
  url: string;
  pid: number;
  terminalApproval: boolean;
  root: string;
  plan: string;
  branch: string | null;
  repo: string | null;
  started: string;
};
type Blocked = { session: string; id: string; version: number; url: string };

const log = (msg: string) => process.stderr.write(`paperplan: ${msg}\n`);
const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);

function stateDir(): string {
  const dir = join(dirname(configPath()), "waiting");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
const waitingPath = (session: string) => join(stateDir(), `${safe(session)}.json`);
const blockedPath = (session: string) => join(stateDir(), `blocked-${safe(session)}.json`);

function read<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}
const remove = (path: string) => {
  try {
    rmSync(path, { force: true });
  } catch {
    /* gone */
  }
};

export function saveWaiting(w: Waiting): void {
  writeFileSync(waitingPath(w.session), JSON.stringify(w), { mode: 0o600 });
}
export function clearWaiting(session: string | undefined): void {
  if (session) remove(waitingPath(session));
}
export const loadWaiting = (session: string) => read<Waiting>(waitingPath(session));
export const loadBlocked = (session: string) => read<Blocked>(blockedPath(session));

function alive(pid: number): boolean {
  if (!pid || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
function stop(pid: number): void {
  if (alive(pid)) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
}

async function report(config: Config, w: Waiting, decision: "approve" | "changes", message: string) {
  return api<{ recorded: boolean; terminal_approval?: boolean; error?: string }>(config, `/api/plans/${w.id}/terminal`, {
    body: { decision, version: w.version, message },
    timeoutMs: 8_000,
  });
}

function keepFile(w: Waiting, status: "approved" | "changes_requested", reviewer: string | null, message: string | null) {
  if (!planFilesEnabled(w.root)) return;
  try {
    const path = writePlanFile(w.root, { id: w.id, url: w.url, version: w.version, plan: w.plan, branch: w.branch, repo: w.repo, sessionId: w.session, review: { status, reviewer, message } });
    log(`plan saved to ${path}`);
  } catch {
    /* the file is a convenience */
  }
}

async function event(): Promise<{ session_id?: string; tool_name?: string; source?: string }> {
  try {
    return JSON.parse((await readStdin(3000)) || "{}");
  } catch {
    return {};
  }
}

// PostToolUse on ExitPlanMode: the plan went ahead. If paperplan was still waiting, it was approved at the keyboard.
export async function afterPlan(): Promise<void> {
  const e = await event();
  if (!e.session_id) return;
  const w = loadWaiting(e.session_id);
  if (!w) return;
  stop(w.pid);
  clearWaiting(e.session_id);
  const config = readConfig();
  if (!config.token) return;

  if (!w.terminalApproval) {
    writeFileSync(blockedPath(w.session), JSON.stringify({ session: w.session, id: w.id, version: w.version, url: w.url } satisfies Blocked), { mode: 0o600 });
    log(`your team requires a teammate's approval, so edits wait for the review: ${w.url}`);
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PostToolUse",
          additionalContext:
            `This team requires a teammate to approve plans in paperplan before any code changes, and this plan was only approved at the keyboard. ` +
            `File edits stay blocked until a teammate approves it at ${w.url}. Tell the user the plan is waiting for review there, and don't try to work around the block.`,
        },
      }) + "\n",
    );
    return;
  }
  try {
    const r = await report(config, w, "approve", "Approved in the terminal");
    if (r.recorded) {
      log(`approved in the terminal, recorded in paperplan: ${w.url}`);
      keepFile(w, "approved", config.user ? `${config.user} in the terminal` : "in the terminal", null);
    }
  } catch (err) {
    log(`could not tell paperplan the plan was approved in the terminal (${(err as Error).message}).`);
  }
}

// PreToolUse on file edits, only for teams that require a teammate: holds edits until the plan is approved.
export async function gate(): Promise<void> {
  const e = await event();
  if (!e.session_id) return;
  const b = loadBlocked(e.session_id);
  if (!b) return;
  const config = readConfig();
  const deny = (reason: string) =>
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }) + "\n");
  type D =
    | { status: "pending" | "superseded" }
    | { status: "approved"; reviewer?: string }
    | { status: "changes_requested"; reviewer?: string; message?: string | null; comments?: Array<{ line: number | null; body: string; author?: string }> };
  let d: D;
  try {
    d = await api<D>(config, `/api/plans/${b.id}/decision?version=${b.version}&wait=0`, { timeoutMs: 8_000 });
  } catch (err) {
    // Never lock someone out of their own editor because paperplan can't be reached.
    log(`could not check the review (${(err as Error).message}), so this edit is not held.`);
    return;
  }
  if (d.status === "approved" || d.status === "superseded") {
    remove(blockedPath(b.session));
    return;
  }
  if (d.status === "changes_requested") {
    remove(blockedPath(b.session));
    deny(`${feedbackMessage(d, b.url)}\nDon't edit files yet: enter plan mode and present the revised plan.`);
    return;
  }
  deny(
    `This plan is waiting for a teammate's approval in paperplan: ${b.url}. ` +
      `The team doesn't allow approving plans in the terminal, so don't edit files yet. Tell the user it's waiting for review.`,
  );
}

// Stop: the turn ended while paperplan was still waiting, so the plan wasn't approved at the keyboard.
export async function afterTurn(): Promise<void> {
  const e = await event();
  if (!e.session_id) return;
  const w = loadWaiting(e.session_id);
  if (!w) return;
  await closeUnapproved(w, "Not approved in the terminal");
}

async function closeUnapproved(w: Waiting, message: string) {
  stop(w.pid);
  clearWaiting(w.session);
  const config = readConfig();
  if (!config.token) return;
  try {
    const r = await report(config, w, "changes", message);
    if (r.recorded) keepFile(w, "changes_requested", config.user ? `${config.user} in the terminal` : "in the terminal", null);
  } catch {
    /* paperplan keeps it waiting; a teammate can still close it */
  }
}

// Session start: plans left waiting by a session that is gone, for example Claude Code was closed.
export async function closeAbandoned(maxMs = 4_000): Promise<void> {
  const dir = join(dirname(configPath()), "waiting");
  if (!existsSync(dir)) return;
  const deadline = Date.now() + maxMs;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json") || name.startsWith("blocked-")) continue;
    if (Date.now() > deadline) break;
    const path = join(dir, name);
    const w = read<Waiting>(path);
    if (!w) {
      remove(path);
      continue;
    }
    const age = Date.now() - statSync(path).mtimeMs;
    if (alive(w.pid) || age < 60_000) continue;
    await closeUnapproved(w, "The session ended before anyone decided");
  }
}

// After a repo's first approved plan: once, suggest bringing the team in with /paperplan:setup-team,
// unless the project already recommends the plugin. Shown at the next session start, then never again.
const tipPath = (root: string) => join(stateDir(), `team-tip-${safe(root.replace(/^\/+/, ""))}.json`);

export function teamTipAfterApproval(root: string): void {
  try {
    if (projectRecommendsPlugin(root) || existsSync(tipPath(root))) return;
    writeFileSync(tipPath(root), JSON.stringify({ state: "pending" }), { mode: 0o600 });
    log("tip: run /paperplan:setup-team (or `npx paperplan init --plugin`) and commit .claude/settings.json, so teammates who open this repo get paperplan too.");
  } catch {
    /* a tip is never worth failing for */
  }
}

export function takeTeamTip(root: string): string | null {
  try {
    const t = read<{ state: string }>(tipPath(root));
    if (!t || t.state !== "pending") return null;
    writeFileSync(tipPath(root), JSON.stringify({ state: "shown" }), { mode: 0o600 });
    if (projectRecommendsPlugin(root)) return null;
    return (
      "A plan in this repository was approved in paperplan. Once, when it fits naturally (not in the middle of other work), " +
      "mention that running /paperplan:setup-team and committing .claude/settings.json makes Claude Code offer the paperplan plugin to every teammate who opens this repo, so their plans reach the same inbox. Don't repeat it."
    );
  } catch {
    return null;
  }
}

function projectRecommendsPlugin(root: string): boolean {
  try {
    return /paperplan@paperplan/.test(readFileSync(join(root, ".claude", "settings.json"), "utf8"));
  } catch {
    return false;
  }
}

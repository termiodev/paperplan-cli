import { readFileSync } from "node:fs";
import { readStdin } from "./stdin.ts";
import { clearWaiting, saveWaiting, teamTipAfterApproval } from "./terminal.ts";
import { api, ApiError } from "./api.ts";
import { readConfig } from "./config.ts";
import { gitInfo } from "./git.ts";
import { redact } from "./redact.ts";
import { claudeAllow, claudeDeny, type Decision } from "./output.ts";
import { planFilesEnabled, sessionAnswers, withAnswers, writePlanFile, type Review } from "./planfile.ts";

type HookInput = {
  session_id?: string;
  cwd?: string;
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: { plan?: string; planFilePath?: string; [key: string]: unknown };
};

type Created = { id: string; version: number; url: string; terminal_approval?: boolean; share_url?: string; solo?: boolean };
type DecisionResponse =
  | { status: "pending" }
  | { status: "approved"; reviewer?: string; message?: string | null }
  | { status: "changes_requested"; reviewer?: string; message?: string | null; comments?: Array<{ line: number | null; body: string; author?: string }> }
  | { status: "superseded" };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (msg: string) => process.stderr.write(`paperplan: ${msg}\n`);


// The hook handler. Any failure exits quietly with no output,
// so Claude Code falls back to its normal approval prompt in the terminal.
export async function wait(): Promise<void> {
  const raw = await readStdin();
  let input: HookInput;
  try {
    input = JSON.parse(raw || "{}");
  } catch {
    return;
  }
  if (input.tool_name && input.tool_name !== "ExitPlanMode") return;

  let plan = input.tool_input?.plan ?? "";
  if (!plan && input.tool_input?.planFilePath) {
    try {
      plan = readFileSync(input.tool_input.planFilePath, "utf8");
    } catch {
      /* ignore */
    }
  }
  if (!plan.trim()) return;

  const config = readConfig();
  if (!config.token) {
    log("not logged in, so this plan is reviewed in the terminal. Run `paperplan login` to use your inbox.");
    return;
  }

  const cwd = input.cwd || process.cwd();
  const git = gitInfo(cwd);
  const clean = redact(plan);
  const files = planFilesEnabled(git.root);
  // Answers given while planning go along with the plan, so reviewers see the why.
  const markdown = files ? withAnswers(clean.text, sessionAnswers(git.root, input.session_id)) : clean.text;

  const keep = (review: Omit<Review, "at" | "version">) => {
    if (!files) return;
    try {
      const path = writePlanFile(git.root, {
        id: created.id,
        url: created.url,
        version: created.version,
        plan: clean.text,
        branch: git.branch,
        repo: git.repo,
        sessionId: input.session_id,
        review,
      });
      log(`plan saved to ${path}`);
    } catch (err) {
      log(`could not save the plan file (${(err as Error).message}).`);
    }
  };

  let created: Created;
  try {
    created = await api<Created>(config, "/api/plans", {
      body: {
        markdown,
        session_id: input.session_id ?? null,
        agent: "claude-code",
        repo: git.repo,
        branch: git.branch,
        project: git.project,
      },
      timeoutMs: 15_000,
    });
  } catch (err) {
    log(`could not reach ${config.server} (${(err as Error).message}). Falling back to the terminal prompt.`);
    return;
  }
  // Remember the wait, so the plugin can tell paperplan if the plan is answered at the keyboard instead.
  const session = input.session_id;
  if (session) {
    try {
      saveWaiting({
        session,
        id: created.id,
        version: created.version,
        url: created.url,
        pid: process.pid,
        terminalApproval: created.terminal_approval !== false,
        root: git.root,
        plan: clean.text,
        branch: git.branch,
        repo: git.repo,
        started: new Date().toISOString(),
      });
    } catch {
      /* only used to tidy up afterwards */
    }
  }
  const done = () => clearWaiting(session);
  log(`plan sent for review: ${created.url}${clean.count ? ` (${clean.count} secret-looking values removed)` : ""}`);
  if (created.solo && created.share_url) log(`no one else is on your team yet. Send this link to whoever should review it, no account needed: ${created.share_url}`);

  let failures = 0;
  while (true) {
    let res: DecisionResponse;
    try {
      res = await api<DecisionResponse>(config, `/api/plans/${created.id}/decision?version=${created.version}&wait=20`, { timeoutMs: 40_000 });
      failures = 0;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404)) {
        log(`review stopped (${err.message}). Falling back to the terminal prompt.`);
        done();
        return;
      }
      failures++;
      // About ten minutes of continuous network failure: give control back to the terminal.
      if (failures > 40) {
        log("lost contact with paperplan. Falling back to the terminal prompt.");
        done();
        return;
      }
      await sleep(15_000);
      continue;
    }
    if (res.status === "pending") continue;
    if (res.status === "superseded") {
      done();
      return;
    }
    if (res.status === "approved") {
      log(`approved${res.reviewer ? ` by ${res.reviewer}` : ""}.`);
      keep({ status: "approved", reviewer: res.reviewer ?? null, message: res.message ?? null });
      teamTipAfterApproval(git.root);
      done();
      process.stdout.write(claudeAllow(input.tool_input ?? {}) + "\n");
      return;
    }
    if (res.status === "changes_requested") {
      log(`changes requested${res.reviewer ? ` by ${res.reviewer}` : ""}. Sending the feedback to the agent.`);
      keep({ status: "changes_requested", reviewer: res.reviewer ?? null, message: res.message ?? null, comments: res.comments ?? [] });
      done();
      process.stdout.write(claudeDeny(res as Extract<Decision, { status: "changes_requested" }>, created.url) + "\n");
      return;
    }
  }
}

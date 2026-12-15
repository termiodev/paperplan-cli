import { readFileSync } from "node:fs";
import { api, ApiError } from "./api.ts";
import { readConfig } from "./config.ts";
import { gitInfo } from "./git.ts";
import { redact } from "./redact.ts";
import { claudeAllow, claudeDeny, type Decision } from "./output.ts";

type HookInput = {
  session_id?: string;
  cwd?: string;
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: { plan?: string; planFilePath?: string; [key: string]: unknown };
};

type Created = { id: string; version: number; url: string };
type DecisionResponse =
  | { status: "pending" }
  | { status: "approved"; reviewer?: string; message?: string | null }
  | { status: "changes_requested"; reviewer?: string; message?: string | null; comments?: Array<{ line: number | null; body: string; author?: string }> }
  | { status: "superseded" };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (msg: string) => process.stderr.write(`paperplan: ${msg}\n`);

async function readStdin(timeoutMs = 5000): Promise<string> {
  if (process.stdin.isTTY) return "";
  return await new Promise((resolve) => {
    let data = "";
    const timer = setTimeout(() => resolve(data), timeoutMs);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", () => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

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

  let created: Created;
  try {
    created = await api<Created>(config, "/api/plans", {
      body: {
        markdown: clean.text,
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
  log(`plan sent for review: ${created.url}${clean.count ? ` (${clean.count} secret-looking values removed)` : ""}`);

  let failures = 0;
  while (true) {
    let res: DecisionResponse;
    try {
      res = await api<DecisionResponse>(config, `/api/plans/${created.id}/decision?version=${created.version}&wait=20`, { timeoutMs: 40_000 });
      failures = 0;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404)) {
        log(`review stopped (${err.message}). Falling back to the terminal prompt.`);
        return;
      }
      failures++;
      // About ten minutes of continuous network failure: give control back to the terminal.
      if (failures > 40) {
        log("lost contact with paperplan. Falling back to the terminal prompt.");
        return;
      }
      await sleep(15_000);
      continue;
    }
    if (res.status === "pending") continue;
    if (res.status === "superseded") return;
    if (res.status === "approved") {
      log(`approved${res.reviewer ? ` by ${res.reviewer}` : ""}.`);
      process.stdout.write(claudeAllow(input.tool_input ?? {}) + "\n");
      return;
    }
    if (res.status === "changes_requested") {
      log(`changes requested${res.reviewer ? ` by ${res.reviewer}` : ""}. Sending the feedback to the agent.`);
      process.stdout.write(claudeDeny(res as Extract<Decision, { status: "changes_requested" }>, created.url) + "\n");
      return;
    }
  }
}

import { readStdin } from "./stdin.ts";
import { closeAbandoned, takeTeamTip } from "./terminal.ts";
import { gitInfo } from "./git.ts";
import { latestApprovedPlan, planFilesEnabled } from "./planfile.ts";
import { api, ApiError } from "./api.ts";
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { readConfig, writeConfig, clearConfig, configPath, type Config } from "./config.ts";

type DeviceStart = { device_code: string; user_code: string; verification_url: string; interval: number; expires_in: number };
type TokenResponse = { token: string; user: string; org: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Pending = { server: string; device_code: string; user_code: string; verification_url: string; interval: number; expires_at: number };

function pendingPath(): string {
  return join(dirname(configPath()), "pending-login.json");
}

async function startDevice(config: Config): Promise<Pending> {
  const start = await api<DeviceStart>(config, "/api/cli/device", { method: "POST", body: {}, auth: false });
  return { server: config.server, ...start, expires_at: Date.now() + start.expires_in * 1000 };
}

async function pollDevice(config: Config, p: Pending): Promise<TokenResponse> {
  while (Date.now() < p.expires_at) {
    await sleep(p.interval * 1000);
    try {
      return await api<TokenResponse>(config, "/api/cli/token", { method: "POST", body: { device_code: p.device_code }, auth: false });
    } catch (err) {
      if (err instanceof ApiError && err.status === 428) continue; // still pending
      throw err;
    }
  }
  throw new Error("The login code expired. Run `paperplan login` again.");
}

function saved(config: Config, res: TokenResponse) {
  writeConfig({ server: config.server, token: res.token, user: res.user, org: res.org });
  console.log(`\nLogged in as ${res.user} (${res.org}). Saved to ${configPath()}`);
}

// Plain `login` prints the link and waits. `--start` prints it and exits, and `--finish` waits for the
// approval, so an agent such as Claude Code can show the link before it starts waiting.
export async function login(server?: string, mode: "both" | "start" | "finish" = "both"): Promise<void> {
  const config = readConfig();
  if (server) config.server = server.replace(/\/$/, "");

  if (mode === "finish") {
    if (!existsSync(pendingPath())) throw new Error("No login in progress. Run `paperplan login --start` first.");
    const p = JSON.parse(readFileSync(pendingPath(), "utf8")) as Pending;
    config.server = p.server;
    try {
      saved(config, await pollDevice(config, p));
    } finally {
      rmSync(pendingPath(), { force: true });
    }
    return;
  }

  const p = await startDevice(config);
  console.log("\nTo connect this machine to paperplan, open:\n");
  console.log(`  ${p.verification_url}\n`);
  console.log(`and confirm the code  ${p.user_code}\n`);
  if (mode === "start") {
    mkdirSync(dirname(pendingPath()), { recursive: true, mode: 0o700 });
    writeFileSync(pendingPath(), JSON.stringify(p), { mode: 0o600 });
    console.log("Then run `paperplan login --finish`.");
    return;
  }
  console.log("Waiting for you to approve in the browser...");
  saved(config, await pollDevice(config, p));
  console.log("Next: run `paperplan init` inside a project to send its plans for review.");
}

// Printed into Claude Code's context at session start by the plugin. Silent when all is well.
export async function hint(cwdArg?: string): Promise<void> {
  let event: { cwd?: string; source?: string } = {};
  try {
    event = JSON.parse((await readStdin(1000)) || "{}");
  } catch {
    /* no event */
  }
  const cwd = cwdArg ?? event.cwd ?? process.cwd();
  const notes: string[] = [];
  if (!readConfig().token) {
    notes.push("The paperplan plugin is installed but this machine isn't connected to a paperplan account, so plans are approved in the terminal as usual. If the user asks about paperplan or plan review, suggest running /paperplan:login.");
  }
  const project = join(cwd, ".claude", "settings.json");
  if (existsSync(project) && /paperplan(@latest)? wait/.test(readFileSync(project, "utf8"))) {
    notes.push("This project's .claude/settings.json also has the paperplan hook, so each plan would be sent twice. Suggest removing the PermissionRequest hook that runs `paperplan wait` from that file and keeping the plugin.");
  }
  // Plans left waiting by a session that is gone stop waiting in the inbox.
  if (readConfig().token) {
    try {
      await closeAbandoned();
    } catch {
      /* never block a session */
    }
  }
  // After a compaction, a resume or a fresh session, point Claude back at the approved plan.
  try {
    const git = gitInfo(cwd);
    const tip = readConfig().token ? takeTeamTip(git.root) : null;
    if (tip) notes.push(tip);
    if (planFilesEnabled(git.root)) {
      const continuing = event.source === "compact" || event.source === "resume";
      const plan = latestApprovedPlan(git.root, git.branch, continuing ? 30 : 7);
      if (plan) {
        const by = plan.approvedBy ? ` by ${plan.approvedBy}` : "";
        notes.push(
          `This branch has a plan approved in paperplan${by}: ${plan.path} ("${plan.title}", version ${plan.version}). ` +
            "It holds the approved steps, the decisions made while planning and the reviewers' comments. " +
            (continuing
              ? "Read it before you continue, and stick to the approved plan."
              : "If the user's task continues that work, read it first and stick to the approved plan."),
        );
      }
    }
  } catch {
    /* never block a session */
  }
  if (notes.length) console.log(notes.join("\n"));
}

export async function status(): Promise<void> {
  const config = readConfig();
  if (!config.token) {
    console.log(`Not logged in. Server: ${config.server}\nRun \`paperplan login\`.`);
    return;
  }
  const me = await api<{ user: string; org: string }>(config, "/api/cli/whoami");
  console.log(`Logged in as ${me.user} in ${me.org}\nServer: ${config.server}`);
}

export function logout(): void {
  clearConfig();
  console.log("Logged out. The token was removed from this machine.");
}

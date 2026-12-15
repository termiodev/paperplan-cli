import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { readConfig } from "./config.ts";

// Plans can wait for a reviewer for up to four days.
export const HOOK_TIMEOUT_SECONDS = 345_600;

export const AGENT_RULE = `Before you change code for any task that touches more than one file, write a step-by-step implementation plan in Markdown (a title line, then the steps and the files you will change) and call the paperplan \`submit_plan\` tool with it. Do not edit files until the tool says the plan is approved. If changes are requested, revise the plan with the feedback and submit it again. While the review is pending, call \`check_review\` to keep waiting.`;

type HookEntry = { type: string; command: string; timeout?: number };
type Matcher = { matcher?: string; hooks: HookEntry[] };
type Settings = { hooks?: Record<string, Matcher[]> } & Record<string, unknown>;

function onPath(bin: string): boolean {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", [bin], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function hookCommand(): string {
  return onPath("paperplan") ? "paperplan wait" : "npx -y paperplan@latest wait";
}

function mcpCommand(): { command: string; args: string[] } {
  return onPath("paperplan") ? { command: "paperplan", args: ["mcp"] } : { command: "npx", args: ["-y", "paperplan@latest", "mcp"] };
}

function readJsonFile<T>(file: string, fallback: T): T {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    throw new Error(`${file} is not valid JSON. Fix it and run init again.`);
  }
}

function writeJsonFile(file: string, data: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}

// ---- Claude Code: a real blocking gate through the PermissionRequest hook ----

export function addHook(settings: Settings, command: string): { settings: Settings; changed: boolean } {
  const hooks = settings.hooks ?? {};
  const list = hooks.PermissionRequest ?? [];
  const already = list.some((m) => m.matcher === "ExitPlanMode" && m.hooks?.some((h) => h.command.includes("paperplan")));
  if (already) return { settings, changed: false };
  list.push({ matcher: "ExitPlanMode", hooks: [{ type: "command", command, timeout: HOOK_TIMEOUT_SECONDS }] });
  return { settings: { ...settings, hooks: { ...hooks, PermissionRequest: list } }, changed: true };
}

function setupClaude(cwd: string, global: boolean): string {
  const file = global ? join(homedir(), ".claude", "settings.json") : join(cwd, ".claude", "settings.json");
  const { settings, changed } = addHook(readJsonFile<Settings>(file, {}), hookCommand());
  if (changed) writeJsonFile(file, settings);
  return `${changed ? "Added the plan-review hook to" : "Already set up in"} ${file}`;
}

// ---- Claude Code plugin: recommend it to everyone who opens this project ----

export const PLUGIN_REPO = "termiodev/paperplan-cli";

export function addPluginRecommendation(settings: Settings): { settings: Settings; changed: boolean } {
  const markets = (settings.extraKnownMarketplaces ?? {}) as Record<string, unknown>;
  const enabled = (settings.enabledPlugins ?? {}) as Record<string, boolean>;
  if (markets.paperplan && enabled["paperplan@paperplan"]) return { settings, changed: false };
  return {
    settings: {
      ...settings,
      extraKnownMarketplaces: { ...markets, paperplan: { source: { source: "github", repo: PLUGIN_REPO } } },
      enabledPlugins: { ...enabled, "paperplan@paperplan": true },
    },
    changed: true,
  };
}

function setupClaudePlugin(cwd: string): string {
  const file = join(cwd, ".claude", "settings.json");
  const { settings, changed } = addPluginRecommendation(readJsonFile<Settings>(file, {}));
  if (changed) writeJsonFile(file, settings);
  return `${changed ? "Recommended the paperplan plugin in" : "Plugin already recommended in"} ${file}. Teammates who trust the folder are asked to install it.`;
}

// ---- Cursor: MCP server plus an always-on project rule ----

export function addMcpServer(config: { mcpServers?: Record<string, unknown> }, server: { command: string; args: string[] }) {
  const servers = config.mcpServers ?? {};
  if (servers.paperplan) return { config, changed: false };
  return { config: { ...config, mcpServers: { ...servers, paperplan: server } }, changed: true };
}

function setupCursor(cwd: string): string {
  const file = join(cwd, ".cursor", "mcp.json");
  const { config, changed } = addMcpServer(readJsonFile(file, {}), mcpCommand());
  if (changed) writeJsonFile(file, config);
  const rule = join(cwd, ".cursor", "rules", "paperplan.mdc");
  if (!existsSync(rule)) {
    mkdirSync(dirname(rule), { recursive: true });
    writeFileSync(rule, `---\ndescription: Send implementation plans to paperplan for team approval\nalwaysApply: true\n---\n\n${AGENT_RULE}\n`);
  }
  return `Cursor: MCP server in ${file}, rule in ${rule}`;
}

// ---- Codex: MCP server in ~/.codex/config.toml plus an AGENTS.md instruction ----

export function codexToml(existing: string, server: { command: string; args: string[] }): { text: string; changed: boolean } {
  if (/^\s*\[mcp_servers\.paperplan\]/m.test(existing)) return { text: existing, changed: false };
  const block = [
    "",
    "[mcp_servers.paperplan]",
    `command = ${JSON.stringify(server.command)}`,
    `args = [${server.args.map((a) => JSON.stringify(a)).join(", ")}]`,
    "tool_timeout_sec = 120",
    "",
  ].join("\n");
  return { text: existing.replace(/\s*$/, "\n") + block, changed: true };
}

export function agentsMd(existing: string): { text: string; changed: boolean } {
  if (existing.includes("submit_plan")) return { text: existing, changed: false };
  const section = `\n## Plan review (paperplan)\n\n${AGENT_RULE}\n`;
  return { text: (existing ? existing.replace(/\s*$/, "\n") : "") + section, changed: true };
}

function setupCodex(cwd: string): string {
  const file = join(process.env.CODEX_HOME || join(homedir(), ".codex"), "config.toml");
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  const toml = codexToml(current, mcpCommand());
  if (toml.changed) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, toml.text);
  }
  const agents = join(cwd, "AGENTS.md");
  const md = agentsMd(existsSync(agents) ? readFileSync(agents, "utf8") : "");
  if (md.changed) writeFileSync(agents, md.text);
  return `Codex: MCP server in ${file}, instruction in ${agents}`;
}

// ---- Detection and entry point ----

export function detectAgents(cwd: string) {
  const home = homedir();
  return {
    claude: existsSync(join(cwd, ".claude")) || existsSync(join(home, ".claude")) || onPath("claude"),
    cursor: existsSync(join(cwd, ".cursor")) || existsSync(join(home, ".cursor")) || onPath("cursor"),
    codex: existsSync(join(process.env.CODEX_HOME || join(home, ".codex"))) || onPath("codex"),
  };
}

export function init(opts: { global?: boolean; cwd?: string; claude?: boolean; cursor?: boolean; codex?: boolean; all?: boolean; plugin?: boolean }): void {
  const cwd = opts.cwd ?? process.cwd();
  if (opts.plugin) {
    console.log(setupClaudePlugin(cwd));
    console.log("\nCommit .claude/settings.json. Each teammate runs /paperplan:login once in Claude Code.");
    return;
  }
  const explicit = opts.claude || opts.cursor || opts.codex || opts.all;
  const found = explicit ? { claude: !!(opts.claude || opts.all), cursor: !!(opts.cursor || opts.all), codex: !!(opts.codex || opts.all) } : detectAgents(cwd);
  if (!found.claude && !found.cursor && !found.codex) found.claude = true;

  const lines: string[] = [];
  if (found.claude) lines.push(setupClaude(cwd, !!opts.global));
  if (found.cursor) lines.push(setupCursor(cwd));
  if (found.codex) lines.push(setupCodex(cwd));
  console.log(lines.join("\n"));
  if (!explicit) console.log("\n(Set up the agents found on this machine. Use --claude, --cursor, --codex or --all to choose.)");

  if (!readConfig().token) {
    console.log("\nThis machine isn't logged in yet. Run `paperplan login` so plans reach your inbox.");
    console.log("Until then Claude Code asks for approval in the terminal as usual.");
  }
  if (!opts.global) {
    console.log("\nCommit .claude/, .cursor/ and AGENTS.md so teammates get the same setup. Each of them runs `paperplan login` once.");
  }
}

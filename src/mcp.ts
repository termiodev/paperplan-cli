import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { api, ApiError } from "./api.ts";
import { readConfig } from "./config.ts";
import { gitInfo } from "./git.ts";
import { redact } from "./redact.ts";
import { feedbackMessage } from "./output.ts";

// A Model Context Protocol server over stdio, for agents without plan hooks
// (Cursor, Codex, Copilot, Gemini CLI, Windsurf...). Tools:
//   submit_plan(plan)              sends a plan for review and waits a while for the decision
//   check_review(plan_id, version) keeps waiting for the decision
// MCP clients time out long tool calls, so each call waits at most PAPERPLAN_MCP_WAIT seconds
// (default 45) and tells the agent to call check_review again while the review is pending.

const PROTOCOL = "2025-06-18";
const VERSION = "0.6.0";
const sessionId = `mcp-${randomUUID()}`;
let clientName = "mcp";

type Decision =
  | { status: "pending" }
  | { status: "superseded" }
  | { status: "approved"; reviewer?: string; message?: string | null }
  | { status: "changes_requested"; reviewer?: string; message?: string | null; comments?: Array<{ line: number | null; body: string; author?: string }> };

const TOOLS = [
  {
    name: "submit_plan",
    description:
      "Send your implementation plan to the team's paperplan inbox for approval before changing any code. Returns the decision, or tells you to call check_review while the review is pending. Do not edit files until the plan is approved. If changes are requested, revise the plan with the feedback and submit it again.",
    inputSchema: {
      type: "object",
      properties: {
        plan: { type: "string", description: "The full plan in Markdown: a title line, then the steps and the files you will change." },
      },
      required: ["plan"],
    },
  },
  {
    name: "check_review",
    description: "Wait for the team's decision on a plan you submitted. Call it again while the result says the review is still pending.",
    inputSchema: {
      type: "object",
      properties: {
        plan_id: { type: "string" },
        version: { type: "number" },
      },
      required: ["plan_id", "version"],
    },
  },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(planId: string, version: number, url: string): Promise<string> {
  const config = readConfig();
  const budget = Math.min(Math.max(Number(process.env.PAPERPLAN_MCP_WAIT || 45), 5), 600) * 1000;
  const deadline = Date.now() + budget;
  while (Date.now() < deadline) {
    const wait = Math.min(20, Math.ceil((deadline - Date.now()) / 1000));
    let d: Decision;
    try {
      d = await api<Decision>(config, `/api/plans/${planId}/decision?version=${version}&wait=${wait}`, { timeoutMs: (wait + 15) * 1000 });
    } catch (err) {
      if (err instanceof ApiError && err.status < 500) return `paperplan error: ${err.message}`;
      await sleep(3000);
      continue;
    }
    if (d.status === "approved") {
      return [`The plan was approved${d.reviewer ? ` by ${d.reviewer}` : ""}. Go ahead and implement it as written.`, d.message ? `Reviewer note: ${d.message}` : ""]
        .filter(Boolean)
        .join("\n");
    }
    if (d.status === "changes_requested") return feedbackMessage(d, url);
    if (d.status === "superseded") return "This plan version was replaced by a newer submission. Wait for the decision on the newest version.";
  }
  return `The plan is still waiting for review at ${url}. Do not start implementing. Call check_review with plan_id "${planId}" and version ${version} to keep waiting.`;
}

async function callTool(name: string, args: Record<string, unknown>): Promise<string> {
  const config = readConfig();
  if (!config.token) return "paperplan isn't connected on this machine. Ask the user to run `npx paperplan login`, then submit the plan again.";
  if (name === "submit_plan") {
    const plan = typeof args.plan === "string" ? args.plan : "";
    if (!plan.trim()) return "The plan is empty. Write the plan in Markdown and call submit_plan again.";
    const git = gitInfo(process.cwd());
    const clean = redact(plan);
    let created: { id: string; version: number; url: string; share_url?: string; solo?: boolean };
    try {
      created = await api(config, "/api/plans", {
        body: { markdown: clean.text, session_id: sessionId, agent: process.env.PAPERPLAN_AGENT || clientName, repo: git.repo, branch: git.branch, project: git.project },
        timeoutMs: 15_000,
      });
    } catch (err) {
      return `paperplan couldn't receive the plan (${(err as Error).message}). Ask the user how to proceed.`;
    }
    const solo = created.solo && created.share_url
      ? `\n\nNo one else is on the user's paperplan team yet. Tell the user they can send this link to whoever should review the plan; that person needs no account: ${created.share_url}`
      : "";
    const result = await waitFor(created.id, created.version, created.url);
    return `Submitted for review: ${created.url} (plan_id "${created.id}", version ${created.version}).${solo}\n\n${result}`;
  }
  if (name === "check_review") {
    const planId = String(args.plan_id ?? "");
    const version = Number(args.version ?? 1);
    if (!/^[0-9a-f-]{36}$/i.test(planId)) return "plan_id must be the id returned by submit_plan.";
    return waitFor(planId, version, `${config.server}/plans/${planId}`);
  }
  throw new Error(`Unknown tool: ${name}`);
}

type Request = { jsonrpc: "2.0"; id?: number | string; method: string; params?: Record<string, unknown> };

function send(msg: unknown) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

export async function handle(req: Request): Promise<unknown | undefined> {
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: req.id, result });
  switch (req.method) {
    case "initialize": {
      const info = (req.params?.clientInfo as { name?: string } | undefined)?.name;
      if (info) clientName = info.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").slice(0, 40);
      return reply({
        protocolVersion: (req.params?.protocolVersion as string) || PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: "paperplan", version: VERSION },
        instructions: "Before editing code, call submit_plan with your plan and wait for approval.",
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call": {
      const name = String(req.params?.name ?? "");
      const args = (req.params?.arguments as Record<string, unknown>) ?? {};
      try {
        const text = await callTool(name, args);
        return reply({ content: [{ type: "text", text }], isError: false });
      } catch (err) {
        return reply({ content: [{ type: "text", text: (err as Error).message }], isError: true });
      }
    }
    default:
      if (req.id === undefined) return undefined; // notification
      return { jsonrpc: "2.0", id: req.id, error: { code: -32601, message: `Method not found: ${req.method}` } };
  }
}

export function mcp(): Promise<void> {
  const rl = createInterface({ input: process.stdin });
  rl.on("line", async (line) => {
    if (!line.trim()) return;
    let req: Request;
    try {
      req = JSON.parse(line);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    const res = await handle(req);
    if (res !== undefined) send(res);
  });
  return new Promise((resolve) => rl.on("close", () => resolve()));
}

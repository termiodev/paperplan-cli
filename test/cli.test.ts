import { test } from "node:test";
import assert from "node:assert/strict";
import { redact } from "../src/redact.ts";
import { parseRemote } from "../src/git.ts";
import { claudeAllow, claudeDeny, feedbackMessage } from "../src/output.ts";
import { addHook, HOOK_TIMEOUT_SECONDS } from "../src/init.ts";

test("redact removes common secrets and keeps normal text", () => {
  const input = [
    "Add STRIPE_SECRET_KEY=sk_live_abcdefghijklmnop1234 to .env",
    "use token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    "connect to postgres://admin:hunter22@db.example.com:5432/app",
    "Update src/components/Button.tsx",
  ].join("\n");
  const { text, count } = redact(input);
  assert.ok(!text.includes("sk_live_abcdefghijklmnop1234"));
  assert.ok(!text.includes("ghp_abcdefghijklmnopqrstuvwxyz0123456789"));
  assert.ok(!text.includes("hunter22"));
  assert.ok(text.includes("src/components/Button.tsx"));
  assert.ok(count >= 3);
});

test("parseRemote handles ssh and https remotes", () => {
  assert.equal(parseRemote("git@github.com:acme/web-app.git"), "acme/web-app");
  assert.equal(parseRemote("https://github.com/acme/web-app.git"), "acme/web-app");
  assert.equal(parseRemote("https://x-access-token:abc@github.com/acme/web-app"), "acme/web-app");
  assert.equal(parseRemote(null), null);
});

test("allow output matches the Claude Code PermissionRequest format", () => {
  const out = JSON.parse(claudeAllow({ plan: "# Add rate limits" }));
  assert.equal(out.hookSpecificOutput.hookEventName, "PermissionRequest");
  assert.equal(out.hookSpecificOutput.decision.behavior, "allow");
  // ExitPlanMode ignores an allow without updatedInput
  assert.deepEqual(out.hookSpecificOutput.decision.updatedInput, { plan: "# Add rate limits" });
  assert.equal(out.hookSpecificOutput.decision.updatedPermissions[0].mode, "default");
});

test("deny output carries reviewer feedback and line comments", () => {
  const d = { status: "changes_requested" as const, reviewer: "anna", message: "Skip the migration for now", comments: [{ line: 4, body: "Use the existing client", author: "erik" }] };
  const out = JSON.parse(claudeDeny(d, "https://paperplan.ai/plans/1"));
  assert.equal(out.hookSpecificOutput.decision.behavior, "deny");
  const msg: string = out.hookSpecificOutput.decision.message;
  assert.match(msg, /anna/);
  assert.match(msg, /Skip the migration/);
  assert.match(msg, /line 4, erik/);
  assert.match(feedbackMessage(d), /Revise the plan/);
});

test("addHook adds one ExitPlanMode hook and keeps other settings", () => {
  const settings = { model: "opus", hooks: { PostToolUse: [{ matcher: "Write", hooks: [{ type: "command", command: "prettier" }] }] } };
  const first = addHook(settings, "paperplan wait");
  assert.equal(first.changed, true);
  assert.equal((first.settings as any).model, "opus");
  assert.equal(first.settings.hooks!.PostToolUse.length, 1);
  const pr = first.settings.hooks!.PermissionRequest[0];
  assert.equal(pr.matcher, "ExitPlanMode");
  assert.equal(pr.hooks[0].timeout, HOOK_TIMEOUT_SECONDS);
  const second = addHook(first.settings, "paperplan wait");
  assert.equal(second.changed, false);
});

import { addMcpServer, codexToml, agentsMd } from "../src/init.ts";
import { handle } from "../src/mcp.ts";

test("Cursor MCP config is merged once", () => {
  const first = addMcpServer({ mcpServers: { other: { command: "x" } } }, { command: "npx", args: ["-y", "paperplan@latest", "mcp"] });
  assert.equal(first.changed, true);
  assert.ok((first.config.mcpServers as any).other);
  assert.equal(addMcpServer(first.config, { command: "npx", args: [] }).changed, false);
});

test("Codex config.toml and AGENTS.md get one paperplan block", () => {
  const t = codexToml('model = "o5"\n', { command: "npx", args: ["-y", "paperplan@latest", "mcp"] });
  assert.match(t.text, /\[mcp_servers\.paperplan\]\ncommand = "npx"\nargs = \["-y", "paperplan@latest", "mcp"\]/);
  assert.match(t.text, /^model = "o5"/);
  assert.equal(codexToml(t.text, { command: "npx", args: [] }).changed, false);
  const a = agentsMd("# Project\n");
  assert.match(a.text, /submit_plan/);
  assert.equal(agentsMd(a.text).changed, false);
});

test("MCP server answers initialize and lists both tools", async () => {
  const init: any = await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "Cursor" } } });
  assert.equal(init.result.serverInfo.name, "paperplan");
  assert.ok(init.result.capabilities.tools);
  const list: any = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(list.result.tools.map((t: any) => t.name), ["submit_plan", "check_review"]);
  assert.equal(await handle({ jsonrpc: "2.0", method: "notifications/initialized" }), undefined);
  const bad: any = await handle({ jsonrpc: "2.0", id: 3, method: "nope" });
  assert.equal(bad.error.code, -32601);
});

test("plugin recommendation adds the marketplace and enables the plugin once", async () => {
  const { addPluginRecommendation, PLUGIN_REPO } = await import("../src/init.ts");
  const first = addPluginRecommendation({ permissions: { allow: ["Bash(ls)"] } });
  assert.equal(first.changed, true);
  const s = first.settings as Record<string, any>;
  assert.deepEqual(s.extraKnownMarketplaces.paperplan, { source: { source: "github", repo: PLUGIN_REPO } });
  assert.equal(s.enabledPlugins["paperplan@paperplan"], true);
  assert.deepEqual(s.permissions, { allow: ["Bash(ls)"] });
  assert.equal(addPluginRecommendation(first.settings).changed, false);
});

test("the Cursor rule and the skill carry the same instruction init writes", async () => {
  const { readFileSync } = await import("node:fs");
  const { AGENT_RULE } = await import("../src/init.ts");
  assert.ok(readFileSync(new URL("../rules/paperplan.mdc", import.meta.url), "utf8").includes(AGENT_RULE));
  assert.ok(readFileSync(new URL("../skills/plan-review/SKILL.md", import.meta.url), "utf8").includes(AGENT_RULE));
});

test("plan files: slug, answers and the rendered file", async () => {
  const { slugify, planTitle, answersFromEvent, withAnswers, renderPlanFile } = await import("../src/planfile.ts");
  assert.equal(planTitle("# Plan: Add rate limits to the API\n\n1. x"), "Add rate limits to the API");
  assert.equal(slugify("Lägg till Rate-limits för API:t!"), "lagg-till-rate-limits-for-api-t");
  assert.equal(slugify("!!!"), "plan");

  const pairs = answersFromEvent({
    tool_input: { questions: [{ question: "Which store?" }], answers: { "Which store?": "Redis", "Scope?": ["API", "Web"] } },
    tool_response: "ok",
  });
  assert.deepEqual(pairs, [{ question: "Which store?", answer: "Redis" }, { question: "Scope?", answer: "API, Web" }]);

  const answers = pairs.map((p) => ({ ...p, at: "2026-12-16T09:00:00.000Z" }));
  const sent = withAnswers("# Add rate limits\n\n1. Add middleware", answers);
  assert.match(sent, /## Decisions made while planning\n\n- \*\*Which store\?\*\* Redis/);
  assert.equal(withAnswers(sent, answers), sent, "never adds the section twice");

  const text = renderPlanFile({
    title: "Add rate limits",
    plan: "# Add rate limits\n\n1. Add middleware",
    status: "approved",
    version: 2,
    url: "https://paperplan.ai/plans/abc",
    branch: "feat/limits",
    repo: "acme/api",
    answers,
    reviews: [
      { version: 1, status: "changes_requested", reviewer: "anna", message: "Skip the migration", comments: [{ line: 4, body: "Use the existing client", author: "erik" }], at: "2026-12-16T09:40:00.000Z" },
      { version: 2, status: "approved", reviewer: "anna", at: "2026-12-16T10:00:00.000Z" },
    ],
  });
  assert.match(text, /^---\ntitle: Add rate limits\nstatus: approved\nversion: 2\napproved_by: anna\napproved_at: 2026-12-16T10:00:00.000Z\nrepo: acme\/api\nbranch: feat\/limits\n/);
  assert.match(text, /- Version 1, changes requested by anna \(2026-12-16 09:40 UTC\): Skip the migration\n  - Line 4, erik: Use the existing client/);
  assert.match(text, /- \*\*Scope\?\*\* API, Web/);
});

test("plan files: written on decisions, found again at session start, and can be turned off", async () => {
  const { mkdtempSync, readFileSync, existsSync, writeFileSync, mkdirSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { writePlanFile, recordAnswers, latestApprovedPlan, planFilesEnabled } = await import("../src/planfile.ts");
  const root = mkdtempSync(join(tmpdir(), "pp-files-"));
  const id = "1a2b3c4d-0000-0000-0000-000000000000";
  const base = { id, url: "https://paperplan.ai/plans/" + id, plan: "# Add rate limits\n\n1. Add middleware", branch: "feat/limits", repo: "acme/api", sessionId: "s1" };

  recordAnswers(root, "s1", [{ question: "Which store?", answer: "Redis" }]);
  const t1 = new Date("2026-12-16T09:40:00Z");
  const p1 = writePlanFile(root, { ...base, version: 1, review: { status: "changes_requested", reviewer: "anna", message: "Skip the migration" } }, t1);
  assert.equal(p1, join(".paperplan", "plans", "2026-12-16-add-rate-limits-1a2b3c4d.md"));
  const p2 = writePlanFile(root, { ...base, version: 2, plan: "# Rate limiting\n\n1. Add middleware\n2. Tests", review: { status: "approved", reviewer: "anna" } }, new Date("2026-12-16T10:00:00Z"));
  assert.equal(p2, p1, "same file across versions, even when the title changes");
  const text = readFileSync(join(root, p2), "utf8");
  assert.match(text, /status: approved/);
  assert.match(text, /2\. Tests/);
  assert.match(text, /Version 1, changes requested by anna/);
  assert.match(text, /\*\*Which store\?\*\* Redis/);
  assert.equal(readFileSync(join(root, ".paperplan", ".state", ".gitignore"), "utf8"), "*\n");

  const now = new Date("2026-12-17T08:00:00Z");
  assert.equal(latestApprovedPlan(root, "feat/limits", 7, now)?.path, p1);
  assert.equal(latestApprovedPlan(root, "main", 7, now), null);
  assert.equal(latestApprovedPlan(root, "feat/limits", 7, new Date("2027-01-30T00:00:00Z")), null);

  assert.equal(planFilesEnabled(root), true);
  mkdirSync(join(root, ".paperplan"), { recursive: true });
  writeFileSync(join(root, ".paperplan", "config.json"), '{"planFiles": false}');
  assert.equal(planFilesEnabled(root), false);
  process.env.PAPERPLAN_PLAN_FILES = "off";
  assert.equal(planFilesEnabled(mkdtempSync(join(tmpdir(), "pp-files-"))), false);
  delete process.env.PAPERPLAN_PLAN_FILES;
  assert.ok(existsSync(join(root, p1)));
});

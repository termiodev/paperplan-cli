// Keeps a plain Markdown copy of each reviewed plan in the repo, so the plan, the
// answers given while planning and the review survive compaction and new sessions.
//
//   .paperplan/plans/2026-12-16-add-rate-limits-1a2b3c4d.md   one file per plan, meant to be committed
//   .paperplan/.state/                                        local bookkeeping, ignored by git
//
// Turn it off with PAPERPLAN_PLAN_FILES=off, or {"planFiles": false} in .paperplan/config.json.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { redact } from "./redact.ts";

export type Answer = { question: string; answer: string; at: string };
export type Review = {
  version: number;
  status: "approved" | "changes_requested";
  reviewer?: string | null;
  message?: string | null;
  comments?: Array<{ line: number | null; body: string; author?: string }>;
  at: string;
};
type PlanState = { id: string; file: string; created: string; reviews: Review[] };

const PLANS = join(".paperplan", "plans");
const STATE = join(".paperplan", ".state");

export function planFilesEnabled(root: string): boolean {
  const env = (process.env.PAPERPLAN_PLAN_FILES ?? "").toLowerCase();
  if (["0", "off", "false", "no"].includes(env)) return false;
  try {
    const cfg = JSON.parse(readFileSync(join(root, ".paperplan", "config.json"), "utf8"));
    if (cfg && cfg.planFiles === false) return false;
  } catch {
    /* no config */
  }
  return true;
}

function stateDir(root: string): string {
  const dir = join(root, STATE);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, ".gitignore"), "*\n");
  }
  return dir;
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);

function readJson<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

// ---- Answers to Claude's questions (AskUserQuestion) ----

// Claude Code passes the questions and, once answered, an answers object that maps
// each question's text to the chosen label (or labels). Read it from wherever it is.
export function answersFromEvent(event: { tool_input?: unknown; tool_response?: unknown }): Array<{ question: string; answer: string }> {
  const out: Array<{ question: string; answer: string }> = [];
  const seen = new Set<string>();
  const take = (obj: unknown) => {
    if (!obj || typeof obj !== "object") return;
    const answers = (obj as { answers?: unknown }).answers;
    if (!answers || typeof answers !== "object") return;
    for (const [q, a] of Object.entries(answers as Record<string, unknown>)) {
      const answer = Array.isArray(a) ? a.map(String).join(", ") : a == null ? "" : String(a);
      const question = q.trim();
      if (!question || !answer.trim() || seen.has(question)) continue;
      seen.add(question);
      out.push({ question, answer: answer.trim() });
    }
  };
  take(event.tool_response);
  take(event.tool_input);
  if (typeof event.tool_response === "string") {
    try {
      take(JSON.parse(event.tool_response));
    } catch {
      /* plain text */
    }
  }
  return out;
}

export function recordAnswers(root: string, sessionId: string, pairs: Array<{ question: string; answer: string }>, now = new Date()): void {
  if (!pairs.length) return;
  const path = join(stateDir(root), `session-${safe(sessionId)}.json`);
  const list = readJson<Answer[]>(path, []);
  for (const raw of pairs) {
    // Answers end up on paperplan.ai and in a file that gets committed: strip secrets first.
    const p = { question: redact(raw.question).text, answer: redact(raw.answer).text };
    const existing = list.find((x) => x.question === p.question);
    if (existing) {
      existing.answer = p.answer;
      existing.at = now.toISOString();
    } else list.push({ ...p, at: now.toISOString() });
  }
  writeFileSync(path, JSON.stringify(list, null, 2) + "\n");
}

export function sessionAnswers(root: string, sessionId: string | undefined): Answer[] {
  if (!sessionId) return [];
  return readJson<Answer[]>(join(root, STATE, `session-${safe(sessionId)}.json`), []);
}

export function answersSection(answers: Answer[]): string {
  if (!answers.length) return "";
  const lines = ["## Decisions made while planning", ""];
  for (const a of answers) lines.push(`- **${oneLine(a.question)}** ${oneLine(a.answer)}`);
  return lines.join("\n");
}

// What goes to the reviewers: the plan, plus the answers behind it.
export function withAnswers(plan: string, answers: Answer[]): string {
  const section = answersSection(answers);
  if (!section || plan.includes("## Decisions made while planning")) return plan;
  return `${plan.trimEnd()}\n\n${section}\n`;
}

// ---- The plan file ----

export function planTitle(plan: string): string {
  const line = plan.split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "Plan";
  return line.replace(/^#+\s*/, "").replace(/^(plan|implementation plan)\s*[:-]\s*/i, "").trim() || "Plan";
}

export function slugify(title: string): string {
  const s = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
  return s || "plan";
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const day = (iso: string) => iso.slice(0, 10);
const stamp = (iso: string) => iso.slice(0, 16).replace("T", " ");
const yaml = (s: string) => (/^[\w./@-][\w ./@:-]*$/.test(s) ? s : JSON.stringify(s));

export function renderPlanFile(p: {
  title: string;
  plan: string;
  status: Review["status"];
  version: number;
  url: string;
  branch: string | null;
  repo: string | null;
  reviews: Review[];
  answers: Answer[];
}): string {
  const last = p.reviews[p.reviews.length - 1];
  const fm = ["---", `title: ${yaml(p.title)}`, `status: ${p.status === "approved" ? "approved" : "changes requested"}`, `version: ${p.version}`];
  if (p.status === "approved" && last) {
    if (last.reviewer) fm.push(`approved_by: ${yaml(last.reviewer)}`);
    fm.push(`approved_at: ${last.at}`);
  }
  if (p.repo) fm.push(`repo: ${yaml(p.repo)}`);
  if (p.branch) fm.push(`branch: ${yaml(p.branch)}`);
  fm.push(`review: ${p.url}`, "---", "");

  const body: string[] = [p.plan.trimEnd(), ""];
  const decisions = answersSection(p.answers);
  if (decisions) body.push(decisions, "");
  if (p.reviews.length) {
    body.push("## Review history", "");
    for (const r of p.reviews) {
      const who = r.reviewer ? ` by ${r.reviewer}` : "";
      const what = r.status === "approved" ? "approved" : "changes requested";
      const msg = r.message && r.message.trim() ? `: ${oneLine(r.message)}` : "";
      body.push(`- Version ${r.version}, ${what}${who} (${stamp(r.at)} UTC)${msg}`);
      for (const c of r.comments ?? []) {
        body.push(`  - ${c.line ? `Line ${c.line}` : "General"}${c.author ? `, ${c.author}` : ""}: ${oneLine(c.body)}`);
      }
    }
    body.push("");
  }
  body.push(`_Kept by paperplan. Full review: ${p.url}_`, "");
  return fm.join("\n") + "\n" + body.join("\n");
}

// Writes or updates the plan's file after a decision. Returns its path relative to the repo.
export function writePlanFile(
  root: string,
  p: {
    id: string;
    url: string;
    version: number;
    plan: string;
    branch: string | null;
    repo: string | null;
    sessionId?: string;
    review: Omit<Review, "at" | "version">;
  },
  now = new Date(),
): string {
  const statePath = join(stateDir(root), `plan-${safe(p.id)}.json`);
  const iso = now.toISOString();
  const title = planTitle(p.plan);
  const state = readJson<PlanState | null>(statePath, null) ?? {
    id: p.id,
    file: join(PLANS, `${day(iso)}-${slugify(title)}-${p.id.replace(/-/g, "").slice(0, 8)}.md`),
    created: iso,
    reviews: [],
  };
  state.reviews = state.reviews.filter((r) => !(r.version === p.version && r.status === p.review.status));
  state.reviews.push({ ...p.review, version: p.version, at: iso });
  state.reviews.sort((a, b) => a.version - b.version || a.at.localeCompare(b.at));

  mkdirSync(join(root, PLANS), { recursive: true });
  const text = renderPlanFile({
    title,
    plan: p.plan,
    status: p.review.status,
    version: p.version,
    url: p.url,
    branch: p.branch,
    repo: p.repo,
    reviews: state.reviews,
    answers: sessionAnswers(root, p.sessionId),
  });
  writeFileSync(join(root, state.file), text);
  writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");
  return state.file;
}

// ---- Finding the plan for this branch at session start ----

export type PlanFileInfo = { path: string; title: string; status: string; version: number; approvedBy?: string; approvedAt?: string; branch?: string };

function frontMatter(text: string): Record<string, string> {
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  const out: Record<string, string> = {};
  if (!m) return out;
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    let v = line.slice(i + 1).trim();
    if (v.startsWith('"')) {
      try {
        v = JSON.parse(v);
      } catch {
        /* keep */
      }
    }
    out[line.slice(0, i).trim()] = v;
  }
  return out;
}

// The most recently approved plan on this branch, if it was approved within maxAgeDays.
export function latestApprovedPlan(root: string, branch: string | null, maxAgeDays: number, now = new Date()): PlanFileInfo | null {
  const dir = join(root, PLANS);
  if (!branch || !existsSync(dir)) return null;
  let best: PlanFileInfo | null = null;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".md")) continue;
    let fm: Record<string, string>;
    try {
      fm = frontMatter(readFileSync(join(dir, name), "utf8"));
    } catch {
      continue;
    }
    if (fm.status !== "approved" || fm.branch !== branch || !fm.approved_at) continue;
    const age = (now.getTime() - Date.parse(fm.approved_at)) / 86_400_000;
    if (!(age >= 0 && age <= maxAgeDays)) continue;
    if (best && (best.approvedAt ?? "") >= fm.approved_at) continue;
    best = {
      path: relative(root, join(dir, name)),
      title: fm.title ?? name,
      status: fm.status,
      version: Number(fm.version) || 1,
      approvedBy: fm.approved_by,
      approvedAt: fm.approved_at,
      branch: fm.branch,
    };
  }
  return best;
}

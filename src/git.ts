import { execFileSync } from "node:child_process";
import { basename } from "node:path";

// Turns a git remote URL into "owner/repo".
export function parseRemote(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim().replace(/\.git$/, "").replace(/\/$/, "");
  const ssh = trimmed.match(/^[\w.-]+@[\w.-]+:(.+)$/);
  const path = ssh ? ssh[1] : trimmed.replace(/^[a-z+]+:\/\/(?:[^@/]+@)?[^/]+\//i, "");
  const parts = path.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
}

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"], timeout: 3000 }).toString().trim() || null;
  } catch {
    return null;
  }
}

export function gitInfo(cwd: string): { repo: string | null; branch: string | null; project: string; root: string } {
  // symbolic-ref also works on a branch with no commits yet; rev-parse covers detached checkouts.
  const branch = git(cwd, ["symbolic-ref", "--short", "-q", "HEAD"]) ?? git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const remote = git(cwd, ["config", "--get", "remote.origin.url"]);
  const top = git(cwd, ["rev-parse", "--show-toplevel"]);
  return {
    repo: parseRemote(remote),
    branch: branch === "HEAD" ? null : branch,
    project: basename(top ?? cwd),
    root: top ?? cwd,
  };
}

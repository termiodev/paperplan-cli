// Builds the JSON that Claude Code reads from a PermissionRequest hook.

export type Decision =
  | { status: "approved"; reviewer?: string; message?: string | null }
  | { status: "changes_requested"; reviewer?: string; message?: string | null; comments?: Array<{ line: number | null; body: string; author?: string }> };

// ExitPlanMode needs user interaction, so Claude Code ignores a bare "allow" for it:
// the decision must carry updatedInput. We pass the plan back unchanged, and leave
// plan mode for the default mode, so Claude still asks before edits as usual.
export function claudeAllow(toolInput: Record<string, unknown> = {}): string {
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: {
        behavior: "allow",
        updatedInput: toolInput,
        updatedPermissions: [{ type: "setMode", mode: "default", destination: "session" }],
      },
    },
  });
}

export function feedbackMessage(d: Extract<Decision, { status: "changes_requested" }>, url?: string): string {
  const lines: string[] = [];
  lines.push(`Your plan was reviewed in paperplan${d.reviewer ? ` by ${d.reviewer}` : ""} and changes were requested.`);
  if (d.message && d.message.trim()) {
    lines.push("", "Reviewer feedback:", d.message.trim());
  }
  const comments = d.comments ?? [];
  if (comments.length) {
    lines.push("", "Comments on the plan:");
    for (const c of comments) {
      const where = c.line ? `line ${c.line}` : "general";
      lines.push(`- (${where}${c.author ? `, ${c.author}` : ""}) ${c.body.trim()}`);
    }
  }
  lines.push("", "Revise the plan to address this feedback, then present the updated plan for approval again.");
  if (url) lines.push(`Review page: ${url}`);
  return lines.join("\n");
}

export function claudeDeny(d: Extract<Decision, { status: "changes_requested" }>, url?: string): string {
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: { behavior: "deny", message: feedbackMessage(d, url), interrupt: false },
    },
  });
}

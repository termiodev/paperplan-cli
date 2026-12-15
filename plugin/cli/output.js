// Builds the JSON that Claude Code reads from a PermissionRequest hook.
export function claudeAllow() {
    return JSON.stringify({
        hookSpecificOutput: {
            hookEventName: "PermissionRequest",
            decision: { behavior: "allow" },
        },
    });
}
export function feedbackMessage(d, url) {
    const lines = [];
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
    if (url)
        lines.push(`Review page: ${url}`);
    return lines.join("\n");
}
export function claudeDeny(d, url) {
    return JSON.stringify({
        hookSpecificOutput: {
            hookEventName: "PermissionRequest",
            decision: { behavior: "deny", message: feedbackMessage(d, url), interrupt: false },
        },
    });
}

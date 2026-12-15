---
description: Connect this machine to your paperplan account
allowed-tools: Bash(node:*)
---

Connect this machine to paperplan so plans from plan mode go to the user's team for review.

1. Run `node "${CLAUDE_PLUGIN_ROOT}/cli/index.js" login --start`.
2. Show the user the link and the code from the output. Ask them to open the link, sign in with GitHub if asked, and confirm the code.
3. Run `node "${CLAUDE_PLUGIN_ROOT}/cli/index.js" login --finish` with a 600000 ms timeout. It returns once they confirm.
4. Tell them who they are logged in as and in which team. Explain in one sentence that from now on, when they approve leaving plan mode, the plan goes to their team's paperplan inbox and Claude continues once someone approves it there.

If a step fails, show the error and stop.

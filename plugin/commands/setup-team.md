---
description: Recommend the paperplan plugin to everyone who works on this project
allowed-tools: Bash(node:*)
---

Run `node "${CLAUDE_PLUGIN_ROOT}/cli/index.js" init --plugin` in the project root. It adds the paperplan marketplace and enables the plugin in `.claude/settings.json`, keeping every other setting.

Then tell the user to commit `.claude/settings.json`. Teammates who open the project in Claude Code and trust the folder are asked to install the plugin, and each of them runs /paperplan:login once.

# paperplan

Plan review for coding agents. When Claude Code, Cursor or Codex finishes a plan, paperplan sends it to your team in Slack, email or the web. The agent waits until someone approves, then builds what was approved. Requested changes go back to the agent as feedback.

![A plan posted in Slack with Approve and Request changes buttons](docs/slack.png)

This repository holds the open-source parts: the CLI, the Claude Code plugin and the MCP server. The review inbox runs at [paperplan.ai](https://paperplan.ai), free for one person.

## Claude Code plugin

Run these inside Claude Code:

```
/plugin marketplace add termiodev/paperplan-cli
/plugin install paperplan@paperplan
/paperplan:login
```

Then use plan mode as usual (Shift+Tab twice). When Claude asks to leave plan mode, the plan goes to your team and Claude waits for the decision.

| Command | What it does |
| --- | --- |
| `/paperplan:login` | Connects this machine to your paperplan team |
| `/paperplan:status` | Shows the account and team in use |
| `/paperplan:setup-team` | Recommends the plugin to everyone who opens this project |

## CLI

```bash
npx paperplan login    # connect this machine to your paperplan team
npx paperplan init     # set up the agents in this project
```

`init` finds Claude Code, Cursor and Codex and sets each one up. Claude Code gets a hook that holds the agent until the plan is approved; use either the hook or the plugin, not both. Cursor and Codex get the paperplan MCP server plus an instruction to submit plans before editing code.

| Command | What it does |
| --- | --- |
| `paperplan login [--server URL] [--start \| --finish]` | Connects this machine with a one-time code |
| `paperplan init [--claude] [--cursor] [--codex] [--all] [--global] [--plugin]` | Sets up plan review for the chosen or detected agents |
| `paperplan mcp` | MCP server with `submit_plan` and `check_review` |
| `paperplan status` | Shows who you're logged in as |
| `paperplan logout` | Removes the token from this machine |
| `paperplan wait` | The hook command Claude Code runs; reads the hook JSON on stdin |

## Cursor

Install the plugin from [cursor.directory](https://cursor.directory), or run `npx paperplan init --cursor` in your project. Either way Cursor gets the paperplan MCP server (`.mcp.json`) and an always-on rule (`rules/paperplan.mdc`) telling the agent to submit its plan and wait for approval. Run `npx paperplan login` once on the machine.

The same instruction ships as a portable skill in `skills/plan-review/`, for agents that load Agent Skills.

## Any MCP agent

```json
{
  "mcpServers": {
    "paperplan": { "command": "npx", "args": ["-y", "paperplan@latest", "mcp"] }
  }
}
```

The agent calls `submit_plan` with its plan, then `check_review` until the team decides. Run `npx paperplan login` on the machine first, or set `PAPERPLAN_TOKEN`.

## What leaves your machine

Only the plan text, the repository name, the branch and the project folder name. Values that look like API keys, tokens, private keys and database passwords are removed before sending. Your code is never uploaded.

## Safe by default

If you're not logged in or paperplan can't be reached, the hook prints nothing and Claude Code asks for approval in the terminal as usual. The CLI has no dependencies.

## Links

[Website](https://paperplan.ai) · [Docs](https://paperplan.ai/docs) · [Pricing](https://paperplan.ai/pricing) · [Privacy](https://paperplan.ai/privacy) · [Support](https://paperplan.ai/support)

MIT licensed.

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

## No team yet?

Every plan has a review link. Send it to whoever should look at the plan: they can approve or ask for changes without an account. To bring a whole team in, run `/paperplan:setup-team` and commit `.claude/settings.json`; everyone who opens the repo in Claude Code is offered the plugin. Teams working on a public GitHub repository get the Team plan for free.

## Approving at the keyboard

Claude Code shows its own approval prompt while paperplan waits. If you answer it there first, the plugin records that in paperplan (approved or not approved in the terminal, by you) and the plan leaves the inbox. A team can require a teammate's approval instead, in Settings: then Claude can't edit files until a teammate approves the plan in paperplan.

## The plan stays in your repo

When a plan is approved or changes are requested, the Claude Code plugin writes it to `.paperplan/plans/` as plain Markdown: the plan, who approved it and when, the review comments, and the answers you gave to Claude's questions while it planned. Commit it with the branch, read it with `git diff`, and hand it to a fresh session. After a compaction, or in a new session on the same branch, the plugin points Claude back to the approved plan.

```
.paperplan/plans/2026-12-16-add-rate-limits-1a2b3c4d.md
```

Turn it off with `PAPERPLAN_PLAN_FILES=off`, or `{"planFiles": false}` in `.paperplan/config.json`.

## What leaves your machine

Only the plan text, your answers to Claude's questions while it planned, the repository name, the branch and the project folder name. Values that look like API keys, tokens, private keys and database passwords are removed before sending. Your code is never uploaded.

## Safe by default

If you're not logged in or paperplan can't be reached, the hook prints nothing and Claude Code asks for approval in the terminal as usual. The CLI has no dependencies.

## Links

[Website](https://paperplan.ai) · [Docs](https://paperplan.ai/docs) · [Pricing](https://paperplan.ai/pricing) · [Privacy](https://paperplan.ai/privacy) · [Support](https://paperplan.ai/support)

MIT licensed.

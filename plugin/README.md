# paperplan for Claude Code

Sends each plan from plan mode to your team in Slack, email or the web. Claude waits until a teammate approves it, then continues with the approved plan. Requested changes come back to Claude as feedback, and it revises the plan.

## Install

```
/plugin marketplace add termiodev/paperplan-cli
/plugin install paperplan@paperplan
/paperplan:login
```

## Commands

- `/paperplan:login` connects this machine to your paperplan team.
- `/paperplan:status` shows the account and team in use.
- `/paperplan:setup-team` recommends the plugin to everyone who opens this project.

## What it does

- A `PermissionRequest` hook on `ExitPlanMode` sends the plan to paperplan and waits for a decision, for up to four days.
- If this machine isn't logged in, or paperplan can't be reached, the hook steps aside and Claude Code asks in the terminal as usual.
- Values that look like keys, tokens or passwords are removed from the plan before it leaves your machine.

More at https://paperplan.ai/docs. MIT licensed.

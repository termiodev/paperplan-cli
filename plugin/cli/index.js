#!/usr/bin/env node
import { login, status, logout, hint } from "./login.js";
import { init } from "./init.js";
import { wait } from "./wait.js";
import { mcp } from "./mcp.js";
import { record } from "./record.js";
import { afterPlan, afterTurn, gate } from "./terminal.js";
const HELP = `paperplan: send your coding agent's plans to your team for approval

Usage:
  paperplan login [--server URL]   Connect this machine to your paperplan account
      --start / --finish            Print the link and exit, then wait in a second step
  paperplan init [options]         Set up plan review for the agents on this machine
      --claude --cursor --codex     Only these agents (default: detect)
      --all                         Claude Code, Cursor and Codex
      --global                      Claude Code hook for every project
      --plugin                      Recommend the Claude Code plugin to everyone on this project
  paperplan mcp                    Run the MCP server (submit_plan, check_review) for Cursor, Codex and others
  paperplan status                 Show who you're logged in as
  paperplan logout                 Remove the token from this machine
  paperplan wait                   The hook command Claude Code runs (reads JSON on stdin)
  paperplan hint                   Session-start notes for the Claude Code plugin
  paperplan record                 Keeps answers to Claude's questions for the plan file (hook)
  paperplan after-plan             Records a plan approved in Claude Code's own prompt (hook)
  paperplan gate                   Holds file edits until a teammate approves, if the team requires it (hook)
  paperplan after-turn             Closes a plan that was left waiting when the turn ended (hook)

Plan files: each reviewed plan is kept in .paperplan/plans/ in your repo. Turn it off with
PAPERPLAN_PLAN_FILES=off or {"planFiles": false} in .paperplan/config.json.

Docs: https://paperplan.ai/docs`;
async function main() {
    const [cmd, ...rest] = process.argv.slice(2);
    const flag = (name) => rest.includes(name);
    const value = (name) => {
        const i = rest.indexOf(name);
        return i >= 0 ? rest[i + 1] : undefined;
    };
    switch (cmd) {
        case "login":
            return login(value("--server"), flag("--start") ? "start" : flag("--finish") ? "finish" : "both");
        case "init":
            return init({ global: flag("--global"), claude: flag("--claude"), cursor: flag("--cursor"), codex: flag("--codex"), all: flag("--all"), plugin: flag("--plugin") });
        case "mcp":
            return mcp();
        case "status":
        case "whoami":
            return status();
        case "logout":
            return logout();
        case "wait":
            return wait();
        case "hint":
            return hint();
        case "record":
            return record();
        case "after-plan":
            return afterPlan();
        case "gate":
            return gate();
        case "after-turn":
            return afterTurn();
        case undefined:
        case "help":
        case "--help":
        case "-h":
            console.log(HELP);
            return;
        case "--version":
        case "-v":
            console.log("0.6.0");
            return;
        default:
            console.error(`Unknown command: ${cmd}\n\n${HELP}`);
            process.exitCode = 1;
    }
}
main().catch((err) => {
    // The hook must never fail loudly; other commands print the error.
    if (process.argv[2] === "wait" || process.argv[2] === "mcp" || ["hint", "record", "after-plan", "gate", "after-turn"].includes(process.argv[2]))
        return;
    console.error(`paperplan: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
});

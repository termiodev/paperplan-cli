---
name: plan-review
description: Use before changing code for any task that touches more than one file. Sends the implementation plan to the team through paperplan and waits for approval, then follows the approved plan or revises it from the feedback.
---

# Plan review with paperplan

Before you change code for any task that touches more than one file, write a step-by-step implementation plan in Markdown (a title line, then the steps and the files you will change) and call the paperplan `submit_plan` tool with it. Do not edit files until the tool says the plan is approved. If changes are requested, revise the plan with the feedback and submit it again. While the review is pending, call `check_review` to keep waiting.

If the paperplan tools are missing, tell the user to add the paperplan MCP server (`npx -y paperplan@latest mcp`) and run `npx paperplan login` once on this machine.

---
"tokenyard": major
"@tokenyard/gateway": major
"@tokenyard/decider": major
---

First release. A local gateway for Claude Code, Codex and OpenCode that records the cost of
every request and, with routing on, sends each task to the cheapest model tier and reasoning
effort that can handle it, using a decision model (TypeSafe Jev, Kev or any `/v1/systemone`
service). Includes shadow mode, cache-aware switching, `tokenyard init`, `doctor`, `stats` and
`decide`, and a Docker image.

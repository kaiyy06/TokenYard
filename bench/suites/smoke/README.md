# Smoke suite

Six small JavaScript tasks, from a rename to a parser fix. Each runs in seconds, needs only
Node, and is graded by hidden tests that are copied in after the agent finishes. The suite
checks that routing does not break easy and medium work; it is too small to prove savings on
its own. The `tier` in each task.yaml is the tier a careful person would pick, used only to
read the report.

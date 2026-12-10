# Execution runtime contract

The backend never starts processes itself; it calls a `RuntimeProvider`
(`backend/app/runtime/provider.py`). This folder documents what a runtime must
provide so the local development provider can be replaced by hardened workers.

## Implemented

* `local` — `LocalRuntimeProvider`. Runs Claude Code (through the Claude Agent SDK) and
  terminal commands on the API host. It gives each workspace its own directory, a
  scrubbed environment, and its own HOME/APPDATA/TEMP/CLAUDE_CONFIG_DIR. On Windows, a Job
  Object limits terminal commands' memory, CPU and process count.
  Isolation level: `process`. **This is not a security boundary between developers**: all
  processes run as the API service account.

## Required for production (not implemented in this phase)

An `isolated` provider, one sandbox per workspace (VM, container, or a hardened Linux
worker with a dedicated OS user per developer). It must:

1. `provision/start/stop` the sandbox and mount only that workspace's directory.
2. Run the Claude Code CLI inside the sandbox. Point the Agent SDK at it either with
   `cli_path` to a wrapper that execs into the sandbox, or by running the SDK on the worker
   and streaming messages back.
3. Run terminal commands inside the sandbox with CPU, memory and disk quotas.
4. Restrict network egress so the sandbox reaches only the LiteLLM gateway, GitHub and
   approved package registries.
5. Report `isolation_level = "isolated"`.

With `RUNTIME_REQUIRE_ISOLATION=true` (mandatory in production), the backend refuses to
run agent tools or terminal commands on any runtime below `isolated`.

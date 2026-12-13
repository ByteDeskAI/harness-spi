---
type: Guide
title: "Use Harness SPI Studio"
description: "Open the MCP App, explore a contract, explain the local graph, compare implementations, generate a blueprint and interpret TCK checks."
status: stable
tags: [studio, mcp, explorer, playground, constructor, graph, tck]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-13T08:30:00Z"
stale_after: "2027-06-13T00:00:00Z"
---

Studio is the interactive MCP App packaged with Harness SPI. Open it in a host that supports MCP Apps (SEP-1865). The public website provides learning examples. The app runs in the context of your host and can access its configured catalog and local providers.

## Connect a host

Use a trusted source checkout with Node.js 22.18 or later. Configure the host's stdio MCP server to run `node` with the absolute path to `scripts/harness-spi.mts` followed by `mcp`. In hosts that use an `mcpServers` object, replace the example path below.

```json
{
  "mcpServers": {
    "harness-spi": {
      "command": "node",
      "args": ["/path/to/harness-spi/scripts/harness-spi.mts", "mcp"]
    }
  }
}
```

To reuse the [quickstart](../getting-started/quickstart.md), pass the same absolute `HARNESS_SPI_HOME` and `HARNESS_SPI_CATALOG_DIR` values through the host's server environment while the shell is open. A host already running in a separate process may have different environment variables. Avoid copying the rest of your shell environment.

Check `tools/list` for `spi_open_studio` and `resources/list` for `ui://harness-spi/studio.html`. Invoke the tool with the following arguments, or omit them to start in Explorer.

```json
{
  "tab": "playground",
  "contract": "voice-profile@0.1"
}
```

An optional `workspace` path sets the context for the opening inspection. A text-only host can use [MCP tools](../reference/mcp-tools.md) or the [CLI](../reference/cli-and-mcp.md) directly.

## Walk through the five tabs

| Tab | Try this | Check the outcome |
| --- | --- | --- |
| Explorer | Search for `voice-profile`, select the contract and inspect the base objects | Identify required operations, optional features and supported transports |
| IoC Graph | Choose the contract and click **Explain Resolution** | Compare the selected ID and winning tier to `explain` in the same workspace |
| Playground | Choose `transform-text`, enter the sample below and run **Swap & Compare** | Inspect each output, validation result, error and difference from the baseline |
| Constructor | Choose provider, TypeScript and exec, then **Generate Blueprint** | Review the proposed capabilities, descriptor, files and verification command before building |
| TCK & Events | Choose the voice contract, enter `executive-bluf` and click **Run Live TCK** | Check the executed, passed and skipped checks for this specific provider |

Playground parameters for the two bundled styles follow.

```json
{"text": "Prior to deployment, utilize the verification script."}
```

Use an inline mock to examine a response shape without launching a registered implementation. Playground synthesizes default input and mock output JSON dynamically from any contract's schemas and `$defs`/`models`—including community, federated, and local contracts—and the TCK tab labels positive, negative, and composition checks distinctly. Comparing registered providers executes each selected operation. A baseline difference can be expected even if both outputs conform.

## Know which actions persist

- **Pin Winner**, **Reset to Auto** and **Force Built-In Fallback** save a user binding. Review [resolution precedence](../getting-started/resolution.md) before changing it.
- **Generate Blueprint** displays a plan. Attaching context or sending a build request to the host is a separate action and depends on host capabilities.
- **Run Live TCK** invokes provider code. Enter a provider ID explicitly. Omitting it can test the first registered entry.
- **Dispatch Synthetic Event** can trigger real local subscribers. Use an isolated home for experiments.

If the UI fails to open, inspect server stderr, confirm `assets/studio.html` is present, and check whether the host exposes MCP Apps. Source maintainers with the development dependencies installed can regenerate the resource with `npm run build:studio`. See [troubleshooting](troubleshooting.md).

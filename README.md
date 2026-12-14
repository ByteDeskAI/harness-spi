# Harness SPI

Harness SPI is an open Service Provider Interface for AI coding tools. Consumers request a capability by contract ID. A local container selects compatible providers, invokes them through a transport and returns a typed result or error. A separate catalog distributes versioned contracts, schemas and conformance tests.

Start with the [Harness SPI documentation](https://harness-spi.helms.ai/docs) or read the [overview](https://harness-spi.helms.ai/docs/getting-started/overview).

In Claude Code, add the marketplace with `/plugin marketplace add Helms-AI/marketplace`, then run `/plugin install harness-spi@ryanhelms`.

## Run a first example

Use a full checkout with Git, Bash, npm and Node.js 22.18 or later. The [quickstart](https://harness-spi.helms.ai/docs/getting-started/quickstart) builds the catalog, registers four bundled text providers in a temporary home and compares two implementations of `transform-text`. The [Studio guide](https://harness-spi.helms.ai/docs/workflows/studio) explains how to connect a host over MCP.

## Explore the framework

- [Developer guide](https://harness-spi.helms.ai/develop) and [SDK generation](https://harness-spi.helms.ai/docs/workflows/codegen) cover consumers, providers, transports and generated clients.
- [Core registry](https://harness-spi.helms.ai/registry) lists contract operations, schemas, examples and tests.
- [Playground](https://harness-spi.helms.ai/playground) illustrates provider selection, policy decisions and version compatibility.
- [Reference](https://harness-spi.helms.ai/reference) covers the CLI, TypeScript SDK, MCP tools and registry HTTP API.
- [RFC-0001](https://harness-spi.helms.ai/docs/reference/rfc-0001) and [RFC-0002](https://harness-spi.helms.ai/docs/reference/rfc-0002) describe the runtime and registry specifications.

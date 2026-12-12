---
type: Reference
title: "TypeScript SDK and extension points"
description: "Use HarnessSpiClient, typed ports, provider classes, middleware, events and custom registries from a strict TypeScript source checkout."
status: stable
tags: [reference, typescript, sdk, developer, middleware, provider, generics]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-12T15:00:00Z"
stale_after: "2027-06-12T00:00:00Z"
---

The examples use Node.js 22.18 or later and `.mts` files in the source checkout root. The runtime and client use the standard library. See [the quickstart](../getting-started/quickstart.md) for local registrations and the [consumer walkthrough](../workflows/consumer.md) for a first typed call.

## Choose an entry point

| Module | Responsibility |
| --- | --- |
| `lib/client.mts` | `HarnessSpiClient<TRegistry>`, its builder and re-exported runtime classes |
| `lib/types.mts` | `SpiContractDef`, `SpiOperationDef`, `SpiContractRegistry`, invocation outcomes and wire types |
| `lib/generated-contracts.mts` | Generated built-in contract, operation, model and event types |
| `lib/ports.mts` | `SingletonPort`, `CollectionPort` and `PipelinePort` over a `SpiContractInvoker` |
| `lib/provider-base.mts` | `defineProvider`, operation handlers, provider classes and structured errors |
| `lib/container.mts` | `SpiContainer`, resolution, descriptor registration, bindings and cache controls |
| `lib/lite.mts` | Lightweight singleton lookup for static and state data, including the discovery reader |

When packaging, check the runtime's handling of TypeScript files in dependencies. A raw `.mts` package under `node_modules` can fail with `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`. Use a source checkout for these recipes and compile or bundle your application for distribution. Run the type checker separately from Node's type stripping.

## Configure the client

`new HarnessSpiClient()` uses the current process environment and workspace. Pass options for an existing `container`, `uris`, `catalog`, `validator`, `tck` or `events` service. Use `HarnessSpiClient.builder()` to register extensions before constructing a client.

Save this example as `trace.mts` and run `node trace.mts`. It logs elapsed milliseconds to stderr, leaving the profile ID on stdout.

```ts
import { HarnessSpiClient, type SpiInvocationMiddleware } from './lib/client.mts'
import type { InvocationMiddlewareContext } from './lib/strategies.mts'
import type { ProviderInvokeOutcome } from './lib/types.mts'

const timings: SpiInvocationMiddleware = {
  name: 'timings',
  async around<TResult>(
    ctx: InvocationMiddlewareContext,
    next: () => Promise<ProviderInvokeOutcome<TResult>>,
  ): Promise<ProviderInvokeOutcome<TResult>> {
    const start = performance.now()
    try {
      return await next()
    } finally {
      console.error(ctx.contract, ctx.op, Math.round(performance.now() - start))
    }
  },
}

const spi = HarnessSpiClient.builder()
  .withCaller('demo')
  .withWorkspace(process.cwd())
  .withMiddleware(timings)
  .build()
const result = await spi.singleton('voice-profile@0.1').invoke('get-profile', {})
if (!result.ok) throw new Error(result.error?.message ?? 'Call failed')
console.log(result.result?.profileId)
```

Middleware wraps a selected candidate. The container adds a circuit breaker for registered providers. Its default threshold is three counted failures with a 30-second cooldown. `UNSUPPORTED_OP` and `INVALID_PARAMS` do not count toward it. Keep credentials, inputs and provider payloads out of traces.

## Pick the matching port

Use the cardinality declared by the contract. Each port exposes `explain()` and `invoke(op, params)`. Pass `contractRange`, `requiredFeatures` and `includePrerelease` when constructing the port.

| Factory | Invocation result | Decision to make |
| --- | --- | --- |
| `singleton` | `SingletonInvocationResult<TResult>` | Check `ok`, `provider`, `result`, `error` and any `degradedFrom` |
| `collection` | `CollectionInvocationResult<TResult>` | Combine `results` and handle `errors`, missing contributors and `disabled` |
| `pipeline` | `PipelineInvocationResult<TResult>` | Inspect `stages`, `verdict`, `payload` or `handled` according to the strategy |

A singleton defaults to `fail-open`. A pipeline defaults to `fail-closed`. Both accept `fallback` or `withFallback(fn)`. A singleton fallback receives the operation, parameters and failure information. The pipeline fallback covers an empty selection. See [resolution semantics](../getting-started/resolution.md) and [runnable recipes](../workflows/cookbook.md).

## Choose a pipeline strategy

For a typed pipeline, the optional third argument to `invoke` can set `policy`. It wins over the port's `operationPolicies[op]`, then the port-wide `policy`, then defaults. The default is `fail-fast-deny` except for `redact-payload` on `dlp-sanitizer@0.1`, which selects `dlp-redact-chain`.

| Strategy | Execution |
| --- | --- |
| `fail-fast-deny` | Visit stages in order, stop on denial, otherwise keep the most restrictive decision |
| `parallel-fail-fast-deny` | Start independent stages concurrently and return early on denial. Already-started work may continue |
| `transform-chain` | Pass updated text or payload to subsequent stages and collect annotations |
| `dlp-redact-chain` | Carry redacted text and payload forward and accumulate findings |
| `first-match` | Stop when a stage returns `handled: true` |

## Extend the contract map

A local registry extension gives a new contract compile-time types without editing generated files. Save as `local-port.mts` and run `node local-port.mts`. The test returns `5`. Injecting the implementation keeps this test independent of catalog access. Publish or install a corresponding specification before expecting other processes to discover the definition.

```ts
import { HarnessSpiClient } from './lib/client.mts'
import type {
  SpiContractDef, SpiContractRegistry, SpiOperationDef,
} from './lib/types.mts'

interface Query { readonly text: string }
interface Answer { readonly length: number }
type Draft = SpiContractDef<
  'local/voice-draft@1', 'singleton',
  { query: SpiOperationDef<Query, Answer> },
  Record<string, never>
>
interface Registry extends SpiContractRegistry {
  'local/voice-draft@1': Draft
}

const client = HarnessSpiClient.builder<Registry>()
  .withInjectedProvider('local/voice-draft@1', {
    id: 'fixture',
    invoke: (_op: 'query', input: Query): Answer => ({ length: input.text.length }),
  })
  .build()
const reply = await client.singleton('local/voice-draft@1')
  .invoke('query', { text: 'hello' })
console.log(reply.result?.length)
```

## Provider lifecycle

Start with [the defineProvider recipe](../workflows/provider.md). Use `ExecProviderBase<TContract>` for a custom handler table, `StaticProviderBase<TContract>` for fixed data, or `HybridProviderBase<TContract>` for state and exec routes. `handleEnvelope` processes one request. `serveStdio` handles a sequence, while `serveUnixSocket` returns a server handle. `runMain` dispatches descriptor, registration, socket and stdio modes.

Hybrid implementations declare `projectedOps`, `mutatingOps`, `opRouting`, `stateConfig` and `execConfig`. After a successful mutating envelope, `refreshStateSnapshot()` runs projected operations with empty parameters and atomically writes the configured registry file. Only project operations that support this and can safely persist the result.

## Extension and inspection map

| Need | API |
| --- | --- |
| Inject a test double | `withInjectedProvider` with one implementation or an ordered array |
| Change the process context | `withEnv`, `withWorkspace` or `withCaller` |
| Add a transport or strategy | `withTransport` with `SpiTransport<TConfig>` or `withPipelineStrategy` with `SpiPipelineStrategy<TResult>` |
| Intercept invocations | `withMiddleware` with `SpiInvocationMiddleware` |
| Resolve another URI scheme | `withUriHandler` with `SpiUriSchemeHandler` |
| Apply local checks | `withContractValidationRule`, `withDescriptorValidationRule` or `withCapabilitiesValidationRule` |
| Fetch definitions | `spi.uris.resolve`, `spi.uris.fetchContract`, `spi.catalog.searchFramework` or `spi.catalog.getTckSuite` |
| Validate an artifact | `spi.validator.contract`, `descriptor`, `capabilities`, `envelope`, `bindings` or `plugin` |
| Run conformance tests | `spi.tck.verify({ contractId, providerId })` |
| Handle events | `spi.events.create`, `publish`, `subscribe`, `unsubscribe`, `listSubscriptions` and `suppress` |
| Inspect or release workers | `getExecPoolStats()` and `closeAllExecPools()` |
| Reset descriptor and binding caches | `clearContainerCache()` |

For cross-language integration see [SDK generation](../workflows/codegen.md). For command equivalents see [CLI and MCP](cli-and-mcp.md).

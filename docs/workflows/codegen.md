---
type: Guide
title: "Generate SDKs in four targets"
description: "Generate and test TypeScript, Python, Go and command-line bridges from one pinned voice contract."
status: stable
tags: [codegen, typescript, python, go, swift, bridge, compiler, sdk]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-14T07:14:00Z"
stale_after: "2027-06-14T00:00:00Z"
---

Use the [quickstart shell](../getting-started/quickstart.md) to generate code from the local catalog. Start with an empty `generated/` directory in your checkout. The generator writes files. Keep handwritten application code separate so regeneration is safe.

## Pin the input

```bash
for lang in ts py go bridge; do
  node "$cli" codegen voice-profile@0.1 --version 0.1.0 \
    --lang "$lang" --out "generated/$lang" --json
done
```

Check each report for `ok`, `resolvedContractUri`, `contractVersion` and `diagnostics`. Each target includes a `manifest.json`. The typed targets include models, validators, a client, a provider base, a mock and tests. Treat generated descriptors and capability fragments as starting points. Inspect entry points and paths before registration.

## TypeScript

Run `node --test generated/ts/contract.test.mts` from the checkout. Expect five passes against mock fixtures. Save the following as `generated/ts/check.mts`, then run `node generated/ts/check.mts`.

```ts
import { MockVoiceProfileV01Provider } from './mock.mts'
import { validateVoiceProfileV01GetProfileResult } from './validators.mts'

const profile = await new MockVoiceProfileV01Provider().handle('get-profile', {})
const errors = validateVoiceProfileV01GetProfileResult(profile)
if (errors.length) throw new Error(errors.join(', '))
console.log(profile.profileId)
```

Expect `iso-24495-plain-english`. The mock returns stored fixture data. A real `DefaultVoiceProfileV01Client` takes a `VoiceProfileV01TransportInvoker`. For local resolution see [the TypeScript caller](consumer.md). Use `--no-spi` when generating standalone code without SPI integration files.

## Python

Use Python 3.11 or later. Run `(cd generated/py && python3 -m unittest discover)` for the three generated tests. Then save this as `generated/py/check.py` and run `python3 generated/py/check.py`. This example uses the generated Python container and the actual local registrations from the quickstart.

```python
from client import DefaultVoiceProfileV01Client, SpiVoiceProfileV01Invoker
from models import VoiceProfileV01TransformTextParams

client = DefaultVoiceProfileV01Client(SpiVoiceProfileV01Invoker())
params = VoiceProfileV01TransformTextParams(text="Prior to deployment, utilize the verification script.")
result = client.transform_text_typed(params)
print(result.transformed_text)
```

Expect “Before deployment, use the verification script.” The typed client validates the result and constructs a model. Catch `SpiProviderError` from `spi_kernel.py` at your application boundary. For provider implementations, see `from_typed_handlers` in `provider.py`.

## Go

Use Go 1.22 or later. Place this test in `generated/go/typed_test.go` alongside the generated `contract_test.go`. It reuses the test-only invoker defined in that file.

```go
package spi

import "testing"

func TestTypedVoice(t *testing.T) {
    mock := NewMockVoiceProfileV01Provider()
    client := NewVoiceProfileV01Client(&directGoInvoker{mock: mock})
    result, err := client.TransformTextTyped(VoiceProfileV01TransformTextParams{
        Text: "Prior to deployment, utilize the verification script.",
    })
    if err != nil {
        t.Fatal(err)
    }
    if result.TransformedText == "" {
        t.Fatal("expected a rewrite")
    }
    t.Log(result.TransformedText)
}
```

Run `(cd generated/go && GOPROXY=off go test -v ./...)`. Look for `PASS` on `TestTypedVoice` as well as the two generated tests. The mock returns a fixed rewrite for that operation. Supply your own invoker for live calls. Implement typed provider handlers with `VoiceProfileV01TypedHandlers` and `NewTypedVoiceProfileV01ProviderBase`.

## Command-line bridges

The bridge target emits Bash, Ruby, Rust and Swift files. This smoke test requires Bash and Python 3. It checks the Bash mock, including an unknown operation, and checks Ruby syntax if Ruby is present. Compile or test the other bridges with their native toolchains before use.

```bash
bash generated/bridge/bridge_test.sh
printf '%s\n' '{"spi":"0.2","id":"v1","contract":"voice-profile@0.1","op":"get-profile","params":{}}' \
  | bash generated/bridge/spi-bridge.sh --serve mock-bridge
```

The response should echo `v1` with `ok: true`. The Bash consumer path `spi_invoke` delegates to a CLI executable selected by `HARNESS_SPI_BIN`. Serving the mock above is self-contained.

### Swift 6

Regenerate the bridge with Harness SPI 0.14.3 or later, then compile `generated/bridge/spi_bridge.swift` with your Swift sources. For the pinned voice contract the generated type is `VoiceProfileV01Bridge`. It uses Foundation and POSIX pipes.

`runStdio(providerId:handler:)` reads one JSON request per nonblank line. It decodes the string `id` and top-level `op`, answers `spi.ping` itself and passes the original line to your handler for other operations. Return one JSON value as a string, or return `nil` for `UNSUPPORTED_OP`. Each response echoes the request ID. An invalid request gets `INVALID_REQUEST` with `parse-error` if no string ID could be decoded. Invalid handler JSON produces `INTERNAL`. The bridge continues with the next line.

`invoke(op:paramsJson:)` runs `HARNESS_SPI_BIN` or looks up `harness-spi` on `PATH`. It drains stdout and stderr together and returns the successful CLI output as UTF-8 JSON. Catch `VoiceProfileV01Bridge.InvocationError` to distinguish launch and read failures, nonzero exits, invalid UTF-8 and invalid JSON. The exit error carries the status and both output streams.

The repository test suite requires Swift 6. It compiles a generated bridge with complete concurrency checking and runs a local fixture that writes 1 MiB to each pipe. It removes its temporary files under `.build/` after the test.

## Release checks

Generated tests check fixtures and the generated code. Separately run the [TCK against a registered implementation](provider.md), [verify the locked definition](operations.md) and compare changes when [upgrading the contract](authoring-and-publishing.md).

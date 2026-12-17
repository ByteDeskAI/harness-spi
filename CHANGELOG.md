# Changelog

## 0.16.1 (2026-12-17)

- Export `isDirectEntrypoint` from the TypeScript SDK so providers and registration scripts run through symlinks.
- Return `INVALID_PARAMS` when a voice example receives a request without `text`.
- Generate Swift 6 MCP servers targeting MCPKit and check the compiled server with the runtime conformance suite.

## 0.16.0 (2026-12-14)

- Adds a first-class Tier-B Swift 6 codegen target (`--lang swift`) emitting SwiftPM 6.0 packages with `Codable` + `Sendable` models, runtime validators, typed client/provider bases, mocks, XCTest suites, and a zero-dependency Foundation-only `SpiKernel.swift` verified against `kernel-tck.json` and cross-language `SpiTckRunner`.

## 0.15.1 (2026-12-14)

- Install commands use the `helms-ai` marketplace name. The marketplace catalog was renamed from `ryanhelms`.

## 0.15.0 (2026-12-14)

- Adds experimental `marketplace-repository@0.1` and `marketplace-release@0.1` read contracts. Local Git and filesystem fixtures exercise their conformance suites independently.

## 0.14.4 (2026-12-14)

- The full test suite now checks line, statement, function and branch coverage across the core, CLI, catalog, server, Studio and reference providers. CI rejects any measure at or below 95%.

## 0.14.3 (2026-12-14)

- The Swift 6 bridge preserves request IDs, drains large CLI responses and reports process and decoding failures.

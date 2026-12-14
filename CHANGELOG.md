# Changelog

## 0.15.1 (2026-12-14)

- Install commands use the `helms-ai` marketplace name. The marketplace catalog was renamed from `ryanhelms`.

## 0.15.0 (2026-12-14)

- Adds experimental `marketplace-repository@0.1` and `marketplace-release@0.1` read contracts. Local Git and filesystem fixtures exercise their conformance suites independently.

## 0.14.4 (2026-12-14)

- The full test suite now checks line, statement, function and branch coverage across the core, CLI, catalog, server, Studio and reference providers. CI rejects any measure at or below 95%.

## 0.14.3 (2026-12-14)

- The Swift 6 bridge preserves request IDs, drains large CLI responses and reports process and decoding failures.

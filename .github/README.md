# ByteDeskAI · Harness SPI

<img align="right" width="200" alt="Claude at ByteDesk HQ" src="./claude.png">

Define an interface that different service providers can implement and test.

[Explore this tool](https://bytedesk.ai/open-source/harness-spi) · [ByteDeskAI open source](https://bytedesk.ai/open-source)

## Client example

An invoicing feature needs to work with two accounting providers without duplicating the checkout workflow.

Claude defines the shared operations and expected errors. Each provider can then run the same conformance checks.

<br clear="right">

## Work with this fork

```sh
git clone https://github.com/ByteDeskAI/harness-spi.git
cd harness-spi
```

See the [technical guide](../README.md) for prerequisites and usage. This fork keeps the upstream package names and protocol identifiers for compatibility. Published packages and hosted services referenced in the technical guide belong to their respective maintainers.

## Source and license

ByteDeskAI edition of [Helms-AI/harness-spi](https://github.com/Helms-AI/harness-spi), based on [444e1a175](https://github.com/Helms-AI/harness-spi/tree/444e1a175a6cc2738b11ba822456da5551cd9106). The original [MIT license](../LICENSE) and copyright notices are preserved.

ByteDeskAI added the project presentation, character artwork and client example. ByteDeskAI branding identifies this fork.

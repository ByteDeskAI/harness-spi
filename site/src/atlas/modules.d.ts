declare module 'virtual:harness-spi/atlas' {
  export const artifacts: readonly import('./types').Artifact[];
}

declare module 'virtual:harness-spi/search' {
  export const searchEntries: readonly import('./types').AtlasSearchEntry[];
}

// @vitest-environment node
import { createServer } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { artifacts } from 'virtual:harness-spi/atlas';
import { searchEntries } from 'virtual:harness-spi/search';
import { guides } from './examples';
import { atlasPlugin } from './plugin';

afterEach(() => {
  vi.doUnmock('./examples');
  vi.doUnmock('../../../catalog/src/tck.mts');
  vi.resetModules();
});

describe('Atlas build inputs', () => {
  it('serves indexed operations separately from the example payload without starting a listener', async () => {
    const server = await createServer({
      configFile: false,
      server: { middlewareMode: true, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true },
      plugins: [atlasPlugin()],
    });
    try {
      const container = server.environments.client!.pluginContainer;
      for (const [name, binding, expected] of [
        ['atlas', 'artifacts', artifacts],
        ['search', 'searchEntries', searchEntries],
      ] as const) {
        const id = 'virtual:harness-spi/' + name;
        const result = await container.resolveId(id);
        expect(result?.id).toBe('\0' + id);
        const payload = await container.load(result!.id);
        const source = typeof payload === 'string' ? payload : payload?.code;
        expect(source).toEqual('export const ' + binding + ' = ' + JSON.stringify(expected));
      }
      expect(await container.resolveId('virtual:harness-spi/other')).toBeNull();
      expect(await container.load('\0virtual:harness-spi/other')).toBeNull();
      expect(server.httpServer).toBeNull();
    } finally {
      await server.close();
    }
  });

  it('rejects a missing guide before building a partial registry', async () => {
    vi.doMock('./examples', () => ({ guides: {} }));
    const { atlasPlugin } = await import('./plugin');
    expect(atlasPlugin).toThrow('Missing contract guide');
  });

  it('identifies an operation whose prompt is missing', async () => {
    const discovery = guides['harness-discovery@1'];
    vi.doMock('./examples', () => ({
      guides: {
        ...guides,
        'harness-discovery@1': { ...discovery, prompts: { ...discovery.prompts, detect: '' } },
      },
    }));
    const { atlasPlugin } = await import('./plugin');
    expect(atlasPlugin).toThrow('Missing example for harness-discovery@1/detect');
  });

  it('refuses a catalog without corresponding conformance suites', async () => {
    vi.doMock('../../../catalog/src/tck.mts', () => ({ TCK_SUITES: {} }));
    const { atlasPlugin } = await import('./plugin');
    expect(atlasPlugin).toThrow('Missing test suite');
  });
});

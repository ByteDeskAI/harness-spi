import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Plugin } from 'vite';
import type { VoiceFixture, VoiceSample } from '../src/voice';
import type { ResolvedVersionMeta } from './resolve-version.mjs';

const inputs = [
  ['Deployment', 'Prior to deployment, utilize the verification script.'],
  [
    'Instructions',
    'Please be advised that personnel must utilize the system in order to conduct an evaluation of the modifications.',
  ],
  [
    'Decision',
    'It is important to note that we must make a decision. Approve the migration prior to Friday.',
  ],
] as const;

async function voiceFixtures(root: string): Promise<VoiceFixture[]> {
  // These are build-time calls to fixed examples. Never consult the local service registry.
  const entry = pathToFileURL(path.join(root, 'examples/voice-providers/register-all.mts')).href;
  const { createReferenceVoiceProviders }: typeof import('../../examples/voice-providers/register-all.mts') =
    await import(/* @vite-ignore */ entry);
  const providers = createReferenceVoiceProviders();
  return Promise.all(
    inputs.map(async ([title, input]): Promise<VoiceFixture> => {
      const request = {
        spi: '0.2',
        id: 'guide',
        contract: 'voice-profile@0.1',
        op: 'transform-text',
        params: { text: input },
      } as const;
      const samples = await Promise.all(
        providers.map(async (provider): Promise<VoiceSample> => {
          const response = await provider.handleEnvelope(request);
          const { ok, result } = response;
          if (
            !ok ||
            response.id !== request.id ||
            response.provider !== provider.id ||
            !result ||
            typeof result !== 'object' ||
            !('transformedText' in result) ||
            typeof result.transformedText !== 'string' ||
            !('appliedRules' in result) ||
            !Array.isArray(result.appliedRules) ||
            !result.appliedRules.every((r: unknown) => typeof r === 'string') ||
            !('standard' in result) ||
            typeof result.standard !== 'string' ||
            !('metrics' in result) ||
            !result.metrics ||
            typeof result.metrics !== 'object' ||
            !('wordCountAfter' in result.metrics) ||
            typeof result.metrics.wordCountAfter !== 'number'
          )
            throw new Error('Invalid example output from ' + provider.id);
          return {
            id: provider.id,
            priority: provider.priority,
            standard: result.standard,
            output: result.transformedText,
            changes: result.appliedRules,
            words: result.metrics.wordCountAfter,
            response: JSON.stringify(response, null, 2),
          };
        }),
      );
      return { title, input, samples, request: JSON.stringify(request, null, 2) };
    }),
  );
}

export function guidePlugin(site: string, meta: ResolvedVersionMeta): Plugin {
  const root = path.dirname(site);
  return {
    name: 'harness-spi-guide',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === 'virtual:voice-examples') return '\0' + id;
      // Omit the shared package's default directory from shipped JS as well as the UI.
      if (id === './fleet' && importer?.includes('/@ryanhelms/docs/src/')) return '\0empty-directory';
    },
    async load(id) {
      if (id === '\0empty-directory') return 'export const HELMS_PLUGIN_FLEET = []';
      if (id === '\0virtual:voice-examples')
        return 'export const fixtures = ' + JSON.stringify(await voiceFixtures(root));
    },
    configureServer(server) {
      server.watcher.add(['docs', 'skills'].map((dir) => path.join(root, dir)));
      server.middlewares.use('/version.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(meta));
      });
    },
  };
}

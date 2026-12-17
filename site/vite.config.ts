import { atlasPlugin } from './src/atlas/plugin';
import { guidePlugin } from './scripts/guide';
import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { pluginDocs } from '@helms-ai/docs/vite';
import { defineConfig } from 'vitest/config';
import { resolveVersionMeta } from './scripts/resolve-version.mjs';

const versionMeta = resolveVersionMeta(import.meta.dirname);

function pluginVersionArtifactPlugin() {
  return {
    name: 'plugin-version-artifact',
    transformIndexHtml(html: string) {
      return html.replace(
        '</head>',
        `    <meta name="plugin-name" content="${versionMeta.name}" />\n    <meta name="plugin-version" content="${versionMeta.tag}" />\n    <meta name="plugin-commit" content="${versionMeta.commit}" />\n  </head>`,
      );
    },
    closeBundle() {
      const distDir = path.resolve(import.meta.dirname, 'dist');
      if (!fs.existsSync(distDir)) return;
      fs.writeFileSync(
        path.join(distDir, 'version.json'),
        `${JSON.stringify(versionMeta, null, 2)}\n`,
        'utf8',
      );
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    atlasPlugin(),
    guidePlugin(import.meta.dirname, versionMeta),
    pluginDocs({
      siteDir: import.meta.dirname,
      inlineConcepts: true,
      pluginName: versionMeta.name,
      version: versionMeta.tag,
    }),
    pluginVersionArtifactPlugin(),
  ],
  define: {
    __PLUGIN_META__: JSON.stringify(versionMeta),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id: string): string | undefined {
          // Reuse the framework bundle when only the guide or its search index changes.
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react-runtime';
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.ts'],
    coverage: {
      provider: 'v8',
      all: true,
      include: ['src/**/*.{ts,tsx}', 'worker/**/*.ts', 'scripts/dependency-*.mts'],
      exclude: ['src/**/*.spec.{ts,tsx}', 'src/test-setup.ts'],
      reporter: ['text', 'json-summary', 'json'],
      thresholds: { lines: 96, statements: 96, functions: 96, branches: 96 },
    },
  },
});

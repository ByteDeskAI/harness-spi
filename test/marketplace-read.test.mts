import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  marketplaceRelease, marketplaceReleaseSuite, marketplaceRepository, marketplaceRepositorySuite,
} from '../catalog/src/marketplace-read.mts';
import { runTckVerification } from '../lib/tck.mts';
import type { ProviderDescriptor } from '../lib/types.mts';
import { sandbox } from './sandbox.mts';

test('marketplace TCKs compose a local Git repository with an independent filesystem release', async t => {
  const { env, cwd, write } = sandbox(t);
  const gitRoot = join(cwd, 'git');
  const releaseRoot = join(cwd, 'releases');
  mkdirSync(gitRoot);
  mkdirSync(releaseRoot);
  const gitEnv = {
    ...env, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.com',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.com',
    GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
  };
  const git = (...args: readonly string[]): string =>
    execFileSync('git', ['-C', gitRoot, ...args], { env: gitEnv, encoding: 'utf8' }).trim();
  git('init', '-q', '--object-format=sha1');
  writeFileSync(join(gitRoot, 'hello.txt'), 'hello');
  git('add', 'hello.txt');
  const commit = git('commit-tree', git('write-tree'), '-m', 'fixture');
  git('tag', 'v1.0.0', commit);
  writeFileSync(join(gitRoot, 'hello.txt'), 'uncommitted contents');
  writeFileSync(join(releaseRoot, 'artifact'), 'hello');

  const fixtureProvider = fileURLToPath(new URL('fixtures/marketplace-provider.mts', import.meta.url));
  for (const [contract, suite, root] of [
    [marketplaceRepository, marketplaceRepositorySuite, gitRoot],
    [marketplaceRelease, marketplaceReleaseSuite, releaseRoot],
  ] as const) {
    mkdirSync(join(cwd, contract.id));
    const contractUri = pathToFileURL(write(contract.id + '/contract.json', contract)).href;
    write(contract.id + '/tck.json', suite);
    const descriptor: ProviderDescriptor = {
      id: 'marketplace-fixture', contract: contract.id, contractVersion: contract.version, contractUri,
      spiVersion: '0.2', transport: 'exec', features: contract.features.required,
      exec: { command: process.execPath, args: [fixtureProvider, root], pool: false },
    };
    const descriptorPath = write(contract.id + '/provider.json', descriptor);
    const report = await runTckVerification({
      contractId: contract.id, descriptorPath, env: { ...env, PATH: process.env.PATH },
      workspaceRoot: cwd, strictNegative: true,
    });
    assert.equal(report.ok, true, JSON.stringify(report, null, 2));
    assert.equal(report.summary?.executed, 4 + suite.checks.length + (suite.negative?.length ?? 0));
  }
});

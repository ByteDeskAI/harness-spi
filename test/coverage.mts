import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { globSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { Profiler } from 'node:inspector';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { mergeScriptCovs } from '@bcoe/v8-coverage';
import { convert } from 'ast-v8-to-istanbul';
import istanbul, { type CoverageMap } from 'istanbul-lib-coverage';
import { parseAst } from 'rollup/parseAst';

const root = path.resolve(import.meta.dirname, '..');
const reportDir = path.join(root, '.build', 'coverage');
const sources = '{catalog,examples,lib,scripts,server,studio}/**/*.{js,cjs,mjs,ts,mts,cts,tsx}';
const metrics = ['lines', 'statements', 'functions', 'branches'] as const;

function isRange(item: unknown): item is Profiler.CoverageRange {
  return typeof item === 'object' && item !== null &&
    'startOffset' in item && Number.isInteger(item.startOffset) &&
    'endOffset' in item && Number.isInteger(item.endOffset) &&
    'count' in item && Number.isInteger(item.count);
}

function isFunction(item: unknown): item is Profiler.FunctionCoverage {
  return typeof item === 'object' && item !== null &&
    'functionName' in item && typeof item.functionName === 'string' &&
    'isBlockCoverage' in item && typeof item.isBlockCoverage === 'boolean' &&
    'ranges' in item && Array.isArray(item.ranges) && item.ranges.length > 0 && item.ranges.every(isRange);
}

function isScript(item: unknown): item is Profiler.ScriptCoverage {
  return typeof item === 'object' && item !== null &&
    'url' in item && typeof item.url === 'string' &&
    'scriptId' in item && typeof item.scriptId === 'string' &&
    'functions' in item && Array.isArray(item.functions) && item.functions.every(isFunction);
}

// A child exiting just after its parent can still be writing the last profile.
async function readProfile(file: string): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    try {
      const result: unknown = JSON.parse(readFileSync(file, 'utf8'));
      return result;
    } catch (cause) {
      if (attempt === 4 || !(cause instanceof SyntaxError)) {
        throw new Error('Unreadable coverage profile ' + path.basename(file) + ' (' + readFileSync(file).length + ' bytes)', { cause });
      }
      await wait(50);
    }
  }
}

async function aggregate(directory: string): Promise<CoverageMap> {
  const profiles = new Map<string, Profiler.ScriptCoverage[]>();
  for (const file of globSync(sources, { cwd: root })) {
    profiles.set(pathToFileURL(path.join(root, file)).href, []);
  }
  assert.ok(profiles.size, 'No production files found');
  for (const file of readdirSync(directory)) {
    const data = await readProfile(path.join(directory, file));
    assert.ok(data && typeof data === 'object' && 'result' in data && Array.isArray(data.result), file);
    for (const script of data.result) {
      assert.ok(isScript(script), file);
      profiles.get(script.url)?.push(script);
    }
  }

  const report = istanbul.createCoverageMap({});
  for (const [url, scripts] of profiles) {
    const source = readFileSync(new URL(url), 'utf8');
    // Node's strip-only mode retains UTF-16 positions, including offsets for type annotations.
    const code = /\.[mc]?ts$/.test(url) ? stripTypeScriptTypes(source) : source;
    const coverage = mergeScriptCovs(scripts) ?? {
      url,
      functions: [{
        functionName: '(empty-report)', isBlockCoverage: true,
        ranges: [{ startOffset: 0, endOffset: code.length, count: 0 }],
      }],
    };
    report.merge(await convert({ ast: parseAst(code), code, coverage }));
  }
  assert.equal(report.files().length, profiles.size);
  return report;
}

mkdirSync(reportDir, { recursive: true });
const directory = mkdtempSync(path.join(reportDir, 'profiles-'));
try {
  const suite = spawnSync(process.execPath, ['--test', '--test-concurrency=4', ...globSync('test/*.test.mts', { cwd: root }).sort()], {
    cwd: root, stdio: 'inherit',
    env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1', NODE_V8_COVERAGE: directory },
  });
  if (suite.error) throw suite.error;
  if (suite.status !== 0) process.exitCode = suite.status ?? 1;
  const report = await aggregate(directory);
  writeFileSync(path.join(reportDir, 'coverage-final.json'), JSON.stringify(report.toJSON()));
  const summary = report.getCoverageSummary();
  for (const key of metrics) {
    const { covered, total } = summary[key];
    console.log(key, covered + '/' + total, total ? (covered * 100 / total).toFixed(2) + '%' : 'unmeasured');
    if (!total || covered * 100 <= total * 95) {
      console.error('Required coverage exceeds 95% for ' + key);
      process.exitCode = 1;
    }
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}

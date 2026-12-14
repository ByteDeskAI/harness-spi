import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SpiError, WireRequestEnvelope, WireResponseEnvelope } from '../../lib/types.mts';

interface FixtureFile {
  readonly contentBase64: string;
  readonly size: number;
  readonly sha256: string;
}

function fileResult(bytes: Buffer): FixtureFile {
  return { contentBase64: bytes.toString('base64'), size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

const request = JSON.parse(readFileSync(0, 'utf8')) as WireRequestEnvelope;
const root = process.argv[2];
if (!root) throw new Error('Expected a fixture root');

const envelope = { spi: '0.2', id: request.id, provider: 'marketplace-fixture' } as const;
function error(code: SpiError['code'], message: string, reason?: 'NOT_FOUND' | 'TOO_LARGE'): WireResponseEnvelope {
  return { ...envelope, ok: false, error: { code, message, retryable: false, detail: reason ? { reason } : undefined } };
}

function invoke(input: WireRequestEnvelope): WireResponseEnvelope {
  const { op, params } = input;
  switch (op) {
    case 'resolve-ref': {
      if (params.repository !== 'fixture' || params.kind !== 'tag' || params.ref !== 'v1.0.0') {
        return error('INVALID_PARAMS', 'Unknown fixture tag', 'NOT_FOUND');
      }
      const commit = execFileSync('git', ['-C', root!, 'rev-parse', 'refs/tags/v1.0.0^{commit}'], { encoding: 'utf8' }).trim();
      return { ...envelope, ok: true, result: { revision: 'git:sha1:' + commit } };
    }
    case 'read-file': {
      const { revision, path, maxBytes } = params;
      if (params.repository !== 'fixture' || typeof revision !== 'string' || !/^git:sha1:[a-f0-9]{40}$/.test(revision) ||
          path !== 'hello.txt' || typeof maxBytes !== 'number') {
        return error('INVALID_PARAMS', 'Invalid fixture file request');
      }
      const bytes = execFileSync('git', ['-C', root!, 'show', revision.slice(9) + ':hello.txt']);
      if (bytes.length > maxBytes) return error('INVALID_PARAMS', 'File exceeds byte ceiling', 'TOO_LARGE');
      return { ...envelope, ok: true, result: fileResult(bytes) };
    }
    case 'find-release':
    case 'read-asset': {
      if (params.source !== 'fixture' || params.version !== 'v1.0.0') {
        return error('INVALID_PARAMS', 'Unknown fixture release', 'NOT_FOUND');
      }
      const result = fileResult(readFileSync(join(root!, 'artifact')));
      if (op === 'find-release') {
        return {
          ...envelope, ok: true,
          result: {
            id: 'release-1', version: params.version, draft: false, prerelease: false, body: null,
            assets: [{ id: 'asset-1', name: 'hello.txt', size: result.size, sha256: result.sha256 }],
          },
        };
      }
      if (params.releaseId !== 'release-1' || params.assetId !== 'asset-1') {
        return error('INVALID_PARAMS', 'Unknown fixture asset', 'NOT_FOUND');
      }
      if (typeof params.maxBytes !== 'number') return error('INVALID_PARAMS', 'Expected asset byte ceiling');
      if (result.size > params.maxBytes) return error('INVALID_PARAMS', 'Asset exceeds byte ceiling', 'TOO_LARGE');
      if (params.expectedSha256 !== undefined && params.expectedSha256 !== result.sha256) {
        return error('SCHEMA_MISMATCH', 'Asset digest changed');
      }
      return { ...envelope, ok: true, result };
    }
    default: return error('UNSUPPORTED_OP', 'Unknown fixture operation');
  }
}

process.stdout.write(JSON.stringify(invoke(request)));

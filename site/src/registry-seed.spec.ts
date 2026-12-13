/// <reference types="node" />
// @vitest-environment node
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { lifecycle } from '../../catalog/src/lifecycle.mts';
import { revisionBindings, seedRevisionSql } from '../worker/seed-revision';

it('seeds declared maturity, repairs stale metadata and preserves lifecycle decisions', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
    const insert = db.prepare(seedRevisionSql);
    const read = db.prepare('SELECT status, published_at FROM contract_revisions WHERE contract_id = ?');
    const itemId = lifecycle.id;
    const seed = (status?: string): void => {
      insert.run(...revisionBindings({ itemId, status }, lifecycle.version, 'key', 'hash', 'initial'));
    };
    seed(lifecycle.status);
    expect(read.get(itemId)?.status).toBe('experimental');
    db.prepare("UPDATE contract_revisions SET status = 'stable', published_at = 'original'").run();
    seed(lifecycle.status);
    expect(read.get(itemId)).toMatchObject({ status: 'experimental', published_at: 'original' });
    for (const status of ['yanked', 'archived', 'deprecated']) {
      db.prepare('UPDATE contract_revisions SET status = ?').run(status);
      seed(lifecycle.status);
      expect(read.get(itemId)?.status).toBe(status);
    }
    const stable = { itemId: 'example@1' };
    insert.run(...revisionBindings(stable, '1.0.0', 'key', 'hash', 'initial'));
    insert.run(...revisionBindings({ ...stable, status: 'stable' }, '1.0.0', 'key', 'hash', 'refresh'));
    expect(read.get(stable.itemId)).toMatchObject({ status: 'stable', published_at: 'initial' });
  } finally {
    db.close();
  }
});

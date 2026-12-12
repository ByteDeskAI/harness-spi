import assert from 'node:assert/strict';
import test from 'node:test';
import { InboxReader } from '../lib/client.mts';
import type { AgentMessagingV1InboxResult } from '../lib/generated-contracts.mts';
import type { SingletonInvocationResult } from '../lib/types.mts';

const hint = {
  specversion: '1.0', contract: 'agent-messaging@1', type: 'message.received',
  id: 'test', source: 'local', data: { from: 'peer', id: 'm1', cursor: 'foreign' },
};

function page(nextCursor: string, ...ids: string[]): SingletonInvocationResult<AgentMessagingV1InboxResult> {
  return {
    ok: true, tier: 'injected', provider: 'fixture',
    result: { nextCursor, messages: ids.map(id => ({ id })) },
  };
}

test('reads from the supplied checkpoint and drains a backlog without a wake', async () => {
  const reads: (string | undefined)[] = [];
  const commits: string[] = [];
  const reader = new InboxReader({
    async readChanges({ cursor, limit, mentionedOnly } = {}) {
      reads.push(cursor);
      assert.equal(limit, 2);
      assert.equal(mentionedOnly, true);
      return cursor === 'prior' ? page('first', 'm1', 'm2') : page('last', 'm3');
    },
  }, { cursor: 'prior', limit: 2, mentionedOnly: true, async accept(batch) { commits.push(batch.nextCursor); } });
  await reader.resume();
  assert.deepEqual(reads, ['prior', 'first']);
  assert.deepEqual(commits, ['first', 'last']);
  assert.equal(reader.cursor, 'last');
});

test('a burst during processing requests one fresh read after the page commits', async () => {
  const reads: (string | undefined)[] = [];
  const entered = Promise.withResolvers<void>();
  const done = Promise.withResolvers<void>();
  const reader = new InboxReader({
    async readChanges({ cursor } = {}) {
      reads.push(cursor);
      return cursor ? page(cursor) : page('committed', 'm1');
    },
  }, { async accept() { entered.resolve(); await done.promise; } });
  assert.throws(() => reader.onMessageReceived({ ...hint, type: 'unrelated' }), TypeError);
  const running = reader.onMessageReceived(hint);
  await entered.promise;
  for (let i = 0; i < 100; i++) assert.equal(reader.onMessageReceived(hint), running);
  assert.deepEqual(reads, [undefined]);
  done.resolve();
  await running;
  assert.deepEqual(reads, [undefined, 'committed']);
});

test('preserves the previous checkpoint through read and acceptance failures', async () => {
  const reads: (string | undefined)[] = [];
  let processing = 0;
  const reader = new InboxReader({
    async readChanges({ cursor } = {}) {
      reads.push(cursor);
      if (reads.length === 1) return { ok: false, tier: 'injected', provider: 'fixture' };
      return cursor === 'start' ? page('end', 'm1') : page('end');
    },
  }, {
    cursor: 'start',
    async accept() { if (++processing === 1) throw new Error('save failed'); },
  });
  await assert.rejects(reader.resume(), /read failed/);
  await assert.rejects(reader.resume(), /save failed/);
  assert.equal(reader.cursor, 'start');
  await reader.resume();
  await reader.resume();
  assert.deepEqual(reads, ['start', 'start', 'start', 'end']);
  assert.equal(processing, 2);
});

test('rejects a stalled or oversized page and stops when the session closes', async () => {
  const stop = new AbortController();
  let reads = 0;
  const source = {
    async readChanges() {
      reads++;
      if (reads === 1) return page('start', 'm1');
      if (reads === 2) return page('new', 'm1', 'm2');
      stop.abort();
      return page('new', 'm1');
    },
  };
  const reader = new InboxReader(source, {
    limit: 1, cursor: 'start', signal: stop.signal,
    async accept() { assert.fail('never commit a bad or canceled read'); },
  });
  await assert.rejects(reader.resume(), /Invalid inbox/);
  await assert.rejects(reader.resume(), /Invalid inbox/);
  await assert.rejects(reader.resume(), { name: 'AbortError' });
  await assert.rejects(reader.resume(), { name: 'AbortError' });
  assert.equal(reads, 3);
  assert.throws(() => new InboxReader(source, { limit: 0, async accept() {} }), RangeError);
});

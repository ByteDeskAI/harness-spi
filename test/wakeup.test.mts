import assert from 'node:assert/strict';
import test from 'node:test';
import { wakeup, wakeupSuite } from '../catalog/src/wakeup.mts';
import { validateOutputSchema } from '../lib/tck.mts';

test('attention requests are opaque and bound to a locally selected provider', () => {
  const requestId = 'a'.repeat(64);
  const valid = { mode: 'notify', requestId };
  const input = wakeup.operations.wake.inputSchema;
  assert.deepEqual(validateOutputSchema(valid, input), []);
  for (const bad of [
    { ...valid, body: 'text' }, { ...valid, target: 'elsewhere' },
    { ...valid, mode: 'execute' }, { ...valid, requestId: 'unchecked path' },
  ]) assert.ok(validateOutputSchema(bad, input).length);
  assert.equal(wakeup.allowWorkspaceStatic, false);
  assert.equal(wakeup.failMode, 'fail-closed');
  assert.deepEqual(wakeupSuite.checks.filter(c => c.op === 'wake').map(c => c.params), [valid, valid]);
  assert.ok(validateOutputSchema({ requestId, state: 'answered' }, wakeup.operations.status.outputSchema).length);
});

import { ChildProcess } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import type { TestContext } from 'node:test';

// Observe real subprocesses without replacing spawn or coupling tests to private pool fields.
export function observeChildren(t: TestContext): readonly ChildProcess[] {
  const children: ChildProcess[] = [];
  const events = channel('child_process');
  const record = (message: unknown): void => {
    if (typeof message === 'object' && message !== null && 'process' in message && message.process instanceof ChildProcess) {
      children.push(message.process);
    }
  };
  events.subscribe(record);
  t.after(() => { events.unsubscribe(record); });
  return children;
}

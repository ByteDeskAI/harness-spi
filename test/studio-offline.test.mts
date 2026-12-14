import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { App, effects } from './studio-host.mts';

test('Studio stays usable in standalone preview and omits unavailable host actions', async t => {
  const dom = new JSDOM('<div id="root"></div>');
  const { document } = dom.window;
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  Object.defineProperty(globalThis, '__STUDIO_VERSION__', { configurable: true, value: '1.2.3-preview' });
  App.offline = true;
  t.after(() => {
    App.offline = false;
    dom.window.close();
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, '__STUDIO_VERSION__');
  });
  const hook = registerHooks({ resolve(name, context, next) {
    if (name === '@modelcontextprotocol/ext-apps' && context.parentURL?.endsWith('/studio/main.ts')) {
      return { shortCircuit: true, url: new URL('./studio-host.mts', import.meta.url).href };
    }
    return next(name, context);
  } });
  try { await import(new URL('../studio/main.ts', import.meta.url).href); }
  finally { hook.deregister(); }
  await settle();
  assert.match(document.body.textContent!, /standalone preview mode \(offline\)/);
  assert.match(document.body.textContent!, /v1\.2\.3-preview/);
  const host = App.current;
  host.ontoolresult({ structuredContent: { view: 'constructor', plan: { pluginName: 'sample' } } });
  assert.match(document.body.textContent!, /sample/);
  assert.equal(document.querySelector('#btnAttachCtx, #btnSendBuildMsg'), null);
  assert.deepEqual(effects, []);
  document.getElementById('root')?.remove();
  host.ontoolinput({});
  assert.deepEqual(host.calls, []);
});

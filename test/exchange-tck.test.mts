import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HarnessSpiClient, MessagingPort } from '../lib/client.mts';
import { verifyMessagingExchange, verifyMessagingMentions, type MessagingExchangeResult } from '../lib/messaging-tck.mts';
import { sandbox } from './sandbox.mts';

interface Delivery {
  readonly body: unknown;
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly correlationId: unknown;
  readonly conversationId: unknown;
  readonly replyTo?: string;
  readonly room?: string;
  readonly needs?: string;
}
type Fault = readonly [step: string, change: object];
const features = ['status', 'send', 'inbox', 'ack', 'conversations', 'cursor', 'dispositions', 'mentions'];

// A single disposable exchange. Faults alter one protocol response at a time.
function exercise(env: NodeJS.ProcessEnv, room: boolean, fault?: Fault): Promise<MessagingExchangeResult> {
  let question: Delivery | undefined;
  let answer: Delivery | undefined;
  let notified = false;
  let deferred = false;
  let handled = false;
  const audience = { mentions: ['reader', 'other'], responders: ['reader'] };
  function frame(step: string, payload: object): object {
    return fault?.[0] === step ? { ...payload, ...fault[1] } : payload;
  }
  function port(endpoint: string): MessagingPort {
    const client = HarnessSpiClient.builder().withEnv(env).withInjectedProvider('agent-messaging@1', {
      id: 'fixture', features, contractVersion: '1.3.0',
      invoke(op: string, input: object): object {
        if (op === 'status') return frame('status-' + endpoint, { identity: endpoint, endpoint, connected: true });
        if (op === 'send') {
          notified = true;
          return frame('send', { delivered: true, messageId: 'notice' });
        }
        if (op === 'ask' && 'body' in input && 'correlationId' in input && 'conversationId' in input) {
          const retry = Boolean(question);
          question = { id: 'q', body: input.body, needs: 'answer', correlationId: input.correlationId,
            conversationId: input.conversationId, ...audience, from: endpoint, to: room ? 'room' : 'reader', room: 'room' };
          return frame(retry ? 'retry' : 'ask', { delivered: true, messageId: question.id, ...audience });
        }
        if (op === 'reply' && question && 'body' in input) {
          if (endpoint === 'other') return frame('comment', { delivered: true, messageId: 'comment' });
          answer = { ...question, id: 'a', body: input.body, from: endpoint, replyTo: question.id, to: room ? 'room' : 'sender' };
          return frame('reply', { delivered: true, messageId: answer.id });
        }
        if (op === 'ack' && 'status' in input) {
          if (input.status === 'deferred') deferred = true;
          else handled = true;
          return frame('ack-' + endpoint, { acknowledged: true, status: input.status });
        }
        if (op === 'outstanding') {
          const requests = question && !answer ? [{ ...question, awaiting: ['reader'] }] : [];
          return frame(answer ? 'closed' : question ? 'pending' : 'plain', { requests });
        }
        if (op !== 'inbox') throw new Error('unexpected operation ' + op);
        const cursor = 'cursor' in input ? input.cursor : '';
        const page = (step: string, messages: readonly object[]): object =>
          frame(step, { nextCursor: step, messages });
        if (handled) return page('handled', [{ id: 'unrelated' }]);
        if (answer) return page('answered', [frame('answer', answer)]);
        if (question) {
          if (cursor === 'question') return page('increment', []);
          if (deferred) return page('deferred', [frame('disposition', { ...question, disposition: 'deferred' })]);
          return page('question', [frame('item', question)]);
        }
        if (notified) {
          if (endpoint === 'other' && 'mentionedOnly' in input) return page('quiet', []);
          return page('alert', [{ id: 'notice' }]);
        }
        return page('empty-' + endpoint, []);
      },
    }).build();
    return new MessagingPort(client.container, { requireMentions: room });
  }
  const sender = port('sender');
  const reader = port('reader');
  return room ? verifyMessagingMentions({ sender, responder: reader, courtesyRecipient: port('other'), room: 'room' })
    : verifyMessagingExchange({ sender, recipient: reader, to: 'reader' });
}

const common: readonly Fault[] = [
  ['status-reader', { connected: false }], ['empty-reader', { nextCursor: '' }], ['empty-reader', { messages: [{}] }],
  ['ask', { delivered: false }], ['ask', { messageId: '' }], ['retry', { delivered: false }], ['retry', { messageId: 'r' }],
  ['question', { messages: [] }], ['question', { messages: [{ id: 'q' }, { id: 'q' }] }], ['item', { needs: 'none' }],
  ['item', { conversationId: 'other' }], ['item', { correlationId: 'other' }], ['question', { nextCursor: '' }],
  ['increment', { messages: [{}] }], ['reply', { delivered: false }], ['reply', { messageId: '' }],
  ['answer', { from: 'other' }], ['answer', { replyTo: 'other' }], ['answer', { conversationId: 'other' }],
  ['answer', { correlationId: 'other' }], ['closed', { requests: [{ id: 'q' }] }],
];
const direct: readonly Fault[] = [
  ['status-sender', { connected: false }], ['status-sender', { identity: '' }], ['status-sender', { identity: 'reader' }],
  ['empty-sender', { nextCursor: '' }], ['empty-sender', { messages: [{}] }], ['item', { body: 'changed' }],
  ['item', { from: 'other' }], ['ack-reader', { acknowledged: false }], ['ack-reader', { status: 'handled' }],
  ['disposition', { disposition: 'wrong' }], ['pending', { requests: [] }], ['reply', { messageId: 'q' }],
  ['answer', { body: 'wrong' }], ['ack-sender', { status: 'wrong' }], ['ack-sender', { acknowledged: false }],
  ['handled', { messages: [{ id: 'a' }] }],
];
const mentions: readonly Fault[] = [
  ['status-reader', { endpoint: '' }], ['empty-other', { nextCursor: '' }], ['empty-other', { messages: [{}] }],
  ['send', { delivered: false }], ['send', { messageId: '' }], ['plain', { requests: [{ id: 'notice' }] }],
  ['alert', { nextCursor: '' }], ['quiet', { nextCursor: '' }], ['quiet', { messages: [{}] }],
  ['ask', { mentions: [] }], ['ask', { mentions: ['other', 'third'] }], ['ask', { mentions: ['reader', 'third'] }],
  ['ask', { responders: [] }], ['ask', { responders: ['other'] }], ['item', { to: 'other' }],
  ['item', { room: 'other' }], ['item', { from: 'other' }], ['comment', { delivered: false }],
  ['comment', { messageId: '' }], ['pending', { requests: [] }], ['pending', { requests: [{ id: 'q', awaiting: ['other'] }] }],
  ['answer', { to: 'other' }], ['answer', { room: 'other' }],
];
for (const room of [false, true]) {
  test('messaging TCK detects delivery and correlation regressions in ' + (room ? 'rooms' : 'direct exchanges'), async t => {
    const { env } = sandbox(t);
    const result = await exercise(env, room);
    assert.equal(result.questionId, 'q');
    assert.equal(result.answerId, 'a');
    assert.ok(result.correlationId);
    for (const fault of [...common, ...(room ? mentions : direct)]) {
      await assert.rejects(exercise(env, room, fault), /delivery|exchange|request|inbox|replay|mention|mailbox|answer|deliver|reply|session|question|sender|recipient|alert|identity|responder/i, JSON.stringify(fault));
    }
  });
}

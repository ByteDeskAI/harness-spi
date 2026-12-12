// Explicit live verification, kept separate from the non-mutating descriptor
// checks. Both ports must point at disposable, already registered sessions.
import { randomUUID } from 'node:crypto';
import type { AgentMessage, AgentMessagingV1InboxResult } from './generated-contracts.mts';
import type { MessagingPort } from './messaging.mts';
import type { SingletonInvocationResult } from './types.mts';

export interface MessagingExchangeOptions {
  readonly sender: MessagingPort;
  readonly recipient: MessagingPort;
  readonly to: string;
}

export interface MessagingExchangeResult {
  readonly ok: true;
  readonly questionId: string;
  readonly answerId: string;
  readonly correlationId: string;
}

function result<T>(outcome: SingletonInvocationResult<T>): T {
  if (!outcome.ok || outcome.result === undefined) {
    throw new Error(outcome.error?.message ?? 'Missing provider result');
  }
  return outcome.result;
}

function uniqueMessage(page: AgentMessagingV1InboxResult, id: string): AgentMessage {
  const matches = page.messages.filter(message => message.id === id);
  if (matches.length !== 1 || !matches[0]) throw new Error('Expected exactly one matching delivery');
  return matches[0];
}

export async function verifyMessagingExchange(
  { sender, recipient, to }: MessagingExchangeOptions,
): Promise<MessagingExchangeResult> {
  const source = result(await sender.invoke('status', {}));
  const target = result(await recipient.invoke('status', {}));
  if (!source.connected || !target.connected || !source.identity || !to || source.identity === target.identity || target.identity !== to) {
    throw new Error('Use two distinct connected sandbox sessions. The target must match the recipient identity.');
  }
  const before = result(await recipient.readChanges());
  const initial = result(await sender.readChanges());
  if (!before.nextCursor || !initial.nextCursor || before.messages.length || initial.messages.length) {
    throw new Error('The sandbox requires two empty inboxes with session checkpoints');
  }

  const correlationId = randomUUID();
  const question = {
    to, body: 'Can you confirm receipt of this test question?',
    submissionId: randomUUID(), conversationId: randomUUID(), correlationId,
  };
  const sent = result(await sender.ask(question));
  const questionId = sent.messageId;
  if (!sent.delivered || !questionId) throw new Error('Question was not delivered');
  const retry = result(await sender.ask(question));
  if (!retry.delivered || retry.messageId !== questionId) throw new Error('Retry changed the message identity');

  const received = result(await recipient.readChanges({ cursor: before.nextCursor }));
  const item = uniqueMessage(received, questionId);
  if (received.messages.length !== 1 || item.needs !== 'answer' || item.body !== question.body
    || item.correlationId !== correlationId || item.conversationId !== question.conversationId) {
    throw new Error('Question metadata did not survive delivery');
  }
  if (!received.nextCursor || result(await recipient.readChanges({ cursor: received.nextCursor })).messages.length) {
    throw new Error('Incremental read replayed the question');
  }
  const deferred = result(await recipient.ack({ messageId: questionId, status: 'deferred' }));
  if (!deferred.acknowledged || deferred.status !== 'deferred'
    || uniqueMessage(result(await recipient.readChanges()), questionId).disposition !== 'deferred') {
    throw new Error('Deferral did not preserve a pending question');
  }
  if (!result(await sender.outstanding()).requests.some(request => request.id === questionId)) {
    throw new Error('Pending question missing from outstanding requests');
  }
  const answerBody = 'I received the test question.';
  const reply = result(await recipient.reply({
    replyTo: questionId, body: answerBody, submissionId: randomUUID(),
  }));
  const answerId = reply.messageId;
  if (!reply.delivered || !answerId || answerId === questionId) throw new Error('Reply was not delivered');
  const answer = uniqueMessage(result(await sender.readChanges({ cursor: initial.nextCursor })), answerId);
  if ((source.endpoint && item.from !== source.endpoint) || (target.endpoint && answer.from !== target.endpoint)
    || answer.replyTo !== questionId || answer.body !== answerBody || answer.correlationId !== correlationId
    || answer.conversationId !== question.conversationId || !item.from || !answer.from || item.from === answer.from) {
    throw new Error('Reply lost its parent, sender or correlation');
  }
  const ack = result(await sender.ack({ messageId: answerId, status: 'handled' }));
  if (!ack.acknowledged || ack.status !== 'handled'
    || result(await sender.readChanges()).messages.some(msg => msg.id === answerId)
    || result(await sender.outstanding()).requests.some(request => request.id === questionId)) {
    throw new Error('Acknowledgment or answer did not close the exchange');
  }
  return { ok: true, questionId, answerId, correlationId };
}

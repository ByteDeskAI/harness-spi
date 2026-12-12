// Contract-level delivery policy, shared by the hybrid router and warm worker pool.
import crypto from 'node:crypto';
import type { IpcTransportConfig, ProviderDescriptor, SpiError, WireRequestEnvelope } from './types.mts';

const messagingReads = new Set(['status', 'spi.ping', 'rooms', 'peers', 'inbox', 'outstanding', 'webhook-verify']);

export function isMessagingWrite(contract: string, op: string): boolean {
  return contract === 'agent-messaging@1' && !messagingReads.has(op);
}

export function requiresBoundSocket(contract: string, config: IpcTransportConfig): boolean {
  return contract === 'agent-messaging@1' && config.protocol === 'unix';
}

// The key belongs to the host and its selected socket server. Neither descriptors,
// exec providers nor local event subscribers should receive it.
export function containsBinding(descriptor: ProviderDescriptor, env: NodeJS.ProcessEnv): boolean {
  const key = env.HARNESS_SPI_SESSION_BINDING;
  const configs = [descriptor.exec, descriptor.ipc, descriptor.transports?.exec, descriptor.transports?.ipc];
  return configs.some(config => config?.env && (
    Object.hasOwn(config.env, 'HARNESS_SPI_SESSION_BINDING') ||
    (key && /^[0-9a-f]{64}$/.test(key) && Object.values(config.env).some(value => typeof value === 'string' && value.includes(key)))
  ));
}

export function childEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const child = { ...env };
  delete child.HARNESS_SPI_SESSION_BINDING;
  return child;
}

export class SessionBinding {
  readonly #key: string;
  readonly #seen = new Map<string, number>();
  #sweepAt = 0;

  private constructor(key: string) {
    this.#key = key;
  }

  static from(env: NodeJS.ProcessEnv): SessionBinding | null {
    const key = env.HARNESS_SPI_SESSION_BINDING;
    return key && /^[0-9a-f]{64}$/.test(key) ? new SessionBinding(key) : null;
  }

  socketPath(base: string): string {
    return base + '.' + crypto.createHash('sha256').update(this.#key).digest('hex').slice(0, 16);
  }

  sign(request: WireRequestEnvelope): string {
    // Normalize only the MAC input so both Go and JavaScript authenticate the
    // same compact JSON, including HTML punctuation and Unicode separators.
    const params = JSON.stringify(request.params).replace(
      /[<>&\u2028\u2029]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'),
    );
    return crypto.createHmac('sha256', this.#key)
      .update([request.contract, request.op, request.context?.traceId, params].join('\n'))
      .digest('hex');
  }

  // A proof authorizes one dispatch. Retain accepted nonces until their whole
  // clock-skew window has elapsed and fail closed if the bounded cache fills.
  verify(request: WireRequestEnvelope, contract: string): SpiError | null {
    const { traceId, sessionBinding } = request.context ?? {};
    const now = Date.now();
    const mismatch: SpiError = { code: 'SESSION_MISMATCH', message: 'Invalid session binding' };
    if (!request.params || typeof request.params !== 'object' || Array.isArray(request.params)
      || request.contract !== contract || typeof request.op !== 'string' || /[\r\n]/.test(request.op)
      || typeof traceId !== 'string' || !/^\d{13}_[0-9a-f]{32}$/.test(traceId)
      || typeof sessionBinding !== 'string' || !/^[0-9a-f]{64}$/.test(sessionBinding)
      || !crypto.timingSafeEqual(Buffer.from(sessionBinding), Buffer.from(this.sign(request)))) return mismatch;
    const sent = Number(traceId.slice(0, 13));
    if (Math.abs(now - sent) > 60_000 || this.#seen.has(traceId)) {
      return { code: 'PERMISSION_DENIED', message: 'Expired or already used session proof' };
    }
    if (now >= this.#sweepAt) {
      for (const [nonce, expires] of this.#seen) {
        if (expires < now) this.#seen.delete(nonce);
      }
      this.#sweepAt = now + 1000;
    }
    if (this.#seen.size >= 65_536) return { code: 'PERMISSION_DENIED', message: 'Session proof capacity exceeded' };
    this.#seen.set(traceId, sent + 60_000);
    return null;
  }
}

import { DurableObject } from 'cloudflare:workers';
import { QuotaLedger, type QuotaLimits } from './quota';

/**
 * 全站唯一的计数对象（wrangler 绑定 `QUOTA`）。
 *
 * 只把调用转给 {@link QuotaLedger}；时间取自 Worker 运行时。
 */
export class QuotaStore extends DurableObject {
  readonly #ledger = new QuotaLedger(this.ctx.storage.kv);

  admitSession(client: string, chatId: string, limits: QuotaLimits) {
    return this.#ledger.admitSession(client, chatId, limits, Date.now());
  }

  startTurn(chatId: string, limits: QuotaLimits) {
    return this.#ledger.startTurn(chatId, limits, Date.now());
  }

  reserveTokens(chatId: string, tokens: number, limits: QuotaLimits) {
    return this.#ledger.reserveTokens(chatId, tokens, limits, Date.now());
  }

  settleTokens(chatId: string, reserved: number, used: number) {
    return this.#ledger.settleTokens(chatId, reserved, used, Date.now());
  }
}

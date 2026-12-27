import { QuotaLedger, type QuotaNamespace, type QuotaStorage } from './quota';

/** 测试用的内存存储，行为与 Durable Object 的同步 KV 一致：读写的都是值的副本。 */
export function memoryStorage(): QuotaStorage {
  const data = new Map<string, unknown>();
  return {
    get: <T>(key: string) => structuredClone(data.get(key)) as T | undefined,
    put: (key, value) => void data.set(key, structuredClone(value)),
    delete: key => data.delete(key),
    list: ({ prefix }) => [...data].filter(([key]) => key.startsWith(prefix))
  };
}

/** 用真实账本顶替 Durable Object 命名空间。 */
export function memoryQuota(now: () => number = Date.now): QuotaNamespace {
  const ledger = new QuotaLedger(memoryStorage());
  return {
    getByName: () => ({
      admitSession: async (client, chatId, limits) => ledger.admitSession(client, chatId, limits, now()),
      startTurn: async (chatId, limits) => ledger.startTurn(chatId, limits, now()),
      reserveTokens: async (chatId, tokens, limits) => ledger.reserveTokens(chatId, tokens, limits, now()),
      settleTokens: async (chatId, reserved, used) => ledger.settleTokens(chatId, reserved, used, now())
    })
  };
}

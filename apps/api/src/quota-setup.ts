import { quotaLimits, type LimitVariables, type QuotaLimits, type QuotaNamespace, type QuotaService } from './quota';

/** 限额相关的 Worker 绑定。 */
export interface QuotaEnvironment extends LimitVariables {
  QUOTA?: QuotaNamespace;
  /** 智能体调用 `/api/quota/*` 的共享密钥 */
  QUOTA_SECRET?: string;
}

export interface QuotaSetup {
  service: QuotaService;
  limits: QuotaLimits;
  secret: string;
}

const MIN_SECRET_LENGTH = 16;

/** 取出计数存储、限额与共享密钥；缺一项或配错就抛错，说明是哪一项。 */
export function quotaSetup(env: QuotaEnvironment): QuotaSetup {
  const secret = env.QUOTA_SECRET?.trim() ?? '';
  if (secret.length < MIN_SECRET_LENGTH)
    throw new Error(`QUOTA_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters`);
  if (!env.QUOTA) throw new Error('The QUOTA Durable Object binding is missing');
  return { service: env.QUOTA.getByName('global'), limits: quotaLimits(env), secret };
}

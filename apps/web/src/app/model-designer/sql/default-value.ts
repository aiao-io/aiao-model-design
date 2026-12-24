/**
 * 属性默认值 → `DEFAULT` 表达式
 */
import { parseDefaultValue } from '../utils/design-metadata';
import { quoteLiteral } from './quote';

/** 平台认的两种「写入时刻」写法。加了引号会在建表时就算成固定时间，所以要写成函数调用。 */
const CURRENT_TIMESTAMP: ReadonlySet<string> = new Set(['now()', 'CURRENT_TIMESTAMP']);

/**
 * 将设计里的默认值写成 `DEFAULT` 后面的 SQL 表达式
 *
 * 与属性类型对不上的内容（数字类型填了 `abc`）写成带引号的原文，执行时由 PostgreSQL 报错。
 *
 * @param propertyType - DesignProperty.propertyType
 * @param pgType - 列的 PostgreSQL 类型（用于数组）
 * @param raw - 设计里填的默认值
 * @returns 没填时为 null
 */
export function defaultValueToSql(propertyType: string, pgType: string, raw?: string | null): string | null {
  if (!raw) return null;
  const value = parseDefaultValue(propertyType, raw);
  if (value === null) return 'null';
  switch (propertyType) {
    case 'number':
    case 'integer':
      return typeof value === 'number' ? String(value) : quoteLiteral(raw);
    case 'boolean':
      return typeof value === 'boolean' ? String(value) : quoteLiteral(raw);
    case 'date':
      return CURRENT_TIMESTAMP.has(raw) ? 'now()' : quoteLiteral(raw);
    case 'json':
    case 'keyValue':
      return quoteLiteral(JSON.stringify(value));
    case 'stringArray':
    case 'numberArray':
      return Array.isArray(value) ? arrayToSql(value, pgType) : quoteLiteral(raw);
    default:
      return quoteLiteral(raw);
  }
}

function arrayToSql(items: readonly unknown[], pgType: string): string {
  const literals = items.map(item => (typeof item === 'number' ? String(item) : quoteLiteral(String(item))));
  return `ARRAY[${literals.join(', ')}]::${pgType}`;
}

import type { LimitNotice } from '@aiao-model-design/model-ops';
import type { ModelDesignerTranslations } from '../../i18n/translations';

/** 把翻译文案里的 `{name}` 占位换成取值；没给值的占位原样保留。 */
export function fillTemplate(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}

/** 超限说明：原因对应的文案，恢复时间按界面语言写成本地时间。 */
export function limitText({ reason, resetAt }: LimitNotice, ai: ModelDesignerTranslations['ai']): string {
  const time =
    resetAt &&
    new Date(resetAt).toLocaleString(ai.dateLocale, {
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  return fillTemplate(ai.limits[reason], time ? { time } : {});
}

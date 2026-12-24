/**
 * 设计数据到平台约定的换算。
 *
 * 生成代码与生成 SQL 共用这一份：两边各写一套，建出来的表就会和生成的客户端对不上。
 */
import { OnDeleteAction, OnUpdateAction } from '@aiao/rx';
import type { CascadeAction, PropertyType } from '../constants';

/** 值就是文本的属性类型：默认值照原样用，`42`、`true` 也是字符串。 */
const TEXT_TYPES: ReadonlySet<string> = new Set<PropertyType>(['uuid', 'string', 'enum', 'date']);

/** 实体在生成代码里的名字：首字母大写。没填表名时，运行时也用它当表名。 */
export function toEntityName(name: string): Capitalize<string> {
  return (name.charAt(0).toUpperCase() + name.slice(1)) as Capitalize<string>;
}

/** 属性与关系在生成代码里的名字：首字母小写。 */
export function toMemberName(name: string): Uncapitalize<string> {
  return (name.charAt(0).toLowerCase() + name.slice(1)) as Uncapitalize<string>;
}

/** 实体的命名空间，运行时用它当 PostgreSQL 的 schema；没填时返回 `undefined`，即 `public`。 */
export function toNamespace(namespace: string | null | undefined): Lowercase<string> | undefined {
  return (namespace?.trim().toLowerCase() || undefined) as Lowercase<string> | undefined;
}

/** 唯一属性与一对一外键列的唯一索引名，与运行时的 PGlite 适配器拼法一致；用的是属性名或关系名，不是列名。 */
export function toUniqueIndexName(namespace: string | undefined, tableName: string, memberName: string): string {
  return `idx_${namespace ?? 'public'}_${tableName}_${toMemberName(memberName)}`;
}

/** 外键约束名，与运行时的 PGlite 适配器拼法一致。 */
export function toForeignKeyName(namespace: string | undefined, tableName: string, columnName: string): string {
  return `${namespace ?? 'public'}.${tableName}_${columnName}_fk`;
}

/** 外键列在这一侧的关系：多对一与一对一。 */
export function hasForeignKey(relationKind: string): boolean {
  return relationKind === 'MANY_TO_ONE' || relationKind === 'ONE_TO_ONE';
}

/**
 * 外键列是否可空。运行时默认不可空；级联动作要清空它时必须可空，否则删除或改主键时必然报错。
 */
export function isForeignKeyNullable(relation: {
  relationKind: string;
  onDeleteAction?: string | null;
  onUpdateAction?: string | null;
}): boolean {
  const clearing: CascadeAction = 'SET_NULL';
  return (
    hasForeignKey(relation.relationKind) &&
    (relation.onDeleteAction === clearing || relation.onUpdateAction === clearing)
  );
}

/**
 * 外键的删除动作：没填时与运行时的默认值一致。
 *
 * 一对一是强关联，连同引用它的行一起删；多对一有引用时拒绝删除，外键可空时改为清空。
 * 规则来自 `@aiao/rx` 的 `get_default_cascade_options`，它没有导出，用例拿 `transitionMetadata` 的结果核对。
 */
export function resolveOnDeleteAction(relation: Parameters<typeof isForeignKeyNullable>[0]): CascadeAction {
  if (relation.onDeleteAction) return relation.onDeleteAction as CascadeAction;
  if (relation.relationKind === 'ONE_TO_ONE') return 'CASCADE';
  return isForeignKeyNullable(relation) ? 'SET_NULL' : 'RESTRICT';
}

/** 配对用到的关系字段。 */
interface PairedRelation {
  id: string;
  relationKind: string;
  designEntityId: string;
  mappedEntityId?: string | null;
  mappedPropertyId?: string | null;
}

/**
 * 多对多关系的另一端。运行时要求两端互相指向，缺一边就不建中间表并报错。
 *
 * @returns 另一端；没有互相指向时是 `undefined`
 */
export function manyToManyInverse<T extends PairedRelation>(relation: T, relations: readonly T[]): T | undefined {
  return relations.find(
    item =>
      item.id === relation.mappedPropertyId &&
      item.mappedPropertyId === relation.id &&
      item.relationKind === 'MANY_TO_MANY' &&
      item.designEntityId === relation.mappedEntityId &&
      item.mappedEntityId === relation.designEntityId
  );
}

/** 实体的名字与命名空间。 */
interface NamedEntity {
  name: string;
  entityNamespace?: string | null;
}

/**
 * 多对多中间表的命名空间与表名，与运行时的 `SchemaManager` 拼法一致。
 *
 * 两个实体名按字母序用 `_` 连接，不看填写的表名；命名空间不同时也这样连接（`blog_public`）。
 */
export function toJunctionTable(a: NamedEntity, b: NamedEntity): { namespace: string; name: string } {
  const namespaces = [a, b].map(entity => toNamespace(entity.entityNamespace) ?? 'public');
  return {
    namespace: [...new Set(namespaces)].sort().join('_'),
    name: [a, b]
      .map(entity => toEntityName(entity.name))
      .sort()
      .join('_')
  };
}

/** 级联动作：设计里存的是枚举的键（`SET_NULL`），生成器与 PostgreSQL 都认枚举的值（`SET NULL`）。 */
export function toOnDeleteAction(action: string | null | undefined): OnDeleteAction | undefined {
  return action ? OnDeleteAction[action as CascadeAction] : undefined;
}

/** 同 {@link toOnDeleteAction}，用于 `ON UPDATE`。 */
export function toOnUpdateAction(action: string | null | undefined): OnUpdateAction | undefined {
  return action ? OnUpdateAction[action as CascadeAction] : undefined;
}

/**
 * 按属性类型读取默认值：文本类型照原样返回，其余类型按 JSON 解析。
 *
 * @returns 解析不了的内容照原样返回，由使用方报出类型不符
 */
export function parseDefaultValue(propertyType: string, value: string): unknown {
  if (TEXT_TYPES.has(propertyType)) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

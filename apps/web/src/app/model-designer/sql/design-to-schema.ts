/**
 * Design 快照 → SqlSchema
 */
import { toEntityName, toMemberName, toOnDeleteAction, toOnUpdateAction } from '../utils/design-metadata';
import { defaultValueToSql } from './default-value';
import { mapPropertyTypeToPg } from './property-type-map';
import { quoteIdent } from './quote';
import type {
  DesignSqlInput,
  DesignSqlInputEntity,
  DesignSqlInputProperty,
  DesignSqlInputRelation,
  SqlColumn,
  SqlForeignKey,
  SqlIndex,
  SqlSchema,
  SqlTable
} from './types';

/** 两种基类都有的 `EntityBase` 属性；它们没有指定列名，列名就是属性名。 */
const ENTITY_BASE_COLUMNS: SqlColumn[] = [
  { name: 'id', type: 'uuid', nullable: false, primaryKey: true, unique: true },
  { name: 'createdAt', type: 'timestamptz', nullable: false },
  { name: 'updatedAt', type: 'timestamptz', nullable: false },
  { name: 'createdBy', type: 'text', nullable: true },
  { name: 'updatedBy', type: 'text', nullable: true }
];

/**
 * 解析物理表名：优先 tableName，否则与运行时一样用实体名
 */
export function resolveTableName(entity: DesignSqlInputEntity): string {
  const raw = entity.tableName?.trim();
  if (raw) return raw;
  return toEntityName(entity.name);
}

/**
 * 解析物理列名：优先 columnName，否则与运行时一样用属性名
 */
export function resolveColumnName(property: DesignSqlInputProperty): string {
  const raw = property.columnName?.trim();
  if (raw) return raw;
  return toMemberName(property.name);
}

/**
 * 解析外键列名：优先 columnName，否则与运行时一样用「关系名 + Id」
 */
function resolveForeignKeyColumn(relation: DesignSqlInputRelation): string {
  return relation.columnName?.trim() || `${toMemberName(relation.name)}Id`;
}

/**
 * 实体自己的关系，加上树实体从基类继承的 `parent`（`parentId` 列，删除父节点时连同子节点一起删）
 *
 * 自己也定义了 `parent` 时用自己的，与运行时一致。
 */
function relationsOf(
  entity: DesignSqlInputEntity,
  relations: readonly DesignSqlInputRelation[]
): readonly DesignSqlInputRelation[] {
  const own = relations.filter(relation => relation.designEntityId === entity.id);
  if (entity.extendsBase !== 'TreeEntityBase' || own.some(relation => toMemberName(relation.name) === 'parent')) {
    return own;
  }
  const parent: DesignSqlInputRelation = {
    id: `${entity.id}:parent`,
    name: 'parent',
    relationKind: 'MANY_TO_ONE',
    designEntityId: entity.id,
    mappedEntityId: entity.id,
    onDeleteAction: 'CASCADE'
  };
  return [parent, ...own];
}

function compareSort(a: { sortOrder?: string }, b: { sortOrder?: string }): number {
  return (a.sortOrder ?? '').localeCompare(b.sortOrder ?? '');
}

function isFkSide(kind: string): boolean {
  return kind === 'MANY_TO_ONE' || kind === 'ONE_TO_ONE';
}

/**
 * 将 ModelDesign 相关实体转换为 SqlSchema
 */
export function designToSqlSchema(input: DesignSqlInput): SqlSchema {
  const propsByEntity = new Map<string, DesignSqlInputProperty[]>();
  for (const prop of input.properties) {
    const entityId = input.propertyEntityIds[prop.id];
    if (!entityId) continue;
    const list = propsByEntity.get(entityId) ?? [];
    list.push(prop);
    propsByEntity.set(entityId, list);
  }

  const tables: SqlTable[] = input.entities.map(entity => {
    const columns: SqlColumn[] = [...ENTITY_BASE_COLUMNS];
    const props = [...(propsByEntity.get(entity.id) ?? [])].sort(compareSort);

    for (const prop of props) {
      const colName = resolveColumnName(prop);
      const mapping = mapPropertyTypeToPg(prop.propertyType, prop.enumValues, quoteIdent(colName));
      const nullable =
        prop.isNullable === true ? true
        : prop.isRequired === true ? false
        : prop.isRequired === false ? true
        : false;
      columns.push({
        name: colName,
        type: mapping.type,
        nullable,
        unique: prop.isUnique === true,
        defaultValue: defaultValueToSql(prop.propertyType, mapping.type, prop.defaultValue),
        check: mapping.check ?? null
      });
    }

    const foreignKeys: SqlForeignKey[] = [];
    for (const rel of relationsOf(entity, input.relations)) {
      if (!isFkSide(rel.relationKind)) continue;
      const target = input.entities.find(e => e.id === rel.mappedEntityId);
      if (!target) continue;
      const fkCol = resolveForeignKeyColumn(rel);
      // ensure FK column exists
      if (!columns.some(c => c.name === fkCol)) {
        columns.push({ name: fkCol, type: 'uuid', nullable: true });
      }
      foreignKeys.push({
        name: `fk_${resolveTableName(entity)}_${fkCol}`,
        column: fkCol,
        refTable: resolveTableName(target),
        refColumn: 'id',
        onDelete: toOnDeleteAction(rel.onDeleteAction),
        onUpdate: toOnUpdateAction(rel.onUpdateAction)
      });
    }

    const indexes: SqlIndex[] = [];
    for (const idx of input.indexes) {
      if (idx.designEntityId !== entity.id) continue;
      const colNames = idx.propertyIds
        .map(pid => {
          const prop = input.properties.find(p => p.id === pid);
          return prop ? resolveColumnName(prop) : null;
        })
        .filter((n): n is string => !!n);
      if (colNames.length === 0) continue;
      indexes.push({
        name: idx.displayName?.trim() || `idx_${resolveTableName(entity)}_${colNames.join('_')}`,
        columns: colNames,
        unique: idx.isUnique === true
      });
    }

    return {
      name: resolveTableName(entity),
      columns,
      foreignKeys,
      indexes
    };
  });

  return { tables };
}

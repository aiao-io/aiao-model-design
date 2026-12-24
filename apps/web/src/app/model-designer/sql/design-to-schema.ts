/**
 * Design 快照 → SqlSchema
 */
import { OnDeleteAction } from '@aiao/rx';
import {
  hasForeignKey,
  isForeignKeyNullable,
  manyToManyInverse,
  resolveOnDeleteAction,
  toEntityName,
  toForeignKeyName,
  toJunctionTable,
  toMemberName,
  toNamespace,
  toOnDeleteAction,
  toOnUpdateAction,
  toUniqueIndexName
} from '../utils/design-metadata';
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
  { name: 'id', type: 'uuid', nullable: false, primaryKey: true },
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
 * 解析 schema：与运行时一样用实体的命名空间；`public` 不写出来
 */
function resolveSchema(entity: DesignSqlInputEntity): string | undefined {
  return outsidePublic(toNamespace(entity.entityNamespace));
}

function outsidePublic(namespace: string | undefined): string | undefined {
  return namespace === 'public' ? undefined : namespace;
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
export function resolveForeignKeyColumn(relation: DesignSqlInputRelation): string {
  return relation.columnName?.trim() || `${toMemberName(relation.name)}Id`;
}

/** 关系，以及它的外键列能不能为空 */
interface ForeignKeyRelation {
  relation: DesignSqlInputRelation;
  nullable: boolean;
}

/**
 * 实体自己的外键关系，加上树实体从基类继承的 `parent`（`parentId` 列，根节点为空，删除父节点时连同子节点一起删）
 *
 * 自己也定义了 `parent` 时用自己的，与运行时一致。
 */
function foreignKeyRelationsOf(
  entity: DesignSqlInputEntity,
  relations: readonly DesignSqlInputRelation[]
): ForeignKeyRelation[] {
  const own = relations.filter(relation => relation.designEntityId === entity.id);
  const foreignKeys = own
    .filter(relation => hasForeignKey(relation.relationKind))
    .map(relation => ({ relation, nullable: isForeignKeyNullable(relation) }));
  if (!inheritsParent(entity, own)) {
    return foreignKeys;
  }
  const parent: DesignSqlInputRelation = {
    id: `${entity.id}:parent`,
    name: 'parent',
    relationKind: 'MANY_TO_ONE',
    designEntityId: entity.id,
    mappedEntityId: entity.id,
    onDeleteAction: 'CASCADE'
  };
  return [{ relation: parent, nullable: true }, ...foreignKeys];
}

/** 基类带来的列名：`EntityBase` 的列，树实体没有自己定义 `parent` 时还有 `parentId` */
export function inheritedColumnNames(
  entity: Pick<DesignSqlInputEntity, 'extendsBase'>,
  relations: readonly Pick<DesignSqlInputRelation, 'name'>[]
): string[] {
  const names = ENTITY_BASE_COLUMNS.map(column => column.name);
  return inheritsParent(entity, relations) ? [...names, 'parentId'] : names;
}

function inheritsParent(
  entity: Pick<DesignSqlInputEntity, 'extendsBase'>,
  own: readonly Pick<DesignSqlInputRelation, 'name'>[]
): boolean {
  return entity.extendsBase === 'TreeEntityBase' && !own.some(relation => toMemberName(relation.name) === 'parent');
}

/** 指向目标实体主键的外键 */
function foreignKeyTo(
  table: Pick<SqlTable, 'schema' | 'name'>,
  column: string,
  target: DesignSqlInputEntity,
  onDelete: SqlForeignKey['onDelete'],
  onUpdate?: SqlForeignKey['onUpdate']
): SqlForeignKey {
  return {
    name: toForeignKeyName(table.schema, table.name, column),
    column,
    refSchema: resolveSchema(target),
    refTable: resolveTableName(target),
    refColumn: 'id',
    onDelete,
    onUpdate
  };
}

/** 唯一属性或一对一外键列的唯一索引 */
function uniqueIndex(table: Pick<SqlTable, 'schema' | 'name'>, memberName: string, column: string): SqlIndex {
  return { name: toUniqueIndexName(table.schema, table.name, memberName), columns: [column], unique: true };
}

/**
 * 多对多的中间表，每组关系一张，设计里没有对应的实体。
 *
 * 外键列按关系命名，指向关系的目标实体；删除任意一端的行时，关联行跟着删。关系上填的列名与级联动作
 * 运行时不用在中间表上，这里也不用。
 */
function junctionTables(input: DesignSqlInput): SqlTable[] {
  const entities = new Map(input.entities.map(entity => [entity.id, entity]));
  const linked = new Set<string>();
  const tables: SqlTable[] = [];
  for (const source of input.entities) {
    const relations = input.relations.filter(
      relation => relation.designEntityId === source.id && relation.relationKind === 'MANY_TO_MANY'
    );
    for (const relation of relations) {
      const inverse = manyToManyInverse(relation, input.relations);
      const target = entities.get(relation.mappedEntityId ?? '');
      if (!inverse || !target || linked.has(relation.id)) continue;
      linked.add(inverse.id);
      tables.push(junctionTable([relation, target], [inverse, source]));
    }
  }
  return tables;
}

/** 两端各是一条关系和它的目标实体 */
function junctionTable(...ends: [DesignSqlInputRelation, DesignSqlInputEntity][]): SqlTable {
  const [[, a], [, b]] = ends;
  const { namespace, name } = toJunctionTable(a, b);
  const table = { schema: outsidePublic(namespace), name };
  const keys = ends.map(([relation, target]) => ({ column: `${toMemberName(relation.name)}Id`, target }));
  return {
    ...table,
    columns: [...ENTITY_BASE_COLUMNS, ...keys.map(({ column }) => ({ name: column, type: 'uuid', nullable: false }))],
    foreignKeys: keys.map(({ column, target }) => foreignKeyTo(table, column, target, OnDeleteAction.CASCADE)),
    indexes: []
  };
}

function compareSort(a: { sortOrder?: string }, b: { sortOrder?: string }): number {
  return (a.sortOrder ?? '').localeCompare(b.sortOrder ?? '');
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
    const table = { schema: resolveSchema(entity), name: resolveTableName(entity) };
    const columns: SqlColumn[] = [...ENTITY_BASE_COLUMNS];
    const indexes: SqlIndex[] = [];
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
        defaultValue: defaultValueToSql(prop.propertyType, mapping.type, prop.defaultValue),
        check: mapping.check ?? null
      });
      if (prop.isUnique === true) indexes.push(uniqueIndex(table, prop.name, colName));
    }

    const foreignKeys: SqlForeignKey[] = [];
    for (const { relation: rel, nullable } of foreignKeyRelationsOf(entity, input.relations)) {
      const target = input.entities.find(e => e.id === rel.mappedEntityId);
      if (!target) continue;
      const fkCol = resolveForeignKeyColumn(rel);
      // 列名与别的列相同时，生成前的检查（ModelValidatorService.validateForSql）已经拦下
      columns.push({ name: fkCol, type: 'uuid', nullable });
      const onDelete = toOnDeleteAction(resolveOnDeleteAction(rel));
      foreignKeys.push(foreignKeyTo(table, fkCol, target, onDelete, toOnUpdateAction(rel.onUpdateAction)));
      if (rel.relationKind === 'ONE_TO_ONE') indexes.push(uniqueIndex(table, rel.name, fkCol));
    }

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
        name: idx.displayName?.trim() || `idx_${table.name}_${colNames.join('_')}`,
        columns: colNames,
        unique: idx.isUnique === true
      });
    }

    return { ...table, columns, foreignKeys, indexes };
  });

  return { tables: [...tables, ...junctionTables(input)] };
}

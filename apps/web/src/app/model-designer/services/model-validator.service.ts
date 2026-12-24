import { Injectable } from '@angular/core';
import {
  ENTITY_NAME_PATTERN,
  INVERSE_RELATION_KIND,
  PROPERTY_NAME_PATTERN,
  TABLE_NAME_PATTERN,
  type RelationKind
} from '../constants';
import type { ModelValidationResult, ValidationResult } from '../interfaces/designer.interface';
import type { DesignEntity, DesignProperty, DesignRelation } from '../models/index.js';
import { inheritedColumnNames, resolveColumnName, resolveForeignKeyColumn, resolveTableName } from '../sql';
import { hasForeignKey, manyToManyInverse, toJunctionTable, toMemberName, toNamespace } from '../utils/design-metadata';

/** 每条关系的错误 */
type RelationErrors = Map<string, string[]>;

function addRelationError(errors: RelationErrors, relationId: string, error: string): void {
  const existing = errors.get(relationId) ?? [];
  if (!existing.includes(error)) errors.set(relationId, [...existing, error]);
}

/** 表的唯一标识。客户端本地的 SQLite 不区分大小写，所以一律按小写比较 */
function tableKey(namespace: string | undefined, name: string): string {
  return `${namespace ?? 'public'}.${name}`.toLowerCase();
}

const RESERVED_WORDS = new Set(['id', 'constructor', 'prototype', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy']);

/**
 * 模型验证服务
 *
 * 验证实体名、属性名以及整体模型的合法性。
 */
@Injectable()
export class ModelValidatorService {
  /** 验证实体名称（PascalCase + 唯一性） */
  validateEntityName(name: string, existingNames: string[]): ValidationResult {
    const errors: string[] = [];
    if (!name.trim()) {
      errors.push('validation.entityNameRequired');
    } else if (!ENTITY_NAME_PATTERN.test(name)) {
      errors.push('validation.entityNameMustBePascalCase');
    }
    if (existingNames.includes(name)) {
      errors.push('validation.entityNameAlreadyExists');
    }
    return { valid: errors.length === 0, errors };
  }

  /** 验证实体逻辑名称及最终 SQL 表名的格式和唯一性 */
  validateEntityIdentity(entity: DesignEntity, siblingEntities: DesignEntity[]): ValidationResult {
    const errors = this.validateEntityName(
      entity.name,
      siblingEntities.map(item => item.name)
    ).errors;
    const explicitTableName = entity.tableName?.trim();
    if (explicitTableName && !TABLE_NAME_PATTERN.test(explicitTableName)) {
      errors.push('validation.tableNameInvalid');
    }
    // 客户端本地的 SQLite 不区分表名大小写，`User` 与 `user` 会是同一张表
    const tableName = resolveTableName(entity).toLowerCase();
    const tableNameExists = siblingEntities.some(item => resolveTableName(item).toLowerCase() === tableName);
    if (tableNameExists) errors.push('validation.tableNameAlreadyExists');
    return { valid: errors.length === 0, errors };
  }

  /** 验证属性名称（camelCase + 保留字 + 唯一性） */
  validatePropertyName(name: string, existingNames: string[]): ValidationResult {
    const errors: string[] = [];
    if (!name.trim()) {
      errors.push('validation.propertyNameRequired');
    } else if (!PROPERTY_NAME_PATTERN.test(name)) {
      errors.push('validation.propertyNameMustBeCamelCase');
    }
    if (RESERVED_WORDS.has(name)) {
      errors.push('validation.propertyNameReservedWord');
    }
    if (existingNames.includes(name)) {
      errors.push('validation.propertyNameAlreadyExists');
    }
    return { valid: errors.length === 0, errors };
  }

  /** 验证子属性名称（camelCase + 同级唯一性） */
  validateChildPropertyName(name: string, siblingNames: string[]): ValidationResult {
    const errors: string[] = [];
    if (!name.trim()) {
      errors.push('validation.propertyNameRequired');
    } else if (!PROPERTY_NAME_PATTERN.test(name)) {
      errors.push('validation.propertyNameMustBeCamelCase');
    }
    if (siblingNames.includes(name)) {
      errors.push('validation.childPropertyNameAlreadyExists');
    }
    return { valid: errors.length === 0, errors };
  }

  /** 全量验证模型设计（实体名、属性名、关系合法性） */
  validateModel(
    entities: DesignEntity[],
    properties: Map<string, DesignProperty[]>,
    relations: Map<string, DesignRelation[]>,
    childProperties?: Map<string, DesignProperty[]>
  ): ModelValidationResult {
    const entityErrors = new Map<string, string[]>();
    const propertyErrors = new Map<string, string[]>();
    const relationErrors = new Map<string, string[]>();
    const globalErrors: string[] = [];

    const allRelations = [...relations.values()].flat();

    for (const entity of entities) {
      const siblings = entities.filter(item => item.id !== entity.id);
      const errs = this.validateEntityIdentity(entity, siblings).errors;
      const props = properties.get(entity.id) ?? [];
      if (props.length === 0) {
        errs.push('validation.entityMustHaveAtLeastOneProperty');
      }
      if (errs.length > 0) entityErrors.set(entity.id, errs);

      this.#validateProperties(props, childProperties, propertyErrors);

      const rels = relations.get(entity.id) ?? [];
      const relNames = new Set<string>();
      for (const rel of rels) {
        const relErrs = this.#validateRelation(rel, entities, allRelations, relNames);
        relNames.add(rel.name);
        if (relErrs.length > 0) relationErrors.set(rel.id, relErrs);
      }
    }

    this.#validateStorage(entities, properties, relations, relationErrors);

    const valid =
      entityErrors.size === 0 && propertyErrors.size === 0 && relationErrors.size === 0 && globalErrors.length === 0;
    return { valid, entityErrors, propertyErrors, relationErrors, globalErrors };
  }

  /**
   * 生成 SQL 前的检查：只拦建不出表的问题。
   *
   * 比 {@link validateModel} 宽：实体没有自定义属性时仍有基类的列，外键关系没有反向也能建列；
   * 多对多缺了另一端就算不出中间表，要拦。
   */
  validateForSql(
    entities: DesignEntity[],
    properties: Map<string, DesignProperty[]>,
    relations: Map<string, DesignRelation[]>
  ): ModelValidationResult {
    const entityErrors = new Map<string, string[]>();
    for (const entity of entities) {
      const siblings = entities.filter(item => item.id !== entity.id);
      const { errors } = this.validateEntityIdentity(entity, siblings);
      if (errors.length > 0) entityErrors.set(entity.id, errors);
    }

    const relationErrors: RelationErrors = new Map();
    const allRelations = [...relations.values()].flat();
    for (const relation of allRelations.filter(item => item.relationKind === 'MANY_TO_MANY')) {
      const errors = this.#validateRelationTarget(relation, entities, allRelations);
      if (errors.length > 0) relationErrors.set(relation.id, errors);
    }
    this.#validateStorage(entities, properties, relations, relationErrors);

    const valid = entityErrors.size === 0 && relationErrors.size === 0;
    return { valid, entityErrors, propertyErrors: new Map(), relationErrors, globalErrors: [] };
  }

  /** 建表时会撞名的关系：外键列与别的列，多对多的中间表与别的表 */
  #validateStorage(
    entities: DesignEntity[],
    properties: Map<string, DesignProperty[]>,
    relations: Map<string, DesignRelation[]>,
    errors: RelationErrors
  ): void {
    for (const entity of entities) {
      this.#validateForeignKeyColumns(entity, properties.get(entity.id) ?? [], relations.get(entity.id) ?? [], errors);
    }
    this.#validateJunctionTables(entities, [...relations.values()].flat(), errors);
  }

  #validateForeignKeyColumns(
    entity: DesignEntity,
    properties: DesignProperty[],
    relations: DesignRelation[],
    errors: RelationErrors
  ): void {
    const columns = [...inheritedColumnNames(entity, relations), ...properties.map(resolveColumnName)];
    const taken = new Set(columns.map(column => column.toLowerCase()));
    const byColumn = new Map<string, DesignRelation[]>();
    for (const relation of relations.filter(item => hasForeignKey(item.relationKind))) {
      const column = resolveForeignKeyColumn(relation).toLowerCase();
      byColumn.set(column, [...(byColumn.get(column) ?? []), relation]);
    }
    for (const [column, sharing] of byColumn) {
      if (sharing.length === 1 && !taken.has(column)) continue;
      for (const relation of sharing) addRelationError(errors, relation.id, 'validation.foreignKeyColumnDuplicated');
    }
  }

  #validateJunctionTables(entities: DesignEntity[], relations: DesignRelation[], errors: RelationErrors): void {
    const byId = new Map<string, DesignEntity>(entities.map(entity => [entity.id, entity]));
    const taken = new Set(
      entities.flatMap(entity =>
        [entity.name, resolveTableName(entity)].map(name => tableKey(toNamespace(entity.entityNamespace), name))
      )
    );
    /** 中间表 → 用到它的关系；一组关系的两端各算一条 */
    const byTable = new Map<string, DesignRelation[]>();
    for (const relation of relations.filter(item => item.relationKind === 'MANY_TO_MANY')) {
      const inverse = manyToManyInverse(relation, relations);
      const source = byId.get(relation.designEntityId);
      const target = byId.get(relation.mappedEntityId ?? '');
      if (!inverse || !source || !target) continue;
      if (toMemberName(inverse.name) === toMemberName(relation.name)) {
        addRelationError(errors, relation.id, 'validation.manyToManyEndsShareName');
      }
      const { namespace, name } = toJunctionTable(source, target);
      const key = tableKey(namespace, name);
      byTable.set(key, [...(byTable.get(key) ?? []), relation]);
    }
    for (const [key, sharing] of byTable) {
      if (sharing.length <= 2 && !taken.has(key)) continue;
      for (const relation of sharing) addRelationError(errors, relation.id, 'validation.junctionTableConflict');
    }
  }

  #validateProperties(
    props: DesignProperty[],
    childProperties: Map<string, DesignProperty[]> | undefined,
    propertyErrors: Map<string, string[]>
  ): void {
    const names = props.map(p => p.name);

    for (const prop of props) {
      const errs: string[] = [];

      if (!PROPERTY_NAME_PATTERN.test(prop.name)) {
        errs.push('validation.propertyNameMustBeCamelCase');
      }
      if (names.filter(n => n === prop.name).length > 1) {
        errs.push('validation.propertyNameAlreadyExists');
      }

      if (prop.propertyType === 'keyValue' && childProperties) {
        const children = childProperties.get(prop.id) ?? [];
        const childNames = children.map(c => c.name);
        for (const child of children) {
          const childErrs: string[] = [];
          if (!PROPERTY_NAME_PATTERN.test(child.name)) {
            childErrs.push('validation.propertyNameMustBeCamelCase');
          }
          if (childNames.filter(n => n === child.name).length > 1) {
            childErrs.push('validation.childPropertyNameAlreadyExists');
          }
          if (childErrs.length > 0) {
            propertyErrors.set(child.id, childErrs);
            if (!errs.includes('validation.childPropertyInvalid')) {
              errs.push('validation.childPropertyInvalid');
            }
          }
        }
      }

      if (errs.length > 0) propertyErrors.set(prop.id, errs);
    }
  }

  #validateRelation(
    rel: DesignRelation,
    entities: DesignEntity[],
    allRelations: DesignRelation[],
    relNames: Set<string>
  ): string[] {
    const errs = this.#validateRelationTarget(rel, entities, allRelations);
    if (relNames.has(rel.name)) errs.push('validation.relationNameDuplicated');
    return errs;
  }

  /** 关系的目标实体与反向关系 */
  #validateRelationTarget(rel: DesignRelation, entities: DesignEntity[], allRelations: DesignRelation[]): string[] {
    const errs: string[] = [];
    const targetEntity = rel.mappedEntityId != null ? entities.find(e => e.id === rel.mappedEntityId) : null;

    if (rel.mappedEntityId == null) {
      errs.push('validation.relationMustSpecifyMappedEntityId');
    } else if (!targetEntity) {
      errs.push('validation.targetEntityDoesNotExist');
    }

    if (!rel.mappedPropertyId) {
      errs.push('validation.relationMustSpecifyMappedPropertyId');
    }

    const inverseKind = INVERSE_RELATION_KIND[rel.relationKind as RelationKind];
    if (!inverseKind || !targetEntity) return errs;

    const inverses = allRelations.filter(
      r =>
        r.designEntityId === rel.mappedEntityId &&
        r.mappedEntityId === rel.designEntityId &&
        r.relationKind === inverseKind
    );
    const mapped = inverses.find(r => r.id === rel.mappedPropertyId);
    if (!mapped && !inverses.some(r => r.id !== rel.id)) {
      errs.push('validation.missingInverseRelation');
    } else if (!mapped && rel.mappedPropertyId) {
      // 指定过、但那条关系已删除或不是这条关系的逆关系：照它生成的代码会映射到错误的属性
      errs.push('validation.relationMustSpecifyMappedPropertyId');
    } else if (rel.relationKind === 'MANY_TO_MANY' && mapped && !manyToManyInverse(rel, allRelations)) {
      // 对端指向的是另一条关系：运行时要求两端互相指向，否则建不出中间表
      errs.push('validation.relationMustSpecifyMappedPropertyId');
    }

    return errs;
  }
}

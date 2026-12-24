import { Entity, EntityBase, getEntityMetadata, type EntityMetadata, type EntityType } from '@aiao/rx';
import '@angular/compiler';
import { DOCUMENT, Injector, PLATFORM_ID, runInInjectionContext } from '@angular/core';
import { afterEach, describe, expect, it } from 'vitest';
import type { DesignEntity, DesignRelation } from '../../models/index.js';
import { CodeGeneratorService } from '../../services/code-generator.service';
import { designToSqlSchema } from '../../sql/design-to-schema';
import type { SqlTable } from '../../sql/types';
import { createTestDatabase } from './sqlite-database';

/**
 * 多对多的中间表由运行时的 SchemaManager 建，设计里没有对应的实体。
 * 这里让真实的 AiaoRx 装载同一份设计，拿它登记的中间表核对生成的 SQL。
 */
describe('多对多中间表与运行时一致', () => {
  let dispose: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await dispose?.();
    dispose = undefined;
  });

  /** 装载设计，返回运行时自己加的表 */
  async function runtimeTables(entities: DesignEntity[], relations: DesignRelation[]): Promise<EntityMetadata[]> {
    const injector = Injector.create({
      providers: [
        { provide: PLATFORM_ID, useValue: 'server' },
        { provide: DOCUMENT, useValue: null }
      ]
    });
    const service = runInInjectionContext(injector, () => new CodeGeneratorService());
    const own = entities.map(entity => {
      const options = service.toMetadataOptions(
        entity,
        [],
        relations.filter(relation => relation.designEntityId === entity.id),
        [],
        entities,
        relations
      );
      // 基类用真的类继承，不走按名字查找
      delete options.extends;
      class Designed extends EntityBase {}
      return Entity(options)(Designed) ?? Designed;
    }) as EntityType[];
    const { database, dispose: close } = await createTestDatabase([...own]);
    dispose = close;
    return database.config.entities
      .filter(type => database.schemaManager.isJunctionEntity(type))
      .map(type => getEntityMetadata(type));
  }

  const sqlTables = (entities: DesignEntity[], relations: DesignRelation[]): SqlTable[] =>
    designToSqlSchema({ entities, relations, properties: [], indexes: [], propertyEntityIds: {} }).tables;

  const entity = (id: string, name: string, overrides: Partial<DesignEntity> = {}) =>
    ({ id, name, extendsBase: 'EntityBase', repositoryType: 'Repository', ...overrides }) as DesignEntity;

  const manyToMany = (id: string, name: string, from: string, to: string, inverse: string, overrides = {}) =>
    ({
      id,
      name,
      relationKind: 'MANY_TO_MANY',
      designEntityId: from,
      mappedEntityId: to,
      mappedPropertyId: inverse,
      sortOrder: 'a0',
      ...overrides
    }) as unknown as DesignRelation;

  it.each<[string, DesignEntity[], DesignRelation[]]>([
    [
      '同一个命名空间',
      [entity('post', 'Post', { tableName: 'posts' }), entity('tag', 'Tag')],
      [manyToMany('r1', 'tags', 'post', 'tag', 'r2'), manyToMany('r2', 'posts', 'tag', 'post', 'r1')]
    ],
    [
      '跨命名空间',
      [entity('user', 'User'), entity('post', 'Post', { entityNamespace: 'Blog' })],
      [manyToMany('r1', 'likedPosts', 'user', 'post', 'r2'), manyToMany('r2', 'LikedBy', 'post', 'user', 'r1')]
    ],
    [
      '实体关联自己',
      [entity('user', 'User')],
      [manyToMany('r1', 'following', 'user', 'user', 'r2'), manyToMany('r2', 'followers', 'user', 'user', 'r1')]
    ],
    [
      '填了列名和级联动作也不影响中间表',
      [entity('post', 'Post'), entity('tag', 'Tag')],
      [
        manyToMany('r1', 'tags', 'post', 'tag', 'r2', { columnName: 'tag_ref', onDeleteAction: 'SET_NULL' }),
        manyToMany('r2', 'posts', 'tag', 'post', 'r1')
      ]
    ]
  ])('%s', async (_name, entities, relations) => {
    const [runtime, ...others] = await runtimeTables(entities, relations);
    expect(others).toEqual([]);

    const tables = sqlTables(entities, relations);
    expect(tables).toHaveLength(entities.length + 1);
    const junction = tables.at(-1);
    expect(junction?.schema ?? 'public').toBe(runtime.namespace);
    expect(junction?.name).toBe(runtime.tableName);
    expect(junction?.columns.map(column => column.name)).toEqual([
      ...[...runtime.propertyMap.values()].map(property => property.columnName),
      ...(runtime.foreignKeyColumnNames ?? [])
    ]);
    const target = (name: string) => tables[entities.findIndex(item => item.name === name)];
    expect(junction?.foreignKeys).toEqual(
      runtime.foreignKeyRelations.map((relation, index) => {
        const column = runtime.foreignKeyColumnNames?.[index];
        return {
          name: `${runtime.namespace}.${runtime.tableName}_${column}_fk`,
          column,
          refSchema: target(relation.mappedEntity).schema,
          refTable: target(relation.mappedEntity).name,
          refColumn: 'id',
          onDelete: relation.onDelete
        };
      })
    );
    const keys = junction?.columns.filter(column => runtime.foreignKeyColumnNames?.includes(column.name));
    expect(keys?.map(column => [column.type, column.nullable])).toEqual([
      ['uuid', false],
      ['uuid', false]
    ]);
    expect(junction?.indexes).toEqual([]);
  });
});

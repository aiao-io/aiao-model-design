import { ENTITY_BASE_METADATA_OPTIONS, RelationKind, transitionMetadata } from '@aiao/rx';
import { TREE_ADJACENCY_LIST_ENTITY_BASE_OPTIONS } from '@aiao/rx-plugin-tree';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { DesignEntity, DesignProperty, DesignRelation } from '../../models/index.js';
import { CodeGeneratorService } from '../../services/code-generator.service';
import { designToSqlSchema } from '../../sql/design-to-schema';

describe('client and SQL schema consistency', () => {
  it('uses the same logical field, physical column, type, and nullability', () => {
    TestBed.configureTestingModule({ providers: [CodeGeneratorService] });
    const service = TestBed.inject(CodeGeneratorService);
    const entity = {
      id: 'post',
      name: 'Post',
      tableName: 'posts',
      displayName: null,
      entityNamespace: 'public',
      extendsBase: 'EntityBase',
      repositoryType: 'Repository',
      sortOrder: 'a0'
    } as unknown as DesignEntity;
    const property = {
      id: 'title',
      designEntityId: 'post',
      name: 'title',
      columnName: 'post_title',
      propertyType: 'string',
      isRequired: true,
      isNullable: false,
      isUnique: false,
      isReadonly: false,
      isSortable: false,
      defaultValue: null,
      displayName: null,
      sortOrder: 'a0'
    } as unknown as DesignProperty;

    const metadata = service.toMetadataOptions(entity, [property], [], [], [entity], []);
    const generated = service.generate([metadata]);
    const runtime = generated.files.find(file => file.path === 'index.js')?.content ?? '';
    const declarations = generated.files.find(file => file.path === 'index.d.ts')?.content ?? '';
    const sql = designToSqlSchema({
      entities: [{ id: 'post', name: 'Post', tableName: 'posts', extendsBase: 'EntityBase' }],
      properties: [
        {
          id: 'title',
          name: 'title',
          columnName: 'post_title',
          propertyType: 'string',
          isRequired: true,
          isNullable: false,
          isUnique: false,
          defaultValue: null,
          sortOrder: 'a0'
        }
      ],
      relations: [],
      indexes: [],
      propertyEntityIds: { title: 'post' }
    });
    const column = sql.tables[0]?.columns.find(value => value.name === 'post_title');

    expect(runtime).toContain('columnName: "post_title"');
    expect(declarations).toContain('title: string;');
    expect(column).toMatchObject({ name: 'post_title', type: 'text', nullable: false });
  });

  it('names columns the way the runtime does when the design leaves them blank', () => {
    TestBed.configureTestingModule({ providers: [CodeGeneratorService] });
    const service = TestBed.inject(CodeGeneratorService);
    const entity = {
      id: 'comment',
      name: 'Comment',
      tableName: 'comments',
      entityNamespace: 'Blog',
      extendsBase: 'EntityBase'
    } as unknown as DesignEntity;
    const post = {
      id: 'post',
      name: 'BlogPost',
      tableName: 'posts',
      extendsBase: 'EntityBase'
    } as unknown as DesignEntity;
    const properties = [
      { id: 'p1', name: 'publishedAt', propertyType: 'date', isUnique: true, sortOrder: 'a0' },
      { id: 'p2', name: 'body_text', propertyType: 'string', sortOrder: 'a1' },
      { id: 'p3', name: 'wordCount', columnName: 'word_count', propertyType: 'integer', sortOrder: 'a2' }
    ] as unknown as DesignProperty[];
    const relations = [
      { id: 'r1', name: 'post', relationKind: 'MANY_TO_ONE', sortOrder: 'a0' },
      { id: 'r2', name: 'PinnedOn', relationKind: 'ONE_TO_ONE', sortOrder: 'a1' },
      { id: 'r3', name: 'origin', columnName: 'origin_id', relationKind: 'MANY_TO_ONE', sortOrder: 'a2' },
      { id: 'r4', name: 'mentions', relationKind: 'MANY_TO_MANY', sortOrder: 'a3' }
    ].map(relation => ({
      ...relation,
      designEntityId: 'comment',
      mappedEntityId: 'post'
    })) as unknown as DesignRelation[];

    const runtime = transitionMetadata(
      service.toMetadataOptions(entity, properties, relations, [], [entity, post], relations),
      ENTITY_BASE_METADATA_OPTIONS
    );
    const sql = designToSqlSchema({
      entities: [entity, post],
      properties,
      relations,
      indexes: [],
      propertyEntityIds: { p1: 'comment', p2: 'comment', p3: 'comment' }
    });

    const comments = sql.tables.find(table => table.name === 'comments');
    expect(comments?.columns.map(column => column.name)).toEqual([
      ...[...runtime.propertyMap.values()].map(property => property.columnName),
      ...(runtime.foreignKeyColumnNames ?? [])
    ]);
    expect(comments?.foreignKeys.map(foreignKey => foreignKey.column)).toEqual(['postId', 'pinnedOnId', 'origin_id']);
    // 运行时给唯一属性和一对一的外键列建唯一索引，名字由 PGlite 适配器按「idx_命名空间_表名_属性名或关系名」拼出
    const unique = [...runtime.propertyMap.values()].filter(property => property.unique && property.name !== 'id');
    expect(unique.map(property => property.name)).toEqual(['publishedAt']);
    const oneToOne = (runtime.foreignKeyRelations ?? []).filter(relation => relation.kind === RelationKind.ONE_TO_ONE);
    expect(oneToOne).toHaveLength(1);
    expect(comments?.indexes).toEqual(
      [...unique, ...oneToOne].map(({ name, columnName }) => ({
        name: `idx_${runtime.namespace}_${runtime.tableName}_${name}`,
        columns: [columnName],
        unique: true
      }))
    );
  });

  it.each([
    ['MANY_TO_ONE', null, null],
    ['MANY_TO_ONE', 'CASCADE', 'RESTRICT'],
    ['MANY_TO_ONE', 'SET_NULL', null],
    ['MANY_TO_ONE', null, 'SET_NULL'],
    ['ONE_TO_ONE', null, null],
    ['ONE_TO_ONE', null, 'SET_NULL'],
    ['ONE_TO_ONE', 'NO_ACTION', null]
  ])(
    'agrees with the runtime on a %s foreign key with ON DELETE %s and ON UPDATE %s',
    (relationKind, onDeleteAction, onUpdateAction) => {
      TestBed.configureTestingModule({ providers: [CodeGeneratorService] });
      const service = TestBed.inject(CodeGeneratorService);
      const comment = { id: 'comment', name: 'Comment', entityNamespace: 'Blog' } as unknown as DesignEntity;
      const post = { id: 'post', name: 'Post' } as unknown as DesignEntity;
      const relations = [
        {
          id: 'r1',
          name: 'post',
          relationKind,
          designEntityId: 'comment',
          mappedEntityId: 'post',
          onDeleteAction,
          onUpdateAction
        }
      ] as unknown as DesignRelation[];

      const runtime = transitionMetadata(
        service.toMetadataOptions(comment, [], relations, [], [comment, post], relations),
        ENTITY_BASE_METADATA_OPTIONS
      );
      const [table] = designToSqlSchema({
        entities: [comment, post],
        properties: [],
        relations,
        indexes: [],
        propertyEntityIds: {}
      }).tables;

      const [relation] = runtime.foreignKeyRelations as {
        nullable?: boolean;
        mappedNamespace?: string;
        onDelete?: string;
      }[];
      expect(table.columns.find(column => column.name === 'postId')?.nullable).toBe(relation.nullable ?? false);
      expect(table.schema ?? 'public').toBe(runtime.namespace);
      expect(table.foreignKeys[0].refSchema ?? 'public').toBe(relation.mappedNamespace);
      expect(table.foreignKeys[0].onDelete).toBe(relation.onDelete);
      expect(table.foreignKeys[0].name).toBe('blog.Comment_postId_fk');
    }
  );

  it.each([
    ['EntityBase', [ENTITY_BASE_METADATA_OPTIONS]],
    ['TreeEntityBase', [TREE_ADJACENCY_LIST_ENTITY_BASE_OPTIONS, ENTITY_BASE_METADATA_OPTIONS]]
  ])('creates the same table as the runtime for a %s entity without a table name', (extendsBase, bases) => {
    TestBed.configureTestingModule({ providers: [CodeGeneratorService] });
    const service = TestBed.inject(CodeGeneratorService);
    const entity = { id: 'category', name: 'BlogCategory', extendsBase } as unknown as DesignEntity;
    const properties = [{ id: 'p1', name: 'title', propertyType: 'string' }] as unknown as DesignProperty[];

    const runtime = transitionMetadata(service.toMetadataOptions(entity, properties, [], [], [entity], []), bases);
    const [table] = designToSqlSchema({
      entities: [entity],
      properties,
      relations: [],
      indexes: [],
      propertyEntityIds: { p1: 'category' }
    }).tables;

    expect(table.name).toBe(runtime.tableName);
    expect(table.columns.map(column => column.name)).toEqual([
      ...[...runtime.propertyMap.values()].map(property => property.columnName),
      ...(runtime.foreignKeyColumnNames ?? [])
    ]);
    expect(table.foreignKeys.map(({ column, refTable, onDelete }) => ({ column, refTable, onDelete }))).toEqual(
      runtime.foreignKeyRelations.map((relation, index) => ({
        column: runtime.foreignKeyColumnNames?.[index],
        refTable: relation.mappedEntity,
        onDelete: relation.onDelete
      }))
    );
  });
});

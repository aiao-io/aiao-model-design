import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DesignEntity, DesignProperty, DesignRelation } from '../../models/index.js';
import { CodeGeneratorService } from '../../services/code-generator.service';

/**
 * 用真实的 `@aiao/rx-client-generator` 核对设计数据到生成代码的换算。
 *
 * `code-generator.service.spec.ts` 把生成器换成了桩，桩接受任何元数据；
 * 设计数据与生成器的约定对不上时只有这里（和浏览器用例）会红。
 */
describe('CodeGeneratorService 生成的代码', () => {
  let service: CodeGeneratorService;

  const entity = (id: string, name: string, overrides: Partial<DesignEntity> = {}): DesignEntity =>
    ({
      id,
      name,
      extendsBase: 'EntityBase',
      repositoryType: 'Repository',
      sortOrder: 'a0',
      ...overrides
    }) as DesignEntity;

  const title = (entityId: string): DesignProperty =>
    ({ id: `${entityId}-title`, name: 'title', propertyType: 'string', sortOrder: 'a0' }) as unknown as DesignProperty;

  const relation = (id: string, name: string, kind: string, target: string, inverse: string): DesignRelation =>
    ({
      id,
      name,
      relationKind: kind,
      mappedEntityId: target,
      mappedPropertyId: inverse,
      onDeleteAction: 'NO_ACTION',
      onUpdateAction: 'SET_NULL',
      sortOrder: 'a0'
    }) as unknown as DesignRelation;

  const POST_COMMENTS = '019b0000-0000-7000-8000-000000000001';
  const COMMENT_POST = '019b0000-0000-7000-8000-000000000002';

  function generate(
    entities: DesignEntity[],
    relations: Record<string, DesignRelation[]> = {}
  ): Record<string, string> {
    const metadata = service.toAllMetadataOptions(
      entities,
      new Map(entities.map(item => [item.id, [title(item.id)]])),
      new Map(Object.entries(relations)),
      new Map()
    );
    const result = service.generate(metadata);
    expect(result.errors).toEqual([]);
    return Object.fromEntries(result.files.map(file => [file.path, file.content]));
  }

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [CodeGeneratorService] });
    service = TestBed.inject(CodeGeneratorService);
  });

  it('双向关系：类型与级联动作用平台枚举的值，映射属性用对端关系的名字', () => {
    const files = generate([entity('post', 'Post'), entity('comment', 'Comment')], {
      post: [relation(POST_COMMENTS, 'comments', 'ONE_TO_MANY', 'comment', COMMENT_POST)],
      comment: [relation(COMMENT_POST, 'post', 'MANY_TO_ONE', 'post', POST_COMMENTS)]
    });

    expect(files['index.js']).toContain('kind: RelationKind.ONE_TO_MANY');
    expect(files['index.js']).toContain('kind: RelationKind.MANY_TO_ONE');
    expect(files['index.js']).toContain('mappedProperty: "post"');
    expect(files['index.js']).toContain('mappedProperty: "comments"');
    expect(files['index.js']).toContain('onDelete: "NO ACTION"');
    expect(files['index.js']).toContain('onUpdate: "SET NULL"');
    // 外键只在多的一侧
    expect(files['index.js']).toContain('columnName: "postId"');
    expect(files['index.js']).not.toContain('commentsId');
  });

  it('默认值按属性类型写进代码：字符串 42 仍是字符串，整数 42 是数字', () => {
    const properties = [
      { id: 'p1', name: 'code', propertyType: 'string', defaultValue: '42', sortOrder: 'a0' },
      { id: 'p2', name: 'count', propertyType: 'integer', defaultValue: '42', sortOrder: 'a1' }
    ] as unknown as DesignProperty[];
    const item = entity('item', 'Item');
    const result = service.generate([service.toMetadataOptions(item, properties, [], [], [item], [])]);

    expect(result.errors).toEqual([]);
    const code = result.files.find(file => file.path === 'index.js')?.content;
    expect(code).toContain('default: "42"');
    expect(code).toContain('default: 42');
  });

  it.each([
    ['SET_NULL', 'postId?: UUID | null;'],
    ['CASCADE', 'postId: UUID;']
  ])('外键的类型跟着级联动作走：%s', (onDeleteAction, declaration) => {
    const files = generate([entity('post', 'Post'), entity('comment', 'Comment')], {
      post: [{ ...relation(POST_COMMENTS, 'comments', 'ONE_TO_MANY', 'comment', COMMENT_POST), onUpdateAction: null }],
      comment: [
        {
          ...relation(COMMENT_POST, 'post', 'MANY_TO_ONE', 'post', POST_COMMENTS),
          onDeleteAction,
          onUpdateAction: null
        }
      ]
    } as unknown as Record<string, DesignRelation[]>);

    const comment = files['index.d.ts'].split('export declare class Comment ')[1];
    expect(comment).toContain(declaration);
  });

  it.each([
    ['ONE_TO_MANY', 'MANY_TO_ONE'],
    ['ONE_TO_ONE', 'ONE_TO_ONE'],
    ['MANY_TO_MANY', 'MANY_TO_MANY']
  ])('%s 关系的两端在不同命名空间', (kind, inverseKind) => {
    const files = generate([entity('post', 'Post'), entity('comment', 'Comment', { entityNamespace: 'Blog' })], {
      post: [relation(POST_COMMENTS, 'comments', kind, 'comment', COMMENT_POST)],
      comment: [relation(COMMENT_POST, 'post', inverseKind, 'post', POST_COMMENTS)]
    });

    expect(files['index.js']).toContain('mappedNamespace: "blog"');
    expect(files['index.js']).toContain('mappedNamespace: "public"');
  });

  it('树实体用树插件的 Repository 生成器', () => {
    const files = generate([
      entity('menu', 'Menu', { extendsBase: 'TreeEntityBase', repositoryType: 'TreeRepository' })
    ]);

    expect(files['index.js']).toContain("import { TreeAdjacencyListEntityBase } from '@aiao/rx-plugin-tree';");
    expect(files['index.d.ts']).toContain('MenuTreeRuleGroup');
  });
});

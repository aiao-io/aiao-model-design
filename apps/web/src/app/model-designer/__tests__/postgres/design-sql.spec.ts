import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CASCADE_ACTIONS } from '../../constants/options';
import { designToSqlSchema, generateCreateSql } from '../../sql';
import type {
  DesignSqlInput,
  DesignSqlInputEntity,
  DesignSqlInputProperty,
  DesignSqlInputRelation
} from '../../sql/types';

/**
 * 把设计器生成的 SQL 放到真实的 PostgreSQL 上执行，核对建出来的表，而不是比对字符串。
 *
 * 由 `aiao-model-design-web:test-sql` 运行，数据库是本地 Trigger.dev 栈里的 Postgres；
 * 每条用例在自己的 schema 里建表，事务结束时回滚，库里不留东西。
 */
const TRIGGER_LOCAL = resolve(import.meta.dirname, '../../../../../../../scripts/trigger/trigger-local.mjs');

/**
 * 执行设计对应的 DDL 和随后的语句，返回查询结果；每行查询结果是一个 JSON 值。
 *
 * 外键延迟到提交时才检查，而这里总是回滚，所以回滚前要让它们立即检查一遍。
 */
function execute(input: DesignSqlInput, statements: string): unknown[] {
  const sql = [
    'BEGIN;',
    'CREATE SCHEMA design_sql;',
    'SET LOCAL search_path TO design_sql;',
    generateCreateSql(designToSqlSchema(input)).sql,
    statements,
    'SET CONSTRAINTS ALL IMMEDIATE;',
    'ROLLBACK;'
  ].join('\n');
  const { status, stdout, stderr } = spawnSync(process.execPath, [TRIGGER_LOCAL, 'psql'], {
    input: sql,
    encoding: 'utf8'
  });
  if (status !== 0) throw new Error(`PostgreSQL 拒绝了生成的 SQL：\n${stderr}\n${sql}`);
  return stdout
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line) as unknown);
}

const entity = (id: string, name: string): DesignSqlInputEntity => ({
  id,
  name,
  tableName: id,
  extendsBase: 'EntityBase'
});

const design = (
  entities: DesignSqlInputEntity[],
  relations: DesignSqlInputRelation[],
  properties: DesignSqlInputProperty[] = []
): DesignSqlInput => ({
  entities,
  relations,
  properties,
  indexes: [],
  propertyEntityIds: Object.fromEntries(properties.map(property => [property.id, entities[0].id]))
});

const belongsTo = (
  name: string,
  target: string,
  overrides: Partial<DesignSqlInputRelation> = {}
): DesignSqlInputRelation => ({
  id: name,
  name,
  relationKind: 'MANY_TO_ONE',
  mappedEntityId: target,
  designEntityId: 'comments',
  ...overrides
});

const COMMENTS_AND_POSTS = [entity('comments', 'Comment'), entity('posts', 'Post')];
const POST = '019b0000-0000-7000-8000-000000000001';
const MOVED_POST = '019b0000-0000-7000-8000-000000000002';
const COMMENT = '019b0000-0000-7000-8000-000000000003';
const BASE_COLUMNS = 'id, "createdAt", "updatedAt"';

describe('生成的 SQL 在 PostgreSQL 上执行', () => {
  it('四种级联动作：ON DELETE 与 ON UPDATE 都建成对应的外键', () => {
    const relations = CASCADE_ACTIONS.map(action =>
      belongsTo(action.toLowerCase(), 'posts', {
        columnName: action.toLowerCase(),
        onDeleteAction: action,
        onUpdateAction: action
      })
    );

    // confdeltype / confupdtype：a = NO ACTION，c = CASCADE，n = SET NULL，r = RESTRICT
    const constraints = execute(
      design(COMMENTS_AND_POSTS, relations),
      `SELECT jsonb_build_array(a.attname, c.confdeltype, c.confupdtype)
         FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
        WHERE c.contype = 'f' AND c.connamespace = 'design_sql'::regnamespace
        ORDER BY a.attname;`
    );

    expect(constraints).toEqual([
      ['cascade', 'c', 'c'],
      ['no_action', 'a', 'a'],
      ['restrict', 'r', 'r'],
      ['set_null', 'n', 'n']
    ]);
  });

  it('删除被引用的行时 SET NULL 清空外键，更新主键时 CASCADE 跟着改', () => {
    const relations = [belongsTo('post', 'posts', { onDeleteAction: 'SET_NULL', onUpdateAction: 'CASCADE' })];

    const foreignKeys = execute(
      design(COMMENTS_AND_POSTS, relations),
      `INSERT INTO posts (${BASE_COLUMNS}) VALUES ('${POST}', now(), now());
       INSERT INTO comments (${BASE_COLUMNS}, "postId") VALUES ('${COMMENT}', now(), now(), '${POST}');
       UPDATE posts SET id = '${MOVED_POST}';
       SELECT jsonb_build_array("postId") FROM comments;
       DELETE FROM posts;
       SELECT jsonb_build_array("postId") FROM comments;`
    );

    expect(foreignKeys).toEqual([[MOVED_POST], [null]]);
  });

  it('外键列按关系命名：指向同一个实体的两条关系各有一列，自己填的列名照用', () => {
    const relations = [
      belongsTo('author', 'users'),
      belongsTo('reviewer', 'users'),
      belongsTo('editor', 'users', { columnName: 'edited_by' })
    ];

    const [columns] = execute(
      design([entity('comments', 'Comment'), entity('users', 'User')], relations),
      `SELECT jsonb_agg(column_name ORDER BY ordinal_position) FROM information_schema.columns
        WHERE table_schema = 'design_sql' AND table_name = 'comments';`
    );

    expect(columns).toEqual([
      'id',
      'createdAt',
      'updatedAt',
      'createdBy',
      'updatedBy',
      'authorId',
      'reviewerId',
      'edited_by'
    ]);
  });

  it('树实体引用自己，又被别的实体引用；没填表名时用实体名', () => {
    const [root, child, post] = [POST, MOVED_POST, COMMENT];
    const input: DesignSqlInput = {
      entities: [
        { id: 'post', name: 'Post' },
        { id: 'category', name: 'Category', extendsBase: 'TreeEntityBase' }
      ],
      relations: [belongsTo('category', 'category', { designEntityId: 'post', onDeleteAction: 'SET_NULL' })],
      properties: [],
      indexes: [],
      propertyEntityIds: {}
    };

    const rows = execute(
      input,
      `INSERT INTO "Category" (${BASE_COLUMNS}, "parentId") VALUES ('${root}', now(), now(), NULL);
       INSERT INTO "Category" (${BASE_COLUMNS}, "parentId") VALUES ('${child}', now(), now(), '${root}');
       INSERT INTO "Post" (${BASE_COLUMNS}, "categoryId") VALUES ('${post}', now(), now(), '${child}');
       SELECT jsonb_build_array(p."categoryId", c."parentId") FROM "Post" p JOIN "Category" c ON c.id = p."categoryId";
       DELETE FROM "Category" WHERE id = '${root}';
       SELECT jsonb_build_array((SELECT count(*) FROM "Category"), "categoryId") FROM "Post";`
    );

    // 删掉根节点，子节点跟着删，引用子节点的文章清空外键
    expect(rows).toEqual([
      [child, root],
      [0, null]
    ]);
  });

  it('没选删除动作时用运行时的默认值；没选更新动作时不写', () => {
    const relations = [
      belongsTo('many', 'posts'),
      belongsTo('one', 'posts', { relationKind: 'ONE_TO_ONE' }),
      belongsTo('cleared', 'posts', { onUpdateAction: 'SET_NULL' })
    ];

    const actions = execute(
      design(COMMENTS_AND_POSTS, relations),
      `SELECT jsonb_build_array(c.conname, c.confdeltype, c.confupdtype) FROM pg_constraint c
        WHERE c.contype = 'f' AND c.connamespace = 'design_sql'::regnamespace ORDER BY c.conname;`
    );

    expect(actions).toEqual([
      ['public.comments_clearedId_fk', 'n', 'n'],
      ['public.comments_manyId_fk', 'r', 'a'],
      ['public.comments_oneId_fk', 'c', 'a']
    ]);
  });

  it('多对多另建中间表：能关联，删掉一端时关联行跟着删，另一端还在', () => {
    const [post, tag, link] = [POST, MOVED_POST, COMMENT];
    const manyToMany = (name: string, from: string, to: string, inverse: string): DesignSqlInputRelation => ({
      id: name,
      name,
      relationKind: 'MANY_TO_MANY',
      designEntityId: from,
      mappedEntityId: to,
      mappedPropertyId: inverse
    });
    const input = design(
      [entity('posts', 'Post'), entity('tags', 'Tag')],
      [manyToMany('labels', 'posts', 'tags', 'articles'), manyToMany('articles', 'tags', 'posts', 'labels')]
    );

    const rows = execute(
      input,
      `INSERT INTO posts (${BASE_COLUMNS}) VALUES ('${post}', now(), now());
       INSERT INTO tags (${BASE_COLUMNS}) VALUES ('${tag}', now(), now());
       INSERT INTO "Post_Tag" (${BASE_COLUMNS}, "labelsId", "articlesId")
         VALUES ('${link}', now(), now(), '${tag}', '${post}');
       SELECT jsonb_build_array("labelsId", "articlesId") FROM "Post_Tag";
       DELETE FROM posts;
       SELECT jsonb_build_array((SELECT count(*) FROM "Post_Tag"), (SELECT count(*) FROM tags));`
    );

    expect(rows).toEqual([
      [tag, post],
      [0, 1]
    ]);
  });

  it('外键列默认不可空，级联动作要清空它时才可空', () => {
    const relations = [
      belongsTo('post', 'posts', { onDeleteAction: 'CASCADE' }),
      belongsTo('origin', 'posts'),
      belongsTo('quoted', 'posts', { onDeleteAction: 'SET_NULL' }),
      belongsTo('pinned', 'posts', { onUpdateAction: 'SET_NULL' })
    ];

    const nullable = execute(
      design(COMMENTS_AND_POSTS, relations),
      `SELECT jsonb_build_array(column_name, is_nullable) FROM information_schema.columns
        WHERE table_schema = 'design_sql' AND table_name = 'comments' AND data_type = 'uuid' AND column_name <> 'id'
        ORDER BY ordinal_position;`
    );

    expect(nullable).toEqual([
      ['postId', 'NO'],
      ['originId', 'NO'],
      ['quotedId', 'YES'],
      ['pinnedId', 'YES']
    ]);
  });

  it('双向一对一：两边互相引用也能写入，同一行不能被引用两次', () => {
    const [user, profile, anotherProfile] = [POST, COMMENT, MOVED_POST];
    const input = design(
      [entity('users', 'User'), entity('profiles', 'Profile')],
      [
        belongsTo('profile', 'profiles', { relationKind: 'ONE_TO_ONE', designEntityId: 'users' }),
        belongsTo('user', 'users', { relationKind: 'ONE_TO_ONE', designEntityId: 'profiles' })
      ]
    );
    const insertPair = `INSERT INTO users (${BASE_COLUMNS}, "profileId") VALUES ('${user}', now(), now(), '${profile}');
       INSERT INTO profiles (${BASE_COLUMNS}, "userId") VALUES ('${profile}', now(), now(), '${user}');`;

    expect(
      execute(
        input,
        `${insertPair}
         SELECT jsonb_build_array(u."profileId", p."userId") FROM users u JOIN profiles p ON p.id = u."profileId";`
      )
    ).toEqual([[profile, user]]);
    expect(() =>
      execute(
        input,
        `${insertPair}
         INSERT INTO profiles (${BASE_COLUMNS}, "userId") VALUES ('${anotherProfile}', now(), now(), '${user}');`
      )
    ).toThrow('duplicate key value violates unique constraint');
  });

  it('实体引用自己：默认不可空时第一行只能指向自己，SET NULL 时可以为空', () => {
    const [founder, employee] = [POST, COMMENT];
    const people = design(
      [entity('people', 'Person')],
      [
        belongsTo('boss', 'people', { designEntityId: 'people' }),
        belongsTo('mentor', 'people', { designEntityId: 'people', onDeleteAction: 'SET_NULL' })
      ]
    );
    const insert = (id: string, boss: string, mentor: string) =>
      `INSERT INTO people (${BASE_COLUMNS}, "bossId", "mentorId") VALUES ('${id}', now(), now(), ${boss}, ${mentor});`;

    expect(
      execute(
        people,
        `${insert(founder, `'${founder}'`, `'${employee}'`)}
         ${insert(employee, `'${founder}'`, 'NULL')}
         DELETE FROM people WHERE id = '${employee}';
         SELECT jsonb_build_array(id, "bossId", "mentorId") FROM people;`
      )
    ).toEqual([[founder, founder, null]]);
    expect(() => execute(people, insert(founder, 'NULL', 'NULL'))).toThrow('violates not-null constraint');
  });

  it('实体按命名空间建在各自的 schema 里，能跨 schema 引用', () => {
    const input: DesignSqlInput = {
      entities: [
        { id: 'comment', name: 'Comment', entityNamespace: 'Blog' },
        { id: 'post', name: 'Post', entityNamespace: 'public' }
      ],
      relations: [
        belongsTo('post', 'post', { designEntityId: 'comment' }),
        belongsTo('pinnedOn', 'post', { designEntityId: 'comment', relationKind: 'ONE_TO_ONE' })
      ],
      properties: [{ id: 'body', name: 'body', propertyType: 'string', isRequired: true }],
      indexes: [{ id: 'i', designEntityId: 'comment', propertyIds: ['body'] }],
      propertyEntityIds: { body: 'comment' }
    };

    const rows = execute(
      input,
      `INSERT INTO "Post" (${BASE_COLUMNS}) VALUES ('${POST}', now(), now());
       INSERT INTO blog."Comment" (${BASE_COLUMNS}, body, "postId", "pinnedOnId")
         VALUES ('${COMMENT}', now(), now(), 'hi', '${POST}', '${POST}');
       SELECT jsonb_build_array(table_schema, table_name) FROM information_schema.tables
        WHERE table_schema IN ('design_sql', 'blog') ORDER BY table_name;
       SELECT jsonb_build_array(i.relname, x.indisunique) FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
        WHERE i.relnamespace = 'blog'::regnamespace AND NOT x.indisprimary ORDER BY i.relname;`
    );

    expect(rows).toEqual([
      ['blog', 'Comment'],
      ['design_sql', 'Post'],
      ['idx_Comment_body', false],
      ['idx_blog_Comment_pinnedOn', true]
    ]);
  });

  it('默认值按属性类型写入', () => {
    const defaults: [name: string, propertyType: string, defaultValue: string, stored: unknown][] = [
      ['answer', 'string', '42', '42'],
      ['agentCode', 'string', '007', '007'],
      ['flag', 'string', 'null', 'null'],
      ['quote', 'string', "it's", "it's"],
      ['level', 'enum', '1', '1'],
      ['total', 'number', '42', 42],
      ['enabled', 'boolean', 'true', true],
      ['settings', 'json', '{"theme":"dark"}', { theme: 'dark' }],
      ['score', 'json', '42', 42],
      ['tags', 'stringArray', '["a","it\'s"]', ['a', "it's"]],
      ['weights', 'numberArray', '[1,2.5]', [1, 2.5]],
      ['noTags', 'stringArray', '[]', []]
    ];
    const properties = defaults.map(([name, propertyType, defaultValue], index) => ({
      id: name,
      name,
      propertyType,
      defaultValue,
      isRequired: true,
      sortOrder: String(index).padStart(2, '0')
    }));

    const [row] = execute(
      design([entity('items', 'Item')], [], properties),
      `INSERT INTO items (${BASE_COLUMNS}) VALUES ('${POST}', now(), now());
       SELECT to_jsonb(items) FROM items;`
    );

    expect(row).toMatchObject(Object.fromEntries(defaults.map(([name, , , stored]) => [name, stored])));
  });

  it('日期默认值 now() 取写入时刻，不是建表时刻', () => {
    const publishedAt = { id: 'p', name: 'publishedAt', propertyType: 'date', defaultValue: 'now()', isRequired: true };

    const [columnDefault] = execute(
      design([entity('items', 'Item')], [], [publishedAt]),
      `SELECT jsonb_build_array(column_default) FROM information_schema.columns
        WHERE table_schema = 'design_sql' AND column_name = 'publishedAt';`
    );

    expect(columnDefault).toEqual(['now()']);
  });
});

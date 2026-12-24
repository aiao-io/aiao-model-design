import { describe, expect, it } from 'vitest';
import { designToSqlSchema } from '../../sql/design-to-schema';
import { generateCreateSql, isDestructiveSql } from '../../sql/generate-sql';
import type { DesignSqlInput, SqlSchema } from '../../sql/types';

function threeEntityDesign(): DesignSqlInput {
  return {
    entities: [
      { id: 'e1', name: 'User', tableName: 'users', extendsBase: 'EntityBase' },
      { id: 'e2', name: 'Post', tableName: 'posts', extendsBase: 'EntityBase' },
      { id: 'e3', name: 'Order', tableName: 'order', extendsBase: 'EntityBase' }
    ],
    properties: [
      {
        id: 'p1',
        name: 'email',
        propertyType: 'string',
        columnName: 'email',
        isRequired: true,
        isUnique: true,
        sortOrder: 'a'
      },
      {
        id: 'p2',
        name: 'status',
        propertyType: 'enum',
        columnName: 'status',
        enumValues: ['draft', 'published'],
        isRequired: true,
        sortOrder: 'a'
      },
      {
        id: 'p3',
        name: 'total',
        propertyType: 'number',
        columnName: 'total',
        isNullable: true,
        sortOrder: 'a'
      },
      {
        id: 'p4',
        name: 'user',
        propertyType: 'string',
        columnName: 'user',
        isRequired: true,
        sortOrder: 'b'
      }
    ],
    relations: [
      {
        id: 'r1',
        name: 'author',
        relationKind: 'MANY_TO_ONE',
        mappedEntityId: 'e1',
        columnName: 'author_id',
        designEntityId: 'e2',
        onDeleteAction: 'CASCADE'
      }
    ],
    indexes: [
      {
        id: 'i1',
        propertyIds: ['p2'],
        isUnique: false,
        displayName: 'idx_posts_status',
        designEntityId: 'e2'
      }
    ],
    propertyEntityIds: {
      p1: 'e1',
      p2: 'e2',
      p3: 'e3',
      p4: 'e3'
    }
  };
}

describe('designToSqlSchema + generateCreateSql', () => {
  it('includes EntityBase columns and CREATE TABLE for 3 entities', () => {
    const schema = designToSqlSchema(threeEntityDesign());
    expect(schema.tables).toHaveLength(3);
    const users = schema.tables.find(t => t.name === 'users');
    expect(users?.columns.map(c => c.name)).toEqual(
      expect.arrayContaining(['id', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'email'])
    );
    expect(users?.columns.find(c => c.name === 'id')?.primaryKey).toBe(true);

    const result = generateCreateSql(schema);
    expect(result.sql).toContain('CREATE TABLE users');
    expect(result.sql).toContain('CREATE TABLE posts');
    expect(result.sql).toContain('CREATE TABLE "order"');
    expect(result.sql).toContain('email text NOT NULL\n');
    expect(result.sql).toContain('CREATE UNIQUE INDEX idx_public_users_email ON users (email);');
    expect(result.sql).toContain("CHECK (status IN ('draft', 'published'))");
    expect(result.sql).toContain('FOREIGN KEY (author_id) REFERENCES users (id) ON DELETE CASCADE');
    expect(result.sql).toContain('CREATE INDEX idx_posts_status ON posts (status)');
  });

  it('header comments list escaped identifiers (reserved / mixed)', () => {
    const result = generateCreateSql(designToSqlSchema(threeEntityDesign()));
    expect(result.sql.startsWith('-- escaped:')).toBe(true);
    expect(result.escapedIdentifiers).toEqual(expect.arrayContaining(['order', 'order.user']));
    expect(result.sql).toContain('"user" text NOT NULL');
  });

  it('uses the entity and property names as they are when overrides are absent', () => {
    const schema = designToSqlSchema({
      entities: [{ id: 'e1', name: 'BlogPost' }],
      properties: [{ id: 'p1', name: 'publishedAt', propertyType: 'date', isRequired: true }],
      relations: [],
      indexes: [{ id: 'i1', propertyIds: ['p1'], designEntityId: 'e1' }],
      propertyEntityIds: { p1: 'e1' }
    });
    expect(schema.tables[0].name).toBe('BlogPost');
    expect(schema.tables[0].columns.some(c => c.name === 'publishedAt')).toBe(true);
    expect(schema.tables[0].indexes[0].columns).toEqual(['publishedAt']);
  });

  it.each([
    ['NO_ACTION', 'NO ACTION'],
    ['CASCADE', 'CASCADE'],
    ['SET_NULL', 'SET NULL'],
    ['RESTRICT', 'RESTRICT']
  ])('writes the %s action as PostgreSQL %s', (action, keyword) => {
    const input = threeEntityDesign();
    input.relations[0].onDeleteAction = action;
    input.relations[0].onUpdateAction = action;

    expect(generateCreateSql(designToSqlSchema(input)).sql).toContain(
      `REFERENCES users (id) ON DELETE ${keyword} ON UPDATE ${keyword} DEFERRABLE INITIALLY DEFERRED;`
    );
  });

  it('names the foreign key column after the relation, not the target entity', () => {
    const input = threeEntityDesign();
    const [author] = input.relations;
    input.relations = [
      { ...author, columnName: null },
      { ...author, id: 'r2', name: 'reviewer', columnName: null }
    ];

    const posts = designToSqlSchema(input).tables.find(table => table.name === 'posts');

    expect(posts?.foreignKeys.map(fk => fk.column)).toEqual(['authorId', 'reviewerId']);
    expect(new Set(posts?.foreignKeys.map(fk => fk.name)).size).toBe(2);
  });

  it.each([
    ['MANY_TO_ONE', 'RESTRICT'],
    ['ONE_TO_ONE', 'CASCADE']
  ])('writes the default delete action of a %s relation and leaves ON UPDATE out', (relationKind, keyword) => {
    const input = threeEntityDesign();
    Object.assign(input.relations[0], { relationKind, onDeleteAction: null });

    expect(generateCreateSql(designToSqlSchema(input)).sql).toContain(
      `REFERENCES users (id) ON DELETE ${keyword} DEFERRABLE INITIALLY DEFERRED;`
    );
  });

  it('creates one join table per many-to-many pair, after the tables it links', () => {
    const { sql } = generateCreateSql(
      designToSqlSchema({
        entities: [
          { id: 'post', name: 'Post', tableName: 'posts' },
          { id: 'tag', name: 'Tag', entityNamespace: 'Blog' }
        ],
        properties: [],
        relations: [
          {
            id: 'r1',
            name: 'tags',
            relationKind: 'MANY_TO_MANY',
            designEntityId: 'post',
            mappedEntityId: 'tag',
            mappedPropertyId: 'r2'
          },
          {
            id: 'r2',
            name: 'posts',
            relationKind: 'MANY_TO_MANY',
            designEntityId: 'tag',
            mappedEntityId: 'post',
            mappedPropertyId: 'r1'
          }
        ],
        indexes: [],
        propertyEntityIds: {}
      })
    );

    expect(sql.match(/CREATE SCHEMA .*/g)).toEqual([
      'CREATE SCHEMA IF NOT EXISTS blog;',
      'CREATE SCHEMA IF NOT EXISTS blog_public;'
    ]);
    expect(sql.match(/CREATE TABLE \S+/g)).toEqual([
      'CREATE TABLE posts',
      'CREATE TABLE blog."Tag"',
      'CREATE TABLE blog_public."Post_Tag"'
    ]);
    expect(sql).toContain('  "tagsId" uuid NOT NULL,\n  "postsId" uuid NOT NULL\n);');
    expect(sql).toContain('FOREIGN KEY ("tagsId") REFERENCES blog."Tag" (id) ON DELETE CASCADE');
    expect(sql).toContain('FOREIGN KEY ("postsId") REFERENCES posts (id) ON DELETE CASCADE');
  });

  it('creates each non-public namespace once and qualifies the tables in it', () => {
    const { sql, escapedIdentifiers } = generateCreateSql(
      designToSqlSchema({
        entities: [
          { id: 'e1', name: 'Post', tableName: 'posts', entityNamespace: 'Blog' },
          { id: 'e2', name: 'Tag', tableName: 'tags', entityNamespace: 'blog' },
          { id: 'e3', name: 'User', tableName: 'users', entityNamespace: 'public' },
          { id: 'e4', name: 'Order', tableName: 'orders', entityNamespace: 'order' }
        ],
        properties: [],
        relations: [
          { id: 'r1', name: 'author', relationKind: 'MANY_TO_ONE', designEntityId: 'e1', mappedEntityId: 'e3' },
          { id: 'r2', name: 'post', relationKind: 'MANY_TO_ONE', designEntityId: 'e2', mappedEntityId: 'e1' }
        ],
        indexes: [],
        propertyEntityIds: {}
      })
    );

    expect(sql.match(/CREATE SCHEMA .*/g)).toEqual([
      'CREATE SCHEMA IF NOT EXISTS blog;',
      'CREATE SCHEMA IF NOT EXISTS "order";'
    ]);
    expect(sql.match(/CREATE TABLE \S+/g)).toEqual([
      'CREATE TABLE blog.posts',
      'CREATE TABLE blog.tags',
      'CREATE TABLE users',
      'CREATE TABLE "order".orders'
    ]);
    expect(sql).toContain('ALTER TABLE blog.posts ADD CONSTRAINT "blog.posts_authorId_fk"');
    expect(sql).toContain('REFERENCES users (id)');
    expect(sql).toContain('REFERENCES blog.posts (id)');
    expect(escapedIdentifiers).toContain('order');
  });

  it('lets a tree entity replace the inherited parent relation, as the runtime does', () => {
    const [table] = designToSqlSchema({
      entities: [{ id: 'e1', name: 'Category', extendsBase: 'TreeEntityBase' }],
      properties: [],
      relations: [
        {
          id: 'r1',
          name: 'parent',
          relationKind: 'MANY_TO_ONE',
          designEntityId: 'e1',
          mappedEntityId: 'e1',
          onDeleteAction: 'SET_NULL'
        }
      ],
      indexes: [],
      propertyEntityIds: {}
    }).tables;

    expect(table.foreignKeys.map(({ column, onDelete }) => [column, onDelete])).toEqual([['parentId', 'SET NULL']]);
  });

  it.each([
    ['string', '42', "'42'"],
    ['string', 'true', "'true'"],
    ['string', "it's", "'it''s'"],
    ['enum', '1', "'1'"],
    ['number', '42', '42'],
    ['integer', '-7', '-7'],
    ['boolean', 'false', 'false'],
    ['date', 'now()', 'now()'],
    ['date', '2026-01-01', "'2026-01-01'"],
    ['json', '42', "'42'"],
    ['keyValue', '{"a": 1}', `'{"a":1}'`],
    ['stringArray', '["a"]', "ARRAY['a']::text[]"],
    ['numberArray', '[1,2]', 'ARRAY[1, 2]::double precision[]'],
    // 类型对不上的值照原样加引号，由 PostgreSQL 报出来，不替用户改
    ['number', 'abc', "'abc'"]
  ])('writes a %s default %s as %s', (propertyType, defaultValue, literal) => {
    const { sql } = generateCreateSql(
      designToSqlSchema({
        entities: [{ id: 'e1', name: 'Item' }],
        properties: [{ id: 'p1', name: 'value', propertyType, defaultValue, isRequired: true }],
        relations: [],
        indexes: [],
        propertyEntityIds: { p1: 'e1' }
      })
    );

    expect(sql).toContain(` NOT NULL DEFAULT ${literal}\n);`);
  });

  it('creates all tables before adding foreign keys', () => {
    const schema = designToSqlSchema({
      entities: [
        { id: 'order', name: 'Order', tableName: 'orders' },
        { id: 'owner', name: 'Owner', tableName: 'owners' }
      ],
      properties: [],
      relations: [
        {
          id: 'owner-relation',
          name: 'owner',
          relationKind: 'MANY_TO_ONE',
          mappedEntityId: 'owner',
          designEntityId: 'order'
        }
      ],
      indexes: [],
      propertyEntityIds: {}
    });

    const { sql } = generateCreateSql(schema);

    const lastCreate = Math.max(sql.indexOf('CREATE TABLE orders'), sql.indexOf('CREATE TABLE owners'));
    expect(sql.indexOf('ALTER TABLE orders ADD CONSTRAINT')).toBeGreaterThan(lastCreate);
  });
});

describe('isDestructiveSql', () => {
  it('detects DROP variants', () => {
    expect(isDestructiveSql('DROP TABLE users;')).toBe(true);
    expect(isDestructiveSql('ALTER TABLE t DROP COLUMN c;')).toBe(true);
    expect(isDestructiveSql('drop index idx_x;')).toBe(true);
    expect(isDestructiveSql('ALTER TABLE t DROP CONSTRAINT fk_x;')).toBe(true);
  });

  it('ignores non-drop DDL', () => {
    expect(isDestructiveSql('CREATE TABLE users (id uuid);')).toBe(false);
    expect(isDestructiveSql('ALTER TABLE t ADD COLUMN c text;')).toBe(false);
  });
});

describe('generateCreateSql empty', () => {
  it('returns empty body for empty schema', () => {
    const empty: SqlSchema = { tables: [] };
    const result = generateCreateSql(empty);
    expect(result.sql).toBe('');
    expect(result.escapedIdentifiers).toEqual([]);
  });
});

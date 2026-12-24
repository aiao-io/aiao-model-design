import { describe, expect, it } from 'vitest';
import type { DesignEntity, DesignProperty, DesignRelation } from '../../models/index.js';
import { ModelValidatorService } from '../../services/model-validator.service';

describe('ModelValidatorService', () => {
  const service = new ModelValidatorService();

  describe('validateEntityName', () => {
    it('MUST accept valid PascalCase name', () => {
      const result = service.validateEntityName('UserProfile', []);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('MUST reject empty name', () => {
      const result = service.validateEntityName('', []);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('validation.entityNameRequired');
    });

    it('MUST reject non-PascalCase name', () => {
      const result = service.validateEntityName('userProfile', []);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('validation.entityNameMustBePascalCase');
    });

    it('MUST reject duplicate name', () => {
      const result = service.validateEntityName('User', ['User', 'Order']);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('validation.entityNameAlreadyExists');
    });
  });

  describe('validatePropertyName', () => {
    it('MUST accept valid camelCase name', () => {
      const result = service.validatePropertyName('firstName', []);
      expect(result.valid).toBe(true);
    });

    it('MUST reject empty name', () => {
      const result = service.validatePropertyName('  ', []);
      expect(result.valid).toBe(false);
    });

    it('MUST reject non-camelCase name', () => {
      const result = service.validatePropertyName('FirstName', []);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('validation.propertyNameMustBeCamelCase');
    });

    it('MUST reject reserved word "id"', () => {
      const result = service.validatePropertyName('id', []);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('validation.propertyNameReservedWord');
    });

    it('MUST reject reserved word "constructor"', () => {
      const result = service.validatePropertyName('constructor', []);
      expect(result.valid).toBe(false);
    });

    it('MUST reject duplicate name', () => {
      const result = service.validatePropertyName('name', ['name', 'age']);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('validation.propertyNameAlreadyExists');
    });
  });

  describe('validateChildPropertyName', () => {
    it('MUST accept valid unique child name', () => {
      const result = service.validateChildPropertyName('host', ['port', 'timeout']);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('MUST reject empty child name', () => {
      const result = service.validateChildPropertyName('', []);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('validation.propertyNameRequired');
    });

    it('MUST reject non-camelCase child name', () => {
      const result = service.validateChildPropertyName('Host', []);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('validation.propertyNameMustBeCamelCase');
    });

    it('MUST reject duplicate sibling name', () => {
      const result = service.validateChildPropertyName('host', ['host', 'port']);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('validation.childPropertyNameAlreadyExists');
    });
  });

  describe('validateModel', () => {
    const makeEntity = (id: string, name: string, tableName?: string): DesignEntity =>
      ({ id, name, tableName }) as DesignEntity;

    const makeProperty = (id: string, name: string, propertyType = 'string'): DesignProperty =>
      ({ id, name, propertyType }) as DesignProperty;

    const makeRelation = (
      id: string,
      name: string,
      kind: string,
      targetId: string,
      entityId: string,
      mapped?: string
    ): DesignRelation =>
      ({
        id,
        name,
        relationKind: kind,
        mappedEntityId: targetId,
        designEntityId: entityId,
        mappedPropertyId: mapped ?? null
      }) as DesignRelation;

    it('MUST pass valid model', () => {
      const entities = [makeEntity('e1', 'User')];
      const properties = new Map([['e1', [makeProperty('p1', 'name')]]]);
      const relations = new Map<string, DesignRelation[]>();
      const result = service.validateModel(entities, properties, relations);
      expect(result.valid).toBe(true);
    });

    it('MUST fail entity with no properties', () => {
      const entities = [makeEntity('e1', 'User')];
      const properties = new Map<string, DesignProperty[]>();
      const relations = new Map<string, DesignRelation[]>();
      const result = service.validateModel(entities, properties, relations);
      expect(result.valid).toBe(false);
      expect(result.entityErrors.get('e1')).toContain('validation.entityMustHaveAtLeastOneProperty');
    });

    it('MUST validate entity names during full-model validation', () => {
      const entities = [makeEntity('e1', 'invalidName')];
      const properties = new Map([['e1', [makeProperty('p1', 'name')]]]);

      const result = service.validateModel(entities, properties, new Map());

      expect(result.entityErrors.get('e1')).toContain('validation.entityNameMustBePascalCase');
    });

    it('MUST reject duplicate entity names', () => {
      const entities = [makeEntity('e1', 'User'), makeEntity('e2', 'User')];
      const properties = new Map([
        ['e1', [makeProperty('p1', 'name')]],
        ['e2', [makeProperty('p2', 'email')]]
      ]);

      const result = service.validateModel(entities, properties, new Map());

      expect(result.entityErrors.get('e1')).toContain('validation.entityNameAlreadyExists');
      expect(result.entityErrors.get('e2')).toContain('validation.entityNameAlreadyExists');
    });

    it('MUST reject duplicate resolved SQL table names', () => {
      // PostgreSQL 区分带引号的大小写，客户端本地的 SQLite 不区分，只差大小写也算重名
      const entities = [makeEntity('e1', 'UserProfile'), makeEntity('e2', 'Account', 'userprofile')];
      const properties = new Map([
        ['e1', [makeProperty('p1', 'name')]],
        ['e2', [makeProperty('p2', 'email')]]
      ]);

      const result = service.validateModel(entities, properties, new Map());

      expect(result.entityErrors.get('e1')).toContain('validation.tableNameAlreadyExists');
      expect(result.entityErrors.get('e2')).toContain('validation.tableNameAlreadyExists');
    });

    it('MUST reject an invalid explicit SQL table name', () => {
      const entities = [makeEntity('e1', 'User', 'invalid-table')];
      const properties = new Map([['e1', [makeProperty('p1', 'name')]]]);

      const result = service.validateModel(entities, properties, new Map());

      expect(result.entityErrors.get('e1')).toContain('validation.tableNameInvalid');
    });

    it('MUST fail relation with non-existent target entity', () => {
      const entities = [makeEntity('e1', 'User')];
      const properties = new Map([['e1', [makeProperty('p1', 'name')]]]);
      const relations = new Map([['e1', [makeRelation('r1', 'orders', 'ONE_TO_MANY', 'NonExistent', 'e1', 'owner')]]]);
      const result = service.validateModel(entities, properties, relations);
      expect(result.valid).toBe(false);
      expect(result.relationErrors.get('r1')).toContain('validation.targetEntityDoesNotExist');
    });

    it('MUST fail relation without mappedPropertyId', () => {
      const entities = [makeEntity('e1', 'User'), makeEntity('e2', 'Order')];
      const properties = new Map([
        ['e1', [makeProperty('p1', 'name')]],
        ['e2', [makeProperty('p2', 'number')]]
      ]);
      const relations = new Map([
        ['e1', [makeRelation('r1', 'orders', 'ONE_TO_MANY', 'e2', 'e1')]],
        ['e2', [makeRelation('r2', 'user', 'MANY_TO_ONE', 'e1', 'e2', 'orders')]]
      ]);
      const result = service.validateModel(entities, properties, relations);
      expect(result.valid).toBe(false);
      expect(result.relationErrors.get('r1')).toContain('validation.relationMustSpecifyMappedPropertyId');
    });

    it('MUST fail duplicate relation names within same entity', () => {
      const entities = [makeEntity('e1', 'User'), makeEntity('e2', 'Order')];
      const properties = new Map([
        ['e1', [makeProperty('p1', 'name')]],
        ['e2', [makeProperty('p2', 'number')]]
      ]);
      const relations = new Map([
        [
          'e1',
          [
            makeRelation('r1', 'orders', 'ONE_TO_MANY', 'e2', 'e1', 'owner'),
            makeRelation('r2', 'orders', 'MANY_TO_ONE', 'e2', 'e1', 'owner')
          ]
        ],
        ['e2', [makeRelation('r3', 'user', 'MANY_TO_ONE', 'e1', 'e2', 'orders')]]
      ]);
      const result = service.validateModel(entities, properties, relations);
      expect(result.valid).toBe(false);
      expect(result.relationErrors.get('r2')).toContain('validation.relationNameDuplicated');
    });

    it('MUST fail when inverse relation is missing', () => {
      const entities = [makeEntity('e1', 'User'), makeEntity('e2', 'Post')];
      const properties = new Map([
        ['e1', [makeProperty('p1', 'name')]],
        ['e2', [makeProperty('p2', 'title')]]
      ]);
      const relations = new Map([['e1', [makeRelation('r1', 'posts', 'ONE_TO_MANY', 'e2', 'e1', 'user')]]]);
      const result = service.validateModel(entities, properties, relations);
      expect(result.valid).toBe(false);
      expect(result.relationErrors.get('r1')).toContain('validation.missingInverseRelation');
    });

    it('MUST pass when both sides of relation exist', () => {
      const entities = [makeEntity('e1', 'User'), makeEntity('e2', 'Post')];
      const properties = new Map([
        ['e1', [makeProperty('p1', 'name')]],
        ['e2', [makeProperty('p2', 'title')]]
      ]);
      const relations = new Map([
        ['e1', [makeRelation('r1', 'posts', 'ONE_TO_MANY', 'e2', 'e1', 'r2')]],
        ['e2', [makeRelation('r2', 'user', 'MANY_TO_ONE', 'e1', 'e2', 'r1')]]
      ]);
      const result = service.validateModel(entities, properties, relations);
      expect(result.relationErrors.has('r1')).toBe(false);
      expect(result.relationErrors.has('r2')).toBe(false);
    });

    it('映射属性指向已删除的关系或不是逆关系的关系时报错，不带着它去生成代码', () => {
      const entities = [makeEntity('e1', 'User'), makeEntity('e2', 'Post')];
      const properties = new Map([
        ['e1', [makeProperty('p1', 'name')]],
        ['e2', [makeProperty('p2', 'title')]]
      ]);
      const relations = new Map([
        [
          'e1',
          [
            makeRelation('r1', 'posts', 'ONE_TO_MANY', 'e2', 'e1', 'deleted'),
            makeRelation('r3', 'drafts', 'ONE_TO_MANY', 'e2', 'e1', 'r4')
          ]
        ],
        [
          'e2',
          [
            makeRelation('r2', 'user', 'MANY_TO_ONE', 'e1', 'e2', 'r1'),
            makeRelation('r4', 'reviewers', 'MANY_TO_MANY', 'e1', 'e2', 'r3')
          ]
        ]
      ]);
      const result = service.validateModel(entities, properties, relations);
      expect(result.relationErrors.get('r1')).toEqual(['validation.relationMustSpecifyMappedPropertyId']);
      expect(result.relationErrors.get('r3')).toEqual(['validation.relationMustSpecifyMappedPropertyId']);
      expect(result.relationErrors.has('r2')).toBe(false);
    });

    it('MUST allow ONE_TO_ONE self relation mapped to itself', () => {
      const entities = [makeEntity('e1', 'User')];
      const properties = new Map([['e1', [makeProperty('p1', 'name')]]]);
      const relations = new Map([['e1', [makeRelation('r1', 'spouse', 'ONE_TO_ONE', 'e1', 'e1', 'r1')]]]);

      const result = service.validateModel(entities, properties, relations);

      expect(result.relationErrors.has('r1')).toBe(false);
      expect(result.valid).toBe(true);
    });

    it('MUST fail property with invalid name pattern', () => {
      const entities = [makeEntity('e1', 'User')];
      const properties = new Map([['e1', [makeProperty('p1', 'InvalidName')]]]);
      const relations = new Map<string, DesignRelation[]>();
      const result = service.validateModel(entities, properties, relations);
      expect(result.propertyErrors.get('p1')).toContain('validation.propertyNameMustBeCamelCase');
    });

    it('MUST fail duplicate property names', () => {
      const entities = [makeEntity('e1', 'User')];
      const properties = new Map([['e1', [makeProperty('p1', 'name'), makeProperty('p2', 'name')]]]);
      const relations = new Map<string, DesignRelation[]>();
      const result = service.validateModel(entities, properties, relations);
      expect(result.propertyErrors.get('p1')).toContain('validation.propertyNameAlreadyExists');
      expect(result.propertyErrors.get('p2')).toContain('validation.propertyNameAlreadyExists');
    });

    it('MUST bubble child property error to parent keyValue property', () => {
      const entities = [makeEntity('e1', 'User')];
      const parent = makeProperty('p1', 'settings', 'keyValue');
      const child = makeProperty('c1', 'InvalidChild', 'string');
      const properties = new Map([['e1', [parent]]]);
      const childProperties = new Map([['p1', [child]]]);
      const relations = new Map<string, DesignRelation[]>();
      const result = service.validateModel(entities, properties, relations, childProperties);
      expect(result.propertyErrors.get('c1')).toContain('validation.propertyNameMustBeCamelCase');
      expect(result.propertyErrors.get('p1')).toContain('validation.childPropertyInvalid');
    });

    it('MUST bubble duplicate child names to parent keyValue property', () => {
      const entities = [makeEntity('e1', 'User')];
      const parent = makeProperty('p1', 'config', 'keyValue');
      const child1 = makeProperty('c1', 'host', 'string');
      const child2 = makeProperty('c2', 'host', 'string');
      const properties = new Map([['e1', [parent]]]);
      const childProperties = new Map([['p1', [child1, child2]]]);
      const relations = new Map<string, DesignRelation[]>();
      const result = service.validateModel(entities, properties, relations, childProperties);
      expect(result.propertyErrors.get('c1')).toContain('validation.childPropertyNameAlreadyExists');
      expect(result.propertyErrors.get('p1')).toContain('validation.childPropertyInvalid');
    });

    describe('建表时会冲突的关系', () => {
      const entities = [makeEntity('e1', 'Post'), makeEntity('e2', 'User')];
      const named = (names: string[]) => names.map((name, index) => makeProperty(`p${index}`, name));
      const pair = (id: string, name: string, inverse: string, from = 'e1', to = 'e2') => [
        makeRelation(id, name, 'MANY_TO_MANY', to, from, `${id}-inverse`),
        makeRelation(`${id}-inverse`, inverse, 'MANY_TO_MANY', from, to, id)
      ];
      const byEntity = (relations: DesignRelation[]) => {
        const map = new Map<string, DesignRelation[]>();
        for (const relation of relations) {
          map.set(relation.designEntityId, [...(map.get(relation.designEntityId) ?? []), relation]);
        }
        return map;
      };
      /** 生成代码与生成 SQL 都要拦，返回两边共同的关系错误 */
      const errorsOf = (
        list: DesignEntity[],
        properties: Map<string, DesignProperty[]>,
        relations: DesignRelation[]
      ) => {
        const sql = service.validateForSql(list, properties, byEntity(relations));
        const model = service.validateModel(list, properties, byEntity(relations));
        for (const [id, errors] of sql.relationErrors) {
          expect(model.relationErrors.get(id)).toEqual(expect.arrayContaining(errors));
        }
        expect(sql.valid).toBe(sql.relationErrors.size === 0);
        return Object.fromEntries(sql.relationErrors);
      };
      const DUPLICATED = ['validation.foreignKeyColumnDuplicated'];

      it.each<[string, string[], Partial<DesignRelation>[]]>([
        ['两条关系填了同一个列名', [], [{ columnName: 'user_id' }, { columnName: 'user_id' }]],
        ['填的列名与另一条关系的默认列名相同', [], [{}, { columnName: 'authorId' }]],
        ['只差大小写：客户端本地的 SQLite 里是同一列', [], [{}, { columnName: 'authorid' }]]
      ])('%s', (_name, names, [first, second]) => {
        const relations = [
          Object.assign(makeRelation('r1', 'author', 'MANY_TO_ONE', 'e2', 'e1'), first),
          Object.assign(makeRelation('r2', 'reviewer', 'ONE_TO_ONE', 'e2', 'e1'), second)
        ];
        expect(errorsOf(entities, new Map([['e1', named(names)]]), relations)).toEqual({
          r1: DUPLICATED,
          r2: DUPLICATED
        });
      });

      it.each<[string, Partial<DesignEntity>, Partial<DesignProperty>, Partial<DesignRelation>]>([
        ['外键列与属性同名', {}, { name: 'authorId' }, {}],
        ['外键列与属性填的列名相同', {}, { name: 'writer', columnName: 'authorId' }, {}],
        ['外键列与基类的列相同', {}, { name: 'title' }, { columnName: 'createdBy' }],
        [
          '外键列与树实体的 parentId 相同',
          { extendsBase: 'TreeEntityBase' },
          { name: 'title' },
          { columnName: 'parentId' }
        ]
      ])('%s', (_name, entity, property, relation) => {
        const relations = [Object.assign(makeRelation('r1', 'author', 'MANY_TO_ONE', 'e2', 'e1'), relation)];
        const properties = new Map([['e1', [Object.assign(makeProperty('p1', ''), property)]]]);
        expect(errorsOf([{ ...entities[0], ...entity } as DesignEntity, entities[1]], properties, relations)).toEqual({
          r1: DUPLICATED
        });
      });

      it('没有外键列的一侧不参与比较；树实体自己的 parent 关系替换继承的那条', () => {
        const relations = [
          makeRelation('r1', 'parent', 'MANY_TO_ONE', 'e1', 'e1'),
          Object.assign(makeRelation('r2', 'comments', 'ONE_TO_MANY', 'e2', 'e1'), { columnName: 'title' })
        ];
        const tree = { ...entities[0], extendsBase: 'TreeEntityBase' } as DesignEntity;
        expect(errorsOf([tree, entities[1]], new Map([['e1', named(['title'])]]), relations)).toEqual({});
      });

      it('一组多对多通过；同两个实体之间有两组时都报错', () => {
        const likes = pair('r1', 'likedBy', 'likes');
        expect(errorsOf(entities, new Map(), likes)).toEqual({});
        const both = errorsOf(entities, new Map(), [...likes, ...pair('r2', 'savedBy', 'saves')]);
        expect(both).toEqual(
          Object.fromEntries(
            ['r1', 'r1-inverse', 'r2', 'r2-inverse'].map(id => [id, ['validation.junctionTableConflict']])
          )
        );
      });

      it.each([
        ['实体名', { name: 'Post_User', tableName: undefined }],
        ['表名', { name: 'Membership', tableName: 'post_user' }]
      ])('中间表与已有实体的%s相同时报错，不在同一个命名空间时不算', (_name, clash) => {
        const other = { id: 'e3', ...clash } as unknown as DesignEntity;
        const relations = pair('r1', 'likedBy', 'likes');
        expect(Object.keys(errorsOf([...entities, other], new Map(), relations))).toEqual(['r1', 'r1-inverse']);
        expect(errorsOf([...entities, { ...other, entityNamespace: 'crm' }], new Map(), relations)).toEqual({});
      });

      it('多对多两端同名时，中间表的两个外键列同名', () => {
        expect(errorsOf(entities, new Map(), pair('r1', 'links', 'links'))).toEqual({
          r1: ['validation.manyToManyEndsShareName'],
          'r1-inverse': ['validation.manyToManyEndsShareName']
        });
      });

      it('多对多缺少反向关系，或两端没有互相指向时，算不出中间表', () => {
        const [likedBy, likes] = pair('r1', 'likedBy', 'likes');
        expect(errorsOf(entities, new Map(), [likedBy])).toEqual({ r1: ['validation.missingInverseRelation'] });
        expect(
          errorsOf(entities, new Map(), [likedBy, { ...likes, mappedPropertyId: 'gone' } as DesignRelation])
        ).toEqual({
          r1: ['validation.relationMustSpecifyMappedPropertyId'],
          'r1-inverse': ['validation.relationMustSpecifyMappedPropertyId']
        });
      });

      it('生成 SQL 不要求实体有自定义属性，也不要求外键关系有反向', () => {
        const relations = byEntity([makeRelation('r1', 'author', 'MANY_TO_ONE', 'e2', 'e1')]);
        expect(service.validateForSql(entities, new Map(), relations).valid).toBe(true);
        expect(service.validateModel(entities, new Map(), relations).valid).toBe(false);
      });
    });

    it('MUST fail relation when mappedEntityId is null', () => {
      const entities = [makeEntity('e1', 'User')];
      const properties = new Map([['e1', [makeProperty('p1', 'name')]]]);
      const relations = new Map([
        ['e1', [makeRelation('r1', 'thing', 'ONE_TO_MANY', null as unknown as string, 'e1', 'other')]]
      ]);
      const result = service.validateModel(entities, properties, relations);
      expect(result.valid).toBe(false);
      expect(result.relationErrors.get('r1')).toContain('validation.relationMustSpecifyMappedEntityId');
    });

    it('MUST pass valid properties with childProperties', () => {
      const entities = [makeEntity('e1', 'User')];
      const parent = makeProperty('p1', 'config', 'keyValue');
      const child1 = makeProperty('c1', 'host', 'string');
      const child2 = makeProperty('c2', 'port', 'number');
      const properties = new Map([['e1', [parent]]]);
      const childProperties = new Map([['p1', [child1, child2]]]);
      const relations = new Map<string, DesignRelation[]>();
      const result = service.validateModel(entities, properties, relations, childProperties);
      expect(result.propertyErrors.size).toBe(0);
    });
  });
});

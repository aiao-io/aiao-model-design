import { describe, expect, it } from 'vitest';
import { sampleShop } from './fixtures';
import { selectedEntities } from './selection';

describe('selectedEntities', () => {
  it('按给定的顺序返回快照里的实体，名称以快照为准', () => {
    const shop = sampleShop();
    shop.entities[1].name = 'PurchaseOrder';
    expect(selectedEntities(shop, ['e-order', 'e-customer']).map(entity => entity.name)).toEqual([
      'PurchaseOrder',
      'Customer'
    ]);
  });

  it('快照里已经没有的实体不返回，重复的只算一次', () => {
    expect(
      selectedEntities(sampleShop(), ['e-gone', 'e-order', 'e-order', 'Customer']).map(entity => entity.id)
    ).toEqual(['e-order']);
    expect(selectedEntities(sampleShop(), [])).toEqual([]);
    expect(selectedEntities({ entities: [] }, ['e-order'])).toEqual([]);
  });
});

import type { ModelSnapshot, SnapshotEntity } from './types';

/**
 * 按 ID 从快照里取出选中的实体，保持给定的顺序，重复的只算一次。
 *
 * 快照里已经没有的 ID 直接略过：浏览器发送前、智能体收到后都经过这里，不会留下指向已删除实体的引用。
 */
export function selectedEntities(snapshot: ModelSnapshot, ids: readonly string[]): SnapshotEntity[] {
  return [...new Set(ids)].flatMap(id => snapshot.entities.find(entity => entity.id === id) ?? []);
}

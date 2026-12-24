import { inlineText } from './inline-text';
import type { ModelSnapshot, SnapshotEntity, SnapshotProperty, SnapshotRelation } from './types';

function propertyLine(property: SnapshotProperty): string {
  const type =
    property.propertyType === 'enum' ?
      `enum(${(property.enumValues ?? []).map(inlineText).join('|')})`
    : property.propertyType;
  const parts = [
    `${inlineText(property.name)}: ${type}`,
    ...(property.isRequired ? ['required'] : []),
    ...(property.isNullable ? ['nullable'] : []),
    ...(property.isUnique ? ['unique'] : []),
    ...(property.defaultValue === null ? [] : [`default=${inlineText(property.defaultValue)}`]),
    ...(property.displayName ? [`「${inlineText(property.displayName)}」`] : [])
  ];
  return `  ${parts.join(' ')}`;
}

function relationLine(snapshot: ModelSnapshot, relation: SnapshotRelation): string {
  const target = snapshot.entities.find(entity => entity.id === relation.mappedEntityId);
  const inverse = target?.relations.find(item => item.id === relation.mappedPropertyId);
  const parts = [
    `${inlineText(relation.name)} → ${target ? inlineText(target.name) : `<缺失:${inlineText(relation.mappedEntityId)}>`}`,
    relation.relationKind,
    `inverse=${inverse ? inlineText(inverse.name) : '<无>'}`,
    ...(relation.onDeleteAction ? [`onDelete=${relation.onDeleteAction}`] : [])
  ];
  return `  ${parts.join(' ')}`;
}

function entityLines(snapshot: ModelSnapshot, entity: SnapshotEntity): string[] {
  const title = `${inlineText(entity.name)}${entity.displayName ? `「${inlineText(entity.displayName)}」` : ''}`;
  const header = entity.entityNamespace ? `${title} namespace=${inlineText(entity.entityNamespace)}` : title;
  const propertyName = (id: string) => inlineText(entity.properties.find(property => property.id === id)?.name ?? id);
  return [
    header,
    ...entity.properties.map(propertyLine),
    ...entity.relations.map(relation => relationLine(snapshot, relation)),
    ...entity.indexes.map(
      index => `  ${index.isUnique ? 'unique ' : ''}index(${index.propertyIds.map(propertyName).join(', ')})`
    )
  ];
}

/**
 * 把模型写成给智能体看的紧凑概要：只用名称，不含 ID。用户填的文字都经 {@link inlineText} 写成单行数据。
 *
 * @param only 只输出这些名称的实体；缺省时输出全部实体
 */
export function outlineModel(snapshot: ModelSnapshot, only?: readonly string[]): string {
  const entities = only ? snapshot.entities.filter(entity => only.includes(entity.name)) : snapshot.entities;
  if (!snapshot.entities.length) return '（空模型，还没有实体）';
  return entities.flatMap(entity => entityLines(snapshot, entity)).join('\n');
}

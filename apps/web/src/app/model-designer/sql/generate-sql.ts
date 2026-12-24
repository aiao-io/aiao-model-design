/**
 * SqlSchema → CREATE SQL
 */
import { quoteIdent, trackEscaped } from './quote';
import type { GenerateSqlResult, SqlColumn, SqlSchema, SqlTable } from './types';

/** 表名，不在 `public` 里时带上 schema。 */
function tableRef(schema: string | undefined, table: string): string {
  return schema ? `${quoteIdent(schema)}.${quoteIdent(table)}` : quoteIdent(table);
}

/** 建表之前要先有的 schema，每个只写一次。 */
function createSchemaSql(tables: readonly SqlTable[], escaped: Set<string>): string[] {
  const schemas = new Set(tables.map(table => table.schema).filter(schema => schema !== undefined));
  return [...schemas].map(schema => {
    trackEscaped(escaped, schema, schema);
    return `CREATE SCHEMA IF NOT EXISTS ${quoteIdent(schema)};`;
  });
}

function columnLine(table: string, col: SqlColumn, escaped: Set<string>): string {
  trackEscaped(escaped, `${table}.${col.name}`, col.name);
  const parts = [quoteIdent(col.name), col.type];
  if (col.primaryKey) parts.push('PRIMARY KEY');
  if (!col.nullable && !col.primaryKey) parts.push('NOT NULL');
  if (col.unique && !col.primaryKey) parts.push('UNIQUE');
  if (col.defaultValue) parts.push(`DEFAULT ${col.defaultValue}`);
  if (col.check) parts.push(`CHECK (${col.check})`);
  return `  ${parts.join(' ')}`;
}

function createTableSql(table: SqlTable, escaped: Set<string>): string {
  trackEscaped(escaped, table.name, table.name);
  const lines = table.columns.map(c => columnLine(table.name, c, escaped));
  return `CREATE TABLE ${tableRef(table.schema, table.name)} (\n${lines.join(',\n')}\n);`;
}

/**
 * 外键延迟到提交时检查，与运行时一致：外键列默认不可空，互相引用的两行不延迟就谁也插不进去。
 */
function createForeignKeySql(table: SqlTable, escaped: Set<string>): string[] {
  return table.foreignKeys.map(fk => {
    trackEscaped(escaped, `${table.name}.${fk.column}`, fk.column);
    trackEscaped(escaped, fk.refTable, fk.refTable);
    const onDel = fk.onDelete ? ` ON DELETE ${fk.onDelete}` : '';
    const onUpd = fk.onUpdate ? ` ON UPDATE ${fk.onUpdate}` : '';
    return `ALTER TABLE ${tableRef(table.schema, table.name)} ADD CONSTRAINT ${quoteIdent(fk.name)} FOREIGN KEY (${quoteIdent(fk.column)}) REFERENCES ${tableRef(fk.refSchema, fk.refTable)} (${quoteIdent(fk.refColumn)})${onDel}${onUpd} DEFERRABLE INITIALLY DEFERRED;`;
  });
}

function createIndexSql(table: SqlTable, escaped: Set<string>): string[] {
  return table.indexes.map(idx => {
    trackEscaped(escaped, idx.name, idx.name);
    const cols = idx.columns.map(c => {
      trackEscaped(escaped, `${table.name}.${c}`, c);
      return quoteIdent(c);
    });
    const unique = idx.unique ? 'UNIQUE ' : '';
    return `CREATE ${unique}INDEX ${quoteIdent(idx.name)} ON ${tableRef(table.schema, table.name)} (${cols.join(', ')});`;
  });
}

/**
 * 从 SqlSchema 生成完整 CREATE DDL
 */
export function generateCreateSql(schema: SqlSchema): GenerateSqlResult {
  const escaped = new Set<string>();
  const statements: string[] = createSchemaSql(schema.tables, escaped);
  for (const table of schema.tables) {
    statements.push(createTableSql(table, escaped));
    statements.push(...createIndexSql(table, escaped));
  }
  for (const table of schema.tables) statements.push(...createForeignKeySql(table, escaped));
  const header = escaped.size > 0 ? `-- escaped: ${[...escaped].sort().join(', ')}\n` : '';
  return {
    sql: header + statements.join('\n\n'),
    escapedIdentifiers: [...escaped].sort()
  };
}

/**
 * 检测 SQL 是否含破坏性语句
 */
export function isDestructiveSql(sql: string): boolean {
  return /\bDROP\s+(TABLE|COLUMN|INDEX|CONSTRAINT)\b/i.test(sql);
}

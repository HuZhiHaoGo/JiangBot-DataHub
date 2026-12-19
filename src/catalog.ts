import { check, ident, type Ref, type Source } from './config.js'

export type Value = string | number | boolean | Date | Buffer | null
export type Row = Record<string, Value>
export interface Result<T = Row> {
  rows: T[]
  affected: number[]
  sets: T[][]
}
export type Execute = (sql: string, params?: Value[]) => Promise<Result>
export interface Column {
  name: string
  type: string
  bytes: number
  precision: number
  scale: number
  nullable: boolean
  generated: boolean
  identity: boolean
  computed: boolean
  hasDefault: boolean
  key: number
  description: string | null
}
export interface Parameter {
  name: string
  type: string
  output: boolean
  position: number
}
export interface Meta {
  ref: Ref
  kind: 'U' | 'V' | 'P' | 'FN' | 'IF' | 'TF'
  columns: Column[]
  parameters: Parameter[]
  indexes: { name: string; column: string; ordinal: number; unique: boolean }[]
  foreignKeys: { column: string; target: string; field: string }[]
  description: string | null
}

// 名字里的点可能就是名字的一部分。因此 schema 和表名分开传，分别加方括号。
// 右方括号要写两次，否则一个特殊表名就能提前结束标识符。
export function quote(s: string) {
  ident(s)
  return '[' + s.replaceAll(']', ']]') + ']'
}
export const qualified = (ref: Ref) => quote(ref[0]) + '.' + quote(ref[1])
export function allowed(c: Source, ref: Ref) {
  const match = (other: Ref) => other[0] === ref[0] && other[1] === ref[1]
  return (
    (!c.schemas || c.schemas.includes(ref[0])) &&
    (!c.include || c.include.some(match)) &&
    !c.exclude?.some(match)
  )
}

// 一次往返取回一张表的结构、主键和参数。只读系统目录，不读取任何业务记录。
// 只按真实名字匹配，不把用户传来的全名交给 OBJECT_ID 去跨库解析。
const metadataSql = `
DECLARE @id int;
SELECT @id=o.object_id FROM sys.objects o JOIN sys.schemas s ON s.schema_id=o.schema_id
WHERE s.name=@p0 AND o.name=@p1 AND o.is_ms_shipped=0 AND o.type IN ('U','V','P','FN','IF','TF');
SELECT SCHEMA_NAME(o.schema_id) AS ownerName,o.name,RTRIM(o.type) AS kind,
 CONVERT(nvarchar(4000),ep.value) AS description FROM sys.objects o
 LEFT JOIN sys.extended_properties ep ON ep.class=1 AND ep.major_id=o.object_id
 AND ep.minor_id=0 AND ep.name='MS_Description' WHERE o.object_id=@id;
SELECT c.name,TYPE_NAME(c.user_type_id) AS type,c.max_length AS bytes,c.precision,c.scale,
 c.is_nullable AS nullable,c.is_identity AS [identity],c.is_computed AS computed,
 CONVERT(bit,CASE WHEN c.default_object_id>0 THEN 1 ELSE 0 END) AS hasDefault,
 CONVERT(bit,CASE WHEN c.is_identity=1 OR c.is_computed=1 OR c.system_type_id=189
 OR c.generated_always_type<>0 THEN 1 ELSE 0 END) AS generated,
 ISNULL(pk.key_ordinal,0) AS [key], CONVERT(nvarchar(4000),ep.value) AS description
FROM sys.columns c
LEFT JOIN (SELECT i.object_id,k.column_id,k.key_ordinal FROM sys.indexes i
 JOIN sys.index_columns k ON i.object_id=k.object_id AND i.index_id=k.index_id
 WHERE i.is_primary_key=1) pk ON pk.object_id=c.object_id AND pk.column_id=c.column_id
LEFT JOIN sys.extended_properties ep ON ep.class=1 AND ep.major_id=c.object_id
 AND ep.minor_id=c.column_id AND ep.name='MS_Description'
WHERE c.object_id=@id AND c.is_hidden=0 ORDER BY c.column_id;
SELECT name, TYPE_NAME(user_type_id) AS type, is_output AS [output],parameter_id AS position
 FROM sys.parameters WHERE object_id=@id ORDER BY parameter_id;
SELECT i.name, COL_NAME(i.object_id,k.column_id) AS [column],k.key_ordinal AS ordinal,i.is_unique AS [unique]
 FROM sys.indexes i JOIN sys.index_columns k ON k.object_id=i.object_id AND k.index_id=i.index_id
 WHERE i.object_id=@id AND i.index_id>0 AND k.column_id>0;
SELECT COL_NAME(parent_object_id,parent_column_id) AS [column],
 OBJECT_SCHEMA_NAME(referenced_object_id)+'.'+OBJECT_NAME(referenced_object_id) AS target,
 COL_NAME(referenced_object_id,referenced_column_id) AS field
 FROM sys.foreign_key_columns WHERE parent_object_id=@id;`

export async function inspect(run: Execute, ref: Ref): Promise<Meta> {
  const { sets } = await run(metadataSql, [...ref])
  const obj = sets[0]?.[0]
  // SQL Server 常常忽略大小写和尾部空格。再次按实际名字确认，防止绕开本地排除规则。
  check(
    obj && obj.ownerName === ref[0] && obj.name === ref[1],
    '对象不存在、不可见或名称大小写不符',
    'NOT_FOUND',
  )
  return {
    ref,
    kind: obj.kind,
    description: obj.description,
    columns: sets[1],
    parameters: sets[2],
    indexes: sets[3],
    foreignKeys: sets[4],
  } as unknown as Meta
}

export async function listObjects(c: Source, run: Execute) {
  const { rows } = await run(`SELECT SCHEMA_NAME(schema_id) AS [schema], name, RTRIM(type) AS kind
    FROM sys.objects WHERE is_ms_shipped=0 AND type IN ('U','V','P','FN','IF','TF')
    ORDER BY 1,2`)
  return rows.filter((row) => allowed(c, [String(row.schema), String(row.name)]))
}

/** 同时有十个请求第一次查员工表，也只发一次结构查询。失败的 Promise 不能永远留在缓存。 */
export class Catalog {
  private entries = new Map<
    string,
    { ref: Ref; until: number; lastUsed: number; value: Promise<Meta>; retryAt: number }
  >()
  constructor(private c: Source) {}
  get size() {
    return this.entries.size
  }
  resolve(table: string | Ref): Ref {
    const ref = typeof table === 'string' ? [this.c.schema, table] : table
    check(Array.isArray(ref) && ref.length === 2, '表名格式错误')
    const [s, n] = ref
    ident(s)
    ident(n)
    check(allowed(this.c, [s, n]), '对象超出数据源配置范围', 'DENIED')
    return [s, n]
  }
  clear(name?: string | Ref) {
    if (name === undefined) this.entries.clear()
    else this.entries.delete(JSON.stringify(this.resolve(name)))
  }
  expired() {
    // 不要为了刷新一张上周只查过一次的表，一直占着数据库连接。
    const now = Date.now()
    for (const [key, entry] of this.entries)
      if (now - entry.lastUsed > this.c.refreshMs * 3) this.entries.delete(key)
    return [...this.entries.values()].filter((x) => x.until <= now).map((x) => x.ref)
  }
  // seen 是本次操作真正用过的那份结构。别人已刷新时直接借用新结果，避免多个插件同时查系统表。
  // 同一张表连续拼错字段时，三秒内最多触发一次额外刷新。手动清除和正常到期不受影响。
  recheck(table: string | Ref, run: Execute, seen: Promise<Meta>) {
    const key = JSON.stringify(this.resolve(table))
    const current = this.entries.get(key)
    if (current && (current.value !== seen || Date.now() < current.retryAt)) return current.value
    return this.load(table, run, false, true)
  }
  get(table: string | Ref, run: Execute, background = false): Promise<Meta> {
    return this.load(table, run, background, false)
  }
  private load(table: string | Ref, run: Execute, background: boolean, forced: boolean): Promise<Meta> {
    const ref = this.resolve(table)
    const key = JSON.stringify(ref)
    const old = this.entries.get(key)
    if (old && !background) old.lastUsed = Date.now()
    if (!forced && old && old.until > Date.now()) return old.value
    const value = inspect(run, ref)
    this.entries.set(key, {
      ref,
      retryAt: forced ? Date.now() + 3000 : 0,
      until: Date.now() + this.c.refreshMs,
      lastUsed: old?.lastUsed ?? Date.now(),
      value,
    })
    void value.catch(() => {
      const current = this.entries.get(key)
      if (current?.value !== value) return
      // 刷新时表可能正被改名或已经删除。短暂保留失败结果，避免一批请求接连冲击系统表。
      // 到时会自动重读，也可手动清缓存。绝不把失败结果留满五分钟。
      if (forced) current.until = Date.now() + 3000
      else this.entries.delete(key)
    })
    return value
  }
}

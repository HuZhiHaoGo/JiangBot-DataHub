import { check, limit, object, type Ref } from './config.js'
import { qualified, quote, type Column, type Meta, type Row, type Value } from './catalog.js'

export type Table = string | Ref
export type Filter =
  | Value
  | { op: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'like'; value: Value }
  | { op: 'in'; value: Value[] }
export type Where = Record<string, Filter>
export interface Select {
  fields?: string[]
  where?: Where
  order?: [string, 'ASC' | 'DESC'][]
  take?: number
  skip?: number
  group?: string[]
  aggregates?: { fn: 'COUNT' | 'SUM' | 'AVG' | 'MIN' | 'MAX'; field: string; as: string }[]
  join?: {
    table: Table
    local: string
    foreign: string
    fields: Record<string, string>
    kind?: 'LEFT' | 'INNER'
  }
}
export interface Statement {
  sql: string
  params: Value[]
}

export function field(meta: Meta, name: string) {
  const col = meta.columns.find((c) => c.name === name)
  check(col, '字段不存在或不可用', 'COLUMN')
  return col
}
export function scalar(v: unknown): asserts v is Value {
  check(
    v === null ||
      typeof v === 'string' ||
      typeof v === 'boolean' ||
      (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER) ||
      (v instanceof Date && Number.isFinite(v.getTime())) ||
      Buffer.isBuffer(v),
    '参数必须是有效的标量值，大整数请传十进制字符串',
  )
}
// 高精度金额如果先变成 JS 小数，后面再转回字符串已经来不及了。读和写都按十进制文本保留。
const exact = ['decimal', 'numeric', 'money', 'smallmoney', 'bigint']
function projection(c: Column, alias: string, out: string) {
  const key = alias + '.' + quote(c.name)
  return (exact.includes(c.type) ? 'CONVERT(varchar(80),' + key + ',2)' : key) + ' AS ' + quote(out)
}
function validate(c: Column, v: Value) {
  scalar(v)
  if (v === null) return
  if (exact.includes(c.type)) {
    check(typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v), '大整数或金额请传十进制字符串')
    const [whole, frac = ''] = v.replace('-', '').split('.')
    check(
      frac.length <= c.scale && whole!.replace(/^0+/, '').length <= c.precision - c.scale,
      '精确数值超出字段范围',
    )
  }
  if (['tinyint', 'smallint', 'int'].includes(c.type)) check(Number.isSafeInteger(v), '整数字段需要整数')
  if (c.type === 'bit') check(typeof v === 'boolean', 'bit 字段请传布尔值')
  if (['nvarchar', 'nchar', 'varchar', 'char'].includes(c.type)) {
    check(typeof v === 'string', '文本字段请传字符串')
    check(c.bytes < 0 || v.length * (c.type.startsWith('n') ? 2 : 1) <= c.bytes, '文本超出字段长度')
  }
}
function bind(params: Value[], v: Value, c: Column) {
  validate(c, v)
  check(params.length < 2000, '参数过多，请分批执行')
  const key = '@p' + params.length
  params.push(v)
  return key
}
const ops = { eq: '=', ne: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=', like: 'LIKE' }
// 用户传进来的只有值。运算符必须从固定表中选，表名、字段名要先查元数据再引用。
function conditions(m: Meta, w: Where, params: Value[], write = false): string {
  object(w)
  const entries = Object.entries(w)
  if (write) check(entries.length, '拒绝空条件更新或删除', 'UNSAFE')
  if (!entries.length) return ''
  return (
    ' WHERE ' +
    entries
      .map(([name, input]) => {
        const col = field(m, name)
        const key = (write ? '' : 'a.') + quote(name)
        let op: string = 'eq'
        let v: unknown = input
        if (input && typeof input === 'object' && !(input instanceof Date) && !Buffer.isBuffer(input)) {
          object(input)
          check(typeof input.op === 'string', '查询运算符无效')
          op = input.op
          v = input.value
        }
        if (op === 'in') {
          check(Array.isArray(v) && v.length > 0, 'IN 条件不能为空')
          return key + ' IN (' + v.map((x) => bind(params, x, col)).join(',') + ')'
        }
        check(Object.hasOwn(ops, op), '查询运算符无效')
        if (v === null) {
          check(op === 'eq' || op === 'ne', '空值只允许判等')
          return key + (op === 'eq' ? ' IS NULL' : ' IS NOT NULL')
        }
        scalar(v)
        return key + ' ' + ops[op as keyof typeof ops] + ' ' + bind(params, v, col)
      })
      .join(' AND ')
  )
}

/**
 * 把业务对象变成一条参数化查询。主表叫 a，关联表叫 b，这样两张表都叫“编号”也能分清。
 * 没有排序时只取前几条。要跨页，请用主键或明确指定的稳定排序，避免前后页出现重复记录。
 */
export function select(m: Meta, o: Select = {}, other?: Meta): Statement {
  check(['U', 'V'].includes(m.kind), '请选择表或视图')
  object(o as unknown)
  const params: Value[] = []
  const a = (name: string) => 'a.' + quote(field(m, name).name)
  const agg = o.aggregates ?? []
  const group = o.group ?? []
  const grouped = agg.length > 0 || group.length > 0
  const fields = o.fields ?? (grouped ? group : m.columns.map((c) => c.name))
  const outputNames = [...fields, ...agg.map((x) => x.as), ...Object.keys(o.join?.fields ?? {})]
  check(new Set(outputNames).size === outputNames.length, '输出列重名，请给关联或统计字段换个别名')
  const parts = fields.map((n) => {
    check(!grouped || group.includes(n), '普通列应同时出现在分组中')
    return projection(field(m, n), 'a', n)
  })
  for (const x of agg) {
    check(['COUNT', 'SUM', 'MIN', 'MAX', 'AVG'].includes(x.fn), '聚合函数无效')
    const exp = x.fn + '(' + a(x.field) + ')'
    parts.push(
      (x.fn !== 'COUNT' && exact.includes(field(m, x.field).type)
        ? 'CONVERT(varchar(80),' + exp + ',2)'
        : exp) +
        ' AS ' +
        quote(x.as),
    )
  }
  let from = qualified(m.ref) + ' AS a'
  if (o.join) {
    const j = o.join
    check(other && ['U', 'V'].includes(other.kind) && !grouped, '关联对象无效或不支持分组')
    const kind = j.kind ?? 'INNER'
    check(kind === 'LEFT' || kind === 'INNER', '关联方式无效')
    from +=
      ' ' +
      kind +
      ' JOIN ' +
      qualified(other.ref) +
      ' AS b ON ' +
      a(j.local) +
      '=b.' +
      quote(field(other, j.foreign).name)
    object(j.fields)
    for (const [out, n] of Object.entries(j.fields)) parts.push(projection(field(other, n), 'b', out))
  }
  check(parts.length, '至少需要一个查询字段')
  const skip = limit(o.skip ?? 0, 0, 2147483647)
  const take = limit(o.take ?? 100, 1, 5000)
  const keys = m.columns.filter((c) => c.key).sort((x, y) => x.key - y.key)
  const order = o.order ?? (grouped ? [] : keys.map((c) => [c.name, 'ASC'] as const))
  check(!skip || order.length, '跨页查询请指定稳定排序')
  let sql =
    'SELECT ' +
    (order.length ? '' : 'TOP (' + take + ') ') +
    parts.join(',') +
    ' FROM ' +
    from +
    conditions(m, o.where ?? {}, params)
  if (group.length) sql += ' GROUP BY ' + group.map(a).join(',')
  if (order.length)
    sql +=
      ' ORDER BY ' +
      order
        .map(([n, d]) => {
          check(d === 'ASC' || d === 'DESC', '排序方向无效')
          return a(n) + ' ' + d
        })
        .join(',') +
      ' OFFSET ' +
      skip +
      ' ROWS FETCH NEXT ' +
      take +
      ' ROWS ONLY'
  return { sql, params }
}

/**
 * 新增、修改、删除共用一套列检查。哪怕数据库允许直接操作视图，这里也只写有主键的普通表。
 * 批量插入时以第一行的字段顺序为准，后续行即使属性顺序不同，也会按名字把值放到正确的列。
 */
export function change(
  m: Meta,
  action: 'insert' | 'update' | 'delete',
  rows: Row[],
  where?: Where,
): Statement {
  check(m.kind === 'U' && m.columns.some((c) => c.key), '动态写入只开放给有主键的普通表', 'DENIED')
  const params: Value[] = []
  const table = qualified(m.ref)
  if (action === 'delete')
    return { sql: 'DELETE FROM ' + table + conditions(m, where!, params, true), params }
  limit(rows.length, 1, 1000)
  rows.forEach(object)
  const names = Object.keys(rows[0]!)
  check(names.length, '写入字段不能为空')
  const tuples = rows.map((r) => {
    check(
      Object.keys(r).length === names.length && names.every((n) => Object.hasOwn(r, n)),
      '批量写入每行字段必须一致',
    )
    return names.map((n) => {
      const c = field(m, n)
      check(!c.generated && !(action === 'update' && c.key), '不能修改自动生成列或更新主键')
      check(c.nullable || r[n] !== null, '非空字段不能为 null')
      return bind(params, r[n]!, c)
    })
  })
  if (action === 'update') {
    check(rows.length === 1, '批量更新请在事务里逐次执行')
    const setters = names.map((n, i) => quote(n) + '=' + tuples[0]![i]).join(',')
    return { sql: 'UPDATE ' + table + ' SET ' + setters + conditions(m, where!, params, true), params }
  }
  return {
    sql:
      'INSERT INTO ' +
      table +
      ' (' +
      names.map(quote).join(',') +
      ') VALUES ' +
      tuples.map((values) => '(' + values.join(',') + ')').join(','),
    params,
  }
}

/** 存储过程的参数名不从调用方拿。按目录中的位置传值，输出参数用本地变量接住。 */
export function routine(m: Meta, args: Value[]): Statement {
  check(['P', 'FN', 'TF', 'IF'].includes(m.kind), '需要存储过程或函数')
  const spec = m.parameters.filter((x) => x.position > 0)
  check(spec.length === args.length, '请按声明顺序提供所有参数，纯输出参数传 null')
  args.forEach(scalar)
  const declarations: string[] = []
  const outputs: string[] = []
  const values = spec
    .map((p, i) => {
      const value = '@p' + i
      if (!p.output) return value
      const type = p.type.toLowerCase()
      check(
        ['int', 'bit', 'bigint', 'nvarchar', 'varchar', 'uniqueidentifier', 'datetime', 'datetime2'].includes(
          type,
        ),
        '输出参数类型暂不支持',
      )
      const local = '@out' + i
      declarations.push(
        'DECLARE ' + local + ' ' + type + (type.endsWith('char') ? '(max)' : '') + '=' + value + ';',
      )
      outputs.push(local + ' AS ' + quote(p.name))
      return local + ' OUTPUT'
    })
    .join(',')
  const name = qualified(m.ref)
  const sql =
    m.kind === 'P'
      ? declarations.join(' ') +
        ' EXEC ' +
        name +
        ' ' +
        values +
        ';' +
        (outputs.length ? ' SELECT ' + outputs.join(',') : '')
      : (m.kind === 'FN' ? 'SELECT ' : 'SELECT * FROM ') +
        name +
        '(' +
        values +
        ')' +
        (m.kind === 'FN' ? ' AS [value]' : '')
  return { sql, params: args }
}

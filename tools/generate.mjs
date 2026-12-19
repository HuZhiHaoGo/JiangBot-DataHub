// 只生成一个完整的映射文件。业务代码写在其他文件里，避免重新生成时覆盖人工改动。
export function generate(meta, entity) {
  if (!/^[A-Z][a-zA-Z0-9_]*$/.test(entity)) throw Error('实体名请使用大写字母开头的英文标识符')
  if (!['U', 'V'].includes(meta.kind)) throw Error('请选择表或视图')
  const columns = Object.create(null)
  const lines = []
  for (const c of meta.columns) {
    const key = c.name
    if (['__proto__', 'prototype', 'constructor'].includes(key)) throw Error('特殊属性请使用动态接口')
    let type = 'unknown'
    if (['int', 'smallint', 'tinyint', 'real', 'float'].includes(c.type)) type = 'number'
    if (
      [
        'char',
        'nchar',
        'varchar',
        'nvarchar',
        'text',
        'ntext',
        'uniqueidentifier',
        'bigint',
        'decimal',
        'numeric',
        'money',
        'smallmoney',
        'xml',
      ].includes(c.type)
    )
      type = 'string'
    if (['date', 'time', 'datetimeoffset', 'datetime', 'datetime2', 'smalldatetime'].includes(c.type))
      type = 'Date'
    if (['binary', 'varbinary', 'image', 'rowversion', 'timestamp'].includes(c.type)) type = 'Buffer'
    if (c.type === 'bit') type = 'boolean'
    lines.push('  ' + JSON.stringify(key) + ': ' + type + (c.nullable ? ' | null' : ''))
    const col = { name: key, type: c.type, primary: !!c.key, nullable: !!c.nullable }
    if (c.identity) col.generated = 'increment'
    if (c.generated) Object.assign(col, { insert: false, update: false })
    if (['numeric', 'decimal'].includes(c.type))
      Object.assign(col, { precision: c.precision, scale: c.scale })
    if (['nvarchar', 'varchar', 'nchar', 'char', 'binary', 'varbinary'].includes(c.type))
      col.length = c.bytes < 0 ? 'MAX' : c.bytes / (c.type.startsWith('n') ? 2 : 1)
    columns[key] = col
  }
  const schema = { name: entity, tableName: meta.ref[1], schema: meta.ref[0], columns }
  let code =
    '// 由 DataHub 生成。这里是动态查询的结果类型；数据库结构改变后请重新生成并复核。\nexport interface ' +
    entity +
    ' {\n' +
    lines.join('\n') +
    '\n}\n'
  if (
    meta.kind === 'U' &&
    meta.columns.some((c) => c.key) &&
    ![...meta.ref, ...meta.columns.map((c) => c.name)].some((n) => /[."]/.test(n))
  ) {
    code +=
      '\n// 仅供可信后端登记。ORM 读取金额、日期等字段时请按驱动的实际类型核对。\nexport const ' +
      entity +
      'Schema = ' +
      JSON.stringify(schema, null, 2) +
      ' as const\n'
  }
  return code
}

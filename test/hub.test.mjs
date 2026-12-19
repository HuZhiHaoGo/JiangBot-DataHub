import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { parseConfig } from '../dist/config.js'
import { createHub } from '../dist/service.js'
import { dataSource } from '../dist/driver.js'
import { Catalog, quote } from '../dist/catalog.js'
import { change, select, routine } from '../dist/sql.js'
import { generate } from '../tools/generate.mjs'
import * as plugin from '../dist/index.js'
import { EntitySchema } from 'typeorm'
import ts from 'typescript'

const col = (name, type = 'nvarchar', key = 0) => ({
  name,
  type,
  bytes: 100,
  precision: 18,
  scale: 2,
  key,
  generated: !!key,
  nullable: false,
})
const table = {
  kind: 'U',
  ref: ['人事', '员工] 表'],
  columns: [col('ID', 'int', 1), col('姓名'), col('Order'), col('金额', 'decimal')],
}
const cfg = (patch = {}) =>
  parseConfig({
    sources: {
      main: {
        server: 'test.local',
        database: 'unit',
        auth: 'sql',
        user: 'reader',
        credential: 'test-key',
        schema: '人事',
        ...patch,
      },
    },
  })
const has = (code) => (e) => e.code === code

// 这里模拟的是数据库驱动边界。测试 SQL 编译、缓存和事务时不打开任何 TCP 连接。
function fixture(t, overrides = {}, fail = false) {
  const events = []
  const hub = createHub(cfg(overrides), async () => {
    events.push('open')
    return {
      close: async () => events.push('close'),
      session: async (iso) => ({
        run: async (sql, args) => {
          if (sql.includes('sys.objects')) {
            events.push('metadata')
            return { sets: [[{ ownerName: args[0], name: args[1], kind: 'U' }], table.columns, [], [], []] }
          }
          events.push(sql)
          if (fail) throw Error('password-secret')
          return { rows: [{ ID: 1 }], sets: [], affected: [1] }
        },
        finish: async (ok) => {
          if (iso) events.push(ok ? 'commit' : 'rollback')
        },
      }),
    }
  })
  t.after(() => hub.close())
  return { hub, events, db: hub.service.source() }
}
test('配置拒绝明文密码、不明开关和错误类型', () => {
  for (const x of [
    { password: 'test' },
    { exclud: [] },
    { poolMax: -1 },
    { raw: 'false' },
    { auth: 'windows' },
    { auth: undefined },
    { user: '  ' },
    { credential: '../bad' },
    { credential: undefined },
    { user: undefined },
  ])
    assert.throws(() => cfg(x), has('INVALID'))
})
test('中文、点、空格、右方括号与保留字保留原义', () => {
  assert.equal(quote('a.b] c'), '[a.b]] c]')
  const cmd = select(table, { fields: ['Order'], where: { 姓名: "O'Brien" }, skip: 20, take: 10 })
  assert.match(cmd.sql, /\[人事\]\.\[员工\]\] 表\]/)
  assert.ok(cmd.sql.includes('[Order]') && !cmd.sql.includes("O'Brien"))
  assert.deepEqual(cmd.params, ["O'Brien"])
  assert.ok(cmd.sql.includes('OFFSET 20 ROWS FETCH NEXT 10'))
})
test('无效字段、空 IN、非法排序、非法运算符、分页上限均拒绝', () => {
  for (const o of [
    { fields: ['无'] },
    { where: { 姓名: { op: 'in', value: [] } } },
    { order: [['ID', 'wrong']] },
    { where: { ID: { op: 'wrong', value: 4 } } },
    { take: 5001 },
  ])
    assert.throws(() => select(table, o))
})
test('组合条件、关联查询和分组统计', () => {
  const cmd = select(
    table,
    {
      fields: ['ID'],
      join: { table: table.ref, kind: 'LEFT', local: 'ID', foreign: 'ID', fields: { 联系人: '姓名' } },
      where: { 姓名: { op: 'like', value: '王%' }, ID: { op: 'in', value: [1, 2] } },
    },
    table,
  )
  assert.ok(cmd.sql.includes('LEFT JOIN') && cmd.sql.includes('IN (@p1,@p2)'))
  assert.deepEqual(cmd.params, ['王%', 1, 2])
  assert.ok(
    select(table, { group: ['姓名'], aggregates: [{ fn: 'COUNT', field: 'ID', as: '数量' }] }).sql.includes(
      'GROUP BY',
    ),
  )
})
test('空条件写入、无主键表、自动列、金额精度与字段长度保护', () => {
  for (const op of ['delete', 'update'])
    assert.throws(() => change(table, op, [{ 姓名: '甲' }], {}), has('UNSAFE'))
  for (const row of [
    { ID: 123 },
    { 金额: 1.2 },
    { 金额: '1.222' },
    { 姓名: '王'.repeat(51) },
    { 姓名: null },
  ]) {
    assert.throws(() => change(table, 'insert', [row]))
  }
  assert.throws(() => change({ ...table, columns: [col('姓名')] }, 'delete', [], { 姓名: '甲' }))
  assert.deepEqual(
    change(table, 'insert', [
      { 姓名: '甲', 金额: '2.50' },
      { 金额: '1.00', 姓名: '乙' },
    ]).params,
    ['甲', '2.50', '乙', '1.00'],
  )
})
test('存储过程输出参数、标量函数、表值函数', () => {
  const m = { ...table, parameters: [{ position: 1, name: '@总数', type: 'int', output: true }] }
  assert.match(routine({ ...m, kind: 'P' }, [null]).sql, /OUTPUT; SELECT @out0/)
  assert.match(routine({ ...m, kind: 'FN', parameters: [] }, []).sql, /AS \[value\]/)
  assert.match(routine({ ...m, kind: 'TF', parameters: [] }, []).sql, /SELECT \* FROM/)
})
test('包含和排除同时命中时拒绝，系统表不能靠大小写混淆访问', async () => {
  const cat = new Catalog(cfg({ include: [table.ref], exclude: [table.ref] }).get('main'))
  assert.throws(() => cat.resolve(table.ref), has('DENIED'))
  const other = new Catalog(cfg().get('main'))
  await assert.rejects(
    other.get('user', async () => ({ sets: [[{ ownerName: '人事', name: 'User' }]] })),
    has('NOT_FOUND'),
  )
})
test('第一次查询才连接，共享结构但每次都读业务数据，清缓存后重新加载', async (t) => {
  const { db, events } = fixture(t)
  assert.deepEqual(events, [])
  await Promise.all([db.find(table.ref), db.find(table.ref)])
  assert.equal(events.filter((x) => x === 'open').length, 1)
  assert.equal(events.filter((x) => x === 'metadata').length, 1)
  assert.equal(events.filter((x) => x.startsWith('SELECT')).length, 2)
  const copy = await db.describe(table.ref)
  copy.columns[0].name = '错'
  assert.equal((await db.describe(table.ref)).columns[0].name, 'ID')
  db.refresh(table.ref)
  await db.find(table.ref)
  assert.equal(events.filter((x) => x === 'metadata').length, 2)
})
test('默认关掉原生 SQL、过程和对象写入', async (t) => {
  const { db } = fixture(t)
  await assert.rejects(db.raw('SELECT 1'), has('DENIED'))
  await assert.rejects(db.call('p'), has('DENIED'))
  await assert.rejects(db.delete(table.ref, { ID: 1 }), has('DENIED'))
})
test('事务共用一个上下文，提交之后旧引用失效', async (t) => {
  const { db, events } = fixture(t, { writable: true })
  let old
  await db.transaction(async (tx) => {
    old = tx
    assert.equal(await tx.insert(table.ref, { 姓名: '测试' }), 1)
    await tx.update(table.ref, { 姓名: '新' }, { ID: 1 })
  })
  assert.equal(events.at(-1), 'commit')
  assert.throws(() => old.ping(), has('CLOSED'))
})
test('事务回调超时后不会提交，旧入口无法继续排入写操作', async (t) => {
  const { db, events } = fixture(t, { timeoutMs: 1000 })
  let expired
  await assert.rejects(
    db.transaction(async (tx) => {
      expired = tx
      await new Promise(() => {})
    }),
    has('TIMEOUT'),
  )
  assert.throws(() => expired.ping(), has('CLOSED'))
  assert.equal(events.at(-1), 'rollback')
})
test('同一连接的等待队列按顺序放行，释放后没有遗漏的名额', async (t) => {
  const { db, hub } = fixture(t, { poolMax: 1, maxPending: 1 })
  const wait = Promise.withResolvers()
  const active = db.transaction(async () => wait.promise)
  const second = db.ping()
  assert.equal(hub.stats()[0].waiting, 1)
  await assert.rejects(db.ping(), has('BUSY'))
  wait.resolve()
  await active
  assert.ok(await second)
  assert.equal(hub.stats()[0].active, 0)
})
test('即便业务层捕获了错误，事务也必须整体回滚', async (t) => {
  const { db, events } = fixture(t, { writable: true })
  await assert.rejects(
    db.transaction(async (tx) => {
      await tx.insert(table.ref, { 姓名: '测试' })
      await tx.delete(table.ref, {}).catch(() => {})
    }),
    has('UNSAFE'),
  )
  assert.equal(events.at(-1), 'rollback')
})
test('写入失败不重试，不泄露驱动原始异常', async (t) => {
  const { db, events } = fixture(t, { writable: true }, true)
  await assert.rejects(
    db.insert(table.ref, { 姓名: 'X' }),
    (e) => e.code === 'DATABASE' && !e.message.includes('secret'),
  )
  assert.equal(events.filter((x) => x.startsWith('INSERT')).length, 1)
})
test('过载拒绝，卸载排空进行中请求，关闭后无法复用旧入口', async (t) => {
  const { db, hub, events } = fixture(t, { poolMax: 1, maxPending: 0 })
  const { promise, resolve: finish } = Promise.withResolvers()
  const active = db.transaction(async () => promise)
  await assert.rejects(db.ping(), has('BUSY'))
  const close = hub.close()
  finish()
  await active
  await close
  assert.equal(events.at(-1), 'close')
  await assert.rejects(db.ping(), has('CLOSED'))
})
test('静态实体生成物能由真实 TypeORM 构建元数据，不连接数据库', async () => {
  const code = ts.transpileModule(generate(table, 'Employee'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const mod = await import('data:text/javascript,' + encodeURIComponent(code))
  const ds = await dataSource(
    cfg().get('main'),
    [new EntitySchema(mod.EmployeeSchema)],
    async () => 'unit-test',
  )
  await ds.buildMetadatas()
  assert.equal(ds.getMetadata('Employee').primaryColumns[0].databaseName, 'ID')
  assert.equal(ds.options.username, 'reader')
  assert.equal(ds.options.synchronize, false)
})
test('真实 Cordis 消费者能够注入服务，卸载时释放并阻止旧引用', async (t) => {
  const original = process.env.JIANGBOT_DATAHUB_CONFIG
  process.env.JIANGBOT_DATAHUB_CONFIG = resolve('config.example.json')
  t.after(() => {
    if (original === undefined) delete process.env.JIANGBOT_DATAHUB_CONFIG
    else process.env.JIANGBOT_DATAHUB_CONFIG = original
  })
  const ctx = new Context()
  const fiber = await ctx.plugin(plugin)
  let service
  const consumer = await ctx.plugin({
    name: 'demo',
    inject: ['jiangbotDataHub'],
    apply(c) {
      service = c.jiangbotDataHub
    },
  })
  assert.equal(service.version, 1)
  assert.throws(() => service.source('unknown'), has('SOURCE'))
  const db = service.source()
  await fiber.dispose()
  assert.throws(() => db.register({ name: 'Demo', tableName: 'Demo', columns: {} }), has('MODEL_LATE'))
  await consumer.dispose()
})
test('生产清单不带开发 UI，开发清单单独声明设置页', async () => {
  const manifest = JSON.parse(await readFile('package.json'))
  const dev = JSON.parse(await readFile('dev-package/package.json'))
  assert.equal(manifest.dsh.client, undefined)
  assert.ok(!manifest.files.some((s) => /dev|tools/.test(s)))
  assert.equal(dev.dsh.client.platform, 'web')
})
test('批量更新只提交一次，非法条件在开启事务前拒绝', async (t) => {
  const { db, events } = fixture(t, { writable: true })
  assert.throws(() => db.updateMany(table.ref, [{ values: { 姓名: 'X' }, where: {} }]), has('UNSAFE'))
  assert.equal(events.length, 0)
  assert.deepEqual(
    await db.updateMany(
      table.ref,
      [1, 2].map((ID) => ({ values: { 姓名: 'X' }, where: { ID } })),
    ),
    [1, 1],
  )
  assert.equal(events.filter((x) => x === 'commit').length, 1)
})
test('静态 ORM 使用独立登记的映射，非法属性和空条件都不会送到 Repository', async (t) => {
  const config = cfg({ writable: true })
  const hub = createHub(config, async (c, models) => {
    const ds = await dataSource(c, models, async () => 'unit-test')
    await ds.buildMetadatas()
    const runner = ds.createQueryRunner()
    const repo = runner.manager.getRepository('Demo')
    repo.find = async (o) => [o.where]
    return { close: async () => {}, session: async () => ({ runner, finish: async () => {} }) }
  })
  t.after(() => hub.close())
  const db = hub.service.source()
  db.register({
    name: 'Demo',
    tableName: '人员',
    columns: { 编号: { type: 'int', primary: true }, 姓名: { type: 'nvarchar' } },
  })
  const orm = db.orm('Demo')
  assert.deepEqual(await orm.find({ 编号: 1 }), [{ 编号: 1 }])
  await assert.rejects(orm.delete({}), has('UNSAFE'))
  await assert.rejects(orm.update({ 编号: 1 }, { 编号: 2 }), has('INVALID'))
  await assert.rejects(orm.find({ 错别字: 1 }), has('INVALID'))
  await assert.rejects(orm.find({ 编号: undefined }), has('INVALID'))
})

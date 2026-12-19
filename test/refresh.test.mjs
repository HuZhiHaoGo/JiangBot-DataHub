import test from 'node:test'
import assert from 'node:assert/strict'
import { parseConfig } from '../dist/config.js'
import { createHub } from '../dist/service.js'

// 模拟 DBA 在插件运行中修改了表。每次读系统目录返回独立快照，旧缓存不会随模拟数据变化。
function setup(t) {
  const cfg = parseConfig({
    sources: {
      main: {
        server: 'unit.invalid',
        database: 'test',
        auth: 'sql',
        user: 'demo',
        credential: 'demo',
        writable: true,
        schemas: ['dbo'],
      },
    },
  })
  assert.equal(cfg.get('main').refreshMs, 300000)
  const state = { tables: { A: ['ID', '姓名'], B: ['ID'] }, reads: [], sql: [], tx: [], fail: undefined }
  const hub = createHub(cfg, async () => ({
    close: async () => {},
    session: async (iso) => ({
      finish: async (ok) => {
        if (iso) state.tx.push(ok)
      },
      run: async (sql, args) => {
        if (sql.includes('sys.objects')) {
          const [ownerName, name] = args
          state.reads.push(name)
          const columns = state.tables[name]?.map((n, i) => ({
            name: n,
            key: i === 0 ? 1 : 0,
            type: i ? 'nvarchar' : 'int',
            bytes: 120,
          }))
          return { sets: [columns ? [{ ownerName, name, kind: 'U' }] : [], columns, [], [], []] }
        }
        state.sql.push(sql)
        if (state.fail) throw { driverError: { number: state.fail } }
        return { rows: [], affected: [1] }
      },
    }),
  }))
  t.after(() => hub.close())
  return { db: hub.service.source(), state }
}

test('五分钟缓存内新增字段，多个并发查询共用一次刷新，后续命中缓存', async (t) => {
  const { db, state } = setup(t)
  await db.describe('A')
  state.tables.A.push('手机')
  await Promise.all(Array.from({ length: 8 }, () => db.find('A', { fields: ['手机'] })))
  assert.deepEqual(state.reads, ['A', 'A'])
  assert.equal(state.sql.length, 8)
  assert.ok(state.sql.every((sql) => sql.includes('[手机]')))
})
test('不存在的字段只刷新一次，连续拼错受限，手动刷新立即生效', async (t) => {
  const { db, state } = setup(t)
  for (let i = 0; i < 3; i++) await assert.rejects(db.find('A', { fields: ['新列'] }), { code: 'COLUMN' })
  assert.equal(state.reads.length, 2)
  assert.equal(state.sql.length, 0)
  state.tables.A.push('新列')
  db.refresh('A')
  await db.find('A', { fields: ['新列'] })
  assert.equal(state.reads.length, 3)
  await assert.rejects(db.find(['私有', 'A']), { code: 'DENIED' })
  assert.equal(state.reads.length, 3)
})
test('结构刷新失败时短暂限流，手动刷新可提前恢复', async (t) => {
  const { db, state } = setup(t)
  await db.describe('A')
  delete state.tables.A
  for (let i = 0; i < 3; i++) await assert.rejects(db.find('A', { fields: ['新列'] }), { code: 'NOT_FOUND' })
  assert.equal(state.reads.length, 2)
  state.tables.A = ['ID', '新列']
  db.refresh('A')
  await db.find('A', { fields: ['新列'] })
  assert.equal(state.reads.length, 3)
})
test('关联表新增字段时一起重新校验，关联表范围仍受限制', async (t) => {
  const { db, state } = setup(t)
  await db.describe('B')
  state.tables.B.push('名称')
  await db.find('A', {
    fields: ['ID'],
    join: { table: 'B', local: 'ID', foreign: 'ID', fields: { 部门: '名称' } },
  })
  assert.match(state.sql[0], /\[名称\]/)
  assert.equal(state.reads.filter((x) => x === 'B').length, 2)
  await assert.rejects(
    db.find('A', { join: { table: ['私有', 'B'], local: 'ID', foreign: 'ID', fields: {} } }),
    { code: 'DENIED' },
  )
})
test('动态写入可以在发出前刷新，送到 SQL Server 的写入只执行一次', async (t) => {
  const { db, state } = setup(t)
  await db.describe('A')
  state.tables.A.push('新列')
  assert.equal(await db.update('A', { 新列: '内容' }, { ID: 1 }), 1)
  assert.equal(state.sql.length, 1)
  state.fail = 207
  await assert.rejects(db.insert('A', { 姓名: '测试' }), { code: 'SCHEMA' })
  assert.equal(state.sql.length, 2)
})
test('字段被删除时重读后拒绝旧字段，持续 208 最多重试一次，权限错误不重试', async (t) => {
  const { db, state } = setup(t)
  await db.describe('A')
  state.tables.A.pop()
  state.fail = 207
  await assert.rejects(db.find('A', { fields: ['姓名'] }), { code: 'COLUMN' })
  assert.equal(state.sql.length, 1)
  db.refresh()
  state.fail = 208
  await assert.rejects(db.find('A'), { code: 'SCHEMA' })
  assert.equal(state.sql.length, 3)
  state.fail = 229
  await assert.rejects(db.find('A'), { code: 'DENIED' })
  assert.equal(state.sql.length, 4)
})
test('事务收到 SQL 结构错误后直接回滚，不重放查询或事务', async (t) => {
  const { db, state } = setup(t)
  state.fail = 207
  await assert.rejects(
    db.transaction((tx) => tx.find('A')),
    { code: 'SCHEMA' },
  )
  assert.deepEqual(state.tx, [false])
  assert.equal(state.sql.length, 1)
})

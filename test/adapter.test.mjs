import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { dataSource } from '../dist/driver.js'
import { parseConfig } from '../dist/config.js'
import { Context } from '@deepseek-ai/cordis'
import { generate } from '../tools/generate.mjs'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = {
  server: 'example.invalid',
  database: 'demo',
  auth: 'sql',
  user: 'readonly',
  credential: 'demo-secret',
}
const configFor = (overrides = {}) =>
  parseConfig({ sources: { main: { ...source, ...overrides } } }).get('main')
test('SQL 账号通过凭据编号取密码，保留 TLS、证书检查和事务能力', async () => {
  const ds = await dataSource(configFor(), [], async (id) => {
    assert.equal(id, 'demo-secret')
    return 'dummy-password'
  })
  const config = ds.options
  const sql = require('mssql')
  assert.equal(config.driver, sql)
  const pool = new config.driver.ConnectionPool({ server: source.server })
  assert.ok(pool.request() instanceof sql.Request)
  assert.ok(pool.transaction() instanceof sql.Transaction)
  assert.equal(config.username, 'readonly')
  assert.equal(config.password, 'dummy-password')
  assert.equal('trustedConnection' in config.options, false)
  assert.equal(config.extra, undefined)
  assert.equal(config.options.trustServerCertificate, false)
  assert.equal(config.options.encrypt, true)
  assert.equal(config.pool.min, 0)
  assert.equal(ds.isInitialized, false)
})
test('旧认证方式即使绕开配置解析，也不读取凭据或回退到其他身份', async () => {
  let calls = 0
  await assert.rejects(
    dataSource({ ...configFor(), auth: 'windows' }, [], async () => {
      calls++
      return 'test'
    }),
    { code: 'CONFIG' },
  )
  assert.equal(calls, 0)
})
test('空密码不能创建数据源，凭据读取失败时不能回退', async () => {
  await assert.rejects(
    dataSource(configFor(), [], async () => ''),
    { code: 'CREDENTIAL' },
  )
  await assert.rejects(
    dataSource(configFor(), [], async () => {
      throw new Error('read failed')
    }),
    /read failed/,
  )
})
test('两个样例数据源分别取自己的 SQL 账号及密码，不能串用', async () => {
  const config = parseConfig(JSON.parse(await readFile('config.example.json', 'utf8')))
  const sources = await Promise.all(
    [...config.values()].map((c) => dataSource(c, [], async (id) => 'dummy-' + id)),
  )
  assert.deepEqual(
    sources.map((ds) => [ds.options.username, ds.options.password]),
    [
      ['datahub_reader', 'dummy-main-app'],
      ['datahub_log', 'dummy-logging'],
    ],
  )
})
test('开发包只允许指定 Profile 注册状态路由，返回值没有连接信息', async (t) => {
  const mod = await import('../dev-package/index.js')
  const vars = { ...process.env }
  t.after(() => {
    for (const k of ['JIANGBOT_DATAHUB_CONFIG', 'DSH_DEV_PROFILE'])
      if (vars[k] === undefined) delete process.env[k]
      else process.env[k] = vars[k]
  })
  process.env.JIANGBOT_DATAHUB_CONFIG = resolve('config.example.json')
  for (const profile of ['desktop', 'datahub-dev']) {
    const ctx = new Context()
    let route
    ctx.provide('connection', {
      fetch: {
        register(r) {
          route = r
        },
      },
    })
    process.env.DSH_DEV_PROFILE = profile
    const fiber = await ctx.plugin(mod)
    if (profile === 'desktop') assert.equal(route, undefined)
    else {
      const send = (action) =>
        route.fetch(
          new Request('https://example.invalid/status', { method: 'POST', body: JSON.stringify({ action }) }),
        )
      assert.equal((await send('raw')).status, 400)
      const result = await (await send('list')).json()
      assert.equal(result.sources[0].id, 'main')
      assert.ok(!JSON.stringify(result).includes('example.internal'))
    }
    await fiber.dispose()
  }
})
test('开发客户端经探测注册匠宝设置区域，卸载后清除入口', async () => {
  const code = await readFile('dev/client.js', 'utf8')
  let entry, dispose
  runInNewContext(code, {
    window: {
      __ModuleLoader__: {
        load(m) {
          entry = m.factory(() => ({}))
        },
      },
    },
    fetch: async () => Response.json({ sources: [] }),
    AbortController,
  })
  let slot
  entry.apply({
    slots: {
      inject: (_, fn) => fn(),
      register: (o) => {
        slot = o
        return () => {
          slot = null
        }
      },
    },
    effect: (fn) => {
      dispose = fn()
    },
  })
  await new Promise((r) => setImmediate(r))
  assert.equal(slot.name, 'settings.section')
  dispose()
  assert.equal(slot, null)
})
test('生成的静态实体可以在 TS 中导入，并正确处理中文名', () => {
  const code = generate(
    {
      ref: ['dbo', '人员'],
      kind: 'U',
      columns: [{ name: '编号', key: 1, type: 'int', identity: true, generated: true }],
    },
    'Staff',
  )
  const { diagnostics } = ts.transpileModule(code, { reportDiagnostics: true })
  assert.equal(diagnostics.length, 0)
  assert.ok(code.includes('StaffSchema'))
  assert.throws(() => generate({ ref: ['dbo', '表'], columns: [] }, '123'))
})

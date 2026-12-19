import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import * as lookup from '../examples/product-lookup/index.js'
import { createHub } from '../dist/service.js'
import { parseConfig } from '../dist/config.js'

// 只有最底层的 SQL Server 被替换。示例插件、Cordis、DataHub 和查询编译器都执行正式代码。
test('业务插件通过 Cordis 查询产品，参数分离、空结果和卸载均符合预期', async (t) => {
  const config = parseConfig({
    sources: {
      main: {
        server: 'example.invalid',
        database: 'Demo',
        auth: 'sql',
        user: 'reader',
        credential: 'unit-test',
      },
    },
  })
  const calls = []
  const hub = createHub(config, async () => ({
    close: async () => {},
    session: async () => ({
      finish: async () => {},
      run: async (sql, args) => {
        if (sql.includes('sys.objects'))
          return {
            sets: [
              [{ ownerName: 'dbo', name: '产品', kind: 'U' }],
              ['产品编码', '产品名称', '采购价'].map((name) => ({ name, type: 'nvarchar', bytes: 100 })),
              [],
              [],
              [],
            ],
          }
        calls.push({ sql, args })
        return { rows: args[0] === 'P001' ? [{ 产品编码: 'P001', 产品名称: '示例铅笔' }] : [] }
      },
    }),
  }))
  t.after(() => hub.close())
  const ctx = new Context()
  const provider = await ctx.plugin({
    name: 'demo-provider',
    apply(c) {
      c.provide('jiangbotDataHub', hub.service)
    },
  })
  const business = await ctx.plugin(lookup)
  let products
  const consumer = await ctx.plugin({
    name: 'demo-screen',
    inject: ['productLookup'],
    apply(c) {
      products = c.productLookup
      c.effect(() => () => {
        products = undefined
      })
    },
  })
  assert.deepEqual(await products.byCode(' P001 '), { 产品编码: 'P001', 产品名称: '示例铅笔' })
  assert.equal(await products.byCode('P002'), null)
  await assert.rejects(products.byCode(' '), /产品编码/)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0].args, ['P001'])
  assert.match(calls[0].sql, /\[dbo\]\.\[产品\]/)
  assert.doesNotMatch(calls[0].sql, /P001|采购价/)
  await provider.dispose()
  assert.equal(products, undefined)
  await consumer.dispose()
  await business.dispose()
})

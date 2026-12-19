import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { copyFile, mkdir, writeFile, rename, unlink } from 'node:fs/promises'
import { seal, temporary } from '../scripts/company-lib.mjs'
import { parseConfig } from '../dist/config.js'
import { unpack } from '../dist/runtime.js'
import { dataSource } from '../dist/driver.js'

const version = '0.3.0-company.20261201010101000'
const row = {
  server: 'demo.invalid',
  database: '内网演示',
  auth: 'sql',
  user: 'example_user',
  credential: 'shared',
}
const config = parseConfig({
  sources: { main: row, report: { ...row, database: '报表' }, other: { ...row, credential: 'second' } },
})
const dummy = (id) => '中文-😀-Test-Only-!@#$%&-*' + id

test('统一包只取一次共享密码，每次构建的密钥和密文不同，产物无明文', async () => {
  const ids = []
  const one = await seal(config, version, (id) => {
    ids.push(id)
    return dummy(id)
  })
  const two = await seal(config, version, dummy)
  assert.deepEqual(ids, ['shared', 'second'])
  assert.notEqual(one.edition.key, two.edition.key)
  assert.notEqual(one.envelope, two.envelope)
  for (const value of [dummy('shared'), dummy('second'), row.server, row.database, row.user]) {
    assert.ok(!JSON.stringify(one).includes(value))
  }
  const loaded = unpack(one.edition, one.envelope)
  assert.equal(loaded.config.size, 3)
  for (const c of loaded.config.values()) {
    const ds = await dataSource(c, [], loaded.readSecret)
    assert.equal(ds.isInitialized, false)
    assert.equal(ds.options.username, row.user)
    assert.equal(ds.options.password, dummy(c.credential))
    assert.equal(ds.options.options.trustServerCertificate, false)
  }
  await assert.rejects(loaded.readSecret('missing'), { code: 'CREDENTIAL' })
})

test('错密钥、旧版本、损坏或截断的密文全部拒绝，不打印敏感内容', async () => {
  const { edition, envelope } = await seal(config, version, dummy)
  const data = JSON.parse(envelope)
  for (const k of ['key', 'release']) {
    assert.throws(
      () =>
        unpack({ ...edition, [k]: k === 'key' ? Buffer.alloc(32).toString('base64') : 'other' }, envelope),
      { code: 'CONFIG' },
    )
  }
  for (const k of ['format', 'release', 'tag', 'iv', 'data']) {
    const wrong = { ...data, [k]: k === 'format' ? 42 : 'AAAA' + data[k].slice(4) }
    assert.throws(() => unpack(edition, JSON.stringify(wrong)), { code: 'CONFIG' })
  }
  assert.throws(() => unpack(edition, envelope.slice(0, -8)), { code: 'CONFIG' })
  await assert.rejects(
    seal(config, version, () => ''),
    { code: 'CREDENTIAL' },
  )
})

test('模拟匠宝把插件安装到带空格和中文的目录，本地配置不会覆盖企业配置，文件损坏不回退', async (t) => {
  const key = 'JIANGBOT_DATAHUB_CONFIG'
  const prev = process.env[key]
  t.after(() => {
    if (prev === undefined) delete process.env[key]
    else process.env[key] = prev
  })
  await temporary(async (dir) => {
    const build = join(dir, '构建机')
    const employee = join(dir, '员工电脑 01')
    await mkdir(join(build, 'dist'), { recursive: true })
    const { edition, envelope } = await seal(config, version, dummy)
    await writeFile(join(build, 'package.json'), '{"type":"module"}')
    for (const name of ['config.js', 'runtime.js'])
      await copyFile(join('dist', name), join(build, 'dist', name))
    await writeFile(join(build, 'dist', 'edition.js'), 'export const edition=' + JSON.stringify(edition))
    await writeFile(join(build, 'datahub.sealed'), envelope)
    await rename(build, employee)
    process.env[key] = join(dir, 'old.json')
    await writeFile(process.env[key], JSON.stringify({ sources: { wrong: row } }))
    const mod = await import(pathToFileURL(join(employee, 'dist', 'runtime.js')).href)
    const loaded = await mod.loadRuntime()
    assert.equal(loaded.config.has('wrong'), false)
    assert.equal(await loaded.readSecret('shared'), dummy('shared'))
    await writeFile(join(employee, 'datahub.sealed'), 'bad')
    await assert.rejects(mod.loadRuntime(), { code: 'CONFIG' })
    await unlink(join(employee, 'datahub.sealed'))
    await assert.rejects(mod.loadRuntime(), { code: 'CONFIG' })
  })
})

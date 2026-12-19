import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { unpack } from '../dist/runtime.js'
import { digest } from './company-lib.mjs'

const { name, version } = JSON.parse(await readFile('package.json', 'utf8'))
const file = process.argv[2] ?? name + '-' + version + '.tgz'
const company =
  process.argv[3] ?? /^(?:.*[\\/])?jiangbot-datahub-(\d+\.\d+\.\d+-company\.\d+)\.tgz$/.exec(file)?.[1]
const tar = (...args) => execFileSync('tar', args, { encoding: 'utf8', maxBuffer: 12 * 1024 * 1024 })
const files = tar('-tf', file).trim().split(/\r?\n/)
const manifest = JSON.parse(tar('-xOf', file, 'package/package.json'))
assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml')
assert.equal(new Set(files).size, files.length, '归档存在重名文件')
// 检查实际压缩包，而不是只检查工作目录。漏打驱动和意外带入开发界面都是发布阻断项。
for (const path of files) {
  assert.ok(!path.split('/').includes('..'))
  if (company && (path === 'package/' || path === 'package/dist/' || path === 'package/datahub.sealed'))
    continue
  assert.ok(
    /^package\/(node_modules\/|dist\/[a-z]+\.(d\.ts|js)$|package\.json$|README(?:\.ELI5)?\.md$|config\.example\.json$|cordis\.patch\.yml$)/.test(
      path,
    ),
    path,
  )
  assert.ok(!path.includes('node_modules/@deepseek-ai/cordis/'), path)
  assert.ok(!path.includes('node_modules/msnodesqlv8/') && !path.endsWith('.node'), path)
  assert.ok(!path.endsWith('.secret'), path)
}
for (const target of [
  'README.md',
  'README.ELI5.md',
  'dist/index.js',
  'dist/index.d.ts',
  'cordis.patch.yml',
  'node_modules/tedious/package.json',
  ...Object.keys(manifest.dependencies).map((x) => 'node_modules/' + x + '/package.json'),
])
  assert.ok(files.includes('package/' + target), '缺少 ' + target)
assert.ok(!manifest.exports['./client'] && !manifest.dsh.client)
assert.equal(manifest.main, './dist/index.js')
assert.equal(manifest.version, company ?? version)
assert.equal(manifest.name, name)
const edition = tar('-xOf', file, 'package/dist/edition.js').trim()
if (company) {
  assert.ok(!manifest.scripts && !manifest.devDependencies, '企业包误带开发配置')
  assert.ok(company.startsWith(version + '-company.'))
  const match = /^export const edition = (\{[^\n]+\})$/.exec(edition)
  assert.ok(match, '缺少企业发布信息')
  const info = JSON.parse(match[1])
  assert.ok(info.release === company)
  const loaded = unpack(info, tar('-xOf', file, 'package/datahub.sealed'))
  assert.ok(loaded.config.size > 0)
} else {
  assert.ok(edition.includes('export const edition = null'))
}
console.log('正式包内容检查通过', file, 'SHA256', await digest(file))

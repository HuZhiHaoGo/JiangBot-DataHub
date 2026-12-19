import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, unlink, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { dataSource } from '../dist/driver.js'
import { parseConfig } from '../dist/config.js'

// 单独在允许执行本地 PowerShell 脚本的 Windows 环境运行。测试不调整系统的脚本执行策略。
// 使用临时的 LOCALAPPDATA，确保不会碰到真正的密码文件。只构建对象，不调用 initialize。
test(
  'Windows 本地凭据可交给 SQL 登录使用，磁盘文件没有测试明文',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const base = await mkdtemp(join(tmpdir(), 'datahub-test-'))
    const dir = join(base, 'JiangBot', 'DataHub')
    const file = join(dir, 'unit.secret')
    const original = process.env.LOCALAPPDATA
    process.env.LOCALAPPDATA = base
    t.after(async () => {
      if (original === undefined) delete process.env.LOCALAPPDATA
      else process.env.LOCALAPPDATA = original
      // 只删除这次生成的文件和空目录，不递归删除其他内容。
      for (const path of [file, dir, join(base, 'JiangBot'), base]) {
        try {
          if (path === file) await unlink(path)
          else await rmdir(path)
        } catch (e) {
          if (e.code !== 'ENOENT') throw e
        }
      }
    })
    const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    // 仅在本次测试子进程里替代交互输入。模拟密码含中文，顺便检查编码能否正确还原。
    const dummy = '本地测试-only-123'
    const script =
      "function Read-Host { $s=[Security.SecureString]::new(); foreach($c in '本地测试-only-123'.ToCharArray()){$s.AppendChar($c)}; $s }; & $env:DATAHUB_TEST_SCRIPT -Id unit"
    await promisify(execFile)(shell, ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 15000,
      env: { ...process.env, DATAHUB_TEST_SCRIPT: resolve('tools/Save-Credential.ps1') },
    })
    const protectedBytes = await readFile(file)
    assert.ok(protectedBytes.length > 0 && !protectedBytes.includes(Buffer.from(dummy, 'utf16le')))
    const c = parseConfig({
      sources: {
        main: {
          server: 'example.invalid',
          database: 'demo',
          auth: 'sql',
          user: 'reader',
          credential: 'unit',
        },
      },
    }).get('main')
    const ds = await dataSource(c, [])
    assert.equal(ds.options.username, 'reader')
    assert.equal(ds.options.password, dummy)
    assert.equal(ds.isInitialized, false)
    await assert.rejects(dataSource({ ...c, credential: 'not-present' }, []), { code: 'CREDENTIAL' })
  },
)

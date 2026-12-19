import { readFile } from 'node:fs/promises'
import { join, isAbsolute } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

/** 对外只抛固定文案。驱动异常可能含服务器地址、表内容甚至一整条 SQL。 */
export class HubError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'HubError'
  }
}
export function check(value: unknown, message: string, code = 'INVALID'): asserts value {
  if (!value) throw new HubError(code, message)
}

export function object(value: unknown): asserts value is Record<string, unknown> {
  check(
    typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype,
    '请传入普通对象',
  )
}
export function ident(value: unknown): asserts value is string {
  check(
    typeof value === 'string' && value.trim() && value.length <= 128 && !value.includes('\0'),
    '数据库对象名称无效',
  )
}
export function limit(n: unknown, min: number, max: number): number {
  check(
    typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max,
    '数值必须是 ' + min + ' 到 ' + max + ' 之间的整数',
  )
  return n
}

export type Ref = readonly [schema: string, name: string]
export interface Source {
  server: string
  database: string
  auth: 'sql'
  user: string
  credential: string
  port: number
  schema: string
  schemas?: string[]
  include?: Ref[]
  exclude?: Ref[]
  poolMax: number
  maxPending: number
  connectMs: number
  timeoutMs: number
  refreshMs: number
  raw: boolean
  writable: boolean
  routines: boolean
}
const keys = new Set(
  'server database auth user credential port schema schemas include exclude poolMax maxPending connectMs timeoutMs refreshMs raw writable routines'.split(
    ' ',
  ),
)

/** 不允许拼错的配置项悄悄生效。比如把 exclude 少写一个字母，可能会把本想排除的表放出来。 */
export function parseConfig(input: unknown): Map<string, Source> {
  object(input)
  object(input.sources)
  const result = new Map<string, Source>()
  for (const [id, row] of Object.entries(input.sources)) {
    object(row)
    check(/^[a-zA-Z][\w-]{0,63}$/.test(id) && Object.keys(row).every((k) => keys.has(k)), '配置项不受支持')
    check(typeof row.server === 'string' && /^[\w.-]+$/.test(row.server), '请使用服务器 DNS 名称及独立端口')
    ident(row.database)
    check(!/[;{}]/.test(row.database), '库名包含连接串分隔符')
    // 账号和密码编号必须成对出现。旧配置缺少其中一项时直接拒绝，不猜测该用谁的账号。
    check(row.auth === 'sql', '仅支持 SQL Server 账号密码，请设置 auth 为 sql')
    ident(row.user)
    check(typeof row.credential === 'string' && /^[\w-]{1,64}$/.test(row.credential), '凭据引用无效')
    if (row.schemas !== undefined) {
      check(Array.isArray(row.schemas), 'schemas 应为数组')
      row.schemas.forEach(ident)
    }
    for (const list of [row.include, row.exclude]) {
      if (list === undefined) continue
      check(Array.isArray(list), '请使用 [架构名, 对象名] 列表')
      for (const ref of list) {
        check(Array.isArray(ref) && ref.length === 2, '数据库对象需包含架构名和对象名')
        ref.forEach(ident)
      }
    }
    for (const key of ['raw', 'writable', 'routines']) {
      check(row[key] === undefined || typeof row[key] === 'boolean', '功能开关只能填 true 或 false')
    }
    ident(row.schema === undefined ? 'dbo' : row.schema)
    result.set(id, {
      schema: 'dbo',
      raw: false,
      writable: false,
      routines: false,
      ...row,
      port: limit(row.port ?? 1433, 1, 65535),
      poolMax: limit(row.poolMax ?? 3, 1, 32),
      maxPending: limit(row.maxPending ?? 30, 0, 500),
      connectMs: limit(row.connectMs ?? 10000, 1000, 120000),
      timeoutMs: limit(row.timeoutMs ?? 30000, 1000, 600000),
      refreshMs: limit(row.refreshMs ?? 300000, 10000, 86400000),
    } as Source)
  }
  check(result.size > 0, '没有数据源')
  return result
}

// 本机模式和命令行工具用外部配置。企业包启动时只读取随包密文。
export function configPath(): string {
  const file =
    process.env.JIANGBOT_DATAHUB_CONFIG ??
    join(process.env.ProgramData ?? 'C:\\ProgramData', 'JiangBot', 'DataHub', 'config.json')
  check(isAbsolute(file), '配置路径必须是绝对路径')
  return file
}
export async function loadConfig(file = configPath()) {
  try {
    return parseConfig(JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')))
  } catch {
    throw new HubError('CONFIG', '请检查 DataHub 独立配置文件、内容及读取权限')
  }
}

/** DPAPI 按当前 Windows 用户解密。命令行只传凭据编号，密码不会出现在进程参数里。 */
export async function password(id: string): Promise<string> {
  check(process.platform === 'win32' && /^[\w-]{1,64}$/.test(id), '凭据不可用', 'CREDENTIAL')
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    "$file=Join-Path $env:LOCALAPPDATA ('JiangBot\\DataHub\\'+$env:DATAHUB_KEY+'.secret')",
    '$plain=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($file),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Write([Convert]::ToBase64String($plain))',
  ].join(';')
  try {
    const shell = join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const { stdout } = await promisify(execFile)(
      shell,
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 10000, env: { ...process.env, DATAHUB_KEY: id } },
    )
    const secret = Buffer.from(stdout.trim(), 'base64').toString('utf16le')
    if (secret) return secret
  } catch {
    /* 不回传子进程的输出，避免把敏感内容带进日志。 */
  }
  throw new HubError('CREDENTIAL', '当前 Windows 用户无法读取凭据')
}

import { createCipheriv, randomBytes, createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, mkdtemp, rm, rename, realpath } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join, resolve, dirname, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { context, unpack } from '../dist/runtime.js'
import { check, password } from '../dist/config.js'

// 每次打包都用新密钥和随机 IV。整个数据源配置一起加密，避免只藏了密码却把账号另写进清单。
// 员工离线也能运行，所以包里同时有解密能力。拿到包的人有能力还原密码，必须按密码管理整个包。
export async function seal(config, release, readSecret = password) {
  const sources = Object.fromEntries(config)
  const secrets = Object.create(null)
  for (const { credential } of config.values()) {
    if (Object.hasOwn(secrets, credential)) continue
    const value = await readSecret(credential)
    check(typeof value === 'string' && value.length, '凭据为空', 'CREDENTIAL')
    secrets[credential] = value
  }
  const key = randomBytes(32)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(context(release))
  const bytes = Buffer.from(JSON.stringify({ config: { sources }, secrets }))
  try {
    const data = Buffer.concat([cipher.update(bytes), cipher.final()]).toString('base64')
    const envelope = JSON.stringify({
      format: 1,
      release,
      iv: iv.toString('base64'),
      data,
      tag: cipher.getAuthTag().toString('base64'),
    })
    const edition = { release, key: key.toString('base64') }
    const decoded = unpack(edition, envelope)
    for (const [id, value] of Object.entries(secrets)) {
      check((await decoded.readSecret(id)) === value, '打包回读失败')
    }
    return { edition, envelope }
  } finally {
    bytes.fill(0)
    key.fill(0)
  }
}

// 发布只在新建的临时目录里做。普通包、开发包、源码和本地配置永远不接收释放用的密钥。
export async function temporary(work) {
  const root = await realpath(tmpdir())
  const folder = await mkdtemp(join(root, 'jiangbot-datahub-'))
  try {
    return await work(folder)
  } finally {
    const actual = await realpath(folder)
    if (
      actual === folder &&
      dirname(actual) === root &&
      /^jiangbot-datahub-[a-zA-Z0-9]{6}$/.test(basename(actual))
    )
      await rm(folder, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
  }
}
export function run(cmd, args, options = {}) {
  return execFileSync(cmd, args, {
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  })
}
export async function digest(file) {
  const { createReadStream } = await import('node:fs')
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
export async function buildCompany(config, readSecret) {
  const pkg = JSON.parse(await readFile('package.json', 'utf8'))
  const stamp = new Date().toISOString().replace(/\D/g, '')
  const version = pkg.version + '-company.' + stamp
  const sealed = await seal(config, version, readSecret)
  const output = resolve('releases', version)
  return temporary(async (dir) => {
    // 用 npm 自己的白名单和依赖收集规则获得一个不含凭据的干净起点。
    check(process.env.npm_execpath, '请用 npm run pack 启动')
    run(process.execPath, [
      process.env.npm_execpath,
      'pack',
      '--ignore-scripts',
      '--silent',
      '--offline',
      '--pack-destination',
      dir,
    ])
    const base = join(dir, pkg.name + '-' + pkg.version + '.tgz')
    run(process.execPath, ['scripts/verify-pack.mjs', base])
    // 依赖有上万个文件。用 Windows 自带的 bsdtar 直接复制归档条目，不逐个解压再压回去。
    // 先排除两个要替换的文件，确保同一归档里不存在两份入口或两个版本号。
    run('tar', ['-xzf', base, '-C', dir, 'package/package.json', 'package/dist/edition.js'])
    run(
      'tar',
      [
        '-cf',
        'runtime.tar',
        '--exclude',
        'package/package.json',
        '--exclude',
        'package/dist/edition.js',
        '@' + basename(base),
      ],
      { cwd: dir },
    )
    const folder = join(dir, 'package')
    const json = join(folder, 'package.json')
    const manifest = JSON.parse(await readFile(json, 'utf8'))
    manifest.version = version
    // 员工包只用于运行。去掉构建命令和开发依赖，避免误导插件安装器或使用者。
    delete manifest.scripts
    delete manifest.devDependencies
    manifest.files.push('datahub.sealed')
    // 只有暂存副本获得企业配置。直接导入编译好的版本标识，密文缺失时不尝试读本机密码。
    await writeFile(json, JSON.stringify(manifest, null, 2) + '\n')
    await writeFile(
      join(folder, 'dist', 'edition.js'),
      'export const edition = ' + JSON.stringify(sealed.edition) + '\n',
    )
    await writeFile(join(folder, 'datahub.sealed'), sealed.envelope, { flag: 'wx' })
    await mkdir(dirname(output), { recursive: true })
    await mkdir(output)
    const file = join(output, pkg.name + '-' + version + '.tgz')
    const draft = file + '.partial'
    try {
      run(
        'tar',
        [
          '-czf',
          draft,
          '@runtime.tar',
          'package/package.json',
          'package/dist/edition.js',
          'package/datahub.sealed',
        ],
        { cwd: dir },
      )
      run(process.execPath, ['scripts/verify-pack.mjs', draft, version])
      const hash = await digest(draft)
      await writeFile(file + '.sha256', hash + '  ' + basename(file) + '\n')
      await rename(draft, file)
      return { file, hash, version }
    } finally {
      await rm(draft, { force: true })
    }
  })
}

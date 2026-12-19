import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { loadConfig, HubError } from '../dist/config.js'
import { createHub } from '../dist/service.js'
import { generate } from './generate.mjs'

// 迁移只能由维护人员显式执行。普通启动、构建和安装插件都不会走到这里。
// 限制为单个事务型 SQL 批次。GO 是 SSMS 命令，不能当作 SQL 发给驱动。
async function migrate(db, file, version, confirmation) {
  const sql = await readFile(file, 'utf8')
  if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(version) || !sql.trim() || /^\s*GO\b/im.test(sql))
    throw Error('版本无效或文件不是单个 SQL 批次')
  const digest = createHash('sha256').update(sql).digest('hex')
  if (confirmation !== digest) throw Error('迁移文件与审核时的 SHA256 不一致')
  return db.transaction(async (tx) => {
    const state = await tx.raw(
      `
      DECLARE @r int;
      EXEC @r=sys.sp_getapplock @Resource=N'JiangBot.DataHub.Migrations',
        @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=5000;
      IF @r<0 THROW 50001,'Migration lock failed',1;
      IF OBJECT_ID(N'dbo.JiangBotDataHubMigrations','U') IS NULL
        CREATE TABLE dbo.JiangBotDataHubMigrations(
          [version] varchar(80) PRIMARY KEY, digest char(64) NOT NULL,
          appliedAt datetime2 NOT NULL DEFAULT SYSUTCDATETIME());
      SELECT digest FROM dbo.JiangBotDataHubMigrations WHERE [version]=@p0;`,
      [version],
    )
    if (state.rows.length) {
      if (state.rows[0].digest !== digest) throw new HubError('CONFLICT', '同一版本已经执行过不同的脚本')
      return '已执行过，跳过'
    }
    await tx.raw(sql)
    await tx.raw('INSERT INTO dbo.JiangBotDataHubMigrations ([version],digest) VALUES (@p0,@p1)', [
      version,
      digest,
    ])
    return '迁移已提交'
  }, 'SERIALIZABLE')
}
async function main() {
  const [cmd, id, ...args] = process.argv.slice(2)
  // check 只读 JSON，适合发布前检查模板；只有明确执行 ping 时才向目标库发测试请求。
  if (cmd === 'check') {
    const config = await loadConfig(id)
    console.log('配置检查通过，数据源数量：' + config.size + '。未读取密码，未连接数据库。')
    return
  }
  if (!id || !['generate', 'migrate', 'ping'].includes(cmd)) {
    console.log(
      'check [配置文件路径]\nping 数据源\ngenerate 数据源 Schema 表名 实体名 输出文件.ts\nmigrate 数据源 版本 迁移文件.sql 已审核的SHA256',
    )
    return
  }
  if (cmd === 'migrate' && (!process.env.DATAHUB_MIGRATION_CONFIG || args.length !== 3))
    throw Error('请通过 DATAHUB_MIGRATION_CONFIG 指定独立迁移配置，并提供版本、文件和摘要')
  const owner = createHub(
    await loadConfig(cmd === 'migrate' ? process.env.DATAHUB_MIGRATION_CONFIG : undefined),
  )
  try {
    const db = owner.service.source(id)
    if (cmd === 'ping') {
      await db.ping()
      console.log('连接测试通过。业务表权限还需单独确认。')
    } else if (cmd === 'generate') {
      const [schema, table, entity, out] = args
      if (!out?.endsWith('.ts')) throw Error('需要指定新的 .ts 文件')
      const content = generate(await db.describe([schema, table]), entity)
      await writeFile(out, content, { flag: 'wx' })
      console.log('已生成，请检查映射后再使用')
    } else console.log(await migrate(db, args[1], args[0], args[2]))
  } finally {
    await owner.close()
  }
}
main().catch((e) => {
  console.error(e instanceof HubError ? e.code + ': ' + e.message : (e.code ?? e.message))
  process.exitCode = 1
})

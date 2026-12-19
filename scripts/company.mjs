import { loadConfig, HubError } from '../dist/config.js'
import { buildCompany } from './company-lib.mjs'

// 禁止通过命令参数传密码。只使用发布人员事先保存的凭据，且只打入这份配置引用的编号。
async function main() {
  const [file = 'company.local.json', ...extra] = process.argv.slice(2)
  if (!file || extra.length) throw new HubError('CONFIG', '请执行 npm run pack，可附加一个配置路径')
  const config = await loadConfig(file)
  console.log('企业发布：' + config.size + ' 个数据源。构建期间不连接数据库，不执行迁移。')
  const result = await buildCompany(config)
  console.log('企业插件包（仅限内部分发）', result.file)
  console.log('SHA256', result.hash)
}
main().catch((e) => {
  console.error(
    e instanceof HubError
      ? e.code + ' ' + e.message
      : '企业打包失败，请检查 npm、tar、可用空间和释放目录权限',
  )
  process.exitCode = 1
})

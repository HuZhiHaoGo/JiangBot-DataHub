import { resolve } from 'node:path'

// 企业发版前要验证的是即将打包的配置，避免误用开发环境残留的数据库地址。
process.env.JIANGBOT_DATAHUB_CONFIG = resolve('company.local.json')
process.argv.splice(2, 0, 'ping')
if (!process.argv[3]) process.argv.push('main')
await import('../tools/cli.mjs')

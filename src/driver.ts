import 'reflect-metadata'
import { createRequire } from 'node:module'
import { DataSource, EntitySchema, type QueryRunner, type ObjectLiteral } from 'typeorm'
import type { SqlServerDriver } from 'typeorm/driver/sqlserver/SqlServerDriver.js'
import type { ConnectionPool, Transaction } from 'mssql'
import { check, HubError, password, type Source } from './config.js'
import type { Execute } from './catalog.js'
import { scalar } from './sql.js'

const require = createRequire(import.meta.url)
export interface Session {
  run: Execute
  runner: QueryRunner
  finish(commit: boolean): Promise<void>
}
export interface Store {
  session(isolation?: Isolation): Promise<Session>
  close(): Promise<void>
}
export type Isolation = 'READ COMMITTED' | 'REPEATABLE READ' | 'SERIALIZABLE'
export type Model = EntitySchema<ObjectLiteral>
export type Open = (config: Source, models: Model[]) => Promise<Store>

// 把 TypeORM 内部驱动相关的代码集中在这个文件里。以后驱动升级，只需要重点检查这里。
// 原生查询借同一个池；已经开始事务时必须借事务对象，否则回滚可能只撤掉一半的写入。
// 密码只在建立数据源时读取。测试可传入临时凭据读取器，不必在电脑上保存任何真实密码。
export async function dataSource(c: Source, models: Model[], readSecret = password) {
  check(c.auth === 'sql' && c.user?.trim() && c.credential, '需要 SQL Server 账号和凭据编号', 'CONFIG')
  let driver: typeof import('mssql')
  try {
    driver = require('mssql')
  } catch {
    throw new HubError('DRIVER', 'SQL Server 驱动不可用，请检查插件运行依赖')
  }
  const secret = await readSecret(c.credential)
  check(secret, '数据库密码不可用', 'CREDENTIAL')
  return new DataSource({
    type: 'mssql',
    driver,
    host: c.server,
    port: c.port,
    database: c.database,
    schema: c.schema,
    username: c.user,
    password: secret,
    options: { encrypt: true, trustServerCertificate: false, useUTC: true },
    pool: { max: c.poolMax, min: 0, idleTimeoutMillis: 30000, acquireTimeoutMillis: c.connectMs },
    connectionTimeout: c.connectMs,
    requestTimeout: c.timeoutMs,
    synchronize: false,
    migrationsRun: false,
    dropSchema: false,
    logging: false,
    cache: false,
    invalidWhereValuesBehavior: { null: 'throw', undefined: 'throw' },
    entities: models,
  })
}
export const open: Open = (c, models) => connect(c, models, password)

// 企业包只使用该包自己的密码。这里显式传递读取器，避免多个实例通过全局变量串用凭据。
export async function connect(c: Source, models: Model[], readSecret: typeof password): Promise<Store> {
  const db = await dataSource(c, models, readSecret)
  try {
    await db.initialize()
  } catch (e) {
    // 连接池建好了、读取默认架构却失败时，TypeORM 可能还没有置 isInitialized。
    // 这里顺手清掉半开连接池，下次重连就不会积攒无主连接。
    const failed = db.driver as SqlServerDriver
    if (failed.master) await failed.disconnect().catch(() => {})
    throw e
  }
  const driver = db.driver as SqlServerDriver
  return {
    async close() {
      if (db.isInitialized) await db.destroy()
    },
    async session(isolation) {
      const runner = db.createQueryRunner()
      let parent: ConnectionPool | Transaction
      try {
        if (isolation) {
          await runner.startTransaction(isolation)
          // 只有 SQL Server QueryRunner 在开始事务之后才持有这个底层对象。
          parent = Reflect.get(runner, 'databaseConnection') as Transaction
          check(parent && typeof parent.request === 'function', '当前驱动不支持共享事务', 'DRIVER')
        } else parent = (await driver.obtainMasterConnection()) as ConnectionPool
      } catch (e) {
        if (runner.isTransactionActive) await runner.rollbackTransaction().catch(() => {})
        await runner.release()
        throw e
      }
      return {
        runner,
        async run(sql, params = []) {
          const request = new driver.mssql.Request(parent) as import('mssql').Request
          // 一次结构查询会返回好几张结果表。普通查询看 rows 就够了，多结果集看 sets。
          request.multiple = true
          params.forEach((v, i) => {
            scalar(v)
            // SQL 里只写 @p0、@p1 这些占位符。值交给驱动绑定，姓名里有单引号也不用自己拼。
            request.input('p' + i, v)
          })
          const res = await request.query(sql)
          return {
            rows: res.recordset ?? [],
            sets: Object.values(res.recordsets ?? {}),
            affected: res.rowsAffected ?? [],
          }
        },
        async finish(commit) {
          try {
            if (!isolation) return
            if (!commit) await runner.rollbackTransaction()
            else {
              try {
                await runner.commitTransaction()
              } catch {
                throw new HubError('COMMIT_UNKNOWN', '无法确认事务提交结果，请核对业务记录，禁止直接重试')
              }
            }
          } finally {
            await runner.release()
          }
        },
      }
    },
  }
}

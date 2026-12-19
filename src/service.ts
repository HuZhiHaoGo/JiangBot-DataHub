import { EntitySchema, type EntitySchemaOptions, type ObjectLiteral, type Repository } from 'typeorm'
import { check, limit, object, HubError, type Source } from './config.js'
import { listObjects, type Row, type Value } from './catalog.js'
import { select, scalar, change, routine, type Table, type Select, type Where } from './sql.js'
import { open, type Isolation, type Open, type Session } from './driver.js'
import { Pool, schemaError } from './pool.js'

type Dispatch = <T>(op: string, work: (s: Session) => Promise<T>) => Promise<T>

// 所有方法用闭包持有数据源。业务插件拿到的只有操作入口，不会拿到连接串或关闭连接池的按钮。
function actions(pool: Pool, dispatch: Dispatch, inTransaction = false) {
  const catalog = pool.catalog
  const writable = () => check(pool.config.writable, '该数据源未开放对象写入', 'DENIED')
  const mutate = (table: Table, mode: 'insert' | 'update' | 'delete', rows: Row[], where?: Where) =>
    dispatch(mode, async (s) => {
      writable()
      const first = catalog.get(table, s.run)
      const meta = await first
      let cmd
      try {
        cmd = change(meta, mode, rows, where)
      } catch (error) {
        if (!(error instanceof HubError && error.code === 'COLUMN')) throw error
        cmd = change(await catalog.recheck(table, s.run, first), mode, rows, where)
      }
      // 刷新只发生在生成语句时。写操作只发一次，即使返回结构错误也不能猜测是否已经写入。
      return (await s.run(cmd.sql, cmd.params)).affected[0] ?? 0
    })
  return Object.freeze({
    /** 真正向数据库发一个很小的请求。连接池已经创建，并不意味着现在网络还通。 */
    ping: () =>
      dispatch('ping', async (s) => {
        await s.run('SELECT 1 AS ok')
        return true
      }),
    /** 只列出能看到的对象名称和类别。不会一次把几百张表的字段全部加载。 */
    objects: () => dispatch('objects', (s) => listObjects(pool.config, s.run)),
    /** 给调用方的是一份副本。即使它修改了字段列表，也不会改到其他插件共用的缓存。 */
    describe: (table: Table) =>
      dispatch('describe', async (s) => structuredClone(await catalog.get(table, s.run))),
    /** 泛型 T 方便编辑器提示；它不会自动转换值，更不能替代运行时的业务校验。 */
    find: <T = Row>(table: Table, options: Select = {}) =>
      dispatch('find', async (s) => {
        const first = catalog.get(table, s.run)
        const meta = await first
        const other = options.join?.table
        const second = other === undefined ? undefined : catalog.get(other, s.run)
        const joined = await second
        // 只重试由 DataHub 自己生成的只读查询。事务里数据库已经报错时，交给外层回滚。
        // 第二次校验和执行不在原来的 try 里，不会遇到坏字段就无限循环。
        let sent = false
        try {
          const cmd = select(meta, options, joined)
          sent = true
          return (await s.run(cmd.sql, cmd.params)).rows as T[]
        } catch (error) {
          const canRefresh = sent
            ? !inTransaction && schemaError(error)
            : error instanceof HubError && error.code === 'COLUMN'
          if (!canRefresh) throw error
          const next = catalog.recheck(table, s.run, first)
          const fresh = await next
          const nextJoin = second && other !== undefined ? catalog.recheck(other, s.run, second) : undefined
          const freshJoin = await nextJoin
          if (next === first && nextJoin === second) throw error
          const cmd = select(fresh, options, freshJoin)
          return (await s.run(cmd.sql, cmd.params)).rows as T[]
        }
      }),
    /** 多行会合成一条 INSERT。超出参数上限时明确报错，避免偷偷拆批造成一半成功。 */
    insert: (table: Table, values: Row | Row[]) =>
      mutate(table, 'insert', Array.isArray(values) ? values : [values]),
    /** 第二个参数是新值，第三个参数决定改哪些行。可以把原状态放进条件，防止重复审批。 */
    update: (table: Table, values: Row, where: Where) => mutate(table, 'update', [values], where),
    /** 执行物理删除。需要保留历史记录的业务，应调用 update 修改状态字段。 */
    delete: (table: Table, where: Where) => mutate(table, 'delete', [], where),
    /** 按数据库声明的参数顺序调用。过程可能会修改数据，必须单独打开 routines。 */
    call: (table: Table, args: Value[] = []) =>
      dispatch('routine', async (s) => {
        check(pool.config.routines, '未开放过程和函数', 'DENIED')
        const cmd = routine(await catalog.get(table, s.run), args)
        return s.run(cmd.sql, cmd.params)
      }),
    // 这里允许受信任的后端插件自己写 SQL。参数绑定保护值，不能约束 SQL 本身的访问范围。
    raw: (sql: string, params: Value[] = []) =>
      dispatch('raw', async (s) => {
        check(pool.config.raw, '原生 SQL 接口未开启', 'DENIED')
        check(typeof sql === 'string' && sql.trim() && Array.isArray(params), 'SQL 或参数格式错误')
        params.forEach(scalar)
        return s.run(sql, params)
      }),
    /** 静态实体使用 TypeORM Repository，借用当前 QueryRunner，禁止直接把 Repository 传出去。 */
    orm: <T extends ObjectLiteral = Row>(model: string) => {
      const operation = <R>(
        mode: string,
        work: (repo: Repository<ObjectLiteral>, validate: (v: object, write?: boolean) => void) => Promise<R>,
      ) =>
        dispatch('orm.' + mode, async (s) => {
          if (mode !== 'find') writable()
          check(typeof model === 'string' && model.length > 0, '请指定已登记的实体名称')
          const registered = s.runner.connection.entityMetadatas.find((m) => m.name === model)
          check(registered, '静态实体尚未登记', 'MODEL_MISSING')
          const repo = s.runner.manager.getRepository(registered.target)
          const meta = repo.metadata
          catalog.resolve([meta.schema ?? pool.config.schema, meta.tableName])
          const validate = (row: object, write = false) => {
            object(row)
            check(Object.keys(row).length, '条件或写入内容不能为空', 'UNSAFE')
            for (const [key, value] of Object.entries(row)) {
              const col = meta.columns.find((c) => c.propertyName === key)
              check(
                col && (!write || (col.isUpdate && !(col.isGenerated || col.isPrimary || col.asExpression))),
                '实体属性不可用',
              )
              if (mode === 'insert')
                check(col.isInsert && !col.isGenerated && !col.asExpression, '不允许指定自动生成列')
              scalar(value)
              check(
                value !== null || ((write || mode === 'insert') && col.isNullable),
                '不允许空条件或非法空值',
              )
            }
          }
          return work(repo, validate)
        })
      return Object.freeze({
        find: (where: Partial<T>, take = 100) =>
          operation('find', async (repo, validate) => {
            validate(where)
            return (await repo.find({ where, take: limit(take, 1, 5000) })) as T[]
          }),
        insert: (row: Partial<T>) =>
          operation('insert', async (repo, validate) => {
            validate(row)
            return (await repo.insert(row as ObjectLiteral)).identifiers
          }),
        update: (where: Partial<T>, row: Partial<T>) =>
          operation('update', async (repo, validate) => {
            validate(where)
            validate(row, true)
            return (await repo.update(where, row as ObjectLiteral)).affected ?? 0
          }),
        delete: (where: Partial<T>) =>
          operation('delete', async (repo, validate) => {
            validate(where)
            return (await repo.delete(where)).affected ?? 0
          }),
      })
    },
  })
}
export type Operations = ReturnType<typeof actions>

function database(pool: Pool) {
  const ops = actions(pool, (op, work) => pool.use(op, work))
  return Object.freeze({
    ...ops,
    /** 只清结构信息，绝不改动真实数据。下一次使用时再去数据库获取。 */
    refresh: (table?: Table) => pool.catalog.clear(table),
    /** 多条记录各改各的值。先检查整批条件，再开事务，任意一条失败都回滚。 */
    updateMany: (table: Table, items: { values: Row; where: Where }[]) => {
      limit(items.length, 1, 500)
      for (const item of items) {
        object(item.where)
        check(Object.keys(item.where).length, '批量更新条件不能为空', 'UNSAFE')
      }
      return transaction(async (tx) => {
        const counts: number[] = []
        for (const item of items) counts.push(await tx.update(table, item.values, item.where))
        return counts
      })
    },
    // 只接受受信任的业务插件随包提供的映射。绝对不要把前端 JSON 或模型输出当实体定义。
    register: <T extends ObjectLiteral>(definition: EntitySchemaOptions<T>) => {
      check(
        definition.tableName && !definition.database && !definition.target && !definition.relations,
        '静态实体需声明本库表名，暂不接受跨库或关系映射',
      )
      pool.catalog.resolve([definition.schema ?? pool.config.schema, definition.tableName])
      check(definition.name && !definition.name.includes('.'), '请使用独立的实体名')
      // TypeORM SQL Server 驱动用双引号引用标识符、按点号分路径。特殊名称请走动态接口。
      const names = [
        definition.schema ?? pool.config.schema,
        definition.tableName,
        ...Object.entries(definition.columns).flatMap(([key, col]) => [key, col?.name ?? key]),
      ]
      check(
        names.every((n) => !/[."]/.test(n)),
        '含点号或双引号的名称请走动态接口',
      )
      pool.register(new EntitySchema(definition))
    },
    transaction,
  })
  function transaction<T>(work: (tx: Operations) => Promise<T>, isolation: Isolation = 'READ COMMITTED') {
    check(['READ COMMITTED', 'REPEATABLE READ', 'SERIALIZABLE'].includes(isolation), '隔离级别无效')
    return pool.use(
      'transaction',
      async (s) => {
        // 一个事务占一条连接。把操作排成一队，防止 Promise.all 抢用同一条连接。
        // 即便业务代码捕获了其中一次写入的失败，也不再提交前面已经成功的部分。
        let accepting = true
        let failure: unknown
        let tail = Promise.resolve()
        const tx = actions(
          pool,
          (_op, action) => {
            check(accepting, '该事务已结束', 'CLOSED')
            const job = tail.then(() => {
              if (failure !== undefined) throw failure
              return action(s)
            })
            tail = job.then(
              () => {},
              (e) => {
                failure = e ?? new HubError('TRANSACTION', '事务失败')
              },
            )
            return job
          },
          true,
        )
        let timer: NodeJS.Timeout | undefined
        try {
          const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new HubError('TIMEOUT', '事务回调超时')), pool.config.timeoutMs)
          })
          // 有人可能忘记 await 最后一次写入。提交前要等它结束，这段等待也算在超时预算里。
          const execute = async () => {
            const value = await work(tx)
            accepting = false
            await tail
            if (failure !== undefined) throw failure
            return value
          }
          return await Promise.race([execute(), timeout])
        } catch (error) {
          // 停掉还没轮到的语句。已经发给服务器的那一条要等它收尾，再交给外层回滚。
          failure = error ?? new HubError('TRANSACTION', '事务失败')
          throw failure
        } finally {
          clearTimeout(timer)
          accepting = false
          await tail
        }
      },
      isolation,
    )
  }
}
export type Database = ReturnType<typeof database>

/** 后台服务的所有者只在宿主这一侧保留。对外只发 service，停用和诊断入口不会跟着发出去。 */
export function createHub(config: Map<string, Source>, connect: Open = open) {
  const pools = new Map<string, Pool>()
  for (const [id, c] of config) {
    const pool = new Pool(id, c, connect)
    pools.set(id, pool)
    pool.schedule()
  }
  let stopping: Promise<void> | undefined
  const service = Object.freeze({
    version: 1 as const,
    source(id = 'main'): Database {
      const pool = pools.get(id)
      check(pool, '没有配置该数据源', 'SOURCE')
      return database(pool)
    },
  })
  return {
    service,
    stats: () => [...pools.values()].map((p) => p.stats()),
    close: () => (stopping ??= Promise.all([...pools.values()].map((p) => p.close())).then(() => {})),
  }
}
export type DataHub = ReturnType<typeof createHub>['service']

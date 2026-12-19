import { HubError, check, type Source } from './config.js'
import { type Session, type Model, type Open, type Store, type Isolation } from './driver.js'
import { Catalog } from './catalog.js'

function errorCode(error: unknown): string {
  if (error instanceof HubError) return error.code
  const e = error as
    { code?: string; number?: number; driverError?: { code: string; number: number } } | undefined
  return String(e?.driverError?.number ?? e?.number ?? e?.driverError?.code ?? e?.code ?? '')
}
export function schemaError(error: unknown) {
  return ['207', '208'].includes(errorCode(error))
}
function safe(error: unknown) {
  if (error instanceof HubError) return error
  switch (errorCode(error)) {
    case 'ETIMEOUT':
      return new HubError('TIMEOUT', '数据库操作超时')
    case 'ELOGIN':
      return new HubError('LOGIN', '数据库认证失败')
    case 'ESOCKET':
    case 'ECONNCLOSED':
      return new HubError('NETWORK', '数据库连接异常')
    case '207':
    case '208':
      return new HubError('SCHEMA', '结构发生变化，请重新检查字段')
    case '229':
      return new HubError('DENIED', '数据库拒绝访问')
    case '1205':
      return new HubError('DEADLOCK', '数据库检测到死锁')
    case '2627':
    case '2601':
    case '547':
      return new HubError('CONSTRAINT', '数据违反数据库约束')
    default:
      return new HubError('DATABASE', '数据库操作未完成，请联系维护人员核对')
  }
}
export interface Stats {
  id: string
  connected: boolean
  active: number
  waiting: number
  cached: number
  requests: number
  errors: number
  lastError?: string
}

/** 一个数据源对应一个队列和一个连接池。即使底层还有等待队列，也先限制本插件接收的请求数。 */
export class Pool {
  readonly catalog: Catalog
  private models: Model[] = []
  private current?: Promise<Store>
  private retryAfter = 0
  private waiting: { enter: () => void; fail: () => void }[] = []
  private active = 0
  private closed = false
  private drained?: () => void
  private connected = false
  private requests = 0
  private errors = 0
  private lastError?: string
  private timer?: NodeJS.Timeout

  constructor(
    private id: string,
    readonly config: Source,
    private connect: Open,
  ) {
    this.catalog = new Catalog(config)
  }
  register(model: Model) {
    check(!this.current && !this.closed, '实体必须在该数据源首次连接前登记', 'MODEL_LATE')
    check(!this.models.some((m) => m.options.name === model.options.name), '实体名称重复')
    this.models.push(model)
  }
  stats(): Stats {
    return {
      id: this.id,
      connected: this.connected,
      active: this.active,
      waiting: this.waiting.length,
      cached: this.catalog.size,
      requests: this.requests,
      errors: this.errors,
      lastError: this.lastError,
    }
  }
  // 可见性和字段会改变，只刷新用过且到期的表。闲时没有缓存就不碰数据库。
  schedule() {
    const refresh = async () => {
      try {
        for (const ref of this.catalog.expired()) {
          if (this.closed || this.active) break
          await this.use('metadata', (s) => this.catalog.get(ref, s.run, true))
        }
      } catch {
        /* use 已记下脱敏错误，下次按需重新加载。 */
      }
      if (!this.closed) this.schedule()
    }
    // 让每台电脑检查的时间稍微错开，避免早上同事们同时开机时集中访问系统目录。
    this.timer = setTimeout(refresh, this.config.refreshMs * (0.6 + Math.random() * 0.4))
    this.timer.unref()
  }
  private acquire(): Promise<void> {
    check(!this.closed, '服务已停用', 'CLOSED')
    if (this.active < this.config.poolMax) {
      this.active++
      return Promise.resolve()
    }
    check(this.waiting.length < this.config.maxPending, '数据库请求过多', 'BUSY')
    return new Promise((resolve, reject) => {
      const item = {
        enter: () => {
          clearTimeout(timer)
          resolve()
        },
        fail: () => {
          clearTimeout(timer)
          reject(new HubError(this.closed ? 'CLOSED' : 'BUSY', '排队结束，未执行操作'))
        },
      }
      const timer = setTimeout(() => {
        this.waiting = this.waiting.filter((x) => x !== item)
        item.fail()
      }, this.config.connectMs)
      this.waiting.push(item)
    })
  }
  private async initialize() {
    // 只重试尚未执行任何业务 SQL 的连接阶段。写入后断线时，不能猜测这次写入有没有成功。
    try {
      let db: Store
      try {
        db = await this.connect(this.config, this.models)
      } catch (e) {
        if (!['ESOCKET', 'ETIMEOUT', 'ECONNCLOSED'].includes(errorCode(e))) throw e
        await new Promise((resolve) => setTimeout(resolve, 200 + Math.random() * 500))
        check(!this.closed, '服务已停用', 'CLOSED')
        db = await this.connect(this.config, this.models)
      }
      this.connected = true
      return db
    } catch (e) {
      this.current = undefined
      this.retryAfter = Date.now() + 3000 + Math.random() * 3000
      throw e
    }
  }
  async use<T>(op: string, fn: (s: Session) => Promise<T>, tx?: Isolation): Promise<T> {
    await this.acquire()
    const start = Date.now()
    this.requests++
    try {
      check(!this.closed, '服务已停用', 'CLOSED')
      check(Date.now() >= this.retryAfter, '连接暂时不可用，请稍后再试', 'COOLDOWN')
      // 保存的是“正在连接的任务”，不是等连好后才保存。多个插件同时首次调用也只会建一个池。
      const db = await (this.current ??= this.initialize())
      const session = await db.session(tx)
      let result: T
      try {
        result = await fn(session)
      } catch (e) {
        try {
          await session.finish(false)
        } catch {
          throw new HubError('ROLLBACK', '事务清理异常，请核对数据')
        }
        throw e
      }
      await session.finish(true)
      return result
    } catch (e) {
      const err = safe(e)
      this.lastError = err.code
      if (err.code === 'SCHEMA') this.catalog.clear()
      this.errors++
      console.warn('[DataHub]', this.id, op, err.code, Date.now() - start)
      throw err
    } finally {
      const ms = Date.now() - start
      if (ms > 2000) console.warn('[DataHub] slow', this.id, op, ms)
      // 有人排队就直接把名额交给下一位。只有队列空了才把执行中数量减一。
      const next = this.waiting.shift()
      if (next) next.enter()
      else if (--this.active === 0) this.drained?.()
    }
  }
  /** 先关入口再排空。若直接强关池，可能恰好打断别的插件正在提交的事务。 */
  async close() {
    this.closed = true
    clearTimeout(this.timer)
    this.waiting.splice(0).forEach((x) => x.fail())
    if (this.active)
      await new Promise<void>((resolve) => {
        this.drained = resolve
      })
    this.catalog.clear()
    if (this.current) await (await this.current).close()
    this.connected = false
  }
}

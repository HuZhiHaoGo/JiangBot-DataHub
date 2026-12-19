import { HubError } from './config.js'
import { loadRuntime } from './runtime.js'
import { connect } from './driver.js'
import { createHub, type DataHub } from './service.js'

export { HubError }
export type { DataHub, Database, Operations } from './service.js'
export type { Ref } from './config.js'
export type { Table, Filter, Select, Where } from './sql.js'
export type { Value, Row, Result, Meta, Column } from './catalog.js'
export const name = 'jiangbot-datahub'
export const inject: string[] = []

export interface Host {
  provide(key: 'jiangbotDataHub', service: DataHub): unknown
  effect(setup: () => () => Promise<void>, label?: string): unknown
  inject(
    names: string[],
    run: (ctx: {
      settings: { configure(options: { auto: false }, fiber: unknown): () => void }
      effect(fn: () => () => void): unknown
    }) => void,
  ): unknown
  fiber: unknown
}

/** 配置缺失也不阻断匠宝的聊天功能。依赖方会收到明确的 CONFIG 错误，不能退回到默认数据库。 */
export async function apply(ctx: Host) {
  await mount(ctx)
}
export async function mount(ctx: Host) {
  const runtime = await loadRuntime().catch(() => undefined)
  const owner = runtime
    ? createHub(runtime.config, (c, models) => connect(c, models, runtime.readSecret))
    : createHub(new Map())
  ctx.effect(() => () => owner.close(), 'DataHub: 释放连接和后台任务')
  ctx.provide(
    'jiangbotDataHub',
    runtime
      ? owner.service
      : Object.freeze({
          version: 1 as const,
          source(): never {
            throw new HubError('CONFIG', '未加载有效的数据源配置')
          },
        }),
  )
  if (!runtime) console.warn('[DataHub] CONFIG 未加载有效配置，请检查配置或重新获取完整发布包')
  ctx.inject(['settings'], (scope) => {
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber))
  })
  return owner
}

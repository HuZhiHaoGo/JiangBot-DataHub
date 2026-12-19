import { mount, HubError } from './dist/index.js'
export { name, HubError } from './dist/index.js'
export const inject = ['connection']

// 只有开发包有这个入口。额外要求专用开发 Profile，避免本机开发时把诊断留给日常使用者。
export async function apply(ctx) {
  const owner = await mount(ctx)
  if (process.env.DSH_DEV_PROFILE !== 'datahub-dev') return
  ctx.connection.fetch.register({
    path: '/api/jiangbot-datahub/status',
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      // 固定三种操作；不接受 SQL、路径、服务器地址和凭据。
      const headers = { 'cache-control': 'no-store' }
      try {
        const { action, id } = await request.json()
        if (action === 'ping') await owner.service.source(id).ping()
        else if (action === 'refresh') owner.service.source(id).refresh()
        else if (action !== 'list') return Response.json({ error: 'INVALID' }, { status: 400, headers })
        return Response.json({ sources: owner.stats() }, { headers })
      } catch (e) {
        return Response.json({ error: e instanceof HubError ? e.code : 'INVALID' }, { status: 400, headers })
      }
    },
  })
}

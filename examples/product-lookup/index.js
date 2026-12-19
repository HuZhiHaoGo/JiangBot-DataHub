// 这是另一个独立的后端插件。它只向宿主要 DataHub，不加载 SQL 驱动，也不接触密码。
export const name = 'jiangbot-product-lookup'
export const inject = ['jiangbotDataHub']

export function apply(ctx) {
  const hub = ctx.jiangbotDataHub
  if (hub.version !== 1) throw new Error('请安装支持 API v1 的匠宝数据服务')

  // 示例把查询能力交给其他后端代码。已有插件也可以直接在自己的事件处理函数里调用 find。
  // 这里没有开放 HTTP 接口，不要把任意表名、字段名或 SQL 交由网页决定。
  ctx.provide('productLookup', {
    async byCode(code) {
      if (typeof code !== 'string' || !code.trim() || code.length > 50) {
        throw new Error('请提供不超过 50 个字符的产品编码')
      }
      // 假设业务库对产品编码有唯一约束。只查展示所需的两列，不带采购价等敏感字段。
      const rows = await hub.source('main').find(['dbo', '产品'], {
        fields: ['产品编码', '产品名称'],
        where: { 产品编码: code.trim() },
        take: 1,
      })
      // 找不到记录才返回 null。断网或账号错误要由调用方处理，不能把故障说成产品不存在。
      return rows[0] ?? null
    },
  })
}

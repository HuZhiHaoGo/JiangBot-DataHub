window.__ModuleLoader__.load({
  id: 'jiangbot-datahub',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    async function request(action = 'list', id, signal) {
      const r = await fetch('/api/jiangbot-datahub/status', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, id }),
      })
      const data = await r.json()
      if (!r.ok || !Array.isArray(data.sources)) throw Error(data.error || '状态不可用')
      return data.sources
    }
    function Panel() {
      const [rows, setRows] = React.useState([])
      const [note, setNote] = React.useState('')
      const active = React.useRef()
      async function refresh(action, id) {
        active.current?.abort()
        const controller = (active.current = new AbortController())
        setNote('正在检查…')
        try {
          const next = await request(action, id, controller.signal)
          if (controller.signal.aborted) return
          setRows(next)
          setNote(
            !next.length
              ? '没有可用配置，请检查本机配置文件。'
              : action === 'refresh'
                ? '已清除结构缓存，下次访问时重新读取。'
                : action === 'ping'
                  ? '连接正常'
                  : '',
          )
        } catch (e) {
          if (!controller.signal.aborted) setNote('检查失败：' + e.message)
        }
      }
      React.useEffect(() => {
        void refresh()
        return () => active.current?.abort()
      }, [])
      return h(
        'section',
        { style: { padding: 20 } },
        h('h2', null, '匠宝数据服务 · 开发诊断'),
        h('button', { onClick: () => refresh() }, '刷新状态'),
        h('p', { role: 'status' }, note),
        ...rows.map((s) =>
          h(
            'article',
            { key: s.id, style: { paddingBlock: 16, borderTop: '1px solid currentColor' } },
            h('strong', null, s.id + ' · ' + (s.connected ? '连接池已初始化' : '尚未初始化')),
            h(
              'p',
              null,
              '执行中 ' +
                s.active +
                '　排队 ' +
                s.waiting +
                '　结构缓存 ' +
                s.cached +
                '　累计操作 ' +
                s.requests +
                '　异常 ' +
                s.errors,
            ),
            h('p', null, '最近错误：' + (s.lastError || '无')),
            h('button', { onClick: () => refresh('ping', s.id) }, '测试连接'),
            ' ',
            h('button', { onClick: () => refresh('refresh', s.id) }, '清除元数据缓存'),
          ),
        ),
      )
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () =>
          ctx.effect(() => {
            // 后端没有明确响应，就不显示入口。异步探测期间若插件被停用，不能再补注册页面。
            const ctrl = new AbortController()
            let dispose
            request('list', undefined, ctrl.signal)
              .then(() => {
                if (!ctrl.signal.aborted)
                  dispose = ctx.slots.register(
                    {
                      name: 'settings.section',
                      id: 'jiangbot-datahub',
                      order: 85,
                      label: () => '匠宝数据服务',
                      inject: () => ({}),
                    },
                    Panel,
                  )
              })
              .catch(() => {})
            return () => {
              ctrl.abort()
              if (typeof dispose === 'function') dispose()
            }
          }),
        )
      },
    }
  },
})

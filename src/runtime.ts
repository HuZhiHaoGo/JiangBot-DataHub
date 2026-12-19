import { createDecipheriv } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { check, loadConfig, object, parseConfig, password, HubError } from './config.js'
import { edition, type Edition } from './edition.js'

export const context = (release: string) => Buffer.from('jiangbot-datahub:company:v1:' + release, 'utf8')

// 只接受打包工具输出的定长字段。乱码、截断或者拿错版本时直接停止，不能悄悄改连别的库。
function decode(value: unknown, size?: number) {
  check(typeof value === 'string' && value.length > 0, '数据包不完整')
  const bytes = Buffer.from(value, 'base64')
  check(bytes.toString('base64') === value && (!size || bytes.length === size), '数据包格式错误')
  return bytes
}

/** 运行环境不需要 DPAPI。只有通过完整性检查之后，才解析配置，给指定数据源提供对应密码。 */
export function unpack(info: Edition, text: string) {
  try {
    const envelope: unknown = JSON.parse(text)
    object(envelope)
    check(envelope.format === 1 && envelope.release === info.release, '包版本不匹配')
    const decipher = createDecipheriv('aes-256-gcm', decode(info.key, 32), decode(envelope.iv, 12), {
      authTagLength: 16,
    })
    decipher.setAAD(context(info.release))
    decipher.setAuthTag(decode(envelope.tag, 16))
    const data = Buffer.concat([decipher.update(decode(envelope.data)), decipher.final()])
    try {
      const parsed: unknown = JSON.parse(data.toString('utf8'))
      object(parsed)
      const config = parseConfig(parsed.config)
      const secrets = parsed.secrets
      object(secrets)
      const readSecret = async (id: string) => {
        const value = secrets[id]
        check(
          Object.hasOwn(secrets, id) && typeof value === 'string' && value.length > 0,
          '缺少企业凭据',
          'CREDENTIAL',
        )
        return value
      }
      for (const c of config.values()) {
        const value = secrets[c.credential]
        check(
          Object.hasOwn(secrets, c.credential) && typeof value === 'string' && value.length > 0,
          '凭据不完整',
        )
      }
      return { config, readSecret }
    } finally {
      data.fill(0)
    }
  } catch {
    // 不把 JSON 解析报错带给宿主，解析器的错误有时会带上原文。
    throw new HubError('CONFIG', '企业配置无法读取，请重新部署同一版本的完整包')
  }
}

export async function loadRuntime() {
  if (edition === null) return { config: await loadConfig(), readSecret: password }
  try {
    return unpack(edition, await readFile(new URL('../datahub.sealed', import.meta.url), 'utf8'))
  } catch {
    throw new HubError('CONFIG', '企业配置缺失或不匹配，请重新部署完整包')
  }
}

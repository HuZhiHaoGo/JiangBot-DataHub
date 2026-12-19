// 普通版、开发版始终走本机配置。企业打包只替换临时目录里的编译产物，绝不往源码里写密钥。
export interface Edition {
  release: string
  key: string
}
export const edition: Edition | null = null

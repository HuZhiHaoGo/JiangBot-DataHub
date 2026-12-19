import { readFile, writeFile, mkdir, cp, copyFile } from 'node:fs/promises'

// 核心包的 files 白名单里没有 dev-package。开发包单独生成，绝不把诊断代码拷进 dist。
const base = JSON.parse(await readFile('package.json', 'utf8'))
const dir = 'dev-package'
await mkdir(dir, { recursive: true })
await cp('dist', dir + '/dist', { recursive: true })
await copyFile('cordis.patch.yml', dir + '/cordis.patch.yml')
for (const file of ['README.md', 'README.ELI5.md', 'config.example.json'])
  await copyFile(file, dir + '/' + file)
for (const name of ['index.js', 'client.js']) await copyFile('dev/' + name, dir + '/' + name)
delete base.scripts
delete base.devDependencies
base.version += '-dev.0'
base.files.push('client.js', 'index.js')
base.main = './index.js'
base.exports['.'].default = base.main
base.exports['./client'] = './client.js'
base.dsh.client = {
  platform: 'web',
  inject: ['@deepseek-ai/dsh-client-ui-settings', '@deepseek-ai/dsh-client-ui-renderer'],
}
base.peerDependencies.react = '^18 || ^19'
base.peerDependencies['@deepseek-ai/dsh-client-ui-settings'] = '0.2.2-rc.1'
base.peerDependencies['@deepseek-ai/dsh-client-ui-renderer'] = '0.2.2-rc.1'
await writeFile(dir + '/package.json', JSON.stringify(base, null, 2) + '\n')

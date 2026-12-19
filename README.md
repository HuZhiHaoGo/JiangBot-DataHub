# 匠宝数据服务 · JiangBot-DataHub

版本 0.3.1 · Cordis 服务 `jiangbotDataHub` · API 版本 1 · Windows x64 / Node.js 22 及以上

**第一次使用请先读 [README.ELI5.md 新手实操指南](README.ELI5.md)**。本文保留参数、接口、权限、维护及验收细节。

## 企业统一发布流程（300 台电脑）

| 交付物 | 谁来用 | 包含什么 |
|---|---|---|
| `npm run pack` 生成的企业 TGZ | 发布人员、已有插件部署系统 | 加密后的数据源和密码，带运行依赖 |
| `pack:prod` 生成的普通 TGZ | 需要每用户单独保管凭据的环境 | 不带真实配置，使用第 4、5 节的外部文件 |
| 源码 ZIP、dev-package | 开发人员 | 开发和维护用途，禁止作为员工包 |

**企业模式只需在发布机保存一次密码。** 支持多个库、多个账号或共用同一密码编号。所有随包数据源都会发到每个终端，请只选员工需要的库，绝不能把迁移、备份、管理员账号打进去。SQL Server 应按表、视图和过程授权。禁止使用 sa。共享登录名无法在数据库端区分员工。

### A. 发布机首次准备

用同一个 Windows 用户，在独立源码根目录执行。准备 Node.js 22+、npm、Windows PowerShell 和支持 `@archive` 的 Windows bsdtar。以下命令逐条执行，出现错误先停下处理。

```powershell
Set-Location F:\Code\JiangBot-data
npm.cmd ci --ignore-scripts
npm.cmd test
npm.cmd run test:credential
if (!(Test-Path .\company.local.json)) { Copy-Item .\company.example.json .\company.local.json }
notepad .\company.local.json
```

按实际环境修改 `server`（与证书匹配的主机名）、`port`、`database` 和 `user`（SQL 登录名）。保留 `auth` 为 `sql`。`credential` 填密码编号，例如 `main-app`。默认只允许 dbo 下的对象读取。业务确需增删改时，确认 SQL 授权并将 `writable` 改为 `true`，按第 4 节用 include 缩小表范围。原生 SQL、过程功能默认关闭。不要在 JSON 里添加 password。

```powershell
npm.cmd run tools -- check .\company.local.json
.\tools\Save-Credential.ps1 -Id main-app
```

看到 `SQL Server password` 时输入密码后回车。DPAPI 只在发布机保护这份本地输入。同一编号重复保存会覆盖原值。多库配置可参考 config.example.json，为不同密码分配不同编号，每个编号执行一次。不要复制 .secret 到其他机器。

**可选连通测试** 需要获得实际数据库访问许可。下面两行在当前终端指定配置并测试 main，会执行 `SELECT 1`。其他数据源替换 main 分别验证。check 和打包成功只能证明格式、凭据读取及封装通过，无法判断 SQL 密码是否正确。

```powershell
$env:JIANGBOT_DATAHUB_CONFIG = (Resolve-Path .\company.local.json).Path
npm.cmd run tools -- ping main
```

### B. 一键发布独立插件

```powershell
npm.cmd run pack
```

默认读取当前工程的 company.local.json。该命令先编译并运行离线回归，再校验配置、读取发布人已保存的密码、加密、打包、回读密文并检查文件清单。失败时不要分发现有旧包。全程不连接业务数据库，不执行迁移。需要使用另一份配置时运行 `npm.cmd run pack -- .\test.local.json`。不要把密码写在命令里。

进入 `releases\<版本>\`，每次会生成带 UTC 时间戳的企业 TGZ 和 .sha256 摘要。仅通过受控渠道发放本次 TGZ，另用可信渠道发送 SHA256。以下命令可在源码根目录复核，请粘贴原文件名的完整路径，不带引号。

```powershell
$tgz = Read-Host '本次 TGZ 路径'
npm.cmd run pack:verify -- "$tgz"
Get-FileHash -Algorithm SHA256 -LiteralPath $tgz
```

注意 `npm pack` 与 `npm run pack:prod` 只会生成普通包。只有 **npm run pack** 会打入企业配置。源码 ZIP、开发包、外部 JSON 和 .secret 均不发给员工。升级匠宝与发布 DataHub 分开进行。

### C. 通过匠宝本地安装

1. 把发布人提供的 **jiangbot-datahub-版本号-company.时间戳.tgz** 保存到本机固定目录，例如 `D:\JiangBotPlugins\DataHub\`。不要解压、改名或复制到匠宝程序目录。只用公司批准的来源。对照发布人通过可信渠道给出的 SHA256，摘要不同就停止。
2. 正常打开匠宝。在**侧栏 → 插件 → 添加插件**中选择**安装第三方插件**。有的版本直接打开添加对话框。设置中的“内置插件 → 插件列表”只供查看。不要进入工作台导入或市场搜索。
3. 如果界面有文件选择器，选择刚才的 TGZ。当前核对到的界面提供**包名或地址**输入框。在资源管理器中右键该文件，选择“复制文件地址”或“复制为路径”，粘贴到输入框，去掉首尾双引号。要包含盘符、文件夹和文件名。示例为 `D:\JiangBotPlugins\DataHub\jiangbot-datahub-0.3.1-company.20261219123000000.tgz`，请换成实际文件路径。不要粘贴 npm 命令、相对路径、源码 ZIP 或 .sha256 文件。
4. 点**安装**，核实来源并按提示确认。等安装任务结束，出现**立即启用**时点击它。也可进入**插件 → 已安装**，找到 `jiangbot-datahub` 或“匠宝数据服务”，确认已启用。如提示重启，完全退出匠宝（含托盘），再正常启动。以后直接打开匠宝。
5. 用已安装且依赖 DataHub 的业务插件查一条获准查看的测试记录。列表显示启用只说明插件已启用。能返回预期记录才说明账号、网络、证书和表权限符合这项业务需求。正式版没有专用设置页。未安装业务插件时请发布人安排联调。
6. **升级**时先拿到新版 TGZ 并核验，留好可回退的旧包，在维护窗口暂停依赖它的业务。进入“插件 → 已安装”，先卸载旧 DataHub，再按上面步骤安装、启用新版并复测。普通第三方插件不一定提供原地更新。卸载不删数据库。回退前确认旧凭据仍有效，已撤销的密码不能靠重装恢复。

本节依据匠宝锁定的 @deepseek-ai/dsh-client-ui-plugin-manager 0.2.2-rc.1 的 README.zh.md、lib/client.js，以及同版本 dsh-plugin-manager 的 install-spec 和匠宝 packages/dsh-desktop-market-installer/generations/installer.mjs。支持本地绝对路径，不保证各版本都有文件浏览按钮。路径指向运行宿主的电脑。若侧栏无插件入口，请核对客户端版本、加载的插件管理组件和公司策略。安装失败可展开“查看安装详情”，核对路径、可用空间、pnpm、内部包源和网络。不要绕过策略或手工修改 Profile。事先在干净员工机和旧版升级机各验收一次。

### D. 改配置或密码

- 只改服务器、库名、用户名或访问范围时修改 company.local.json 并重新执行 B、C。改密码时先和 DBA 协调切换时间，再重新执行 Save-Credential.ps1 和 B、C。脚本只更新发布机保存的凭据，不修改 SQL Server，旧包不会自动收到新配置。可通过两套最小权限账号分批切换。
- 卸载、权限撤销或泄露后按公司制度清理旧插件包、用户缓存、备份和历史版本。泄露时联系 DBA 撤销或轮换凭据并处理已有会话。
- **保密边界**。AES-256-GCM 每包随机密钥和 IV，版本参与校验。终端必须自行解密，因此密钥也在包里。持包者或同权限程序有能力取得共享密码。请将企业包、解压目录、缓存、备份视为共享密码管理。若以后要求员工无法恢复密码，应把数据库访问迁到受控服务端。[OWASP 密钥存储建议](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)

### 从 0.1.0 升级到本机模式

本版只保留 SQL Server 账号密码登录。所有数据源必须写 `auth: "sql"`、`user` 和 `credential`。原来已按这个方式配置的账号可继续使用。其他旧配置必须先迁移，不能只换安装包。DPAPI 仅负责本机密码加解密。

1. 备份旧配置与旧包。在配置副本中逐个检查业务、日志和独立迁移数据源，填入 DBA 分配的最小权限账号和凭据编号。不使用的数据源直接从副本移除。
2. 在开发工程运行 `npm run build`，再运行 `npm run tools -- check 文件路径`。整份配置中任何一项非法都会使服务返回 CONFIG。
3. 按第 5 节在目标运行用户下部署密码。授权测试机上按第 3 节切换插件，重启并验证连接和业务查询。仅变更认证时无需改表或执行迁移。若需回退，同时恢复原包和匹配配置。
4. 业务服务名和 API v1 不变。原来已经依赖 `jiangbotDataHub` 的插件无须更换调用接口。

### 插件职责

DataHub 让匠宝后端插件共用 SQL Server 连接池。员工、合同、GIS 等业务可以分别维护自己的查询和规则。DataHub 管理连接、表结构、参数绑定和事务，不负责用户登录、业务权限、插件身份认证或业务结果缓存。

**当前交付为可构建的独立插件。** 在独立工作区使用 Node 24、Cordis 4.1.0、TypeORM 0.3.31 和本地驱动测试。已验证服务加载、依赖注入、驱动对象、实体元数据、模拟操作、开发页注册与打包边界。未启动匠宝、未连接真实 SQL Server、未执行数据写入或迁移。发布到员工电脑之前请完成文末的内网验收。

## 1. 先看这三件事

1. **企业包**统一封装凭据。普通包和开发包继续按运行用户预置配置与凭据。
2. **匠宝的构建和 DataHub 的构建相互独立**。本项目没有修改匠宝构建脚本。开发人员使用独立开发包和专用 Profile 才显示诊断页面。正式包不包含客户端页面或诊断路由。不能只把压缩包扔进匠宝程序目录就期待它自动安装。
3. **数据库权限是最后一道防线**。同一 Harness 后端里的插件运行在受信任的 Node 环境。只安装审核过的插件。原生 SQL 和存储过程可以绕过对象接口的写保护，必须在 SQL Server 上单独限制账户能做的事。

## 2. 开发与打包

以下命令在独立项目根目录使用 PowerShell 执行。不要在匠宝源码目录执行。

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
npm.cmd run pack:prod
```

本版使用 `mssql` 默认的 `tedious` 驱动，不需要额外安装 ODBC。若安装环境禁止外网，先由构建机配置企业 npm 镜像或缓存。正式员工端不需要安装开发用 TypeScript 或 Prettier。锁文件固定构建依赖。升级依赖后需要重测 SQL 登录、事务与打包。

| 命令 | 结果 |
|---|---|
| `npm run pack` | 企业正式发布。默认 company.local.json，成功输出带版本的 TGZ 和摘要 |
| `npm run db:check`、`npm run db:password`、`npm run db:ping` | 校验企业配置、保存 main-app 密码、实际测试 main 连接。测试其他库使用 `npm run db:ping -- logging` |
| `npm run build` | 编译 TypeScript 到 dist，同时生成独立的 dev-package 目录 |
| `npm test` | 构建并运行 Node 测试。测试使用模拟会话和离线元数据，不连接业务库 |
| `npm run pack:prod` | 触发 prepack 构建并生成 jiangbot-datahub-0.3.1.tgz，再用 tar 检查实际内容和 SHA256 |
| `npm run test:example` | 单独演练示例插件的 Cordis 注入、按编码查询及卸载，不连真实数据库 |
| `npm run test:credential` | 单独在允许本地 PowerShell 脚本的 Windows 终端验证 DPAPI 和 SQL 密码读取；仅用临时用户目录和虚构密码，不连库 |
| `npm run tools -- check config.example.json` | 仅检查配置结构，不读密码、不联网 |
| `npm run tools -- ping main` | 在授权环境读取密码并实际连接目标数据源，仅测试连通性 |
| `node scripts/verify-pack.mjs` | 单独检查已有正式包，需要系统提供 tar |
| `npm run tools` | 查看开发、运维命令，用前先构建 |

### 目录说明

| 路径 | 用途 |
|---|---|
| src/index.ts | Cordis 插件入口、配置异常降级、停止时释放资源 |
| src/runtime.ts、src/edition.ts | 区分企业与本机配置，解密并校验发布版本 |
| src/config.ts | 配置校验、固定错误文案、Windows DPAPI 凭据读取 |
| src/driver.ts | SQL Server 驱动、TypeORM DataSource、事务底层连接 |
| src/pool.ts | 每数据源的请求队列、限流、连接重试、后台刷新及关闭 |
| src/catalog.ts | 读取 sys 目录、对象可见范围、元数据缓存 |
| src/sql.ts | 条件、分页、聚合、连接、批量写入和过程调用的参数化 SQL 生成 |
| src/service.ts | 业务插件实际使用的服务、静态仓储和事务边界 |
| dev/ | 开发专用后端状态路由和设置页面 |
| scripts/ | 开发包生成和正式包内容检查 |
| tools/ | 凭据初始化、类型生成、独立迁移命令 |
| examples/product-lookup/ | 可复制的独立后端插件样例，包含入口、包声明和 Profile 补丁，仅随源码交付 |
| test/ | 离线回归测试 |
| cordis.patch.yml | 在普通 Profile 中插入 DataHub 后端插件的包内声明 |
| config.example.json | 示例模板，里面的服务器名和数据库名都是占位值 |

## 3. 开发包和正式包如何交付

### 3.1 开发诊断

1. 先运行 DataHub 的 `npm run build`。
2. 在用于启动匠宝的开发终端设置下列环境变量。必须在启动宿主之前设置，不要写成所有员工的永久系统环境变量。

```powershell
$env:DSH_DEV_PROFILE = 'datahub-dev'
$env:JIANGBOT_DATAHUB_CONFIG = 'F:\Code\JiangBot-data\dev.local.json'
```

3. 准备开发数据源配置。用匠宝普通 Profile 的本地插件安装或本地包接入机制加载 **dev-package**。开发包和正式包同名，不应同时安装。使用本地链接时把链接指向 dev-package，不要指向根目录。
4. 在这个终端环境运行匠宝未打包开发版或 Build 后的 Preview。确认加载的是专用 Profile 和开发版包。宿主如果没有向 Harness 传递 DSH_DEV_PROFILE，页面不会出现，需在测试机核对宿主环境传递。
5. 在设置里查找“匠宝数据服务”。页面先探测同源状态接口，探测成功才注册 `settings.section`。状态包括池是否已初始化、当前执行数、排队数、元数据缓存数量、累计操作数和最近错误码。点击测试连接才执行 `SELECT 1`。清除结构缓存会让下次访问重新读取结构，不会修改数据库。

开发版只注册固定的 POST 路由 `/api/jiangbot-datahub/status`，接受 list、ping、refresh，沿用宿主连接通道。没有 SQL 控制台、配置编辑或密码展示。仅在隔离的开发环境使用，避免向远程配对用户开放开发 Profile。

### 3.2 普通本机包分发（企业交付见文首）

构建机执行 `npm run pack:prod`，保留生成的 tgz 和校验摘要。包内有运行依赖、类型声明、Profile 补丁、示例配置和两份 README。不会分发 dev、dev-package、凭据初始化及数据库迁移工具、测试、业务示例、员工真实配置或 Cordis 副本。

- 按文首 C 节安装本机普通 TGZ，先为运行用户准备配置及凭据。若管理界面只接受市场包，需要在企业分发侧接入本地包或内部仓库。不要覆盖宿主源码、安装包的 node_modules 或手工改写正在使用的 Profile generation。
- 保留包内 `dsh.bundle.patch` 对 `cordis.patch.yml` 的引用。包加载后的插件名是 `jiangbot-datahub`。消费方使用的服务名是 `jiangbotDataHub`，两者用途不同。
- 正式包不包含 `dsh.client`、`./client` 或诊断后端。即便运行环境存在开发标记，正式包也不会显示专用设置页。匠宝自己的插件管理清单仍可能列出该插件。
- 打包时务必选用正式 tgz，不要把开发包及开发 Profile 一同压缩给员工。未修改宿主的情况下，**匠宝独立执行 build 或 pack 并不会自行切换外置包**。使用本项目两种产物保证区别。安装到相同 Profile 的旧开发包要先停用和替换。
- 正式包捆绑 Node 运行依赖。请核查目标机的 Windows PowerShell、证书链及企业脚本执行策略。必须实测 Profile 安装工具是否保留捆绑依赖、是否需要访问内部包源。先在一台没有开发依赖的电脑上用企业发布流程试装，验收后再批量分发。
- 业务插件要声明对服务的依赖。安全模式、服务缺失或接口版本不匹配时禁用相关功能，不允许自行使用备用管理员账号直连。
- 升级前备份配置和旧包，按宿主流程替换，提示需要重启时重启。停用时拒绝队列里的新工作，等待正在执行的请求结束，关闭连接池和定时器。卸载不删业务表、不删外部配置、不主动清除个人凭据。

## 4. 独立配置（企业包仅在发布机使用，以下默认路径适用于本机模式）

默认读取 `%ProgramData%\JiangBot\DataHub\config.json`，也可以用 `JIANGBOT_DATAHUB_CONFIG` 指向绝对路径。文件为 UTF-8 JSON，允许文件开头带 BOM。不使用工作目录猜测配置位置。

将示例复制到运维管理的独立位置，替换占位值。普通员工仅需要读取权限。服务器地址和凭据引用也必须防止普通用户随意改写。修改后重启插件。配置缺失或任一数据源配置格式错误时用 CONFIG 错误降级，不创建隐式连接。

只读示例使用 SQL Server 账号。服务器、库名、登录名和表名请按测试库实情修改。

```json
{
  "sources": {
    "main": {
      "server": "sql.example.internal",
      "database": "Example",
      "auth": "sql",
      "user": "datahub_reader",
      "credential": "main-app",
      "schemas": ["dbo"],
      "include": [["dbo", "员工信息"]],
      "exclude": [["dbo", "密码历史"]]
    }
  }
}
```

| 配置 | 默认值和限制 |
|---|---|
| sources 的键 | 以英文字母开头，最长64位，可含数字、下划线和短横线。省略调用参数时选 main |
| server | 必填，DNS 名或 IPv4，建议用证书中对应的完整 DNS 名 |
| database | 必填，目标库名称。拒绝连接串分隔符 |
| port | 1433，范围 1–65535。命名实例请配置固定端口 |
| auth | 必填，唯一允许的值为 `sql` |
| user、credential | 必填。SQL Server 用户名和凭据编号。编号为 1–64 个英文字母、数字、下划线或短横线。不接受 password 字段 |
| schema | 默认 dbo。传单个字符串表名时使用它 |
| schemas | 可选的允许范围，数组为空表示不允许任何 Schema |
| include | 可选的对象白名单，列表元素为 [Schema, 对象名] |
| exclude | 对象排除名单，优先于 include，按实际名称精确匹配 |
| writable | 默认 false。控制动态和静态对象写入 |
| raw | 默认 false。允许可信业务插件直接执行 SQL，权限边界由数据库决定 |
| routines | 默认 false。控制过程和函数调用，过程本身可能写数据 |
| poolMax | 默认3，范围1–32。每数据源每进程单独计算 |
| maxPending | 默认30，范围0–500。0 表示满载直接返回 BUSY |
| connectMs | 默认10000，范围1000–120000。连接和排队超时 |
| timeoutMs | 默认30000，范围1000–600000。单次请求及事务回调时间预算 |
| refreshMs | 默认300000，范围10000–86400000。元数据有效期，单位毫秒 |

不要把 `writable:false` 当成数据库只读账号。raw 和 routines 是独立开关，打开后仍可能执行修改。对象过滤不解析原生 SQL，也不能限制被授权的过程内部做什么。需要真正只读时，用只具备必要 SELECT 权限的数据库身份。

## 5. 身份凭据

### 本机模式下的 SQL Server 登录和密码保护

```json
{
  "sources": {
    "main": {
      "server": "sql.example.internal",
      "database": "Example",
      "auth": "sql",
      "user": "datahub_reader",
      "credential": "main-app"
    }
  }
}
```

在实际运行插件的 Windows 用户环境下，由可信部署人员初始化：

```powershell
.\tools\Save-Credential.ps1 -Id main-app
```

密码通过安全输入框读取，使用 DPAPI CurrentUser 保护并保存在 `%LOCALAPPDATA%\JiangBot\DataHub\main-app.secret`。应用启动后第一次连接才解密。相同编号再次初始化会替换该用户原凭据。轮换后重启插件以释放旧连接。

**不要把构建机的 .secret 文件复制给所有员工。** DPAPI 与用户环境相关。统一发布按文首流程生成企业包。保护静态文件也不能阻止当前账号下执行的恶意代码读取秘密。

连接要求加密并验证服务器证书。证书错误应修复证书链和主机名，不能通过忽略证书验证来规避。

### 验证顺序

1. `npm run tools -- check` 使用默认配置或 `JIANGBOT_DATAHUB_CONFIG`。只检查 JSON 和字段，不表示密码正确。
2. `npm run tools -- ping main` 使用同一配置真实连接数据库，执行 `SELECT 1`。使用其他数据源时替换 main。若上一步传的是文件参数，务必先把同一文件的绝对路径赋给 `JIANGBOT_DATAHUB_CONFIG`，否则 ping 将读取默认配置。
3. 使用业务插件读取一条允许访问的测试记录，确认表和字段权限。运行时凭据工具仅随源码提供。

## 6. 后端插件接入

业务插件只需要 Cordis 的注入和 DataHub 的类型。以下片段用于其他后端插件，不放在前端，也不要把原生 SQL 接口作为 AI 工具直接开放。

```ts
import type { DataHub } from 'jiangbot-datahub'

export const name = 'employee-demo'
export const inject = ['jiangbotDataHub']

export function apply(ctx: { jiangbotDataHub: DataHub }) {
  const hub = ctx.jiangbotDataHub
  if (hub.version !== 1) throw new Error('DataHub 接口版本不匹配')
  const db = hub.source('main')

  // 在实际业务事件里调用，避免插件启动时300台电脑一起查表。
  async function lookup(no: string) {
    return db.find(['dbo', '员工信息'], {
      fields: ['工号', '姓名', '部门'],
      where: { 工号: no },
      take: 1
    })
  }
  // 在这里把 lookup 接到自己插件已有的业务处理入口。
}
```

`source()` 等价于 `source('main')`。跨数据源时分别取入口。所有 SQL 操作均返回 Promise，校验错误也可能在调用时同步抛出，请在 try 内获取入口并 await。调用方只使用包公共入口，避免导入 dist 内部模块。

### 6.1 接口速查

| 接口 | 作用和结果 |
|---|---|
| db.ping() | 执行 SELECT 1，成功返回 true |
| db.objects() | 获取当前可见且通过配置范围的数据表、视图、过程、函数列表 |
| db.describe(table) | 获取一个结构副本，包含 ref、kind、columns、parameters、indexes、foreignKeys 等 |
| db.refresh(table?) | 立即清除指定对象或全部结构缓存，下一次使用时重新读取 |
| db.find(table, options?) | 返回对象数组。默认100条，单次最多5000条 |
| db.insert(table, row 或 rows) | 单行或一批写入，返回驱动报告的受影响行数 |
| db.update(table, values, where) | 条件更新，返回受影响行数 |
| db.updateMany(table, items) | 一次事务逐项更新，返回每项的计数，最多500项 |
| db.delete(table, where) | 有条件的物理删除。逻辑删除由业务插件使用 update 完成 |
| db.raw(sql, params?) | 参数化原生 SQL。返回 rows、sets、affected |
| db.call(name, args?) | 存储过程或函数，返回同样的结果结构 |
| db.transaction(callback, isolation?) | 回调成功后提交并返回回调结果，失败回滚 |
| db.register(schema) | 首次连接之前登记受信任的 TypeORM 静态映射 |
| db.orm(name) | 返回受控的静态实体仓储操作入口 |

动态表参数允许传 `'员工信息'` 或 `['人事', '员工信息']`。字符串里的点属于名称本身，不会被拆成库名或架构名。字段和对象要用数据库里的实际大小写。中文、空格、保留字、右方括号由动态接口分段引用。不要给对象名自行加方括号。

### 6.2 查询条件、排序、分页

```ts
const rows = await db.find('员工信息', {
  fields: ['编号', '姓名', '部门编号'],
  where: {
    姓名: { op: 'like', value: '王%' },
    部门编号: { op: 'in', value: [3, 5] },
    离职日期: null
  },
  order: [['编号', 'ASC']],
  skip: 20,
  take: 20
})
```

- 同一 where 的字段以 AND 连接。直接给值表示相等。支持 eq、ne、gt、gte、lt、lte、like、in。null 只用于相等或不相等判断。
- LIKE 的 % 和 _ 保留通配意义。按普通字符搜索时，业务层应先定义匹配语义。
- 不填 fields 默认选取可见结构内的全部列。员工、合同等敏感业务应主动指定最小字段集，并优先在数据库侧使用受限视图。
- 没指定排序时，普通表默认使用主键。视图和无主键对象翻页需显式给出稳定排序，建议带唯一键防止重复或漏行。
- 复杂 OR、窗口函数、多个关联和特定执行计划需求，使用经过审查的参数化原生 SQL。

### 6.3 关联、分组和统计

```ts
const joined = await db.find('员工信息', {
  fields: ['编号', '姓名'],
  join: {
    table: ['dbo', '部门'],
    local: '部门编号',
    foreign: '编号',
    kind: 'LEFT',
    fields: { 部门名称: '名称' }
  }
})

const counts = await db.find('员工信息', {
  group: ['部门编号'],
  aggregates: [{ fn: 'COUNT', field: '编号', as: '人数' }]
})
```

当前内置条件构建器支持一张关联表，INNER 或 LEFT 等值连接，关联输出按“别名 → 实际字段”填写。统计支持 COUNT、SUM、AVG、MIN、MAX。当前关联与分组分开执行。不要传入未校验的整段客户端选项。

### 6.4 写入示例

以下示例会修改数据，只能在获授权的测试库按业务需求执行。示例数据库名和字段名均为虚构。

```ts
await db.insert('产品', [
  { 名称: '样品甲', 单价: '20.50' },
  { 名称: '样品乙', 单价: '19.00' }
])

await db.update('产品', { 名称: '样品甲（新）' }, { 编号: 1 })
await db.updateMany('产品', [
  { where: { 编号: 1 }, values: { 单价: '21.50' } },
  { where: { 编号: 2 }, values: { 单价: '20.00' } }
])
```

动态写入仅允许具有主键的普通表。禁止空更新、空条件更新或删除、直接写入自动列和更新主键。一次 INSERT 最多1000行、2000个参数，字段集合必须相同。需要修改更大批次时按业务选择分批提交或显式事务。SQL Server 触发器或 NOCOUNT 会影响驱动报告的行数，关键业务请复核最终状态。

**非空条件也可能匹配整张表。** 批量修改要在业务插件里限制作用范围、设置确认流程、做好备份。对象接口不会自动替业务决定谁可以修改哪些字段。

### 6.5 原生 SQL、过程与函数

```ts
const result = await db.raw(
  'SELECT [姓名] FROM [dbo].[员工信息] WHERE [工号] = @p0 AND [启用] = @p1',
  [employeeNo, true]
)
const first = result.rows[0]
const report = await db.call(['dbo', '部门统计'], [departmentId])
```

原生参数从 @p0 开始。SQL 文本由开发人员维护，外部数据只作为参数。不要把用户输入拼进字符串。参数不能代替表名和排序字段。SQL Server 是最终授权层。不要在 raw 中自行操作事务、切换数据库或改变池连接持久状态。

`rows` 是第一个结果集，`sets` 是所有结果集，`affected` 是各语句报告的影响行数。例程按参数声明顺序提供所有参数，纯输出参数传 null。支持部分整数、文本、GUID、日期输出参数，通过最后一个结果集取回。标量函数结果列为 value，表值函数返回行。复杂表值参数、任意自定义类型和完整的过程返回码暂不封装。

### 6.6 事务与跨库

```ts
const result = await db.transaction(async tx => {
  const changed = await tx.update('产品', { 状态: '已复核' }, { 编号: 1, 状态: '待复核' })
  if (changed !== 1) throw new Error('记录状态已变化')
  await tx.insert('操作记录', { 产品编号: 1, 操作: '复核' })
  return changed
})
```

- 回调内只使用 tx。调用外面的 db 会另占连接，甚至造成自己等待自己。不允许把 tx 存起来以后再用。
- 单事务内操作按顺序执行。任一数据操作失败，哪怕业务代码捕获异常，整笔事务仍会回滚。不要在事务中等待人工审批或模型响应。
- 默认 READ COMMITTED，可选 REPEATABLE READ、SERIALIZABLE。回调超时会关闭后续操作，等已发出的语句结束后执行清理，不保证立即取消数据库正在执行的语句。
- 提交时连接中断可能返回 COMMIT_UNKNOWN。先按业务唯一编号查证，不能直接再写一次。
- 不同数据源各自提交。没有二阶段提交，涉及多个库时使用业务幂等号、状态记录、重试或补偿。
- 日常写入不自动重试。只有首次建立连接阶段对少数临时连接错误重试一次，失败后短暂冷却。

## 7. Database First 与静态实体

### 新增一张 A 表之后

程序员在 SSMS 创建表并完成授权后，调用 `db.objects()` 可列出可见对象，或直接使用 `db.describe(['dbo','A'])`、`db.find('A')` 按需发现。新表第一次访问时读取结构，不要求为此更新 DataHub。无权限、被排除或名称大小写不一致时会返回错误。

默认每个数据源的 `refreshMs` 为 300000 毫秒（5 分钟）。按需读取表结构，同一对象的并发刷新共用一次读取，不扫描全库，不缓存查询结果。后台错峰检查最近用过的对象，空闲太久会释放缓存。

- 动态查询或增删改在生成语句时发现字段不存在，会重新读取结构并校验一次。关联查询同时核对关联表。同一张表连续拼错字段时，额外刷新有 3 秒间隔。刚变更又处于间隔内时，用 `db.refresh('表名')` 清缓存，再调用 `db.describe('表名')`。
- 仅在事务外，DataHub 生成的只读 find 收到 SQL Server 207 或 208 时，可刷新后重试一次。写入已发出、事务内数据库报错、原生 SQL、存储过程和静态 ORM 都不自动重放。权限不足不会通过刷新绕过。
- 字段改名不会自动改业务代码。类型、长度、主键、默认值变更不一定触发缺列错误，发布时建议主动刷新并验证读写。新增表需 SQL 授权，若要调整 schemas、include 或 exclude，重新打企业包并安装。静态实体由业务插件维护，改表后按需重新生成和登记。

DataHub 不推断字段重命名的业务含义。旧插件仍引用已删除字段时，必须调整业务代码。

### 生成静态类型与实体

先编译。下面命令会读取指定数据源的元数据，并在当前开发目录生成新文件。文件已存在时拒绝覆盖。

```powershell
npm.cmd run tools -- generate main dbo 员工信息 Employee Employee.ts
```

对普通有主键表生成结果类型和 EntitySchema 描述。视图、无主键表或带点号、双引号的特殊名称仅生成结果类型。先审核生成文件，再将它纳入业务插件。未知类型为 unknown，特殊类型、时间、计算列和金额字段请人工核对。生成的类型描述动态接口返回值，静态 ORM 的日期及精确数值映射可能不同。

```ts
import { EmployeeSchema } from './Employee.js'
import type { Employee } from './Employee.js'

// 在此数据源第一次 ping、find、describe 或其他连接动作之前登记一次。
db.register(EmployeeSchema)
const employees = db.orm<Employee>('Employee')
const list = await employees.find({ 工号: '10001' }, 10)
```

静态接口使用真实的 TypeORM Repository，提供条件 find、insert、update、delete。静态更新签名为 `update(where, values)`，动态更新是 `db.update(table, values, where)`。静态查找要求非空条件。一个数据源上的共享实体由一个插件负责登记；各消费者应等登记方准备好再开始访问。已初始化后再登记返回 MODEL_LATE，需要重新按正确顺序加载。静态实体更新后要重新构建对应业务插件并重启相关数据源。

本版没有向其他插件直接暴露 DataSource、任意 Repository、完整 TypeORM QueryBuilder、跨库实体和自定义关系映射。动态接口负责常见查询构建，超出范围的复杂操作使用审核后的 SQL。不要将网页或 AI 生成的对象作为实体定义注册。

### 数值和字段注意事项

- 动态接口的 bigint、decimal、numeric、money、smallmoney 使用十进制字符串传入和读取，避免先经过 JS 浮点数。传入金额不要带千位分隔符。
- 普通整数、bit、字符串有基础类型检查。完整范围、字符编码和业务约束仍由 SQL Server 及业务插件保证。varchar 的实际字节数取决于数据库编码。
- Date、Buffer 直接作为参数。日期时区和精度请结合实际字段测试。特别注意 datetimeoffset、time、rowversion、空间字段和驱动返回差异。
- 参数绑定不等于防止越权。按业务白名单构建写入对象，绝不直接保存整份表单或模型输出。

## 8. 独立迁移

程序员仍可通过 SSMS 维护表结构。DataHub 不开启 synchronize，不在安装、启动、升级和卸载时执行迁移。迁移工具只在独立开发工程中提供，不随员工包分发。

仅限授权维护人员在备份、恢复验证、脚本审核之后使用。单独的迁移 JSON 需指定目标数据库和独立最小权限账户，启用 raw。先在隔离库审查执行结果。命令示意如下，最后一个参数需替换为审核通过的 SHA256。

```powershell
$env:DATAHUB_MIGRATION_CONFIG = 'D:\Ops\migration.local.json'
npm.cmd run tools -- migrate main V001 .\V001.sql <已审核的SHA256>
```

此命令会真实写库。使用 SQL Server 应用锁和事务串行化迁移，在目标库 dbo.JiangBotDataHubMigrations 记录版本、摘要和 UTC 时间。相同版本相同摘要跳过，不同摘要拒绝。仅支持单批次、可在事务中执行的可信脚本。禁止 GO、手工提交或回滚、切换数据库及不可事务化操作。哈希仅用于核对内容，不代替审核。没有自动逆向脚本或跨库回滚，失败时按审批过的恢复方案处理。

## 9. 故障排查

| 错误码或现象 | 优先检查 |
|---|---|
| CONFIG / SOURCE | 配置文件位置、JSON、布尔开关、数据源名字及读取权限 |
| CREDENTIAL | 当前运行用户、DPAPI 文件、PowerShell 策略和凭据编号 |
| DRIVER / LOGIN | 检查 mssql、tedious 依赖、SQL Server 登录启用状态、账号密码和目标数据库映射 |
| NETWORK / TIMEOUT / COOLDOWN | DNS、端口、TLS 证书链、数据库压力与重连冷却 |
| BUSY | 当前并发达到上限或等待超时，先检查慢请求，避免盲目增大连接池 |
| NOT_FOUND / COLUMN / SCHEMA | 数据库可见性、Schema、对象实际名称、字段更新和结构缓存 |
| INVALID / UNSAFE / DENIED | 参数或条件无效、数据源功能未打开、对象范围或数据库授权不足 |
| MODEL_LATE / MODEL_MISSING | 静态实体登记顺序、名称与插件加载时机 |
| CONSTRAINT / DEADLOCK | 唯一键、外键、事务顺序及并发修改 |
| COMMIT_UNKNOWN / ROLLBACK | 先核对业务状态，暂停自动补写 |
| CLOSED | 插件停用、升级或事务已结束，重新取得服务 |
| DATABASE | 未分类错误，检查脱敏日志和 SQL Server 端日志 |
| 开发页不出现 | 开发 Profile 标识、是否加载 dev-package、是否有设置扩展和连接服务 |
| 插件开启后无连接 | 正常情况下按首次操作连接。用开发页的测试连接执行主动检查 |

后台记录数据源标识、操作类别、错误码及耗时，超过2秒记录慢操作。诊断中的 active 对应执行中的工作单元，不等于数据库物理连接数。不会主动打印密码、连接串、查询结果、SQL 正文和绑定值。没有内置企业登录或操作人审计，业务系统需独立保留可信的用户操作依据。

## 10. 内网试点验收清单

- [ ] 在干净终端确认匠宝实际 Harness Node 版本、本机模式的 Windows PowerShell 和凭据文件、TLS 证书和 SQL Server 版本。
- [ ] 测试普通 Profile 初次安装、升级、重启、停用、卸载、安全模式和无网络安装。
- [ ] 用实际匠宝确认未打包专用开发环境可见，正式包无专用设置入口及路由。覆盖曾使用开发包的电脑。
- [ ] 在隔离库验证 SQL 登录、错误密码、无权限账号、凭据轮换及企业包跨 Windows 用户运行。确认普通员工不用输入数据库密码。
- [ ] 新增、修改和删除测试表验证发现与缓存刷新。覆盖中文、空格、括号、大小写、联合主键、计算列、视图和函数。
- [ ] 验证金额、大整数、时间、过程输出、多结果集、静态 ORM、事务回滚、断网、死锁、提交结果不明和连接池排空。
- [ ] 用数据库权限确认禁用写入、禁止改表和保护敏感表的效果。检查日志中没有密码、员工数据及 SQL 参数。
- [ ] 按实际峰值压测。300台终端每台一个活跃数据源、每池3条连接时理论上限900条；多数据源分别统计。观察连接数、排队、失败率和 P95 延迟再定参数。
- [ ] 验证独立迁移的重复执行、冲突、失败回滚和备份恢复。确认员工包不能发起管理迁移。

## 11. 维护参考

- [TypeORM SQL Server 驱动](https://typeorm.io/docs/drivers/microsoft-sqlserver/)
- [TypeORM 数据源配置](https://typeorm.io/docs/data-source/data-source-options/)
- [node-mssql 官方文档](https://github.com/tediousjs/node-mssql)
- [SQL Server 元数据可见性](https://learn.microsoft.com/en-us/sql/relational-databases/security/metadata-visibility-configuration?view=sql-server-ver17)
- [Microsoft DPAPI 用户范围](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata)

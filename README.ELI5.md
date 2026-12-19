# 匠宝数据服务新手指南（ELI5）

适用版本 **JiangBot-DataHub 0.3.1**。第一次接手这个项目，可以从这里开始。要查全部参数或类型，请看同目录的 [README.md](README.md)。

## 先用一句话说清楚

你想在匠宝里输入产品编码 `P001`，看到“示例铅笔”。**产品插件**知道要查产品表的哪两列，**DataHub** 负责连数据库、把编码作为查询参数发过去，再把结果交回来。**SQL Server** 决定这个账号能读哪些表。

| 你在做什么 | 从哪里开始 | 什么时候算做完 |
|---|---|---|
| 普通员工使用匠宝 | 第 1 节 | 原有业务功能能正常查询 |
| 第一次接手源码，不知道怎么跑 | 第 2 节 | 不用密码也能跑通模拟产品查询 |
| 要把 DataHub 接到测试库 | 第 3～6 节 | 连接成功，并能查到授权的测试记录 |
| 已经有业务插件，需要改造 | 第 7～9 节 | 业务插件不用保存连接串，也不用自己建池 |
| 新表、新插件或新版本要上线 | 第 10～12 节 | 有测试结果和回退计划，正式包不带开发诊断 |
| 遇到错误 | 第 13 节 | 根据错误码找到出错的那一步 |

**第一次建议只做第 2 节。** 这里不用 SQL Server，不用给员工发包，也不会动任何业务数据。

## 给全公司打包，从这里开始

**发布人输入一次密码，员工不需要输入 SQL 密码。** 下面用一个库 main 举例。只在负责打包的电脑上操作。员工看到的只有最后一步。

### 第一步，准备打包工具

用平时负责发版的 Windows 账号登录，安装 Node.js 22 或更高版本，确认 PowerShell 能运行公司批准的脚本。打开 PowerShell，逐行执行，报错就先停下。第一行改成你解压 DataHub 源码的实际位置。

```powershell
Set-Location F:\Code\JiangBot-data
npm.cmd ci --ignore-scripts
npm.cmd test
npm.cmd run test:credential
```

第一条安装依赖的命令只在首次准备或依赖变更时需要。后两条用假数据测试，不会连接公司数据库。

### 第二步，填写数据库账号

```powershell
if (!(Test-Path .\company.local.json)) { Copy-Item .\company.example.json .\company.local.json }
notepad .\company.local.json
```

这里会打开你自己的配置文件。已有配置会保留。双引号和逗号不要删。按下表改好并保存。

| 找到的内容 | 填什么 |
|---|---|
| main | 业务插件叫这个库的名字。已有插件用 main 就别改 |
| server | DBA 提供的服务器名，要和证书匹配，不带端口 |
| port | SQL Server 端口，示例为 1433，数字不用加引号 |
| database | 真实数据库名 |
| auth | 保持 sql |
| user | 全公司共用的 SQL Server 登录名，不填员工姓名 |
| credential | 保持 main-app。它是给密码起的编号，这里千万不要填密码 |
| schemas | 默认 dbo，若用其他架构请让 DBA 确认 |
| writable | 默认 false 只查。确实要新增、修改、删除时改成 true，并让 DBA 限制可写表 |
| raw 和 routines | 默认都关。只有经过审核的原生 SQL 或过程调用才按需开放 |

### 第三步，单独输入密码

```powershell
npm.cmd run tools -- check .\company.local.json
.\tools\Save-Credential.ps1 -Id main-app
```

第一行显示检查通过再执行第二行。在 `SQL Server password` 提示后输入密码，按回车即可。密码没显示出来是正常的。Windows 会为你保管这份密码。**以后用同一 Windows 用户在这台电脑打包，密码没换就不用再输入。** 换发布机或发布人，需要重新保存。

还有第二个数据库？看第 9 节。两个库密码一样，可以共用 main-app。密码不同时，例如第二个库填 logging，再运行 `.\tools\Save-Credential.ps1 -Id logging`。配置里的所有库都会随包发出去，别加管理库或管理员账号。

如果你有权限连接测试库，在刚才的窗口运行以下两行。第二行会实际连库并执行一次简单查询。没有授权就跳过，交由有权限的人验收。

```powershell
$env:JIANGBOT_DATAHUB_CONFIG = (Resolve-Path .\company.local.json).Path
npm.cmd run tools -- ping main
```

### 第四步，只打一个 DataHub 插件包

回到 DataHub 源码目录，执行这一行。每次发版都用它。

```powershell
npm.cmd run pack
```

中间一定要有 **run**。命令会编译、跑测试、检查 company.local.json、读取密码、加密并检查成品。看见“企业插件包”和 SHA256 才算生成成功。如果报错，不要从旧目录随便拿一个包发出去。打包不会登录数据库，密码输错也可能打包成功。

例如本次版本目录可能长这样。

```text
releases\
  0.3.1-company.20261219123000000\
    jiangbot-datahub-0.3.1-company.20261219123000000.tgz
    jiangbot-datahub-0.3.1-company.20261219123000000.tgz.sha256
```

时间数字每次不同。第一个文件给员工安装，第二个文件记着校验值。不要把文件名末尾的 .sha256 当成插件。用公司受控渠道发 TGZ，用另一条可信渠道提供 SHA256。不要发 company.local.json、.secret、源码或 dev-package。**拿到企业 TGZ 的人也具备还原共享密码的条件**，请像保护密码一样保护它。

### 第五步，找两台电脑试装

选一台从未装过插件的电脑，再选一台需要升级的电脑。都按第 1 节操作，确认能查到测试记录，退出匠宝再打开仍然可用，才向其他员工发放。匠宝程序沿用原有发布流程，不用重新编译。若机器上缺少插件安装入口，先请维护人员确认版本，别自己改程序目录。

### 以后怎么更新

| 变化 | 操作 |
|---|---|
| 只更新匠宝 | 正常更新匠宝后检查插件是否已启用并复测 |
| 只更新业务插件 | 通常只发布那个业务插件 |
| 改了 DataHub 或 company.local.json | 检查配置，再做第四、五步 |
| DBA 换了密码 | 重做第三至五步，员工重新安装新包，旧包不会自动换密码 |
| 误发企业包 | 立即联系 DBA 和安全负责人撤销或轮换旧凭据 |

给 main-app 保存密码也可以用 `npm.cmd run db:password`。检查配置用 `npm.cmd run db:check`。得到授权后，可用 `npm.cmd run db:ping` 测试 company.local.json 里的 main。修改打包机上的密码不会修改服务器上的实际密码。

## 1. 员工怎么在匠宝中安装和升级

1. 把发布人提供的 **jiangbot-datahub-版本号-company.时间戳.tgz** 保存到本机固定目录，例如 `D:\JiangBotPlugins\DataHub\`。不要解压、改名或复制到匠宝程序目录。只用公司批准的来源。对照发布人通过可信渠道给出的 SHA256，摘要不同就停止。
2. 正常打开匠宝。在**侧栏 → 插件 → 添加插件**中选择**安装第三方插件**。有的版本直接打开添加对话框。设置中的“内置插件 → 插件列表”只供查看。不要进入工作台导入或市场搜索。
3. 如果界面有文件选择器，选择刚才的 TGZ。当前核对到的界面提供**包名或地址**输入框。在资源管理器中右键该文件，选择“复制文件地址”或“复制为路径”，粘贴到输入框，去掉首尾双引号。要包含盘符、文件夹和文件名。示例为 `D:\JiangBotPlugins\DataHub\jiangbot-datahub-0.3.1-company.20261219123000000.tgz`，请换成实际文件路径。不要粘贴 npm 命令、相对路径、源码 ZIP 或 .sha256 文件。
4. 点**安装**，核实来源并按提示确认。等安装任务结束，出现**立即启用**时点击它。也可进入**插件 → 已安装**，找到 `jiangbot-datahub` 或“匠宝数据服务”，确认已启用。如提示重启，完全退出匠宝（含托盘），再正常启动。以后直接打开匠宝。
5. 用已安装且依赖 DataHub 的业务插件查一条获准查看的测试记录。列表显示启用只说明插件已启用。能返回预期记录才说明账号、网络、证书和表权限符合这项业务需求。正式版没有专用设置页。未安装业务插件时请发布人安排联调。
6. **升级**时先拿到新版 TGZ 并核验，留好可回退的旧包，在维护窗口暂停依赖它的业务。进入“插件 → 已安装”，先卸载旧 DataHub，再按上面步骤安装、启用新版并复测。普通第三方插件不一定提供原地更新。卸载不删数据库。回退前确认旧凭据仍有效，已撤销的密码不能靠重装恢复。

**怎么核对文件？** 打开 PowerShell，执行下面两行。第二行会显示一长串字符，把 Hash 和发布人提供的 SHA256 比对，大小写可忽略。

```powershell
$file = Read-Host '粘贴插件 TGZ 的完整路径，不带引号'
Get-FileHash -Algorithm SHA256 -LiteralPath $file
```

**界面找不到浏览按钮？** 直接粘贴路径即可。若根本没有“添加插件”，联系维护人员核对版本或管理策略。如果显示“包不可用”，检查文件是否还在原位置，确认路径属于运行匠宝的电脑。失败时点“查看安装详情”，提供脱敏后的错误信息。不要自行修改 Profile 或关闭公司的安全策略。

正常情况下，打开匠宝，进入原来的业务功能，例如产品查询。正式版没有 DataHub 专用设置页，这很正常。DataHub 自己也不提供产品查询按钮。

如果同事能查而你查不了，记录出现问题的时间、功能、错误码和是否更换过电脑或 Windows 用户，交给维护人员。不要把数据库密码、完整配置、员工资料或密码文件发到群里。

本版只接受 **SQL Server 账号和密码**。只有本机模式才需要员工电脑上的密码文件。员工工号、数据库登录名、Windows 用户名是三件不同的事。

## 2. 不连接数据库，先跑通一次完整调用

### 2.1 找对文件

- **源码 ZIP** 给程序员用。里面有 src、test、examples、tools、package.json 和两份说明。
- **正式 TGZ** 交给匠宝的插件安装或企业分发流程。里面已经编译好，不含测试、凭据初始化脚本、示例业务插件或诊断页。
- **dev-package** 是在源码目录执行构建后生成的本地开发包。只用于调试。

Windows 安装 Node.js 22 或更高版本。打开 PowerShell。下面假定项目在 `F:\Code\JiangBot-data`。用了别的目录，只改第一行。看到命令里的 `npm.cmd` 就在 PowerShell 执行，不能粘贴到 SSMS 里。

```powershell
Set-Location 'F:\Code\JiangBot-data'
Get-Item .\package.json
node --version
npm.cmd --version
```

### 2.2 首次安装和测试

第一次拿到源码，或者 package-lock.json 更新后，先在这个独立目录安装依赖。安装需要可用的 npm 仓库或公司镜像。已有同版本依赖可以直接执行测试。

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run test:example
```

看到 `pass 1`、`fail 0` 就算这一步通过。命令会自动构建 DataHub。这个测试把产品查找插件真的挂到 Cordis，只在最底下用两条约定好的回答代替数据库。

| 查询内容 | 预期结果 |
|---|---|
| 输入 `P001`，前后就算有空格也会去掉 | 返回产品编码 P001、产品名称“示例铅笔” |
| 输入 `P002` | 返回 null，表示没有这条记录 |
| 输入一串空格 | 直接提示编码无效，不发 SQL |
| 停用 DataHub | 依赖它的服务也随之退出 |

完整演练在源码的 `test/example.test.mjs`。也可以运行：

```powershell
npm.cmd test
npm.cmd run test:credential
npm.cmd run tools -- check config.example.json
```

第一条执行项目回归测试。第二条在 Windows 临时目录里用虚构密码测试本机加解密，需要允许执行受信任的本地 PowerShell 脚本。第三条只检查示例配置的格式。**这三条都不会证明数据库能连通。** 如果机器不允许执行脚本，请交给运维确认公司策略，不要为跑测试关闭策略。

## 3. 准备一个真正能用的测试数据源（第 3～6 节供本机调试，企业发包走文首）

先问维护测试库的人拿以下信息。不要索要数据库管理员密码。

| 要问什么 | 示例 | 写在哪里 |
|---|---|---|
| 数据库服务器叫什么 | sql.example.internal | server |
| 端口是多少 | 1433 | port |
| 用哪个数据库 | DemoDB | database |
| 这个插件用哪个 SQL 登录名 | datahub_reader | user |
| 密码由谁安全地放到本机 | 运维人员 | 见第 4 节，密码绝不写 JSON |
| 表前面的名字是什么 | dbo | schema |
| 允许查询哪个表、哪些列 | 产品，产品编码、产品名称 | include 和业务查询里的 fields |

### 3.1 创建测试配置

用编辑器在项目根目录新建 `dev.local.json`。保存为 UTF-8。以下是**格式完整的示例**，服务器名、库名、账号和表名都要换成你自己的值。不要把注释写进 JSON。

```json
{
  "sources": {
    "main": {
      "server": "sql.example.internal",
      "port": 1433,
      "database": "DemoDB",
      "auth": "sql",
      "user": "datahub_reader",
      "credential": "main-app",
      "schema": "dbo",
      "include": [["dbo", "产品"]],
      "writable": false,
      "raw": false,
      "routines": false
    }
  }
}
```

可以先把它当作一张电话簿看。

- **main** 是这条连接的短名字。业务插件写 `source('main')` 就能找到它。改成别的名字时，调用方也要同步改。
- **auth** 固定填小写 `sql`。旧配置如果写了其他值，必须换成 SQL 登录方式并补齐账号、凭据编号。
- **user** 是 SQL Server 的登录名。**credential** 是电脑上那份密码文件的编号。写 `main-app` 即可，不填后缀，也不能把密码写到这里。
- **dbo** 是表所在的架构名。假设 SSMS 中显示 `dbo.产品`，就在代码里写 `['dbo', '产品']`。不要写成单个字符串 `'dbo.产品'`。
- **include** 是允许对象接口使用的名单。此例只允许访问 dbo 下的产品表。新表想被使用，还需要放进名单并取得 SQL 权限。**exclude** 排除项优先。
- **writable** 管对象写入，**raw** 管直接写 SQL，**routines** 管存储过程和函数。第一次全部关掉。SQL 账号也要尽量只给读权限。

### 3.2 告诉 DataHub 读哪个文件

```powershell
$env:JIANGBOT_DATAHUB_CONFIG = (Resolve-Path .\dev.local.json).Path
npm.cmd run tools -- check
```

看到“配置检查通过，数据源数量：1”即可。若使用完整的 config.example.json，里面是两个数据源。任意一个写错都会影响整个配置的加载。暂时用不到的请删掉该段配置。

这个环境变量只对当前终端和它之后启动的子进程有效。关了窗口就要在新窗口重设。若从桌面双击匠宝，它一般不会拿到这里临时设置的变量。正式环境默认读取 `%ProgramData%\JiangBot\DataHub\config.json`，通常是 `C:\ProgramData\JiangBot\DataHub\config.json`。运维应限制普通用户只能读该文件。

## 4. 本机调试时保存 SQL Server 密码

在**将来实际运行匠宝的那台机器、那个 Windows 用户**下，由授权人员使用源码里的工具。第一次输入密码，以及密码轮换时才需要这一步。若企业已经预置了对应凭据，可以跳过。

```powershell
.\tools\Save-Credential.ps1 -Id main-app
```

提示 `SQL Server password` 时输入 SQL Server 账号的密码并回车，输入不会以明文显示。编号要与 JSON 中的 credential 完全一致。再次运行会替换同编号凭据。

只检查文件是否存在就够了：

```powershell
Test-Path "$env:LOCALAPPDATA\JiangBot\DataHub\main-app.secret"
```

显示 True 代表文件存在。DPAPI 是 Windows 自带的本地加密功能，保护这份密码文件。不能把自己电脑上的文件复制给另外 300 个用户。不要把密码写进源码、压缩包、命令行参数或聊天记录。企业发包只在发布机完成这一步。

## 5. 第一次真的连库

**从这一步开始会访问数据库。** 核对目标是已获授权的测试库。先确认当前终端读的配置，再进行只读连接检查。

```powershell
$env:JIANGBOT_DATAHUB_CONFIG
npm.cmd run tools -- check
npm.cmd run tools -- ping main
```

- check 成功，代表配置格式能识别。
- ping 成功，代表能拿到密码、建立加密连接并执行 `SELECT 1`。
- 真正用产品插件查到允许访问的测试产品，才代表对应表名、字段和查询权限都对。

ping 不会生成任何产品数据，也不会建表。示例里的 P001 只在离线测试中保证存在。实际验收请使用测试库已有的产品编码。

## 6. 在匠宝中加载

**Profile** 可以理解为匠宝这次启动使用的插件清单和用户设置。开发测试与员工正式环境要分开。

### 程序员本机调试

1. 进入本项目目录，执行 `npm.cmd run build`。确认存在 `dev-package\package.json`。
2. 在同一个 PowerShell 终端设置下面两个变量。不要把开发标记写到所有员工的系统环境变量里。

```powershell
$env:DSH_DEV_PROFILE = 'datahub-dev'
$env:JIANGBOT_DATAHUB_CONFIG = (Resolve-Path .\dev.local.json).Path
```

3. 从这个终端按团队平时的方式启动未打包的匠宝开发版或 Preview。用该版本支持的本地包接入机制，在专用普通 Profile 加载 `dev-package`，启用并按提示重启。不要链接到源工程根目录。
4. 在设置里找到“匠宝数据服务”。点“测试连接”。“清除元数据缓存”只让下次查询重新读表结构，不会删表、删记录或清除密码。
5. 若没有入口，核对是否启动了旧实例、是否为 datahub-dev、是否装成正式包、变量是否传到 Harness。具体能否从界面导入本地包取决于匠宝版本，不能假定每个版本都有“导入 TGZ”按钮。

### 正式版

统一发放请按文首五步执行。普通包 `jiangbot-datahub-0.3.1.tgz` 仅适用于已完成本机配置的用户。两种正式包都不显示开发设置页。

## 7. 其他插件怎么接入

### 7.1 从示例开始

源码包里有 `examples/product-lookup/`，可以复制到自己的业务项目。它是独立后端插件，不会自动随 DataHub 正式包安装。

| 文件 | 作用 |
|---|---|
| package.json | 告诉匠宝包名、后端入口、Cordis 版本和补丁在哪 |
| cordis.patch.yml | 把业务插件加入 Profile |
| index.js | 通过 inject 拿到 DataHub，按产品编码查两列 |
| 项目根目录的 test/example.test.mjs | 演示如何用模拟数据库跑完整调用 |

三个常见名字很容易混淆：

- `jiangbot-datahub` 是安装包名。
- `jiangbotDataHub` 是后端代码向 Cordis 要的服务名。注意大写 D 和 H。
- `main` 是配置文件里某个数据库的短名字。换库时改这里，业务插件不需要知道服务器密码。

调用顺序是 **业务按钮或消息 → 业务插件后端 → DataHub → SQL Server → 业务插件返回必要字段**。网页拿不到数据库凭据，前端也不应传任意 SQL。

### 7.2 已有插件只需改哪里

假设你已经有一个后端插件。它有自己的 `apply(ctx)`，也许还依赖其他服务。把 `'jiangbotDataHub'` **追加到原来的 inject 列表**。保留原有依赖和入口。下面用一个完整的小插件演示核心写法。

```js
export const name = 'jiangbot-product-lookup'
export const inject = ['jiangbotDataHub']

export function apply(ctx) {
  const hub = ctx.jiangbotDataHub
  if (hub.version !== 1) throw new Error('需要 DataHub API v1')

  ctx.provide('productLookup', {
    async byCode(code) {
      if (typeof code !== 'string' || !code.trim() || code.length > 50) {
        throw new Error('请提供不超过 50 个字符的产品编码')
      }

      const db = hub.source('main')
      const rows = await db.find(['dbo', '产品'], {
        fields: ['产品编码', '产品名称'],
        where: { 产品编码: code.trim() },
        take: 1
      })
      return rows[0] ?? null
    }
  })
}
```

- `inject` 告诉宿主要等 DataHub 准备好再激活插件。依赖缺失时业务功能应该保持不可用。
- `ctx.provide('productLookup', ...)` 给其他后端模块提供查产品的能力。如果只是当前插件自己用，保留普通函数即可，把函数放在你原有的业务事件里。
- `fields` 决定拿哪几列。不要为了显示名称把采购价格和内部备注一起返回。
- `where` 只传条件值，DataHub 会绑定参数。不要把用户输入拼进 SQL。
- `take: 1` 表示最多一条，前提是编码在该业务中唯一。
- `await` 表示等查询结束。查不到返回 null。断网、权限错误会抛出异常，不能把故障当成“没有产品”。

### 7.3 其他代码如何使用这个示例

再有一个后端插件想查产品，就把 `'productLookup'` 加进自己的 inject。以下函数放在它已经能拿到 ctx 的地方，例如按钮对应的后端处理函数。

```js
async function showProduct(ctx, code) {
  try {
    const row = await ctx.productLookup.byCode(code)
    return row ? row.产品名称 : '没有找到该产品'
  } catch (error) {
    // 只交给界面简短提示。不要把驱动原始报错、SQL 或密码返回给用户。
    console.warn('产品查询失败', error?.code ?? 'INVALID')
    return '暂时无法查询，请检查编码或联系维护人员'
  }
}
```

业务插件自己校验用户有没有权看这条记录。不要让前端绕过自己的授权逻辑直接调用 DataHub。若需求仅是查一次产品，业务插件直接注入 DataHub 即可，不必专门再建一个插件。

### 7.4 从已有直连代码迁移

1. 先写下旧插件使用的库、表、字段、条件、返回格式及失败提示。拿一条测试记录做基准。
2. 将连接地址和账号移到 DataHub 的配置文件，用独立编号部署密码。业务项目里不要再保留连接串。
3. 从一条只读查询开始替换。原来自己开连接、执行查询、关连接的地方改用 `hub.source('main').find(...)`。
4. 比较查询结果，尤其注意字段名、空值、金额、日期和排序。查空与失败要有不同提示。
5. 写入操作单独改。用隔离测试库验证，不能为了对比让旧代码和新代码同时向生产库写两遍。
6. 所有调用切换完成后，移除旧业务插件里的连接池、数据库驱动依赖和不再使用的明文配置。历史凭据曾进过源码或发布包时，安排轮换。
7. 重新测试 DataHub 停用、恢复、重启及连接失败。不要从业务插件调用连接池关闭方法，也不要在停用后继续保存旧的服务引用。

新业务插件一般不需要安装 mssql、typeorm 或复制 DataHub 源码。TypeScript 项目需要类型提示时，在开发环境引入对应版本的公共类型，使用 `import type { DataHub } from 'jiangbot-datahub'`，运行时仍然通过 Cordis 注入。

## 8. 业务开发最常用的操作

本节片段假定你已经在后端插件里拿到 ctx，代码放在 async 函数中。**第 3 节的配置只能读产品表。** 下面的库存、日志等列是演示用的，先对照你自己的测试库修改。不存在的表和字段不会自动创建。

### 8.1 先看表和字段

```js
const db = ctx.jiangbotDataHub.source('main')
const tables = await db.objects()
const info = await db.describe(['dbo', '产品'])
const fields = info.columns.map(c => c.name)
```

tables 只列出当前可见且配置允许的对象。fields 是字段名数组。只在开发工具里查看必要信息，避免把整个库的结构暴露给普通员工。

### 8.2 查一页数据

```js
const rows = await db.find('产品', {
  fields: ['产品编码', '产品名称'],
  where: { 产品名称: { op: 'like', value: '铅笔%' } },
  order: [['产品编码', 'ASC']],
  skip: 0,
  take: 20
})
```

第一页跳过0条，第二页跳过20条，第三页跳过40条。计算方式为 `(页码 - 1) * 每页条数`。分页时让排序字段能唯一定位记录。默认每次最多取100条，可显式设置到5000条。

常用条件：

| 想查什么 | where 里怎么写 |
|---|---|
| 编码相等 | `{ 产品编码: 'P001' }` |
| 编码在一组值里面 | `{ 产品编码: { op: 'in', value: ['P001', 'P002'] } }` |
| 整数库存大于0 | `{ 库存: { op: 'gt', value: 0 } }` |
| 两个条件同时成立 | `{ 分类: '文具', 启用: true }` |
| 该字段为空值 | `{ 停用时间: null }` |

### 8.3 新增、修改、删除

**以下片段会写入数据库。只在有权限的隔离测试库使用。** 先确认账号有指定表权限、配置的 writable 为 true、表有主键、字段符合实际结构。主键如果是自动编号，不要自行传入。下例假设“产品编码”是可写的唯一业务字段。

```js
await db.insert('产品', { 产品编码: 'DEMO-001', 产品名称: '练习产品' })

// 动态更新先写“改成什么”，再写“改哪一行”。
const count = await db.update('产品', { 产品名称: '练习产品二' }, { 产品编码: 'DEMO-001' })

// 确定业务要求永久删除时才用 delete。这行只作说明，默认注释掉。
// await db.delete('产品', { 产品编码: 'DEMO-001' })
```

传数组给 insert 可一次插入多行。批量更新使用 `db.updateMany('产品', [{ values: { 产品名称: '新版' }, where: { 产品编码: 'DEMO-001' } }])`。空条件会被拒绝，但一个写错的非空条件仍可能改很多行。涉及重要记录，先查询核对范围，再通过事务检查数量。

### 8.4 两步必须同时成功时，用事务

例如改名后必须留下一条变更记录。下面假设两张表在同一个库，账号和 include 均允许访问，表也有主键。

```js
await db.transaction(async tx => {
  const n = await tx.update('产品', { 产品名称: '练习产品三' }, { 产品编码: 'DEMO-001' })
  if (n !== 1) throw new Error('没有准确修改一条记录')
  await tx.insert('变更记录', { 产品编码: 'DEMO-001', 操作: '改名' })
})
```

回调里面每条操作都写 `await tx.`，不要混入外面的 `db.`。第二步失败时整笔事务回滚。若提交时断线并返回 COMMIT_UNKNOWN，先查实际记录，不能马上再做一次。

### 8.5 什么时候用 SQL、过程或函数

简单查询先用 find。必须写复杂 SQL 时，审核后为那个数据源打开 raw。值按顺序用 @p0、@p1，不把输入拼到文本里。

```js
const result = await db.raw(
  'SELECT [产品名称] FROM [dbo].[产品] WHERE [产品编码] = @p0',
  ['P001']
)
const first = result.rows[0]
```

若已有存储过程或函数，先确认账号有权限，配置允许该对象并打开 routines。用 `await db.call(['dbo', '产品统计'], ['P001'])` 按声明顺序传参数。结果的 rows 是第一组数据，sets 是所有结果集。过程内部可能修改数据。**raw 和 routines 不受 writable 开关全面限制。** 真正的读写边界由数据库账户权限决定。

## 9. 多个数据库怎么用

复制 config.example.json 的 sources 结构，保留第一条 main，追加 logging。每一条分别填服务器、库名、SQL 用户名和凭据编号。用第 4 节的方法为每个编号保存对应密码。

```js
const hub = ctx.jiangbotDataHub
const products = hub.source('main')
const logs = hub.source('logging')
const rows = await products.find('产品', { fields: ['产品编码'], take: 10 })
// 如果部署了日志库，并获得日志表的写权限，才能执行下面这一行。
// await logs.insert('事件记录', { 说明: '本次查询到 ' + rows.length + ' 条' })
```

两个库各自提交，日志写入失败不会撤销另一个库的操作。需要跨库时，请在业务里设计唯一编号和失败补偿。DataHub 只缓存表结构，产品数据每次都从数据库读取。

## 10. 以后新增一张表，要重新打包吗

通常不用。DataHub 不保存公司每张表的实体文件，静态实体由使用它的业务插件维护。动态查询默认缓存表结构 5 分钟。刚增加一列时，动态查询和写入在发出前发现缺列会尝试刷新并重新检查一次。同一张表连续触发时有 3 秒间隔。只有事务外的动态只读查询遇到 SQL Server 207 或 208 才可能重新发送一次。已发出的写入不会自动重做。改名、删除、改变类型后仍需核对业务代码和数据。

举例：同事通过 SSMS 新建了 `dbo.仓库`。

1. 先让 DBA 给业务账号授权。如果 include 只列出“产品”，就要加上 `["dbo", "仓库"]`。确认 exclude 没有排除它。企业包配置变过要重新打包安装，本机模式可重启插件。
2. 在业务插件里调用 `await db.describe(['dbo', '仓库'])` 看字段。动态接口首次访问会读取结构。
3. 用 `await db.find('仓库', { fields: ['仓库名称'], take: 10 })` 读取。单纯为了让 DataHub 认识新表，通常无需改 DataHub 源码。
4. 已有表刚改过字段时，调用 `db.refresh('仓库')`，然后重新 describe。refresh 只让旧缓存失效。表改名、列改名或业务规则变了，仍要同步改业务插件。
5. 如果希望 VS Code 输入时能提示字段，可在已授权测试环境运行下面的开发命令。它读取元数据并在当前目录生成新文件，已有文件不会被覆盖。

```powershell
npm.cmd run tools -- generate main dbo 仓库 Warehouse Warehouse.ts
```

依次表示数据源、架构名、表名、英文实体名、输出文件名。检查生成文件再放到业务项目。普通有主键表通常会同时生成 Warehouse 类型和 WarehouseSchema。没有主键或特殊名称可能只生成类型。

使用静态实体时，在这个数据源**第一次连接之前**由一个插件登记 `db.register(WarehouseSchema)`，再调用 `db.orm('Warehouse')`。如果插件很多，无法保证谁先连接，优先使用动态 find。静态 ORM 和动态接口的 update 参数顺序不同，使用前请查主 README 第 7 节。

## 11. 以后每开发一个新插件，按这个顺序做

1. **定功能。** 写下谁可以查什么、输入是什么、最多返回多少条、失败显示什么。
2. **定表和账号。** 在测试库确认表的 schema、主键、字段类型和授权。按需调整数据源名单。不要为省事给共享账号管理员权限。
3. **复制样例。** 把 examples/product-lookup 复制到新的独立目录。修改 package.json 的 name、cordis.patch.yml 的 id 和 name、index.js 的 name，建议这三处保持一致。把 productLookup 改成你自己的服务名，保留依赖名 jiangbotDataHub。
4. **改业务代码。** 把 main、产品、产品编码、产品名称替换成实际名称。在后端实现输入检查和业务权限；前端只传业务参数。先做只读查询再加写入。
5. **写离线测试。** 参考 test/example.test.mjs，把测试数据、查询条件和期望结果换成自己的。至少覆盖正常结果、空结果、非法输入、数据库故障和停用。
6. **接入测试库。** 先 check，再 ping，再查一条已知记录。用隔离数据验证更新、重复提交、权限不足和事务失败。
7. **在匠宝试装。** 同一普通 Profile 要启用 DataHub 和你的插件。确认重启后能加载，停用 DataHub 时依赖功能不可用，其他无关功能继续工作。
8. **分别发版。** 只改业务插件就只发布业务插件。改了公共接口、数据库驱动或 DataHub 本身才要重新构建 DataHub。保留上一版包和匹配配置，先在一台干净机器试装。

## 12. 如果你就是 DataHub 维护者

| 想改什么 | 优先看哪个文件 |
|---|---|
| 配置规则、SQL 密码编号 | src/config.ts |
| 连接和证书、数据库事务底层适配 | src/driver.ts |
| 并发、限流、重试和关闭 | src/pool.ts |
| 表结构发现、字段变化 | src/catalog.ts |
| 参数绑定、过滤条件、分页和写入规则 | src/sql.ts |
| 对外的公共接口 | src/service.ts、src/index.ts |
| 开发设置页面 | dev/client.js、dev/index.js |
| 正式包允许出现的文件 | package.json、scripts/verify-pack.mjs |

改完从项目根目录按顺序执行。任何一步失败都先处理问题，不要继续向员工发布。

```powershell
npm.cmd test
npm.cmd run test:credential
npm.cmd run tools -- check config.example.json
npm.cmd run pack:prod
```

最后一条只用来验证普通包。企业发版必须执行文首第四、五步。它会检查真实压缩包并输出 SHA256。维护版本时同步更新 package.json、package-lock.json、README.md、README.ELI5.md 和相关测试。接口不兼容时同步调整服务版本和所有消费方。

数据库结构迁移是单独的运维工作。开发新插件或安装 DataHub 不需要执行 migrate。请先阅读主 README 第 8 节，明确审批、备份和恢复方案。

## 13. 卡住了怎么办

| 你看到的情况 | 最先做的事 |
|---|---|
| 找不到 package.json | 检查 PowerShell 是否在独立项目根目录 |
| 找不到 dist | 先运行 npm.cmd run build |
| CONFIG | 企业包请核对版本并重新安装完整 TGZ。本机模式请看后文。 执行 check，确认路径、JSON、auth、user 和 credential。其他不用的数据源也会参与校验 |
| SOURCE | source 的名字和 sources 下的键逐字比较 |
| CREDENTIAL | 企业打包时检查发布人、编号、密码文件和脚本权限。企业员工端无须预置 |
| LOGIN | 让 DBA 检查 SQL 登录是否启用、密码是否已轮换、账号能否进入目标库 |
| NETWORK 或 TIMEOUT | 核对内网、DNS、端口、服务器证书和数据库负载 |
| ping 成功但 NOT_FOUND | 检查数据库名、dbo 或其他架构、表名大小写、include 和 SQL 授权 |
| COLUMN | 核对字段名，清结构缓存后重查 |
| DENIED | 判断是数据源开关、名单限制还是账号权限。不要直接把开关全部打开 |
| MODEL_LATE | 静态注册晚于首次连接。调整加载顺序，或改用动态查询 |
| 查不到产品 | 确认有对应编码。P001 是模拟测试约定，实际库不一定有 |
| 正式版没有设置页 | 符合预期。用业务插件验证，或在受控的开发环境里检查 |
| 修改了配置却没变化 | 企业包必须重新打包安装。本机模式核对配置路径并重启 |

**记住三个检查结果。** check 说明配置能读，ping 说明账号能连，业务查询成功才说明目标表真的能用。上线前还要验证错误处理和回退。完整接口、数据类型、迁移和企业验收请查看 [技术 README](README.md)。

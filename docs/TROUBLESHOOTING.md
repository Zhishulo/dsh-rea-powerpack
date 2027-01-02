# 故障排查

卡片上的每一条错误都来自宿主返回的稳定错误码（见 ARCHITECTURE §4），
前端只做「码 → 人话」的翻译，不猜原因。下面按「症状 → 先查什么 → 怎么修」组织。

## 0. 升级 DSH 之后：`mcp__rea__*` 工具全部消失

**症状**：DSH 升级（例如 `0.3.0-rc.5` → `0.4.0-rc.2`）并重启后，模型侧 `mcp__rea__*`
工具全部消失；卡片本身还能打开，但「维护 → MCP 行」显示缺失或被禁用，
`GET /rea-powerpack/state` 里 `mcp.disabled` 为 `true`、`compat.ok` 为 `false`。
DSH 日志里通常没有任何报错——**这一行是被静默禁用的**。

**原因**：DSH 0.2.2-rc.1 起加了插件兼容性预检。profile 里每个 `@deepseek-ai/dsh-*`
插件都声明了它要求的 DSH 运行时版本；运行时版本对不上时，DSH 把这个插件（以及它挂的
MCP 行）禁用，而不是让它加载失败。典型情形：DSH 升了，但 profile 的 `node_modules` 里
`@deepseek-ai/dsh-mcp-client` 等依赖还停在旧版本。

**先定位（30 秒）**：

1. 卡片顶部的红色「DSH 插件兼容性检查」横幅列出实际不匹配的包、当前版本、
   需要的版本；仅对与宿主同版本的官方包提供**修复命令**。MCP 是否被禁用以其实际行状态为准；
2. 或者直接问宿主（端口换成你实际的 GUI 端口；PowerShell 里要用 `curl.exe`，
   `curl` 是 `Invoke-WebRequest` 的别名）：

   ```powershell
   curl.exe -s "http://127.0.0.1:54329/rea-powerpack/compat"
   ```

   看 `runtime`（当前 DSH 版本）、`issues[]`（不兼容的依赖）与 `rows[]`（被 Loader 禁用的行，
   `disabled: true` 且有对应 manifest 不兼容项）；`reason` 为
   `incompatible_requirements` 表示禁用且有对应不兼容项，`requirements_unmet` 表示启用但仍有不兼容项。
   预设、平台裁剪或手动禁用且没有对应 issue 的行不进入兼容诊断；
3. `GET /rea-powerpack/state` 的 `compat` 字段是同一份快照。旧宿主没有这个字段，卡片不会
   显示横幅，也不会因此报错。

**修复**：仅将诊断中需要对齐的官方 `@deepseek-ai/dsh-*` 依赖升到**与当前运行时完全相同**的版本。
在 profile 目录里执行（`%USERPROFILE%\.dsh\profiles\<profile>`）：

```powershell
cd "%USERPROFILE%\.dsh\profiles\<profile>"
pnpm add --save-exact --config.auto-install-peers=false --store-dir "%LOCALAPPDATA%\pnpm\store\v11" `
   @deepseek-ai/dsh-mcp-client@0.4.0-rc.2 `
   @deepseek-ai/dsh-computer-use@0.4.0-rc.2 `
   @deepseek-ai/dsh-experimental-computer-use-cua-driver-native@0.4.0-rc.2
```

要点：

- **`--store-dir` 必须带**，并且要与本机 pnpm 实际使用的 store 一致（本机是
  `%LOCALAPPDATA%\pnpm\store\v11`）。漏了会报 `ERR_PNPM_UNEXPECTED_STORE`——不是包坏了，
  是 pnpm 拒绝跨 store 安装。
- **`--config.auto-install-peers=false` 必须带**：DSH 宿主自己提供 `@deepseek-ai/dsh` 与
  `@deepseek-ai/dsh-*` peer；让 pnpm 自动安装 peer 会尝试解析宿主包并可能报
  `No matching version found`（例如 0.3 时期解析尚未发布的 `0.3.0` 稳定版）。`0.2.2` 起，卡片与 `/compat` 生成的
  `issues[].remedy` 已自带这个参数；旧版 remedy 若缺少它，请按上面的命令补上。
- 版本号写**精确版本**（`--save-exact`），不要 `^`、不要 `latest`：预检比的是精确版本。
  实际要升哪些官方包，以横幅或 `/compat` 中提供命令的 `issues[]` 为准；上例是三个常见依赖，
   官方包版本号取 `/compat` 里的 `runtime`（示例是 `0.4.0-rc.2`）。`0.4.0-rc.2` 在 npm 上位于
   `latest` / `next` tag；预览版 0.4.1-alpha.2 在 `alpha` tag，仍须按实际 runtime 写精确版本。
- **第三方 bundle 也要兼容 0.4**：dshmarket、dsh-chat-import 等带 DSH 兼容声明的 bundle 旧版会在
  预检阶段被整包跳过（例如 `dshmarket@1.88.1`、`dsh-chat-import@0.26.10`），请升到兼容版本
  （旧 DSH 0.4.0-rc.1 曾实测 `dshmarket@1.89.1`、`dsh-chat-import@0.27.0`，新版需另行核验）。第三方包的版本独立于 DSH；
  `issues[].remedy: null` 表示本次审计没有核实兼容版本，不代表上游一定没有发布。
  请查上游兼容声明；已豁免的包在接受风险的前提下可以暂时保留精确豁免，等待适配。
- 命令不硬编码 registry，pnpm 会沿用 profile 目录下 `.npmrc` 的配置（例如本机指向镜像）；
  若临时改用其它 registry，先确认该 prerelease 已同步，否则会得到 404。
- 不要只升 `dsh-mcp-client` 而留下同版本组的其它依赖：混版本同样会被预检拦下。
- profile 的 `package.json` 若直接固定了旧版 `@deepseek-ai/dsh-mcp-client`，它会遮蔽 DSH 安装目录
  自带的同包新版；必须显式升级这个直接依赖，不能只升级 Powerpack。

升级完成后**先试热恢复**，不用退出 DSH（实测 profile 依赖对齐后热重载即可恢复）：

```powershell
curl.exe -s -X POST "http://127.0.0.1:54329/rea-powerpack/reload"
```

返回 `ok: true` 时 MCP 行已重新挂载；`mode` 为 `hot` 是热重载成功，为 `restart-required`
则表示宿主拒绝热重载——这时才**重启 DSH**（预检在 boot 阶段运行）。reload 报错或模型侧
仍看不到工具时，同样重启后再试。

无论走哪条路，最后都确认一遍：

```powershell
curl.exe -s "http://127.0.0.1:54329/rea-powerpack/state"
```

`mcp.present` 为 `true`、`mcp.disabled` 为 `false`、`compat.ok` 为 `true`，
模型侧 `mcp__rea__*` 应该就回来了。

**「已豁免」与「被禁用」不是一回事（DSH 0.2.2-rc.5 起）**：新版宿主允许用户为某个精确
`package@version` 列出允许的精确运行时版本（写进 profile 的 `compatibility.json`，或由
`dsh plugin allow-version` 写入）。命中豁免时预检**不再禁用**这一行：包仍然是不匹配的（
`/compat` 里还有 issue），但工具照常可用。诊断上要分清两个新字段：

- `issues[]`：仍是不匹配的包；每条带 `exempted: true|false`；
- `exempted`：本次运行时下被豁免的条数；
- `blocking`（= `issues` − `exempted`）：**真正**会导致行被禁用/工具消失的条数。

所以判断标准不是「有没有 issue」而是 **`blocking` 是否为 0**（对应 `compat.ok`）：`ok: true`
且 `exempted > 0` 时卡片显示**琥珀色**提示「存在已豁免的版本不匹配」，
而不是红色故障横幅——此时工具是好的，只是还欠一次升级。`compatibility.json` 写法（键必须
是精确 `package@version`，值是精确运行时版本数组）：

```json
{
  "@deepseek-ai/dsh-mcp-client@0.2.1-rc.3": ["0.2.2-rc.5"]
}
```

注意：豁免是「精确 `package@version` + 精确运行时版本」的二元组，DSH 一升级运行时变了，
旧豁免**立即失效**，不要指望它跨版本兜底；它适合临时验证，不适合当长期修复。更推荐直接
在有兼容版本时按各包的兼容声明升级。需要放行时优先用 CLI 写入，格式由宿主校验：

```powershell
# 参数必须是精确的 包@版本 与 精确的 DSH 版本；--accept-risk 不能省
dsh plugin allow-version @deepseek-ai/dsh-mcp-client@0.2.1-rc.3 --dsh-version 0.2.2-rc.5 --accept-risk
dsh plugin version-exemptions      # 查看当前生效的授权
dsh plugin revoke-version <包@版本>
```

**豁免文件写得让自己无效**是最常见的坑：宿主只接受精确三段版本（`1.2.3`，可带 `-rc.1`、`+build`），
`1.2`、`v1.2.3`、`01.2.3`、range、以及**带 BOM 的 JSON** 都会被整份忽略。宿主的判定结果是
`rewritable`：为 `false` 时它已经拒绝了这个文件的一部分，并且不会再自动改写它——`/compat` 与
`/doctor` 会如实报 `compatRewritable: false`，卡片上也会提示「按提示手工修正该文件」，而不是
假装豁免成功。修正后 `POST /reload` 再复验即可。

**为什么插件不直接帮你改 profile**：改依赖属于宿主的领地。插件只读 profile 的 `package.json`
与已装包的 manifest，算出「哪个包、差哪个版本、该跑什么命令」，然后把命令交给你复制——
它不替代 pnpm、不写 `node_modules`、也不绕过预检。这样无论你用哪个 registry、哪个 pnpm store、
装在哪台机器上，命令都可以人工复核后再执行。

**如果 MCP 行被禁用，但没有列出不兼容项**：原因尚未确定。检查 Loader 配置、预设与宿主日志；
不要仅因 disabled 标记批量重装依赖。仍然不行就带上 `/compat` 输出与 `logs/powerpack.log` 开 issue。

## 1. 三个入口

| 你要什么 | 去哪 |
| --- | --- |
| 一眼看健康度 | 概览：REA 版本 / pin 状态 / 引擎就绪数 / 最近体检时间 / 更新策略 |
| 具体缺什么 | 能力体检：点「运行体检」→ 按 reason 分组 → 每组有修复建议与工具名 |
| 给维护者看 | 维护 → 「导出诊断报告」（Markdown，含状态快照、引擎矩阵、体检缺口、最近日志） |

日志文件：`%LOCALAPPDATA%\rea-powerpack\logs\powerpack.log`（JSONL，一行一个事件）。
状态文件同目录：`engines.json`、`settings.json`、`pin.json`、`state.json`。

## 2. 错误码对照表

| 错误码 | 含义 | 处理 |
| --- | --- | --- |
| `loopback_only` | 请求不是从本机 loopback 来的 | 只用 `http://127.0.0.1:...` 访问；不要把 DSH 反代到公网 |
| `not_found` | 路由或引擎 id 不存在 | 检查路径前缀是否 `/rea-powerpack/*`；升级插件到最新 |
| `bad_json` | 请求体不是合法 JSON | 手工调 API 时检查引号/逗号 |
| `bad_request` | 字段不合法（版本号格式、路径为空等） | 版本要 `x.y.z`（可带 `-rc.1`）；路径要绝对路径 |
| `profile_unwritable` | 配置档目录不可写 | 检查 ACL / 磁盘只读 / 杀软拦截；换一个有写权限的 profile |
| `no_engine` | 状态里没有这个引擎记录 | 先「校验全部」，再安装 |
| `unknown_engine` | catalog 里没有这个 id | 用了旧 id 或拼错；看引擎矩阵表 |
| `install_failed` | 下载/解压/安装失败 | 看错误详情里的命令与输出；常见是网络、代理、磁盘满 |
| `download_failed` | HTTP 下载失败 | 检查 `HTTPS_PROXY`；国内网络可先手动下载再「导入」 |
| `checksum_mismatch` | sha256 与 catalog 不符 | **不要继续用**：缓存损坏或被篡改；删掉该引擎目录重装 |
| `unsupported_host` | 该引擎在 Windows 上不被 REA 支持 | 正常现象（tshark/binwalk/sigrok 等），不用修 |
| `requires_dependency` | 本体在，但依赖缺失 | 典型：jadx 缺 Java、ilspy 缺 dotnet；先修依赖 |
| `registry_timeout` | 查新版超时 | 稍后重试；不影响已装的 REA |
| `registry_unreachable` | 连不上 registry | 检查网络/代理/npm registry 配置 |
| `no_such_version` | registry 里没有这个版本 | 核对版本号；prerelease 也要写在版本里 |
| `preflight_failed` | 影子体检没过（版本不符或工具数 < 200） | 该版本已被扣下；查看详情里的 serverVersion/toolCount |
| `rollback_failed` | 升级失败且回滚也失败 | 最严重：按详情手动 `pnpm add rea-agents@<旧版本> --save-exact` |
| `reload_failed` | MCP 行热重载失败 | 重启 DSH；卡片会提示 `restart-required` |
| `pin_conflict` | 已固定到别的版本 | 先解除固定，再指定新版本 |
| `rea_missing` | 配置档里没装 rea-agents | 点「安装」；或确认插件装在正在用的 profile 里 |

未知错误码不会显示成 `undefined`：会原样显示码本身 + 宿主给的 detail。

## 3. 卡片不出现 / tab 是空的

1. 确认插件装进了**正在使用**的 profile（`dsh plugin --profile web ls`）；
2. 重启一次 DSH —— 浏览器半边的模块表在启动时构建；
3. Desktop 版的 profile 由 Electron 独占管理，安装要走应用内「插件 → 添加」。

## 4. 概览显示「未安装」但 REA 明明装过

- 卡片读的是**当前 profile** 的 `node_modules/rea-agents`；多 profile 并存时会各看各的。
- 插件版本与 REA 版本是两个东西：卡片显示的是 REA 的版本。
- 迁移自 dsh-rea-agents 的旧 pin 可以在「维护 → 导入旧 pin」里接过来。

## 5. 引擎显示 `broken`

「文件在，但探测失败」。按序排查：

1. 展开该行「详情」看 `probeOutput`（探测命令的 stderr）；
2. 手动执行同一个命令（例如 `<引擎路径> --version`），确认是不是缺 DLL / 缺 VC 运行库；
3. 重新安装一次（会重下并校验）；
4. 杀软把可执行文件隔离了是最常见原因——加白名单后重装。

如果该行标着**「手动指定」**：先确认你填的路径仍然存在（手动路径失效时不会回退到别的
副本），点「指定路径」改正，或点「恢复自动」交回自动扫描。

## 5.5 引擎装在 D 盘 / 自动扫描找不到

不需要改系统环境变量，也不用把软件挪到 C 盘：

- **逐个指定**：在「引擎矩阵」对应行点「指定路径」，填可执行文件/JAR 或安装目录
  （JDK/Ghidra/WABT 填根目录即可，也接受根内文件；可执行文件/目录会规范化成落盘路径）。
  卡片会标「手动指定」，校验与体检都按这个路径走。
- **托管引擎换盘**：「维护」区把 `engineRoot` 改成别的绝对路径并保存；它只影响之后的
  托管安装，已装好的文件不会被搬迁（旧目录里的可继续用或改回原目录）。
- **交回自动**：点「恢复自动」清除手动记录，按 `JAVA_HOME` / `GHIDRA_INSTALL_DIR` / `PATH`
  与托管目录重新探测；旧版导入的记录同样视为手动记录。
- 若仍显示 `external_missing` / `broken`：展开「详情」看路径与探测输出，或看 §5。
  手动路径优先且唯一（高于同名环境变量，包括 `REA_*`）——路径失效时不会悄悄换成另一个副本。

完整规则与例子见 [ENGINES.md §5](ENGINES.md#5-手动指定引擎路径与引擎目录)。

## 6. 体检里缺口很多，但卡片说引擎 ok

体检（`GET /doctor`）是**REA 自己的视角**：它按注册的工具反推「需要哪些引擎」，
再报告缺口。两者不一致通常意味着：

- 引擎装好了，但 REA 启动时没拿到环境变量 → 点「热重载 MCP 行」，或重启 DSH；
- 用户自己设的 `REA_*` 环境变量覆盖了自动发现引擎的合成值 → 被保留的变量名会记进启动器
  环境的 `REA_POWERPACK_OVERRIDES`；给对应引擎点「指定路径」可让手动路径优先，或删掉自己的设置。

## 7. 体检结果一直是「旧」的

- `/doctor` 会真实拉起 REA 做一次能力盘点，首次可能要几十秒；
- 卡片上的「最近体检时间」来自 `state.json`，超过检查间隔会标记 stale；
- 点「运行体检」强制刷新，结果同时写回 `state.json`。

## 7.5 doctor 报 `node missing_dependency`（REA 要求 Node 22.23.4+ / 24.22.1+ / 26.12.1+）

**症状**：能力体检里出现 `node` 缺失、reason `missing_dependency`；但 REA 本身工作正常，
263 个工具都在。

**原因**：REA 的 `rea doctor` 自带一条 Node 版本检查（6.10.1 的 `engines.node` 是
`^22.23.4 || ^24.22.1 || >=26.12.1`）。而 Harness 桌面版内嵌的是 Electron 44.7.0 的
Node **24.21.0**，系统 Node 常见为 24.19.0，两者都低于 24.22.1 这条线（22.x 用户则要 ≥ 22.23.4）。
这是 doctor 的**自检项**，不是 REA 不能用——启动器 `lib/rea-mcp.mjs` 会在检测到版本不足时
自动改用系统 Node 重新执行自己（stderr 会打印 `re-executing with …`）。

**处理**：

1. 把系统 Node 升到 **24.22.1 或更高**（或 22.23.4 / 26.12.1 以上的对应分支；`node -v` 确认）；
2. 重启 DSH，让 `rea-mcp` 启动器用系统 Node 重新执行自己（启动器会在需要时做这一步）；
3. 再跑一次体检，`node` 这条应从缺口里消失。

只想确认功能是否受影响：随便调一个 REA 工具（如 `binary_session`），能返回工具清单就说明
REA 本身没问题，只是 doctor 的版本自检没过。

## 8. 热重载后工具还是旧的

看返回值里的 `mode`：

- `hot`：已就位；
- `restart-required`：宿主没提供重载钩子（或 `ctx.loader` 不可用），重启 DSH。

另：`cordis.patch.yml` 决定 MCP 行定义。如果你手改过它，热重载会尽量恢复原文件，
失败时以宿主日志里的 `reload_failed` 为准。

## 9. 端口/前缀相关

- 宿主路由只挂在 loopback，前缀固定 `/rea-powerpack`；
- 用绝对路径调用（`fetch('/rea-powerpack/state')`），不要用相对路径；
- 403 + `loopback_only`：你从非本机地址访问了，或被反代到了公网。

## 10. 需要更多线索时

1. 「维护 → 导出诊断报告」，得到一份含状态的 Markdown；
2. 附上 `logs/powerpack.log` 最后 200 行；
3. 附上「能力体检 → 复制报告」的原文；
4. 说明：Windows 版本、Node 版本、DSH 版本、是否用代理、哪些引擎是自己装的。

导出报告与复制报告都只包含路径与版本，不包含被分析文件的内容。

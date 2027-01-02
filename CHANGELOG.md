# Changelog

## 0.4.3 — 适配 DSH 0.4.0-rc.2 / 0.4.1-alpha.2

- npm latest/next 对应 DSH 0.4.0-rc.2，alpha 对应 0.4.1-alpha.2；peer 显式接受后者在普通 npm SemVer 下的精确预览版，并保留既有 0.3/0.4 兼容范围。
- 避免已弃用的 Cordis fiber.uid 与生命周期事件误判。热重载必须等新的 fiber 实际就绪（新 API isReady；旧 Cordis ACTIVE 状态兼容），未替换、pending、failed、disposed 都不会虚报成功；保留 patch 恢复行为。
- 上游 settings.section、webServer 注册、MCP stdio 配置/超时及版本预检契约仍适用。更新示例为 RC2，alpha 用户按实际 runtime 精确对齐已安装的官方依赖；不盲目升级第三方 bundle。
- 真实发布包集成验收（Node 24.24.0）：DSH app-boot 0.4.0-rc.2 / 0.4.1-alpha.2，Cordis 与 Loader 各自实际版本，验证预检、npm peer、宿主管理路由注册、就绪与 pending 重载及 patch 保存；使用隔离夹具，不代表完整桌面交互或 REA 外部分析引擎实机验收。
- Windows 隔离 DSH alpha.2 完整 CLI/Web 宿主：候选包安装成功，两条 Loader 行出现在 dump-config；登录临时本地 Web 后 GET /rea-powerpack/compat 与 /state 均 HTTP 200，runtime 0.4.1-alpha.2，compat.ok=true、blocking=0、exempted=0，MCP 行存在且未禁用。未为测试安装 REA 或其他外部分析引擎，不宣称实际工具连接/桌面 UI 已通过。
- 新增五项回归，保留现有引擎与兼容诊断规则。

## 0.4.2 — 修复托管安装与手动导入（PR #3）

- 无探针的引擎（如 JADX JAR）安装后按文件存在性验证，保留下载摘要与原有 SHA-256 校验。
- ZIP 安装记录使用 `install.binary || spec.binary`，与托管路径解析一致，修复 adb、WABT 等二进制路径。
- 安装探针使用合成后的引擎环境，使已登记的 Java 等依赖变量可传入探针。
- POSIX 手动导入允许具有执行权限的无后缀文件；保留 Windows 宿主限制，不代表完整 Linux/macOS 宿主支持。
- 回归：Windows / Ubuntu × Node 22 / 24 四项 CI 全绿；每组 154 项主测试（Windows 151 通过、3 平台专用跳过；Ubuntu 153 通过、1 平台专用跳过）、17 项客户端检查、lint 通过。安装回归使用模拟下载和执行，不代表真实外部工具安装验收。
- 感谢 [@thucnobita97](https://github.com/thucnobita97) 的 [PR #3](https://github.com/Zhishulo/dsh-rea-powerpack/pull/3)；平台测试修正保留了原贡献提交。DSH peer 范围不变。

## 0.4.1 — 修复兼容性诊断（#2）

- 预设、平台或手动禁用且无对应 manifest issue 的 Loader 行不再误报为预检失败；真实的不匹配和精确豁免保持原判定。
- 第三方包不再拼接 DSH 运行时版本生成安装命令；未核实的兼容版本返回 `remedy: null`。卡片、接口建议与诊断报告同步。
- 新增报告场景、混合阻断/豁免、客户端和 HTTP 回归，保留官方同版本包的原有修复命令。
- CI：测试夹具显式模拟 Windows 引擎目录与宿主界面语言，新增英语回归。Windows / Ubuntu × Node 22 / 24 四项均为 147/147 主测试、17/17 客户端检查、lint 通过，0 失败、0 跳过。
- DSH 兼容范围保持 0.3.0-rc.2 至 0.4.x（最低 0.4.0-rc.1）；升级插件后重新加载，必要时重启 DSH。

## 0.4.0 — 适配 DSH 0.4.0-rc.1

这一版在 DSH `0.4.0-rc.1` 上验证通过。DSH 0.4 的升级指南（alpha.1–alpha.3 共 28 条）经逐条审计均不涉及
本插件的运行时代码；唯一阻断是 `package.json` 的 peer 范围只覆盖 DSH 0.3。本版扩展 peer 范围，并同步测试、
文档与升级示例。

### 变更

- `package.json`：版本 `0.4.0`；`@deepseek-ai/dsh` peer 范围由 `>=0.3.0-rc.2 <0.4.0-0` 改为
  `>=0.3.0-rc.2 <0.4.0-0 || >=0.4.0-rc.1 <0.5.0-0`，保留 DSH 0.3 支持并覆盖 `0.4.0-rc.1` 与
  `0.4.0` 稳定版，排除 0.4.0-alpha/beta 与 0.5。
- 无运行时代码变化：`settings.section` 设置分区、`dsh.client.inject`、MCP 行配置
  （`rea-powerpack-mcp`、`serverName: rea`、15 分钟启动/调用超时、`failOnStartupError: false`）、
  Cordis 4.3 下的 `readService`/Loader 读取路径与 `/rea-powerpack/reload` 热重载均保持可用。
- 测试：`test/dsh-host-contract.test.mjs` 的 host contract 断言更新为 DSH 0.3.0-rc.2–0.4.0 兼容，
  0.4.0-alpha.1 与 0.5.x 仍被拒绝；设置分区断言标签更新为 0.3+。
- 文档：README 兼容性与发布状态、ARCHITECTURE 版本历史、`docs/TROUBLESHOOTING.md` 与
  `docs/UPDATES.md` 的升级示例同步到 `0.4.0-rc.1`。

### 升级提示

- DSH 0.4.0-rc.1 用户请升级到 `0.4.0` 或更高版本；DSH 0.3.x 用户可继续使用本版（peer 仍覆盖 0.3.0-rc.2+）。
- 升级 DSH 到 0.4.0-rc.1 时，profile 里钉在 `0.3.0-rc.5` 的 `@deepseek-ai/dsh-mcp-client`、
  `@deepseek-ai/dsh-computer-use`、`@deepseek-ai/dsh-experimental-computer-use-cua-driver-native` 必须一起升到
  `0.4.0-rc.1`（npm 上在 `next` tag，不是 `latest`），否则官方包 peer 精确匹配失败，MCP 行会被预检禁用；
  同时把 `dshmarket` 升到 `1.89.1`、`dsh-chat-import` 升到 `0.27.0`（二者旧版 bundle 不兼容 DSH 0.4）。
  升级插件与依赖后重启 DSH。

## 0.3.1 — 同步 MITNC-1.0 许可

上游已在 `0.3.0` 发布后把仓库许可改为 MIT + NO CLAUDE License（MITNC-1.0）。`0.3.0` 的 npm 包在合入该
提交前打包，仍携带旧 MIT 文本；`0.3.1` 同步 `LICENSE`、README 许可徽章与说明，确保 npm 包与仓库一致。

### 变更

- `LICENSE` 改为 MITNC-1.0（版权人 dsh-rea-powerpack contributors），README 许可徽章与「许可」段同步。
- 无运行时代码变化，功能与 `0.3.0` 相同。

### 升级提示

- 请安装 `0.3.1` 或更高版本；`0.3.0` 仍在 npm 上但已弃用（deprecated），其许可元数据不正确。
- 兼容 DSH `0.3.0-rc.5`，peer 范围保持 `>=0.3.0-rc.2 <0.4.0-0`；升级插件后重启 DSH。

## 0.3.0 — 手动指定引擎路径（issue #1）

支持把不在 C 盘的引擎手动指给插件，并允许修改托管安装目录。解决
[issue #1](https://github.com/Zhishulo/dsh-rea-powerpack/issues/1)：此前外部引擎只能靠环境变量与 PATH 自动扫描，
不装在 C 盘或装在非标准目录时无法告诉插件去哪里找；`engineRoot` 也只能改状态文件，没有界面入口。

### 新增

- 逐引擎手动指定路径：引擎行新增「指定路径」，可填目录或引擎文件（支持绝对路径以及 `~`、`%VAR%`、
  `${VAR}` 写法），插件会解析到规范位置（如 JDK 根目录、`wabt/bin`、`adb.exe`、jadx jar）。手动记录
  以 `source: "manual"` 保存，在检测、校验与启动 MCP 时都严格使用指定路径，优先于自动扫描和
  同名环境变量（含 `REA_*`、`JAVA_HOME`、`GHIDRA_INSTALL_DIR`）；
  路径失效时状态变为 `broken`/`external_missing` 并保留记录，不会悄悄回退到自动发现。旧版本通过
  `/engines/import` 写入的 `source: "import"` 记录按手动记录处理。
- 「恢复自动」：删除手动记录并立即重新探测，恢复环境变量 / PATH / `engineRoot` 的自动发现；不移动、
  不删除磁盘上的任何文件。
- 维护区新增托管安装目录（`engineRoot`）编辑与「恢复默认」；只影响之后通过插件安装的引擎，不搬迁已有
  引擎，也不会删除引擎文件。状态里新增 `engineRootConfigured`，UI 可区分默认目录与自定义目录。
- 新接口 `POST /rea-powerpack/engines/import/clear`（请求体 `{id}`，响应 `{ok, engine, cleared}`）；
  `POST /rea-powerpack/engines/import` 仍返回 `{ok, engine}`，现在可选择目录或文件并自动解析到引擎路径
  （可传 `id` 指定引擎）。
- 手动指定与 `engineRoot` 的中英文界面文案、`docs/ENGINES.md` 第 5 节、`docs/TROUBLESHOOTING.md` 第 5.5 节，
  以及对应的 HTTP 与客户端回归测试。

### 修复

- 手动指定的路径即使落在 `engineRoot` 目录内也不再被视为「托管安装」：不会出现卸载按钮，卸载逻辑也
  不会删除它。
- `verifyAll` 在没有探针的引擎（如 Ghidra、jadx）上探测成功后会写回 `verified: true`，恢复自动后启动器
  能正确注入环境变量；已失效的手动记录不再被误标为可用。
- 文件型环境变量只接受文件，不再把同名目录当作可用引擎；保存 `engineRoot` 时非绝对路径会被拒绝
  并保留原值。

### 升级提示

- 本版兼容 DSH `0.3.0-rc.5`，peer 范围保持 `>=0.3.0-rc.2 <0.4.0-0`，无需升级 DSH；升级插件后重启 DSH
  让新的客户端与宿主代码生效。
- 之前通过 `/engines/import` 配好的引擎会继续生效，并按手动指定展示，可在引擎行点「恢复自动」回到自动发现。

## 0.2.2 — 适配 DSH 0.3.0-rc.5

这一版在 DSH `0.3.0-rc.5` 上验证通过：宿主、Web 服务、设置插槽与 MCP 客户端相关包的代码契约
与 `0.3.0-rc.2` 一致，peer 范围保持 `>=0.3.0-rc.2 <0.4.0-0`；设置分区、MCP 行 id、
`serverName: rea`、15 分钟启动/调用超时与 `mcp__rea__*` 前缀均不变，不需要 `allow-version` 豁免。

### 修复

- `lib/compat.js`：`issues[].remedy` 现在自带 `--config.auto-install-peers=false`。此前生成的命令
  只有 `--store-dir`，直接复制执行时 pnpm 会尝试自动安装宿主提供的 DSH peer，解析尚未发布的
  `@deepseek-ai/dsh@0.3.0` 稳定版并报
  `No matching version found for @deepseek-ai/dsh@>=0.3.0 <0.4.0`。
- 升级文档：示例改为当前运行时 `0.3.0-rc.5`；命令默认沿用 profile 的 `.npmrc` registry，不再硬编码
  镜像；`--config.auto-install-peers=false`、`--store-dir` 与精确版本要求保持不变。

### 新增

- `test/dsh-host-contract.test.mjs`：锁定 `0.3.0-rc.5` 无豁免通过，并继续排除 `0.3.0-rc.1` 与 0.4.x。
- `test/compat.test.mjs`：锁定 remedy 带有 `--config.auto-install-peers=false`。

### 升级提示

- DSH 0.3.0-rc.5 用户升级到 `0.2.2` 或更高版本；仍在 rc.2–rc.4 的用户也可继续使用 `0.2.2`。
- 若升级后 MCP 行被禁用，先看 `/rea-powerpack/compat`，把 profile 里所有 `@deepseek-ai/dsh-*`
  依赖对齐到 `runtime` 后再热重载。`0.2.2` 之前由插件生成的 remedy 缺少上述 flag，请以 `0.2.2` 输出
  或本文档命令为准。

## 0.2.1 — 适配 DSH 0.3.0-rc.2

这一版把最低运行时从 `0.3.0-rc.1` 对齐到当前安装的 `0.3.0-rc.2`，并补充对应的宿主契约
回归测试。设置分区、MCP 行 id、`serverName: rea`、15 分钟启动/调用超时与工具前缀
`mcp__rea__*` 均保持不变；不需要 `allow-version` 豁免。

### 修复

- `package.json`：peer 范围收敛为 `>=0.3.0-rc.2 <0.4.0-0`，明确 `0.3.0-rc.1` 不再由新版本声明支持。
- 升级文档：补充 profile 直接固定旧版 `@deepseek-ai/dsh-mcp-client` 时会遮蔽安装目录自带新版
  客户端的说明，并把示例命令修正为当前三个官方包名（含
  `@deepseek-ai/dsh-experimental-computer-use-cua-driver-native`）；示例同时关闭 pnpm 的
  peer 自动安装，避免解析尚未发布的 `@deepseek-ai/dsh@0.3.0` 稳定版。
- 宿主服务改为通过 Cordis 的安全可选读取接口访问，避免真实宿主因缺少 `inject` 声明而在兼容性检查或
  MCP 热重载时抛出 `cannot get property "loader"/"profileContext" without inject`。

### 新增

- `test/dsh-host-contract.test.mjs`：锁定 `0.3.0-rc.2` 无豁免通过、`0.3.0-rc.1` 不被新版本误放行、
  `0.3.0` 稳定版仍受支持，以及 MCP 超时和 `settings.section` 契约不回归。

### 升级提示

- DSH 0.3.0-rc.2 用户升级到 `0.2.1` 或更高版本；仍在使用 rc.1 的用户继续使用 `0.2.0`。
- 若升级后 MCP 行被禁用，先在卡片或 `/rea-powerpack/compat` 查看 `issues[]`，把 profile 中
  旧版官方依赖对齐到 `runtime` 后再热重载；无需版本豁免。

## 0.2.0 — 适配 DSH 0.3.0-rc.1

这一版对齐 DSH 0.3 的两处宿主契约变化，并把 `@deepseek-ai/dsh` peer 范围收敛到
`>=0.3.0-rc.1 <0.4.0-0`；设置页已改用新版插槽，旧版 DSH 请继续使用 `0.1.9`。兼容性预检算法未改：仍由 `engines.dsh` 优先决定，否则检查 DSH peer；
`workspace:` peer 范围、精确版本豁免与预发布版本语义也与宿主一致。

### 修复

- `cordis.patch.yml`：为 REA stdio MCP 行显式增加 `startupTimeoutMs: 900000`，
  与现有的 15 分钟 `toolCallTimeoutMs` 对齐，给 Ghidra 等引擎留足冷启动预算。
  该字段在新版 MCP schema 中仍是可选；`serverName: rea` 不变，工具仍以 `mcp__rea__*` 暴露。
- `lib/client.js`：设置页注册从已移除的 `settings.plugins.tab` 迁移到 `settings.section`，
  继续以 `dsh-rea-powerpack` / order 20 注册同一张卡片。DSH 0.3 通过
  `settings.section.view` 渲染所有分区；旧的插件页插槽不再显示该卡片。

### 新增

- `test/dsh-host-contract.test.mjs`：锁定 DSH 0.3.0-rc.1 无豁免通过、旧版宿主不被错误放行、0.4
  不误放行、MCP 启动/调用超时显式存在，以及客户端不再引用旧插槽。
- `test/client-bundle.mjs`：客户端注册断言更新为新设置分区，并验证注入的翻译器与 locale
  字典保持不变。

### 升级提示

- 建议 DSH 0.3 用户升级到 `0.2.0` 或更高版本，无需 `allow-version` 豁免。
- 更新后重启 DSH，使设置分区与 MCP 启动超时同时生效。

## 0.1.9 — CI 门禁加固（`lib/` 无语义变更）

0.1.8 的发布提交在 GitHub Actions 上四个平台全红，但插件本身是好的：新增的 `/doctor` 豁免拆分测试断言
必须 `200`，而 `/doctor` 会 spawn profile 里 pin 的 REA MCP；`profileDir(ctx)` 在没有 `profileContext` 时
回退到真实的 `~/.dsh`，于是**装了 REA 的开发机过、干净 runner 拿到 502**。这一版只动测试与 CI。

### 修复

- `test/http.test.mjs`：`boot()` 把 `DSH_HOME` / `DSH_PROFILE` 一并指向临时目录并在收尾恢复，测试不再读开发者
  真实 profile（注释写明了原委）；`/doctor` 断言改为「`200` 则校验 `compatExempted` / `compatBlocking` 是数字，
  否则必须 `502` 且 `error.code` ∈ `rea_missing|verify_failed|profile_unwritable`」。本机现在也走 502 分支，
  与干净 CI runner 等价。

### 新增

- `.github/workflows/ci.yml`：`Run tests` 改 `bash` + `pipefail` + `tee`，并在 `if: failure()` 时用 `::error::`
  注解 `not ok` / `ERR_*` / `expected…actual` 行——上游 job 日志下载要 admin 权限（`403 Must have admin rights`），
  有了注解，工作流失败不用下载日志就能看到失败断言。

### 已知限制

- 本版对 `lib/` 与 0.1.8 完全一致（只改测试与 CI）；之所以照常发版，是为了让 tag / GitHub Release 指向绿提交、
  且 `npm view` 与仓库 HEAD 语义对齐。
- 0.1.8 段落里的「全套 132 个测试」是笔误，实际为 126，已在本版更正。
## 0.1.8 — 对齐 DSH 0.2.2-rc.5 的严格豁免校验，并适配 REA 6.10 的能力分组

这一版对齐两处上游变化：宿主把 `compatibility.json` 的解析收紧成**精确 semver**（`v` 前缀、两段版本、
前导零、range、BOM 一律拒绝，并且会告诉调用方文件是否还能被自动改写），而 REA 6.10 把
`binary_session` 的默认能力报告换成了 17 个大组的摘要——同一台机器上摘要说 2/17 可用，
展开后其实是 60/90，旧插件照摘要统计会把体检结果报得比现实悲观得多。

### 修复

- `lib/compat.js`：删除宽松的 `EXACT_PACKAGE_VERSION_RE`，改为与宿主等价的 `PACKAGE_NAME_RE` +
  `EXACT_VERSION_RE` + `isExactVersion()`（拒绝非规范三段版本、拒绝超出 IEEE-754 精确整数的段、允许 build
  metadata）；`readVersionExemptions()` 不再剥 BOM（宿主 `JSON.parse` 带 BOM 必失败），键按 `lastIndexOf('@')`
  拆分并要求 `scope/name@x.y.z`，值必须全为精确版本，否则只记 warning。
- `readVersionExemptions()` 返回值新增 `rewritable`：缺文件为 `true`；读不出、坏 JSON、非对象为 `false`（宿主只
  警告并整份忽略）；其余情况等于「没有 warning」。`auditProfile().exemptions` 透传该字段，`/doctor` 新增
  `compatExemptions` 与 `compatRewritable`，`/report` 在不可改写时明说「动手修，别让工具去改」。
- `compatSnapshot()` 的 advice 现在给出可直接复制的放行命令：
  `dsh plugin allow-version <pkg>@<ver> --dsh-version <runtime> --accept-risk`，并提示豁免是精确二元组、
  换运行时即失效；已豁免时提示用 `dsh plugin version-exemptions` 查看生效的授权。
- `lib/pin.js`：安装参数统一为 `add --save-exact --config.strictDepBuilds=false <pkg>@<ver>`——pnpm 11 默认
  把未审批的依赖构建脚本当错误（`ERR_PNPM_IGNORED_BUILDS`），而 REA 的可选依赖 `frida` 构建脚本可以安全跳过；
  若错误是「已装成但构建脚本被忽略」则记 warning 继续，其它失败抛出 `install_failed` 并带上 pnpm 退出码与
  stderr 末尾 1200 字符（此前被压成空消息，无法定位）。
- 客户端横幅：宿主拒绝改写 `compatibility.json`（`rewritable === false`）时多一行处理建议；旧宿主无该字段时
  完全静默。

### 新增

- `lib/index.js`：导出纯函数 `summarizeAvailability(payload)`，体检改用 `binary_session {detail:'complete'}`，
  解析失败才回退默认摘要；报告里记录 `binarySessionDetail`。旧逻辑读默认摘要，把 REA 6.10 的 17 个大组当成
  全部能力（2 可用），新逻辑按细组统计（90 组 / 60 可用），并继续排除 `jeb-provider` 的 `provider_missing`。
- `test/compat.test.mjs` 新增 5 组用例（严格版本语料、BOM、缩写键/非法值、`rewritable` 四分支、advice 命令），
  `test/pin.test.mjs` 新增 4 组（安装参数、忽略构建脚本的容忍、失败详情透传），`test/http.test.mjs` 新增
  `summarizeAvailability` 两条（含 `jeb-provider` 排除）。全套 126 个测试（发布时误写为 132，0.1.9 更正）。

### 已知限制

- 跳过 `frida` 的构建脚本不会影响已发布的预编译绑定，但如果你要自己从源码重建 frida，请单独 `pnpm approve-builds`。
- `detail:'complete'` 的载荷比摘要大一个量级（本机约 110 KB），体检因此稍慢；这是拿到真实分组的代价。

### 实测数字（REA 6.10.1 / DSH 0.2.2-rc.5）

- MCP 工具 **229 → 263**；能力组 **50/76 → 60/90**；可用组内工具 **142 → 174**。
- `binary_session` 默认摘要：17 组 / 2 可用；`detail:'complete'`：90 组 / 60 可用（`target_required` 13、
  `unsupported_host` 15、`provider_missing` 2）。
## 0.1.7 — 适配 DSH 0.2.2-rc.5 的兼容性豁免（compatibility.json）

DSH `0.2.2-rc.5` 在 0.2.2 的插件兼容性预检之上加了一层**豁免**：用户在 profile 的
`compatibility.json` 里为某个精确 `package@version` 列出允许的精确运行时版本（也可以由
`dsh plugin allow-version` 写入），预检就**不再禁用**这一行——但包本身仍旧是版本不匹配的。
于是「不兼容」（有 issue）和「阻断」（行被禁用）第一次可以不同：0.1.6 的审计把前者一律当成
后者，会把一个明明已经加载的行报告成故障。

### 新增

- `lib/compat.js`：新增导出 `readVersionExemptions(profileDir)` → `{ file, present, exemptions, warnings }`；
  键必须是精确 `package@version`，值必须是精确版本数组，缺文件视为无豁免，坏 JSON / 非法键 / 非法值
  只记 warning 不致命（与宿主 `readProfileCompatibility` 的宽容度一致）。
- `auditProfile` 结果新增 `exemptions{file,present,count,warnings}`、`exempted` 计数与每条 issue 的
  `exempted` 布尔；`ok` 的语义从「没有 issue」细化为「**没有未被豁免的 issue**」。
- `compatSnapshot` 新增 `exempted`、`blocking`（= issues − exempted）与 `exemptions`；
  `advice` 三分支：无问题 / 全部已豁免（明确写「宿主照常加载，但仍建议升级」）/ 仍有阻断
  （提示可直接用 `dsh plugin allow-version` 临时放行）。
- `GET /report` 的 `## DSH compatibility`：audit 行标注 `exempted (N issue(s) allowed by compatibility.json)`，
  逐条 issue 标 `[exempted for this runtime]`，并列出 `compatibility.json` 的记录数与 warning。
- `GET /doctor` 摘要新增 `compatExempted`、`compatBlocking`，把「不兼容但放行」和「真阻断」分开。
- 客户端：`normalizeCompat` 读取 `exempted`，横幅从红色故障样式改为**琥珀色提示**
  （「MCP 已挂载：存在已豁免的版本不匹配」），issue 徽章显示「已豁免」而非「已被预检禁用」，
  修复命令依旧可复制；旧宿主没有该字段时完全静默。

### 已知限制

- 豁免是宿主的放行机制，不是修复：运行时一升级，旧豁免立刻失效（精确版本二元组），插件只做如实展示。

## 0.1.6 — 修复真宿主上的兼容性审计（Cordis 上下文取值）

0.1.5 的审计在测试和纯 Node 下通过，但在真实 Cordis 宿主里 `runtimeCandidates()` 直接读取
`ctx.profileDir` / `ctx.profileContext`。Cordis 上下文对**未声明 inject 的服务**是抛错的
（`cannot get property "profileDir" without inject`），于是：`/state.compat` 恒为 `null`
（异常被 `describeState` 的 try/catch 吞掉），`GET /compat` 直接返回内部错误对象——
诊断能力在真机上等于失效。

### 修复

- `lib/compat.js`：新增 `readContext(ctx, key)`，所有宿主上下文取值走 try/catch；
  `runtimeCandidates(ctx, profileDir)` 优先使用调用方已解析好的 profile 目录，再回退上下文；
  `detectRuntimeInfo(ctx, explicit, profileDir)` 透传该目录。
- `lib/index.js`：`GET /compat` 增加兜底——审计失败时返回 `ok: null` 的降级快照（附 `error.code/message`），
  不再让诊断接口自身 500。
- 回归测试：用「读取未声明属性即抛错」的 Proxy 模拟 Cordis 上下文，覆盖有/无 issue 两条路径
  （`test/compat.test.mjs`，26 个测试）。

### 已知限制

- 运行时版本靠 `process.resourcesPath`（Electron 进程）或可解析的 `@deepseek-ai/dsh-app-boot` 探测；
  两者都不可得时如实报 `runtime: null`、`ok: null`，不猜测。

## 0.1.5 — 适配 DSH 0.2.2 的插件兼容性预检（含诊断横幅）

DSH `0.2.2-rc.1` 起，`@deepseek-ai/dsh-app-boot` 在组合 loader 之前新增「插件兼容性预检」：某一行解析到的
包 manifest 里若 `engines.dsh` 或 `@deepseek-ai/dsh*` 的 peerDependencies 与运行中的运行时版本不匹配，
该行被**静默** `disabled: true`（原因只写进 stderr：`disabling profile plugin row ...`）。插件本身照常加载，
所以症状是升级 DSH 之后 `mcp__rea__*` 工具全部消失、`/state` 里 `mcp.present: true` 但 `mcp.disabled: true`。

本机实测的根因：profile 里残留 `@deepseek-ai/dsh-mcp-client@0.2.1-rc.3`，它的 peerDependencies 全部钉死
`0.2.1-rc.3`，与运行时 `0.2.2-rc.1` 不匹配，于是 `rea-powerpack-mcp` 行被禁用。把 profile 的
`@deepseek-ai/dsh-mcp-client`、`@deepseek-ai/dsh-computer-use`、
`@deepseek-ai/dsh-experimental-computer-use-cua-driver-native` 一起升到 `0.2.2-rc.1` 之后，
`POST /rea-powerpack/reload` 即热恢复（229 个工具回来，**不必重启**——预检在 compose/reload 时重跑）。

### 新增

- `lib/compat.js`：复刻宿主预检判定（有 `engines.dsh` 只用它，否则枚举 `@deepseek-ai/dsh*` peers），
  审计 profile 依赖并产出 `issues[]`（每条带可复制的 `remedy`）；运行时版本多路探测
  （Electron `process.resourcesPath` → `@deepseek-ai/dsh-app-boot` → `electron.app.getVersion()`），
  读不到就诚实报 `null` 而不是猜；`detectPnpmStore` 多路探测 store（profile/用户 `.npmrc` →
  `PNPM_STORE_DIR` → 默认 base 下最高 `v*` 目录 → base 兜底），避免用户复制 remedy 后踩
  `ERR_PNPM_UNEXPECTED_STORE`。
- `GET /rea-powerpack/compat`；`/state.compat` 内联同一份结果；`/doctor.compatOk`（只告警，不判 fatal）；
  `/report` 增加 `## DSH compatibility` 段，并在 patch 段写明 MCP 行被禁用时的 reason/requirements。
- 设置卡片新增红色横幅「MCP 未挂载：DSH 版本不匹配」：逐条列出 `包名@版本`、未满足的 requirement、
  `已被预检禁用` 标记，以及可一键复制的 pnpm 修复命令与「先 reload、仍 disabled 再重启」的提示。
  `compat.ok === true` 或宿主没有该字段（旧版本）时完全静默。
- 文档：`docs/TROUBLESHOOTING.md` §0「升级 DSH 之后 mcp__rea__* 工具全部消失」（症状/根因/30 秒定位/
  官方命令/为何插件不替用户改 profile），`docs/UPDATES.md` §10「跟随 DSH 升级的检查清单」。

### 已知限制

- 宿主预检只在 boot/compose/reload 时跑，依赖对齐后已启动的进程要先 `POST /reload`；返回
  `restart-required` 时才需要重启 DSH。
- `compat.rows[].version` 取自 profile manifest（可能为 `null`），不影响 `ok` 判定；`issues` 只说
  「哪个包的哪些 requirement 不满足」，不判断宿主的 `allow` 二元组等 boot 插件配置。
- 本插件**不会**替用户修改 profile 依赖：只诊断、给命令，执行权留给用户。

- 已在 DSH 插件市场目录上架：[awesome-dsh-plugin#10097](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/10097)
  merged 2026-10-28（市场 JSON 于 2026-10-28 验证含本包）。

## 0.1.4 — 文档对齐「已发布到 npm」

- `dsh-rea-powerpack` 已发布到 npm：<https://www.npmjs.com/package/dsh-rea-powerpack>
  （首版 `0.1.3`，用 granular access token + bypass 2FA 发布；发布后约 90 秒才在
  packument 里出现 `0.1.3`，期间重发会得到 `409 Cannot publish over previously
  staged version`，属正常）。0.1.3 的 README 还写着「npm 未发布」，本版只改文档：
  - README 徽章加 npm 版本，仓库行同时给 GitHub 与 npm 链接；
  - 「安装」段改为 npm 优先（桌面 UI 填包名；web/tui `dsh plugin --profile web add
    dsh-rea-powerpack`），源码安装降级为开发者路径；
  - 「日常维护」段的升级方式同步；
  - ARCHITECTURE §9 发布段与版本历史同步。
- 无运行时代码变更。

## 0.1.3 — CI 覆盖目标平台 + 测试与宿主机解耦


- README：加 CI / License / Node / 版本徽章和仓库链接；「安装」段改写为诚实版——
  **npm 未发布**，唯一可用路径是 clone 后跑 `node dev/install-plugin.mjs --repo .`，
  并写清 installer 的四件事与 `--dry-run` / `--uninstall` / `--profile`。
首推后 GitHub Actions 立刻变红：`composeEnv` 按 `process.platform` 过滤引擎目录，而引擎目录是
Windows 定向的（`forPlatform('linux')` 为空），所以「空清单应报告哪些引擎缺失」这条断言在
ubuntu runner 上得到 `[]`。这是测试依赖宿主机，不是实现错了。

- `composeEnv(home, settings, platform = process.platform)` 与
  `powerpackHome(profileDir, platform = process.platform, env = process.env)` 新增可注入的
  platform/env（默认仍是宿主），体检与测试都能针对固定平台推理；
  `engines.test.mjs` 的 6 处 composeEnv 调用钉住 `'win32'`，powerpackHome 的用例覆盖
  win32 / darwin / linux 三条分支（原来只测 win32）。
- `catalog.test.mjs` 不再假设宿主就是 Windows：默认平台断言改为
  `forPlatform() === forPlatform(process.platform)`。
- CI 矩阵改为 `os: [windows-latest, ubuntu-latest] × node: [22, 24]`：Windows 腿是插件真正的目标平台，
  Linux 腿保证纯逻辑测试保持与宿主机无关。
- `docs.test.mjs` 的 CI 断言同步到新矩阵（检查 os 列表与 `runs-on: ${{ matrix.os }}`）。
## 0.1.2 — 验收工具链入库 + 文档对齐真机

没有运行时代码变更：这一版把「怎么验证」也交给用户。

- `dev/` 验收工具链入库（`gate` / `acceptance` / `http-probe` / `verify-mcp` /
  `install-plugin`），新增 `dev/_layout.mjs` 同时支持「仓库内 `dev/`」与「工作区同级
  `dev/`」两种布局；`dev/README.md` 说明每个脚本证明什么、退出码怎么读。
- `dev/BASELINES.md` 重写：无引擎基线（`42/77`）改为用本包自己的 launcher + 空
  `REA_POWERPACK_HOME` 复现——旧命令指向已下线的 `dsh-rea-agents` launcher，在新机器上跑不通。
  新增 `dev/baseline-with-engines.json`（`50/76`）。
- README：复现命令同步、引擎就绪数修正为 **13 / 13**、开发与测试段落补上 dev/ 工具链。
- ARCHITECTURE：包结构补 `dev/`，§8 补 gate 命令，§9 记录版本历史。

## 0.1.1 — 首次真机启动后修复（install → restart 全链路跑通）

0.1.0 在真宿主里跑通了 UI 与引擎矩阵，但 MCP 行始终连不上，模型侧一个 mcp__rea__* 工具都没有。
四个真实缺陷逐一复现、修掉，并各补了回归测试：

### 1. 启动器通过 profile junction 启动时静默退出（致命）
宿主按 <profile>/node_modules/dsh-rea-powerpack/lib/rea-mcp.mjs 启动（pnpm link: 建的是 junction），
而 Node 把 import.meta.url 解析成真实路径，isEntryPoint 只做字符串比较 → 守卫判定「不是入口」，
进程 exit 0、stdout/stderr 全空，MCP 客户端只能看到启动超时。
现在先比 resolve()，不等再 realpathSync()，两侧统一 toLowerCase() 后比较。
另把 fail() 的「写 stderr 后立即 exit」改成抛 LauncherError（Windows 管道下 stderr 是异步的，立即退出会吞掉错误行）。

### 2. ctx.loader.entries() 是 generator，被当成数组
Array.isArray(entries) ? entries : [] 永远得到空数组 → /state.mcp.present 恒为 false，
/reload 恒回 restart-required（即使行就在那里）。改为 Array.from 物化；
Entry.id 带父前缀（parentId:childId）故匹配允许 endsWith(':'+id)；Entry.disabled 是求值 !!js 的 getter，读取包 try/catch。

### 3. ROW_ID 常量与 cordis.patch.yml 写入的行 id 不一致
const ROW_ID = SELF + '-mcp' 得到 dsh-rea-powerpack-mcp，而 patch 里插入的是 rea-powerpack-mcp
→ 宿主永远找不到该行。改为字面量并在 acceptance 里加交叉校验（从 lib/index.js 正则抽 ROW_ID 与 patch 行 id 比对）。

### 4. 安装脚本静默丢依赖
dev/install-plugin.mjs 在 pnpm add 之前读取 package.json，之后又把旧对象写回，
把刚加上的 dsh-rea-powerpack 依赖抹掉（首次真实安装即中招）。改为 pnpm 完成后重新读取再改。

### 其它
- lib/version.js：package.json 成为唯一版本源，/state.self、下载 User-Agent、MCP clientInfo 不再各写一份字面量。
- 安装脚本在移除 dsh-rea-agents bundle 时，改为整块删除残留的 rea-agents-mcp patch 行（bundle 已不再提供其 config，保留下来是非法行）。
- 回归测试：isEntryPoint 接受 junction 路径（真实路径 + 软链路径双向）、/state 能识别 generator 形式的 loader 行；
  acceptance 51 → 55 checks，新增「loader 行物化」「入口守卫归一化链接」「经 profile junction 的 MCP 握手 229 工具」三项。
- node dev/gate.mjs --full → ALL GREEN（55/55 + 30/30 HTTP + 全部 unit）。

## 0.1.0 — 首个公开版本

### 引擎（把 REA 从"能握手"变成"真能干活"）
- 13 条 Windows 引擎记录：java 25 / ghidra 12.1.4 / adb 37.0.1 / apktool 3.0.3 / jadx-headless-mcp 0.7.1 /
  WABT 1.0.42 / python 3.12 / frida 17.24 / objdump 2.47 / rizin 0.9.1 / dotnet 8 / ilspy 8.2 / mitmproxy 12.3。
- `composeEnv` 把 `REA_*` 变量与 `PATH` 前缀注入 MCP 子进程，用户已设置的变量优先（记入
  `REA_POWERPACK_OVERRIDES`），绝不覆盖。
- 实测：可用工具组 **42/77 → 50/76**，组内工具 **110 → 142**，`provider_unavailable` **7 → 0**；
  仅剩 JEB（商业软件，需自备客户端）与 Windows 上本就不支持的 tshark/binwalk/sigrok/pwntools 等。

### MCP 启动
- `lib/rea-mcp.mjs` 在 profile 内解析**固定版本**的 `rea-agents`，不联网、不拉新版。
- 版本过低时自我 re-exec 到系统 Node（Harness 内嵌 Node 24.21 < REA 要求的 24.22.1）。
- 引擎缺失只 warn 不阻断启动；pin 缺失退化为一行可读错误。

### 宿主 API（loopback only，前缀 `/rea-powerpack`）
- `/state`、`/doctor`（真实 MCP 握手 + `binary_session` 缺口解析）、`/report`（markdown）、
  `/check`、`/update`、`/pin`、`/settings`、`/engines/{verify,install,uninstall,import}`、
  `/import-pin`、`/reload`（失败降级为 restart-required，绝不谎报热重载成功）。

### 更新
- 影子预检 → 升级 → 握手复验 → 失败回滚；策略 `notify | auto-idle | manual`。

### UI
- DSH 设置 → 插件 tab 里的独立面板（slot `settings.plugins.tab`，id `dsh-rea-powerpack`，order 20）。
- 概览 → 引擎矩阵 → 版本与更新 → 能力体检 → 维护；中英双语 198 键 1:1。

### 安全
- 只监听 loopback；所有写操作限制在 `powerpackHome`；不改用户的 `cordis.patch.yml`
  （唯一例外是 `/reload` 期间快照后写回，字节级还原）。
- 不记录任何密钥/令牌值。

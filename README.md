# dsh-rea-powerpack

> 把 REA 在 Windows 上做到最强：**补齐分析引擎、固定 MCP 版本、体检能力缺口**，
> 并在 DSH 设置里用一张卡片把这一切说清楚。

[REA](https://github.com/deepseek-ai/rea-agents) 是逆向分析 MCP 服务器：原生二进制、
托管代码、Electron/JavaScript、固件、浏览器目标都能拆。但它只是**适配层**——
Ghidra、JADX、WABT、frida 这些引擎得在这台机器上真的能跑。

[![ci](https://github.com/Zhishulo/dsh-rea-powerpack/actions/workflows/ci.yml/badge.svg)](https://github.com/Zhishulo/dsh-rea-powerpack/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-rea-powerpack.svg)](https://www.npmjs.com/package/dsh-rea-powerpack)
[![dsh market](https://img.shields.io/badge/dsh%20market-listed-2ea44f.svg)](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/data/plugins/Zhishulo__dsh-rea-powerpack.yml)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22.19.0-brightgreen.svg)](package.json)
[![version](https://img.shields.io/badge/version-0.4.3-informational.svg)](CHANGELOG.md)

仓库：<https://github.com/Zhishulo/dsh-rea-powerpack> · npm：<https://www.npmjs.com/package/dsh-rea-powerpack>（源码、issue 与发行版都在这里）

已收录于 **DSH 插件市场**（[awesome-dsh-plugin #10097](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/10097)，2026-10-28 合并）——在 dshmarket 里搜 `dsh-rea-powerpack` 即可安装。

dsh-rea-powerpack 干三件事：

1. **引擎**：按矩阵检测 / 安装 / 卸载分析引擎，合成 `env` 与 `PATH` 喂给 REA；
2. **版本**：把 `rea-agents` 精确固定，检查新版、影子预检、可回滚；
3. **体检**：调用 REA 的 doctor，把「缺什么、为什么缺、怎么修」按 reason 分组列出来。

## 亮点

- **一张卡片说清全部状态**：REA 版本、pin 来源、引擎就绪数、最近体检、更新策略，
  以及每个引擎的 tier / 版本 / 状态徽章 / 动作按钮。
- **安装即校验**：带 sha256 的引擎强制校验，半装状态不进清单、不进环境变量。
- **依赖装在别的盘也能用**：自动扫描找不到时，可在引擎行里逐个「指定路径」
  （填可执行文件/JAR 或安装目录都行，插件会规范化），也可在维护区把托管引擎根目录
  `engineRoot` 换到别的盘；手动路径失效时不会悄悄回退到别的副本。
- **用户设置优先**：你手动设的 `REA_*` 环境变量优先，被保留的变量名会记进
  `REA_POWERPACK_OVERRIDES`；卡片里逐引擎「指定路径」是更具体的手动选择，优先于环境变量。
- **更新不赌运气**：新版本先在影子目录里握手体检（serverInfo 版本 + 工具数 ≥ 200），
  通过了才进配置档；进配置档后复检失败自动回滚，坏版本进 `withheldBuilds`。
- **失败可解释**：所有错误走稳定错误码 + 中英双语文案；未知码原样显示，不吞。
- **DSH 升级不静默断线**：DSH 的插件兼容性预检禁用了 MCP 行时，卡片顶部会亮红色横幅，
  列出包名、当前版本、要求的版本和**可直接复制的 pnpm 修复命令**——不用再猜「工具为什么没了」。
- **无构建步骤**：浏览器半边是 lazy-CJS（`window.__ModuleLoader__.load`），
  只用 React + 内联样式，配色跟随宿主主题变量。

## 装好之后，REA 变成什么样（本机实测）

数字来自本机握手探针（`dev/verify-mcp.mjs`，REA **6.10.1**，
Java 25 + Ghidra 12.1.4 + 托管引擎就位；6.8.0 时代的旧基线见 `dev/BASELINES.md`）：

| 指标 | 实测值 | 说明 |
| --- | --- | --- |
| MCP 工具总数 | **263** | 装引擎不改变工具清单，改变的是「哪些组真的能用」 |
| 可用工具组 | **60 / 90** | 剩余 30 组：13 组要先 `open_binary`（`target_required`）、15 组本平台不支持（`unsupported_host`）、2 组缺 JEB（`provider_missing`）|
| 可用组内工具 | **174** | 60 个可用组里声明的工具名去重后累加（REA 6.10 `detail:'complete'`） |
| 引擎就绪 | **13 / 13** | 矩阵 21 行：13 项 Windows 可用（全部 `verified`），另 8 项 REA 本身不支持 Windows |
| 握手耗时 | **约 0.5 s** | `initialize` + 分页 `tools/list` |

**无引擎基线**（同一台机器、未注入任何 `REA_*`，裸启动 REA）：
REA 6.8.0 时代是 **42 / 77** 组可用（`target_required` 11 / `unsupported_host` 13 /
`provider_unavailable` 7 / `provider_missing` 4）。注入托管引擎后 `provider_unavailable` 归零，
`provider_missing` 只剩 JEB 一组（商业软件不预装）。REA 6.10 把能力报告拆得更细：细组从 77 涨到 90、
工具从 229 涨到 263，但注入引擎带来的**相对**收益没变——能修的都修了，剩下的全是「先开目标」或
「本平台不支持」。注意 6.10 的默认摘要只给 17 个大组（本机会显示 2 组可用），必须用
`binary_session {detail:'complete'}` 才能看到 60/90。

复现基线：

```bash
REA_POWERPACK_HOME=/tmp/rea-empty node dev/verify-mcp.mjs --launcher "<repo>/lib/rea-mcp.mjs" --list-tools   # 空目录 = 不注入任何引擎
```

产物见 [dev/BASELINES.md](dev/BASELINES.md)（6.8.0 的两组历史基线 `42/77`、`50/76`，以及 6.10.1 的
当前基线 `60/90`，附复现命令）与
`dev/baseline-no-engines.json`（含命令、时间戳与完整 unavailable 列表）。

> `dev/` 只随本仓库分发、不进 npm 包，复现命令在 clone 出来的仓库根目录执行。

一句话：powerpack **不扩充 REA 的能力清单，而是让清单里"本该能用"的组真的可用**：
引擎类 provider 缺口由矩阵补齐；剩下的缺口被逐条解释成「先开目标 / 本平台不支持 /
缺某个 provider」，而不是一句"工具不可用"。JEB 不在引擎矩阵内，需要自备 JEB 客户端。

## 安装

`0.3.0` 起面向 DSH 0.3.0-rc.2 及更高的 0.3 版本，`0.4.0` 起同时支持 DSH 0.4.0-rc.1 及更高的
0.4 版本（本版核对 DSH latest/next 0.4.0-rc.2 与 alpha 0.4.1-alpha.2，含真实 Cordis Loader 集成回归），peer 范围为
`>=0.3.0-rc.2 <0.4.0-0 || >=0.4.0-rc.1 <0.5.0-0 || 0.4.1-alpha.2`；DSH 0.3.0-rc.1 请继续使用 `0.2.0`，
更旧的 DSH 请继续使用 `0.1.9`。
插件要求 **Node >= 22.19.0**（REA 自身要求），DSH 桌面版 / web / tui 均可。
DSH 0.3 宿主自身要求 Node **24.22.3+（24.x）或 26.13.1+（26.x）**，请按宿主要求准备运行时。

> **发布状态**：已发布到 npm —— <https://www.npmjs.com/package/dsh-rea-powerpack>
> （首版 `0.1.3`，当前 `0.4.3`；`0.1.5` 适配 DSH 0.2.2 的插件兼容性预检，`0.1.6` 修复真宿主上的兼容性审计取值，`0.1.7` 适配 0.2.2-rc.5 的兼容性豁免，`0.1.8` 对齐宿主的严格豁免校验并适配 REA 6.10 的能力分组，`0.1.9` 修 CI 门禁（无语义变更），`0.2.0` 适配 DSH 0.3.0-rc.1 的设置分区与 MCP 启动超时，`0.2.1` 将最低运行时对齐到 DSH 0.3.0-rc.2，`0.2.2` 适配 DSH 0.3.0-rc.5 并修正升级修复命令，`0.3.0` 支持手动指定引擎路径与编辑 `engineRoot`，`0.3.1` 同步上游 MITNC-1.0 许可且无运行时代码变更，`0.4.0` 适配 DSH 0.4.0-rc.1 并扩展 peer 范围且无运行时代码变更；`0.4.1` 修复兼容诊断误报与第三方版本建议（issue #2）；`0.4.2` 修复托管安装与 POSIX 手动导入（PR #3）；`0.4.3` 适配 DSH 0.4.0-rc.2 / 0.4.1-alpha.2 与 Cordis 新生命周期）。

**DSH 0.3.0-rc.2 及更高的兼容版本用户请安装 `0.4.3` 或更高版本。** 升级到 DSH 0.4.0-rc.2 或 0.4.1-alpha.2 后若
`mcp__rea__*` 消失，通常是 profile 里的官方依赖还钉在旧 rc（如 `0.3.0-rc.5`）：按
[故障排查](docs/TROUBLESHOOTING.md#0-升级-dsh-之后mcp__rea-工具全部消失)把 `@deepseek-ai/dsh-*`
对齐到当前运行时（例如 `0.4.0-rc.2` 或 `0.4.1-alpha.2`）；同时把带 DSH 兼容声明的第三方 bundle 升到兼容 0.4 的版本
（第三方版本需按各自上游兼容声明核验）。`0.2.2` 生成的修复命令已自带
`--config.auto-install-peers=false`。设置卡片仍在 `settings.section` 分区，MCP 启动/调用超时仍为
15 分钟；无需版本豁免，更新后重启 DSH。
`0.3.0` 新增手动指定引擎路径（见 [docs/ENGINES.md](docs/ENGINES.md#5-手动指定引擎路径与引擎目录)），
面向把引擎装在非默认位置（例如 D 盘）的用户。
`0.4.3` 适配 DSH 最新 RC 与 alpha；热重载只有新的 MCP fiber 已就绪才报告成功，未就绪提示重启。
`0.4.2` 修复无探针引擎的安装验证、ZIP 二进制路径、安装探针环境及 POSIX 无后缀可执行文件的手动导入（PR #3）；不改变 DSH peer 范围或 Windows 不支持的引擎限制。
`0.4.1` 修复预设禁用误报与第三方升级命令。原兼容性规则和精确豁免保持不变。
`0.4.0` 仅扩展 DSH peer 范围到 0.4.0-rc.1+ 并同步测试与文档，无运行时代码变化；`0.3.1` 仅同步上游
MITNC-1.0 许可与元数据，`0.3.0` 已弃用，请使用 `0.3.1` 或更高版本。

### npm 安装（推荐）

桌面版：设置 → 插件 → **添加**，来源填包名 `dsh-rea-powerpack`。

web / tui：

```bash
dsh plugin --profile web add dsh-rea-powerpack
dsh plugin --profile web ls
```

> Desktop 的 profile 由 Electron 独占管理，`dsh plugin --profile desktop` 会被拒绝 ——
> 这是 DSH 的硬约束，桌面用户请走上面的 UI。

### 从源码安装（开发者 / 想改代码）

junction 装法：改仓库里的代码不用重装，刷新即生效。

```bash
git clone https://github.com/Zhishulo/dsh-rea-powerpack.git
cd dsh-rea-powerpack
node dev/install-plugin.mjs --repo . --dry-run   # 先看它准备改什么
node dev/install-plugin.mjs --repo .             # 真正安装
```

> `git clone` 若报 `schannel: failed to receive handshake`，是本地代理/网络抖动，
> 重试 2–3 次即可，与本仓库无关。

桌面版也可以走 UI：侧栏 **插件 → 添加**，来源填刚 clone 下来的目录（`file:<绝对路径>`）。

`dev/install-plugin.mjs` 只做四件事（`--profile <dir>` 覆盖默认的
`~/.dsh/profiles/desktop`，`--uninstall` 反向执行）：

1. 备份 profile 的 `package.json` / `cordis.patch.yml` / `pnpm-lock.yaml` 到
   `<profile>/.rea-powerpack-backup/<时间戳>/`；
2. 在 profile 里 `pnpm add "link:<repo>" --save-exact`（junction 安装：改仓库代码不用重装）；
3. 把 `dsh-rea-powerpack` 写进 `dsh.profile.bundles`，并把旧的 `dsh-rea-agents` 从 bundles 移除
   （两个 bundle 都会挂一行名为 `rea` 的 MCP client，同时开会撞车）；
4. 清掉 profile `cordis.patch.yml` 里残留的 `- id: rea-agents*` 行（原文件留在备份里）。

装完**重启 DSH**：bundle 列表与 patch 层在 boot 时一次性合成。
插件向配置注入两行：`dsh-rea-powerpack`（卡片宿主）与 `rea-powerpack-mcp`（名为 `rea` 的 MCP 服务，
所以工具仍是 `mcp__rea__*`）。

> 插件**不安装分析引擎以外的任何东西**，也不会改写你的全局环境变量或注册表。

## 首次配置

1. **打开卡片**：设置 → 插件 → **REA 强化** tab。
2. **装 REA 本体**：卡片会显示「未安装」；点「安装」按当前 registry 最新版精确定装
   （`pnpm add rea-agents@x.y.z --save-exact`）。
3. **装引擎**：概览会告诉你「引擎就绪数 x/y」。先在矩阵里装 tier 0/1
   （Java、Ghidra → adb、apktool、jadx、wabt、python、frida）。
   依赖顺序见 [docs/ENGINES.md](docs/ENGINES.md#6-安装顺序与依赖)。
4. **引擎装在别的盘 / 自动扫描找不到？** 在矩阵里找到对应行，点「指定路径」，填可执行文件、
   JAR 或安装目录；托管引擎也可以在「维护」区把 `engineRoot` 改到别的盘。规则与目录/文件
   写法见 [docs/ENGINES.md](docs/ENGINES.md#5-手动指定引擎路径与引擎目录)。已经变绿就跳过这步。
5. **跑一次体检**：「能力体检 → 运行体检」，确认 REA 实际暴露的工具数（正常 ≥ 200）。
6. **选更新策略**：默认 `notify`（只提示）。想随时跟进可改 `auto-idle`。

## 状态目录与引擎目录

状态目录默认 `%LOCALAPPDATA%\rea-powerpack`（`REA_POWERPACK_HOME` 可覆盖），
卡片里的「维护」区会显示当前真实路径：

| 文件 | 内容 |
| --- | --- |
| `engines.json` | 引擎清单：每个引擎的 `path`/`version`/`verified`，以及 `root` |
| `settings.json` | `updatePolicy`、`engineRoot`、`toolTimeoutMs`、`checkIntervalHours`、`locale` |
| `pin.json` | 当前固定的 REA 版本、pin 来源、可回滚的上一版、被拒版本 `withheldBuilds` |
| `state.json` | 最近一次体检与最近一次热重载的结果（卡片"最近体检时间"读它） |
| `logs/powerpack.log` | JSONL 日志：每次安装/校验/升级/回滚/重载一条 |

引擎默认装在 `...\rea-powerpack\engines\<id>\`。在「维护」区可以把 `engineRoot` 改成别的
绝对路径（保存后显示「自定义」，可一键「恢复默认」）：它只影响**之后的托管安装**，已经装好的
文件不会被搬迁，仍按清单里的原路径识别；新安装/重装才会放进新目录。

外部引擎、压缩包解压到别处的引擎，不需要放进 `engineRoot`：在「引擎矩阵」对应行点
**「指定路径」**，可以填可执行文件/JAR，也可以填安装目录，插件会规范化并记住；点
**「恢复自动」**会清除手动记录并重新按环境变量 / PATH / 托管目录探测，环境变量重新生效。
手动路径在探测、校验与启动 MCP 时都优先于自动扫描和同名环境变量（包括 `REA_*`）；
路径失效时卡片会标成 `external_missing` / `broken` 并保留你的设置，**不会**悄悄换成另一个副本。
「恢复自动」或「卸载」都不会删除你手动指定位置里的文件。

**移动或删除引擎目录后**，点一次「全部校验」：托管引擎会按现状重新标记；手动指定的引擎
失效后需要重新「指定路径」或「恢复自动」，不会继续引用一个不存在的路径。

## 引擎矩阵

自动扫描不到已经装在别处的引擎？在矩阵对应行点**「指定路径」**即可手动指定，规则见
[docs/ENGINES.md](docs/ENGINES.md#5-手动指定引擎路径与引擎目录)。托管引擎还可以在「维护」区
修改 `engineRoot`。

| id | 名称 | tier | 环境变量 | 安装 |
| --- | --- | --- | --- | --- |
| `java` | Java (JDK) | 0 | `JAVA_HOME` | 手动（外部） |
| `ghidra` | Ghidra | 0 | `GHIDRA_INSTALL_DIR` | 手动（外部） |
| `adb` | Android Platform Tools | 1 | `REA_ADB_PATH` | 托管 zip |
| `apktool` | Apktool | 1 | `REA_APKTOOL_COMMAND` | 托管 github-latest |
| `jadx` | JADX headless MCP | 1 | `REA_JADX_MCP_JAR` | 托管 file（sha256） |
| `wabt` | WABT | 1 | `REA_WABT_BIN_DIRECTORY` | 托管 zip |
| `python` | Python 3.12 | 1 | PATH | 托管 winget |
| `frida` | Frida tools | 1 | PATH | 托管 pip |
| `objdump` | GNU objdump | 2 | `REA_OBJDUMP_COMMAND` | 手动（外部） |
| `rizin` | Rizin | 2 | `REA_RIZIN_COMMAND` | 手动（外部） |
| `dotnet` | .NET SDK 8 | 2 | PATH | 托管 winget |
| `ilspy` | ilspycmd | 2 | `REA_ILSPY_CMD_PATH` | 手动（外部） |
| `mitmproxy` | mitmdump | 2 | `REA_MITMDUMP_COMMAND` | 托管 pip |

另有 8 个 **REA 不支持 Windows** 的引擎（tshark、capinfos、binwalk、unblob、
sigrok、pwntools、wakaru、process-capture）：卡片会以 `unsupported_host` 明确列出，
不提供安装按钮，避免装了个用不上的东西。

对应的 Windows 不可用能力（doctor 会按 `unsupported_host` 归组）：

| 能力 | 平台 | 说明 |
| --- | --- | --- |
| Mach-O / plist / Interface Builder / asset catalog / keyed archive、macOS 原生 UI 截取与调用 | macOS | 依赖 Xcode 与系统框架 |
| 固件提取（Binwalk / Unblob）、信号解码（sigrok）、pwntools 核心检查 | Linux | 依赖 Linux 工具链与 `prlimit` |
| pcap 抓包解析（tshark / capinfos） | Linux（Windows 走 Wireshark 自带工具，不在矩阵内） | REA 需要显式指定二进制 |
| JavaScript 反混淆恢复（Wakaru） | Linux x64 | — |
| 进程捕获 `capture_process_scenario` | Linux / macOS | Windows 无 PTY 捕获面 |
| JEB 反编译 | 任意（需自备 JEB 客户端） | 不属于引擎矩阵，卡片标 `provider_missing` |

完整矩阵、状态语义与合成规则见 [docs/ENGINES.md](docs/ENGINES.md)。

## 更新与回滚

- **检查**：走配置档自己的 registry，只读，不改 pin。
- **升级**：影子目录安装（带 `--config.strictDepBuilds=false`，pnpm 11 不再因依赖构建脚本审批而失败）
  → 影子体检（版本 + 工具数 ≥ 200）→ 正式安装 → 复检 → 固定。失败自动回滚；坏版本进 `withheldBuilds`。
  失败详情带 pnpm 退出码与 stderr 末尾，不再只有一行 `Command failed`。
- **回滚**：回到 `pin.retained.from`；回滚同样体检。
- **自动策略**：`notify` / `auto-idle` / `manual`，忙碌时不会自动动。
- **热重载**：能热就热（`mode: hot`），不能就明说 `restart-required`。

细节、决策矩阵、离线行为见 [docs/UPDATES.md](docs/UPDATES.md)。

## 日常维护：升级、卸载、重启

- **升级插件本体**（npm 安装）：桌面版在 插件页 对该插件点**更新**；web/tui 跑
  `dsh plugin --profile web add dsh-rea-powerpack`（会拉到 registry 最新版）。
  从源码安装的话：`cd` 进仓库 `git pull`，再跑一次 `node dev/install-plugin.mjs --repo .`。
- **卸载插件**：桌面版在 插件页 移除；web/tui
  `dsh plugin --profile web remove dsh-rea-powerpack`。
  移除后 `cordis.patch.yml` 里的两行（宿主 + MCP）随之失效，不会留下半个服务。
- **重启 DSH**：改了 MCP 行（引擎/版本/超时）后先点「维护 → 热重载 MCP 行」，
  成功会显示 `mode: hot`；显示 `restart-required` 时再重启 DSH。
  插件代码自身更新（`lib/*.js`）必须重启 DSH，模块表在启动时构建。
- **清理**：卸载插件**不会**删除引擎与状态目录（那是你花时间装的东西）。
  要彻底清掉，手动删除 `%LOCALAPPDATA%\rea-powerpack` 即可。

## 故障排查

**引擎装在 D 盘 / 自动扫描找不到？** 不需要改系统环境变量：在引擎行点**「指定路径」**，
填可执行文件/JAR 或安装目录；托管引擎还可以在「维护」区把 `engineRoot` 换到别的盘。
规则与示例见 [docs/ENGINES.md](docs/ENGINES.md#5-手动指定引擎路径与引擎目录)。

**DSH 升级后 `mcp__rea__*` 工具全部消失？** 这是首要排查项：DSH 0.2.2-rc.1 起，
运行时版本与 profile 里 `@deepseek-ai/dsh-*` 依赖对不上时，插件兼容性预检会**静默禁用**
对应的 MCP 行。卡片顶部横幅会给出修复命令；依赖对齐后一般 `POST /rea-powerpack/reload`
即可热恢复，返回 `restart-required` 才需要重启。完整原因与步骤见
[docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) 的第 0 节。

其余内容同样在 [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)：20 个错误码的
含义与处理方式，以及「卡片不出现」「引擎 broken」「体检与引擎不一致」等场景。
维护区还能一键**导出诊断报告**（Markdown）和**复制体检报告**。

## 导出诊断报告

| 想要 | 入口 | 拿到什么 |
| --- | --- | --- |
| 体检缺口 | 能力体检 → **复制报告** | `GET /doctor` 的 JSON：按 `reason` 分组、`remedy`、工具名列表 |
| 完整诊断 | 维护 → **导出诊断报告** | `GET /report` 的 Markdown：state 快照、引擎矩阵、pin、最近体检与重载、最近日志 |
| 原始引擎清单 | 打开状态目录里的 `engines.json` | 每个引擎的 path/version/verified |
| 完整日志 | `%LOCALAPPDATA%\rea-powerpack\logs\powerpack.log` | JSONL，一行一个事件 |

报告里**没有**你的源码、密钥或分析目标内容；它只有引擎路径、版本号、pinning 状态
和 doctor 的缺口摘要，可以直接贴进 issue。

## 隐私与安全

- **只监听 loopback**：`/rea-powerpack/*` 只接受 `127.0.0.1` / `::1`，
  其他来源一律 `403 {code:"loopback_only"}`（`test/http.test.mjs` 守着这条）。
- **卡片不联外网**：浏览器半边只有一个 `fetch` 调用点，且只能拼 `/rea-powerpack/*`
  前缀；没有外部 origin、没有 CDN、没有遥测（`test/client-bundle.mjs` 断言）。
- **唯一的出网行为**：① 检查/升级 REA 时读取配置档自己的 pnpm registry 元数据；
  ② 安装托管引擎时从 `lib/catalog.js` 里写死的官方 URL 下载（jadx 带 sha256 强校验；
  没有官方校验和的下载项会在报告里如实说明）。不主动上报任何数据。
- **不改全局环境**：不写注册表、不改系统 `PATH`；合成出的 `env` 只在启动 REA
  子进程时生效。你手动设置的 `REA_*` 优先，被保留的变量名会记进 `REA_POWERPACK_OVERRIDES`；
  但卡片里给某个引擎「指定路径」后，该引擎以手动路径为准（优先于同名环境变量，包括 `REA_*`）。
  「指定路径」只影响插件对引擎的探测、校验与环境变量合成，不会改动或删除引擎文件；
  「恢复自动」只清除手动记录，之后环境变量重新生效。
- **权限**：用 winget 装 Python/.NET 时可能弹 UAC，那是 Windows 包的正常提示。
- **不装引擎也能用**：REA 仍能正常启动；依赖缺失的工具返回 `provider_unavailable`，
  卡片会告诉你缺哪个引擎、装它要多久。

## 开发与测试

```bash
npm test            # node --test test/  （catalog / engines / pin / http / client / docs）
npm run lint        # node --check 逐个核心文件
npm run check:client  # 在 fake module-loader 下加载 lib/client.js 并校验 DICT 对齐
```

- 测试全部离线：不联网、不调用 pnpm、不写用户目录（临时目录用 `os.tmpdir()`）。
- 仓库自带 `dev/` 验收工具链（**只随仓库分发，不进 npm 包**，见 [dev/README.md](dev/README.md)）：
  `node dev/gate.mjs --full` 一次跑完跨切面验收（`dev/acceptance.mjs`）、HTTP 路由探针
  （`dev/http-probe.mjs`）与单测；`dev/verify-mcp.mjs` 独立做一次真实 stdio MCP 握手并读
  `binary_session` 的工具可用性；`dev/install-plugin.mjs` 把本仓库 `link:` 进配置档（带备份）。
- 浏览器半边没有构建步骤，改完 `lib/client.js` 刷新页面即可；
  但模块表在启动时构建，个别情况需要重启 DSH。
- 结构约定见 [ARCHITECTURE.md](ARCHITECTURE.md)（契约）与本仓库 `docs/`。

## 许可

MIT + NO CLAUDE License（MITNC-1.0），见 [LICENSE](LICENSE)。REA 与各分析引擎各自遵循其上游许可；
本插件不重新分发任何引擎二进制。

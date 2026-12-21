# Clash Verge 安全升级策略

状态：工具已实现，通过脱敏副本测试，并在用户批准的 Mac 本地目录完成配置、真实快照和只读预检。尚未触发真实升级或恢复，也没有修改运行网络；升级演练仍待用户在场窗口。Windows 需另行验证操作系统适配。

采用一个按需运行的本地工具：**先备份 → 用户执行官方升级 → 自动等待应用就绪 → 核验原控制面 → 必要时有限恢复**。没有常驻进程、LaunchAgent、升级缓存监听或后台定时轮询。Clash Verge 内置备份可以作为额外保护，但不是本方案的必需依赖。

## 依赖边界

| 允许依赖 | 用途 |
|---|---|
| 操作系统的文件复制、权限、进程及应用版本信息 | 独立快照、识别升级前后版本与应用状态 |
| Mihomo 公开的配置检查能力与控制器 API | 验证配置、读取规则、策略选择及目标连接 |
| 用户首次确认的文件清单与控制器入口 | 定位本机控制面，不硬编码某版程序的目录布局 |
| 本项目自己的固定策略名与规则要求 | 核对既有业务约束，而非猜测应用内部状态 |

不依赖 Clash Verge 的升级缓存、私有 Tauri 命令、前端存储、数据库结构、日志关键字、UI 元素或内部升级事件。不自行接管官方下载安装器，不替换应用或修改签名，不调用未经核实的配置生成入口。

仍有两项不可消除的边界：备份必须知道用户的数据文件位置；源脚本最终仍由 Clash Verge 执行。这些位置与能力在首次接入、版本迁移后重新核对，不能承诺所有未来版本均兼容。控制器路径失效时停止，不能搜索并连接任意本地服务。

## 每次升级的操作

### 1. 从安全入口开始

用户需要升级时先运行一次本地工具，不直接跳过它安装。工具与 Clash Verge 分开运行，应用退出不应结束该工具；它不依赖 Codex 会话在线。

先确认用户在场、独立备用 VPN 真实可用、当前没有重要流式任务。备用通道接管后关闭 Clash TUN，再开始升级。工具不擅自切换 VPN/TUN。记录“升级前正常工作状态”和“升级窗口应急状态”，后者不能被误当作最终期望状态。

备份失败就不进入后续升级步骤。工具只能约束经本入口执行的流程，不能拦截用户直接点击应用更新或外部安装工具；绕过入口时不宣称有最新升级前快照。

### 2. 完成独立快照

- 从用户确认的清单保存全局 Merge、全局 Script、本地静态 provider、订阅绑定及相关局部扩展、基础/DNS/应用设置；外部 provider 也必须显式列入，不能假定某个目录包含全部文件。
- 记录应用与内核版本、源文件校验值、原订阅和手动策略选择，以及两类网络状态。自动组实际分支只记录，不固定恢复。
- 实际最终配置只作校验与取证，不作为可直接覆盖的恢复源。快照不存入 Git，不上传；目录 `0700`、敏感文件 `0600`。应用包本身不属于配置快照。
- 复制前后确认源文件稳定，检查快照完整性后才写完成标记；变化或失败时最多重试一次，再失败就停止。快照不能仅凭目录存在被认定有效。
- 保留本次升级前快照和上一个已验收快照，不覆盖或自动清理用户的既有备份。

### 3. 官方升级与自动等待

快照完成后，用户通过官方提供的界面或安装包执行升级。工具不点击 UI、不调用私有更新接口，也不自行安装或提升权限。

同一次工具运行可每 5 秒检查操作系统版本/进程状态和原本确认的控制器入口，最多等待 10 分钟；这只是本次升级窗口的有界等待，没有后台定时任务。超时后停止等待并保留快照和结果，用户可在升级完成后再次执行核验，不继续后台操作。

版本变化只是线索，不能单凭它宣称安装完成：同时需要应用已运行、公开控制器就绪、配置核验通过。没有确定版本变化时不把普通重启误报为升级。工具不终止安装器、不反复重启 Clash；应用没有自行重新启动时，由用户正常启动。

### 4. 自动核验，优先保留现状

- 对升级后的实际最终配置运行 Mihomo `-t`，再通过公开控制器核对已加载的规则与策略。文件存在或端口开放不足以证明原配置已经生效。
- 检查四个固定策略组、provider 链式引用、AI 静态路由与 UDP 保护、OAuth/GitHub 精确 UDP 规则、DNS 及大陆直连约束。
- 源文件保留且有效时不恢复旧副本；设置或文件发生迁移时核对行为，不能将校验值变化直接判定为损坏并覆盖。
- 第一版只读核对手动选择与节点集合，不自动调用策略写入接口。发生变化时通知用户复核，不按名字猜替代节点。自动组当前健康分支不参与一致性比较，可以自行切换，Codex 回退保持。
- 原节点消失、控制器无法访问、配置未生成或校验失败时停止并报告，不切 global、不放宽保护规则、不连续换节点。

### 5. 有限恢复与失败边界

仅恢复确认丢失且有完整有效快照的控制面源文件。现存但内容改变的文件先保留现场、交给人工复核；不能自动判断是升级重置还是用户修改。旧应用设置、注册表、数据库和整个数据目录不自动覆盖。

恢复前要求应用已退出且不会并发写入；保存升级后的现场后才恢复受影响文件。没有确认安全退出时停在“待人工恢复”，不抢占应用。恢复文件不等于服务恢复：由用户正常启动 Clash Verge，让它按自身正常启动流程生成配置，工具再做同样核验。若未生成，提示用户在当前版本中重新应用，不自动点击菜单或调用私有命令。Mihomo 控制器重载不会执行全局 JavaScript，不能代替这一过程。

每次升级最多执行一次有限恢复，失败即停止。兼容性失败可能需要恢复旧版应用加旧配置；配置快照本身不具备降级程序的能力。降级不自动执行，需要另行确认。

## 网络与真实验收

自动结果区分“已备份”“配置核验通过”“待业务验收”“需人工处理”。没有完整业务证据时不能显示“网络全部恢复”。不自动退出备用 VPN或开启 TUN，避免双隧道冲突和误恢复救援状态。

用户在场时按[既有接管与救援顺序](../skills/clash-verge-network-config/references/cutover-runbook.md#6-最小重叠接管)恢复 Clash 接管，发送新 Codex 请求并收到完整回复，再验证 Gemini、Antigravity、Claude 与 GitHub。检查实际新连接的协议、规则和链路；备用通道下成功不能当作 Clash 业务通过。

Codex 持续重连超过 15 秒或连续重连两次，立即恢复备用通道，停止后续自动操作。升级可能重启组件，不能保证已有 WebSocket、流式任务无中断。

## 实现与安装范围

仅新增一个本地脚本及其必要行为测试，不增加守护进程、启动项或额外服务。通过明确的 `prepare`、`verify`、`restore` 操作复用同一份工具逻辑；正常升级可在一次前台运行中等待并核验，超时后能单独继续核验。

先用脱敏副本验证快照完整性、复制中断、文件并发变化、用户改动不被覆盖、缺文件有限恢复、节点缺失停止、超时后不继续操作、应用运行时禁止恢复和备用网络状态不被擅自改变。真实升级演练另设用户在场窗口，不能为测试主动断开当前工作网络。

代码可以先在仓库内开发与测试；安装前仍须用户确认脚本与备份的具体目录。没有目录授权不安装，不创建外部运行目录。不在公共仓库保存本机路径、订阅身份、节点名称、IP 或凭据。

## 已实现工具的用法

工具为 [scripts/safe-upgrade.py](../scripts/safe-upgrade.py)，依赖 macOS 和 Python 3.9+ 标准库，无需安装第三方库。首次部署时核实实际路径，将下面的占位值替换为本机绝对路径，保存为仓库外、权限 `0600` 的本地 JSON。配置中没有控制器密钥，认证需要时由用户通过环境变量 `MIHOMO_SECRET` 提供，不能放入命令参数或示例文件。

```json
{
  "schema": 1,
  "app_bundle": "/ABS/Clash Verge.app",
  "mihomo": "/ABS/actual-mihomo-binary",
  "data_dir": "/ABS/clash-data",
  "generated_config": "/ABS/clash-data/clash-verge.yaml",
  "controller_socket": "/ABS/confirmed-runtime.sock",
  "snapshot_root": "/ABS/private-backups",
  "process_paths": ["/ABS/Clash Verge.app/Contents/MacOS/ACTUAL_EXECUTABLE", "/ABS/actual-running-mihomo"],
  "files": [
    {"role": "merge", "path": "/ABS/clash-data/profiles/Merge.yaml"},
    {"role": "script", "path": "/ABS/clash-data/profiles/Script.js"},
    {"role": "provider", "path": "/ABS/clash-data/profiles/static-egress-provider.yaml"},
    {"role": "bindings", "path": "/ABS/clash-data/profiles.yaml"},
    {"role": "app-settings", "path": "/ABS/clash-data/verge.yaml"},
    {"role": "base-settings", "path": "/ABS/clash-data/config.yaml"}
  ]
}
```

这是配置格式示例，不是已确认的安装路径。若存在额外 DNS 文件或订阅局部扩展，必须为每个文件增加唯一 `role`；不存在的文件不要列入。`process_paths` 必须列全应用和服务模式实际内核进程的可执行文件路径，不能只填显示名称。用户先批准目录，再创建 `snapshot_root`（`0700`）；它必须在应用、数据目录和 Git 仓库之外。脚本不自行寻找或创建安装目录。

服务进程报告的可执行文件路径可能受权限限制或已不在磁盘上；`process_paths` 仅按操作系统报告的原字符串比对，不读取、解析链接或要求文件存在。`mihomo` 则必须指向可以执行的配置校验程序，部署时核对其版本与运行内核一致。Mihomo 可能把 `GEOIP,CN` 的公开响应规范化为 `cn`，必需规则检查按域名/国家码语义忽略大小写；升级前后完整规则基线仍严格比较，不忽略实际策略变化。

在仓库根目录，先将 `SETTINGS` 设置为经核实的本地 JSON 绝对路径。仅当备用 VPN 已真实可用、Clash TUN 已关闭且用户在场时使用 `--rescue-ready`。

```sh
# 仅生成快照，记录返回的 snapshot 绝对路径。
python3 scripts/safe-upgrade.py prepare --settings "$SETTINGS"

# 或在同一次前台运行中，备份后等待用户完成官方升级，最多 10 分钟。
python3 scripts/safe-upgrade.py prepare --settings "$SETTINGS" --wait 600 --rescue-ready

# 将 SNAPSHOT 设置为本次返回的快照绝对路径；升级后可单独只读核验。
python3 scripts/safe-upgrade.py verify --settings "$SETTINGS" --snapshot "$SNAPSHOT"

# 仅在控制面文件丢失、备用通道就绪且应用与内核均已停止时执行。
python3 scripts/safe-upgrade.py restore --settings "$SETTINGS" --snapshot "$SNAPSHOT" --rescue-ready
```

`verify --wait 600 --rescue-ready` 可继续有界等待版本变化；不带 `--wait` 允许升级前预检，但 `upgrade_observed: false` 时不能声称发生过升级。应用版本变化还要求应用 PID 已改变；控制器或进程不明确时停止或等待至超时。输出只有固定结果、快照路径和脱敏策略名；错误不输出配置正文、HTTP 响应正文、Mihomo 诊断或异常堆栈。

`config_verified` 表示本次配置核验通过，`business: pending` 始终保留，真实业务仍需人工验证。退出码 0 表示对应操作完成，1 表示需处理，130 表示用户中断。验证失败不会自动执行恢复；恢复需显式调用，最多尝试一次，且只恢复 `merge`、`script`、`provider` 中确实缺失的文件。其他已登记文件缺失或变化均停止，不自动改绑定、应用设置或选项。

第一版采用严格比较：全部已登记源文件、生成配置的 `dns`/`proxy-providers`/`proxy-groups`/`rules` 区块，以及公开控制器中的完整有序规则和手动策略契约。合法迁移、序列化变化或配置更新也可能要求人工复核，这是停止条件，不是自动认定配置损坏。Mihomo `-t` 使用本机数据目录；所需 GeoData 等必须已就绪。工具不会自行下载修复依赖。

本工具比较的是经审核的升级前基线，不负责发现此前未知的业务域名。完整域名覆盖仍遵循[独立样本验收](../skills/clash-verge-network-config/references/cutover-runbook.md#域名覆盖验收)。文件恢复后的应用启动、源脚本重新生成及网络接管仍使用用户正常操作，不依赖私有重载入口。

离线回归命令：`node --test tests/safe-upgrade.test.cjs`。测试只使用临时文件、假应用/假内核和临时 Unix socket，进程观测用测试替身；尚不能证明真实安装器生命周期、实际系统权限和完整业务恢复。

本地接入已实际完成 `prepare` 与 `verify`：快照包含 43 个已核实源文件，内容校验和私有权限通过；Mihomo `-t`、完整运行规则与手动策略契约核验通过，返回 `config_verified`、`upgrade_observed: false`、`business: pending`。这只证明备份和只读预检可在该 Mac 上执行，不证明升级后的迁移、恢复或完整业务已验收。本地设置、快照及结果记录均在用户批准的仓库外目录，不提交公共仓库。

## 调研依据

当前 2.5.10 的内置[自动备份](https://github.com/clash-verge-rev/clash-verge-rev/blob/v2.5.10/src-tauri/src/core/auto_backup.rs)、[备份范围](https://github.com/clash-verge-rev/clash-verge-rev/blob/v2.5.10/src-tauri/src/core/backup.rs)及[升级实现](https://github.com/clash-verge-rev/clash-verge-rev/blob/v2.5.10/src-tauri/src/core/updater.rs)仅作为调研证据，不作为外部工具的调用协议。采用公开 API 前需按当前 Mihomo 版本核实；本方案不将应用内部实现升级为永久依赖。

已按 Mihomo v1.19.34 核对[公开控制器路由](https://github.com/MetaCubeX/mihomo/blob/v1.19.34/hub/route/server.go)、[规则响应](https://github.com/MetaCubeX/mihomo/blob/v1.19.34/hub/route/rules.go)、[策略查询](https://github.com/MetaCubeX/mihomo/blob/v1.19.34/hub/route/proxies.go)和[配置校验命令](https://github.com/MetaCubeX/mihomo/blob/v1.19.34/main.go)。工具只调用 `GET /version`、`GET /configs`、`GET /rules`、`GET /proxies`，不调用配置或策略写入接口。

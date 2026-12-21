# Clash Verge Network Config

一套经过真实故障与切换验证的 Clash Verge Rev / Mihomo 网络配置方法，目标是让机场只负责提供节点，而业务规则、DNS、静态出口和策略架构保持稳定。

## 适用场景

- 中国大陆服务直连，境外服务走代理。
- 每次只启用一个机场，但需要随时切换机场供应商。
- AI 与重要境外账号优先经过固定静态出口。
- Gemini、Google AI、Antigravity、Claude 的已确认关键域名固定经过静态出口，UDP 被精确拒绝以促使应用回落 TCP。
- 静态出口异常时允许回退当前机场，优先保证 Codex/ChatGPT 可继续工作。
- 希望修改可审查、可验证、可回滚，并尽量不受机场命名和 Clash Verge 升级影响。

## 仓库结构

```text
skills/clash-verge-network-config/
├── SKILL.md                         # Codex Skill 入口
├── agents/openai.yaml               # Skill UI 元数据
├── references/
│   ├── architecture.md              # 解耦架构、规则、DNS 与文件边界
│   ├── cutover-runbook.md           # 实施、切换机场、验收与回滚
│   └── troubleshooting.md           # 故障诊断、踩坑与停止条件
└── assets/templates/
    ├── Merge.yaml                   # 全局 Merge 模板
    ├── Script.js                    # 全局 Script 参考实现
    └── static-egress-provider.example.yaml

docs/project-retrospective.md        # 项目方案、执行经过和经验总结
docs/upgrade-recovery-policy.md      # 安全升级、独立快照与有限恢复
scripts/safe-upgrade.py              # 按需运行，无第三方 Python 依赖
```

## 调用方式

在支持本地 Skill 的 Codex 环境中使用 `$clash-verge-network-config`，例如：

```text
使用 $clash-verge-network-config 审计我当前的 Clash Verge 配置，先给出脱敏现状和回滚方案，不要直接修改运行配置。
```

```text
使用 $clash-verge-network-config 帮我安全切换到另一个机场，保持 Shadowrocket 作为应急通道，并验证静态出口链路。
```

本仓库不会自动安装 Skill，也不会写入运行配置。若要复制到本机 Skill 目录，应先明确安装目录并取得用户许可。

## 安全边界

- 不提交订阅 URL、Clash `secret`、代理认证、token、完整节点配置或未脱敏日志。
- `static-egress-provider.yaml` 永远保留在本机并设置为仅当前用户可读；仓库只提供占位符示例。
- 不直接编辑生成文件 `clash-verge.yaml`。
- HTTP 204、延迟、进程运行和端口开放都不是业务可用证明；真实 ChatGPT、Gemini、Antigravity 和 Codex 交互才是验收依据。
- 切换期间必须保留独立应急通道，并由用户本人在电脑前值守。

## 当前设计摘要

```text
大陆流量 ───────────────────────────────→ DIRECT

受保护 AI 域名的 UDP → REJECT
受保护 AI 域名的 TCP → STATIC-EGRESS → TRANSIT → 当前机场节点

其他境外流量 → FOREIGN → FOREIGN-AUTO
                         ├─ STATIC-EGRESS → TRANSIT → 当前机场节点
                         └─ TRANSIT        → 当前机场出口
```

详细设计见 [architecture.md](skills/clash-verge-network-config/references/architecture.md)，实施步骤见 [cutover-runbook.md](skills/clash-verge-network-config/references/cutover-runbook.md)。

运行 `node tests/static-routing.test.cjs` 可验证 UDP 拒绝、TCP 静态路由、优先级、Claude 子域名及 Codex 回退。测试使用假节点和请求元数据，运行配置仍需 Mihomo 校验与真实业务验收。

## 安全升级工具

使用前阅读[升级策略与本地配置格式](docs/upgrade-recovery-policy.md#已实现工具的用法)。工具提供 `prepare`、`verify`、`restore`，备份成功后由用户执行官方升级，再有界等待并只读核验；不依赖 Clash Verge 私有更新机制、不常驻、不自动切换网络。恢复只补回确认缺失的控制面文件，必须停止应用和内核；现存文件变化转人工复核。

工具已通过临时副本测试，并在用户批准目录完成 Mac 本地配置、真实快照和只读预检；尚未真实升级或恢复演练。其他机器的安装和备份目录仍须用户明确确认。运行 `node --test tests/safe-upgrade.test.cjs` 验证工具；配置通过仍需新 Codex 请求及其他真实业务验收。

## 域名遗漏检查

在仓库根目录运行以下命令。第一项独立检查模板，第二项检查本机脚本，最后一项读取实际生成的配置和指定日志。

```sh
C="$HOME/Library/Application Support/io.github.clash-verge-rev.clash-verge-rev"
node tests/static-routing.test.cjs
node tests/static-routing.test.cjs "$C/profiles/Script.js"
node --test tests/audit-domains.test.cjs
node tests/audit-domains.cjs "$C/clash-verge.yaml" ~/Library/Logs/Antigravity/*.log ~/.gemini/antigravity/log/*.log
```

每款应用分别传入自己的日志，也可以用 `-` 读取标准输入中已筛选的连接主机名。检查范围限定为脚本列出的服务域名家族。输出计数为出现该域名的行数，无法证明请求成功或实际出口。缺少样本时用新会话核对连接。不要传入聊天记录或凭据文件。

- `tests/required-hosts.json` 独立维护业务验收样本。新增域名先依据实际调用或官方服务入口确认，不能从生成脚本复制整张清单。
- `missing` 和 `incomplete` 表示缺少必需规则或 UDP 保护，`review` 表示发现待人工复核的域名。以上返回 1。没有样本、文件不可读或配置格式不符返回 2。
- `covered` 表示规则已配对。共享域名 `shared` 单独列出。Google 用户信息、日志上报、更新下载及连通性检查沿用既有分流，避免影响其他应用。只出现于程序字符串的候选项不能单独证明业务调用。
- 为每款应用分别检查登录、模型列表和真实回复使用的新连接。核对 TCP 命中静态策略，不能只看自动回退组当下选中的节点。Codex 的 TCP 仍按 `FOREIGN` 分流，另行验证新请求。

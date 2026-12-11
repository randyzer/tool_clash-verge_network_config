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

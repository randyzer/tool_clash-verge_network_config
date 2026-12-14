# Clash Verge 静态出口项目复盘

> 本文整理自 2026-12-02 至 2026-12-03 的真实设计、实施、失败恢复和机场切换过程。为适合公开复用，机场名、订阅 UID、节点认证、静态代理凭据、用户目录和内部扩展文件名均已脱敏。

## 1. 最终需求

项目的核心并不复杂：

1. 微信、小红书、抖音、哔哩哔哩、飞书大陆域名、WorkBuddy 等中国大陆服务优先直连。
2. X、Instagram、Threads、Lark 国际域名及其他境外服务走代理。
3. ChatGPT、Codex、Gemini、Antigravity 和重要境外账号优先使用固定静态出口。
4. 链路为“当前机场节点 → 静态出口 → 目标服务”。
5. 静态出口异常时允许临时回退当前机场，优先保证 Codex/ChatGPT 连续可用。
6. 每次只启用一个机场；切换机场只是更换上游节点供应商。
7. 业务规则、策略名和 DNS 不依赖机场名、机场策略组或节点名。
8. 失败时可以迅速恢复原方案，实施期间 Codex 必须有独立恢复通道。

额外约束：只保留全局 `Merge.yaml`、本地静态 provider、全局 `Script.js` 三个核心产物；不建设能力探测平台、六订阅流水线、测试框架、渲染器或守护进程。

## 2. 从复杂设计收敛到最小架构

早期设计曾考虑：

- 将六个机场同时汇总到一个节点池。
- 为 OpenAI 与 Google AI 建立多套专用策略组。
- 按节点名中的 GPT/AI/Gemini 关键词筛选节点。
- 建立外部能力探测、缓存、复测和失败关闭平台。
- 编写 Node/Ruby 测试框架、渲染器和六订阅离线流水线。

这些方案并非完全错误，但超出了实际问题：用户一次只使用一个机场，主要目标是稳定业务规则和固定静态出口，而不是建设网络调度平台。

最终收敛为：

```text
当前订阅只提供节点
        ↓
TRANSIT（人工选一个候选）
        ↓
STATIC-EGRESS（通过 TRANSIT 拨号）
        ↓
FOREIGN-AUTO（静态优先、机场回退）
        ↓
FOREIGN（所有境外规则唯一入口）
```

该结构把机场差异限制在 `TRANSIT` 节点集合中。规则、DNS、策略名和静态出口不随机场变化。

## 3. 为什么最终不拆 AI 策略组

OpenAI 与 Google AI 的确可能具有不同节点能力，但在当前项目中：

- 二者正常时使用同一静态出口。
- 静态出口故障时，用户首先要保证 Codex 能继续工作。
- 拆分两套策略不会提升静态出口能力，反而增加规则、UI 操作和验收路径。

因此所有境外业务统一引用 `FOREIGN`。节点能力差异不在规则层编码，而在切换时记录：机场直出能支持哪些服务、作为静态中转能支持哪些服务。

## 4. 三层解耦

### 4.1 业务规则层

只出现稳定策略名：`DIRECT` 和 `FOREIGN`。规则中不出现机场名、节点名或机场原有策略组。

### 4.2 策略层

固定四组：

- `TRANSIT`：当前机场的人工候选。
- `STATIC-EGRESS`：本地静态 provider。
- `FOREIGN-AUTO`：静态优先、机场回退。
- `FOREIGN`：业务总入口和人工覆盖点。

### 4.3 节点适配层

只读取当前订阅真实节点，并过滤明显的流量、套餐、到期、官网等伪节点。它不判断 AI 能力，也不汇总其他机场。

## 5. 规则与 DNS 的关键决定

### 规则顺序

1. 私有网络和精确本地 App → `DIRECT`。
2. OpenAI、Google AI、境外社交、Lark 国际域名 → `FOREIGN`。
3. 飞书大陆域名、大陆核心 App → `DIRECT`。
4. `GEOSITE,cn` 与 `GEOIP,CN` → `DIRECT`。
5. 其他境外与最终 `MATCH` → `FOREIGN`。

AI 和国际域名位于大陆分类之前，防止共享 CDN 或 GeoSite 误判。

### 应用规则

- WorkBuddy 的主进程名是通用 `Electron`，必须使用 App 路径正则，不能直连所有 Electron。
- Lark 本机进程显示为 Feishu，但不能按整个进程直连，否则 Lark 国际请求也会直连。
- 本机 GeoData 不支持 `GEOSITE,wechat`，最终使用 WeChat App 路径、`wechat.com`、`weixin.com`，其余请求交给大陆分类兜底。

### DNS

- 保留 fake-ip，开启 `respect-rules`。
- 第一阶段关闭 IPv6 与 `prefer-h3`。
- 大陆/私有域名使用大陆 DNS 并直连。
- 境外域名使用海外 DoH 并遵循 `FOREIGN`。
- 独立 `proxy-server-nameserver` 防止代理服务器域名解析循环。
- 不采用订阅注入的不可审计 DNS。

## 6. 实施计划如何被修正

### 6.1 删除“预览 Script”

同一个 Script 同时负责组、规则和 DNS，设计预览模式会迫使实施时反复修改 Script。最终做法是只保留一个最终版，让 Clash Verge 在 TUN 关闭时生成真实最终配置。

### 6.2 删除“离线渲染器”假设

`verge-mihomo -t` 不会执行 Clash Verge JavaScript。复制 Merge、Script 和 provider 到临时目录并不能生成真实 `clash-verge.yaml`。最终改为：

1. 应急 VPN 在线，Clash TUN 关闭。
2. 一次写入三个最终文件。
3. 通过 Clash Verge 当前版本的真实 UI 重新应用配置。
4. 对真实生成文件运行 Mihomo 检查。

### 6.3 只处理实际冲突的局部扩展

当前订阅有五类扩展，但只有 Rules 有三条实际内容；其他 Merge、Script、Proxies、Groups 为空或无操作。最终只清空冲突 Rules，保留其他扩展和原文件。

### 6.4 明确 UI 路径

计划最初写了不存在的“编辑扩展”和“页面顶部重新激活”。真实版本可验证的入口是订阅卡片菜单中的“编辑规则”和“使用”。如果当前版本不允许重新“使用”，计划要求立即停止，而不是重启 Clash 或猜入口。

## 7. 关键事故与踩坑

### 事故一：Clash TUN 接管后整机断网

候选节点看似存在、核心运行、端口开放，但 Shadowrocket 断开后整机流量被不可用节点接管，Codex 长时间卡死。用户手动换节点才恢复。

教训：进程、端口、204 和延迟都不能证明 Codex 可用。上线门槛必须包含一条新的 Codex 完整回复。

### 事故二：串行切换产生断网空窗

先断开 Shadowrocket，再开启 Clash TUN，中间的空窗足以让 Codex 断开超过 15 秒。

修正：在一个连续操作窗口中先开启 Clash TUN，立即断开 Shadowrocket，中间不探测、不等待。

### 事故三：双隧道破坏 Google AI

Shadowrocket 与 Clash TUN 同时保持开启时，普通网络可能仍然工作，但 Gemini 和 Antigravity 失败。

修正：只允许最小重叠，不允许两个隧道长期并存。

### 事故四：按健康检查选择的节点不可用于真实业务

某些节点显示延迟或成功 HTTP 响应，但 Codex 无法维持连接；套餐伪节点也可能返回快速网页。

修正：过滤元数据节点，`TRANSIT` 人工选择；真实业务通过后才记录能力。

### 事故五：机场直出失败不等于静态中转失败

第二机场候选可访问普通网页、ChatGPT 和 Codex，但 Gemini、Antigravity直出失败。如果立即判定节点完全不合格，就会错过可用链路。

继续将 `FOREIGN` 锁定 `STATIC-EGRESS` 后，普通网页、ChatGPT、Gemini、Antigravity 和 Codex 全部通过。结论是：

- 该节点可作为静态出口前置中转。
- 静态出口故障回退到机场直出时，Google AI 不保证可用。
- ChatGPT/Codex 直出已通过，可满足最优先的连续性目标。

### 事故六：GeoSite 分类与本机数据不一致

`GEOSITE,wechat` 在本机校验失败。最终没有升级 GeoData 或下载规则，而是使用本机 App 证据和既有域名规则完成最小修复。

### 事故七：旧故障目录污染新方案

旧 Script 仍包含已废弃的 `TRANSIT-AUTO` 和 `url-test`。若直接复制，会重新引入自动选错节点的问题。

修正：明确最终 Script 的唯一依据是已批准架构与当前必须保留的行为；故障目录不能作为代码来源。

### 事故八：日志泄露订阅 token

早期诊断曾把一行未脱敏日志带到终端输出。之后所有日志读取必须先脱敏，且建议轮换对应 token。

教训：不是只有配置文件才有秘密；日志、命令参数、备份和 Git diff 都需要扫描。

## 8. 调试手段的有效性排序

从高到低：

1. 目标应用真实完整交互。
2. 代理页当前策略选择和实际分支。
3. Clash Verge 生成的最终配置与 Mihomo 校验。
4. 脱敏连接日志和命中记录。
5. HTTP 204、延迟、端口和进程。

该排序解决了两个常见争议：

- UI 健康检查显示 `Error`，但所有真实业务正常时，不应立刻大范围改配置。
- curl 在 Shadowrocket/系统代理/TUN 下可能与浏览器走不同路径，不能单独否定真实应用结果。

## 9. 回滚与救援

固定救援条件：Codex 持续重新连接超过 15 秒，或同一步骤连续重连两次。

固定顺序：

1. 用户连接 Shadowrocket。
2. 确认 Codex 恢复。
3. 停止所有自动操作。
4. 关闭 Clash TUN。
5. 再决定恢复单文件还是整个配置快照。

回滚不能依赖 Codex 在线，也不能在 Codex 离线时继续切节点、重载或根据本地命令猜测已经恢复。

## 10. 最终真实验收

初次机场完成：

- 大陆核心应用正常。
- 普通境外网页、ChatGPT、Gemini、Codex 正常。
- 静态出口链路通过。
- Codex 文件上传、长任务和流式交互通过。
- Antigravity 项目与 Agent 请求通过。

切换到另一机场后：

- 候选 1 无法维持 Codex，淘汰。
- 候选 2 直出支持普通网页、ChatGPT、Codex，不支持 Gemini/Antigravity。
- 候选 2 作为静态出口中转时，全部核心服务通过。
- 最终状态为 `FOREIGN=FOREIGN-AUTO`，实际优先 `STATIC-EGRESS`。

没有主动模拟静态出口故障。该测试会制造断线风险，只有用户以后单独批准才执行。

## 11. 后续维护原则

- 当前稳定配置先观察 24–48 小时。
- Shadowrocket 应用保持可随时启动，VPN 平时断开。
- 切换机场时只重复：审计局部 Rules → 选候选 TRANSIT → 验机场直出 → 验静态链路 → 恢复 FOREIGN-AUTO。
- 记录直接能力与静态中转能力，不用单一“节点可用/不可用”标签覆盖差异。
- Clash Verge/Mihomo 升级后重新生成真实配置并做代表性业务验证。
- 不因一次故障重新引入六机场池、能力平台、守护进程或复杂自动化。

## 12. OAuth QUIC 直连事件

后续任务报告美国节点和 TUN 已开启，但 OpenAI OAuth 仍直连，并把原因归于 rule 模式。运行时核对发现，OpenAI 域名规则顺序正确，普通 TCP 流量正常走代理，异常集中在 `auth.openai.com` 的 UDP 443 请求。

异常连接显示空命中规则、`chains=[DIRECT]` 和实际收发数据。静态 SOCKS5 出口设置了 `udp: false`。结合 Mihomo 对“不支持 UDP 的代理继续向下匹配”的机制，根因定位到 QUIC 与静态出口的 UDP 能力不匹配。[Mihomo 路由规则](https://wiki.metacubex.one/en/config/rules/#priority)

最小修复是在 OpenAI 域名规则之前增加 `AND,((DOMAIN,auth.openai.com),(NETWORK,UDP)),REJECT`，让浏览器回落 TCP。回归要检查新连接的协议、`DomainSuffix/openai.com` 命中和实际代理链，并确认新请求没有 UDP 直连。静态出口与机场回退分支应分别记录，已有连接可能沿用创建时的出口。

本次经验进一步明确，节点位置、TUN 开关和路由模式不足以解释单个请求的路径。协议、代理 UDP 能力、运行时命中与代理链能形成完整证据。修复范围限定到已复现主机，保留其他服务的 UDP 能力与原有业务规则。

## 13. Gemini 区域错误与固定静态路由（2026-12-11）

Gemini Mac App 提示区域不可用（1060）。现场发现网页和 API 请求走静态出口，但 `robinfrontend-pa.googleapis.com` 的旧长连接仍使用机场回退出口。静态出口曾短暂探测失败，恢复后的策略组选项没有迁移已建立连接。该机场先前已验证无法可靠支持 Google AI。

锁定静态出口并重开 App 后，Gemini 真实回复恢复。随后按用户批准的方案，将现有 19 条 Google AI 精确域名规则改为 `STATIC-EGRESS`，补充 `geminiweb-pa.clients6.google.com` 与 `gemini.gstatic.com`，并恢复 `FOREIGN=FOREIGN-AUTO`。新测试回答成功，核心请求的运行链为静态节点和静态策略组，Codex/ChatGPT 的自动回退得以保留。

机场和静态路径各 18 次短时探测全部成功，仍缺少此前静态链路失败的底层错误证据。最终策略按已验证服务能力处理回退边界，静态链路故障时 Google AI 等待恢复，Codex/ChatGPT 可继续回退机场。

## 14. 完整静态出口约束与 UDP 回归（2026-12-11）

Gemini 再次失败时抓到 `gemini.google.com` 的 UDP 443 连接走 `DIRECT`。结合运行内核 v1.19.34 的源码，确认静态策略因不支持 UDP 而被跳过，后续规则同样被跳过后触发默认直连。此前的静态域名修复只验证了 TCP 成功，未验证不支持协议时的行为，同时漏配 Claude 专用规则。

最终改为单一 `STATIC_DOMAIN_MATCHERS` 清单，为已确认的 Gemini、Google AI、Antigravity、Claude API/认证/内容域名生成 UDP 拒绝和 TCP 静态路由配对，共 44 个匹配项。它们位于普通应用直连和地理分类之前，保留局域网回调和 Codex/ChatGPT 的自动回退。新域名依据官方网络清单或运行连接继续补充。[Claude 网络要求](https://code.claude.com/docs/en/network-config#network-access-requirements)、[Antigravity 网络清单](https://antigravity.google/docs/enterprise/#network-allowlists-and-mtls-endpoints)

新增可直接由 Node 运行的回归脚本。旧脚本复现 Gemini UDP 默认直连，新脚本通过规则配对、协议落点、优先级、Claude 后缀边界和 Codex 回退检查。真实最终配置通过 Mihomo 校验，实际内核的 44 个独立源端口 UDP 探针全部命中拒绝规则，未观察到受保护域名直连。

经验修正为：静态策略名表达出口选择，完整约束还必须覆盖协议能力和失败落点。TCP 成功不足以证明 UDP 不会绕行。域名路由检查、真实协议探针和已登录业务回答应分别验证并如实记录，不能互相替代。

## 15. 域名覆盖缺口与独立验收样本（2026-12-14）

Antigravity 报 HTTP 400 `FAILED_PRECONDITION` 地区不支持。排查发现 `daily-cloudcode-pa.googleapis.com`、`aicode.googleapis.com` 实际走 `GeoSite → FOREIGN → FOREIGN-AUTO`，没有命中专用静态规则。前者在 12 月 11 日 10:08 的 CLI 日志中已出现，但未被反查纳入保护清单。

此前提交的 44 项配对与 UDP 验证对受测条目有效，不能作为服务域名完整性的证据：测试遍历生成器已有清单，自然无法发现清单之外的请求。故障当时实际出口没有留存，因此本次确认的是覆盖缺口和回退风险，不能把 HTTP 400 直接归因于机场回退。

本轮最小修复增加两个实际接口，以及 `enterprise.gemini.google.com`、`antigravity.google.com` 两个精确入口，运行与模板均为 48 项。共享的 `www.googleapis.com`、`play.googleapis.com` 保留原策略，未扩张整个 Google 域名家族。新增独立维护的 `tests/required-hosts.json`、日志主机审计脚本及其测试；脚本仅输出域名、规则配对状态与出现行数，不保存或输出原始日志。

本轮运行验证记录与其边界：

| 项目 | 记录 | 不能据此证明 |
|---|---|---|
| 真实最终配置 | Mihomo 校验通过 | 每款服务均能使用 |
| UDP | 48 个独立源端口均命中拒绝，受测直连为 0 | 未观察到的域名也受保护 |
| Gemini、Antigravity、Claude TCP | 均见新 TCP 静态链 | 三款已完成登录与完整回答 |
| 完整登录业务 | 这轮三款完整对话回执未取得，待补 | 不能沿用前轮成功当成本轮通过 |
| Codex | 新 TCP 保留 `FOREIGN-AUTO`，记录过两个分支 | 自动回退永远可用；本轮未主动断网 |

另有既存 `api.openai.com` UDP 直连，但缺少进程或会话归属，不能认定来自 Codex，故没有据此修改 OpenAI 策略。本次仓库收尾只整理文档与测试，没有再次切换网络或执行故障模拟。

后续验收分为三个独立问题：规则生成是否正确、实际调用域名是否覆盖、已登录业务是否成功。每款应用分别采集登录、模型列表、完整回复对应的新连接，把未知主机反查到规则。程序字符串只作线索；缺少样本、登录态或完整回复时明确记为待验收。规则审计返回成功只说明有限范围的配对检查通过，不能替代运行链路或用户业务回执。

## 16. 可复用结论

1. 最可靠的解耦不是更多策略组，而是稳定策略名和严格文件边界。
2. 机场直出能力、静态中转能力和健康检查是三种不同事实。
3. 网络控制面上线必须以真实业务为门槛，不能以进程和 204 代替。
4. 独立应急通道和人工值守，比复杂自动恢复更适合小型本机网络改造。
5. 最小变更的含义是只改必要文件和冲突扩展，不是省略备份、验收和回滚。
6. 公开 Skill 和文档应保留决策、证据与停止条件，但删除机场身份、订阅标识、凭据和个人路径。
7. 配置清单自测、独立业务样本、实际日志反查与完整登录交互必须分别验证；缺样不能当通过，当前策略选择不能补作历史出口证据。

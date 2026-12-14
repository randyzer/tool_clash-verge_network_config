# 故障诊断与经验教训

## 诊断原则

先写清四件事：

1. **症状**：哪个真实应用失败，何时开始，当前两类 VPN/TUN 状态是什么。
2. **假设**：一次只验证一个可能原因。
3. **证据**：优先使用真实业务、生成配置、策略组选择和脱敏日志。
4. **最小修复**：不要在网络不稳定时顺带改 DNS、规则、节点和应用设置。

每个实验都要有停止条件。涉及接管网络时，15 秒救援优先于继续采集证据。

## 常见陷阱表

| 现象/误判 | 根因或风险 | 正确做法 |
|---|---|---|
| Mihomo 进程运行、端口开放，所以 Codex 正常 | 本地状态不证明到服务端的真实会话可用 | 用户发送一条新 Codex 请求并看到完整回复 |
| HTTP 204 成功，所以节点支持所有 AI | 204 只证明测试 URL 的基础连通性 | 分别验证 ChatGPT、Codex、Gemini、Antigravity |
| 节点名包含 GPT/AI/美国，所以能力可靠 | 名称不是实际出口、协议或服务能力证据 | 真实接管后按服务记录能力 |
| `url-test` 自动选出的节点一定能转发 | 套餐/流量伪节点可能返回快速 HTTP 200 | 过滤元数据节点；承担 Codex 的节点人工选择和验收 |
| 把六个机场节点放入同一池更稳定 | 增加耦合、状态和排障复杂度 | 每次只激活一个机场，切换供应商时重复短流程 |
| 按 `PROCESS-NAME,Electron` 直连某 App | 会把其他 Electron App 一并直连 | 用 `PROCESS-PATH-REGEX` 精确限定 App 包路径 |
| 按 Lark/Feishu 整个进程直连 | Lark 国际请求也会被直连 | 大陆飞书与国际 Lark 按域名拆分 |
| `GEOSITE,wechat` 理应存在 | 本机 GeoData 可能没有该分类 | 用精确 WeChat 路径和已证实域名；不要现场升级数据源 |
| 全局 Script 已写入，订阅规则不会再影响 | 局部扩展可能在全局扩展之后覆盖 | 审计 Merge/Script/Rules/Proxies/Groups，只停用实际冲突项 |
| 直接修改 `clash-verge.yaml` 最快 | 它是生成文件，会被下一次应用覆盖 | 修改三个核心源文件，让 Clash Verge 重新生成 |
| 把源文件复制到临时目录后 `mihomo -t` 就算完整验证 | Mihomo 不执行 Clash Verge JavaScript | 用 Clash Verge 在 TUN 关闭时生成真实最终文件，再校验 |
| 先断开应急 VPN，再慢慢开启 Clash TUN | 会产生整机无网络空窗，Codex 可能卡死 | 在一次连续操作中先开 Clash TUN，再立即断开应急 VPN |
| 两个 TUN 同时保持开启更保险 | 路由/DNS 冲突可能让 Gemini、Antigravity失效 | 只允许极短最小重叠，不做中间探测或等待 |
| 命令行 curl 失败，所以浏览器也失败 | 应急 VPN、系统代理和 TUN 下的路径可能不同 | 以真实目标应用为主，curl 只做辅助证据 |
| UI 健康检查显示 `Error`，必须立即切换 | 单次探测可能误判，真实业务仍可能正常 | 先确认当前真实业务；正常则记录观察，不连续改配置 |
| 机场直出 Gemini 失败，所以不能做静态中转 | 直接出口能力与到静态代理的链路能力不同 | 再锁定静态出口验证完整链路，分别记录两种能力 |
| 全局拒绝 UDP 443 能修 Google AI | 会影响大陆 QUIC、视频、通话和其他业务 | 只有日志证明稳定 QUIC 问题后，对准确域名做窄规则 |
| 失败后继续自动试第三、第四个节点 | 可能反复打断 Codex，扩大事故 | 恢复应急通道后停止，由用户决定是否开始新一轮 |

## 真实事故与最小修复

### 1. TUN 接管后整机断网

**症状：** Clash 显示核心运行、TUN 开启，但 Codex 长时间重新连接，整机无法访问网络。

**错误判断：** 本地命令还能执行，因此认为 Codex 在线。

**修复：** 用户连接独立应急 VPN，确认 Codex 恢复，再关闭 Clash TUN。原候选不得标记为已验证。

**教训：** 控制面存活与数据面业务可用是两回事。

### 2. 双隧道导致 Google AI 失败

**症状：** 应急 VPN 和 Clash TUN 同时开启，普通网络可能仍可用，但 Gemini、Antigravity失败。

**修复：** 只保留一个长期接管者。切换时用一次最小重叠操作消除空窗，随后立即断开旧隧道。

### 3. 候选机场直出不支持 Google AI

**症状：** 普通网页、ChatGPT、Codex 正常，Gemini 显示地区不可用或 Antigravity 请求失败。

**错误结论：** 该节点完全不合格。

**最小修复：** 保留其作为候选 `TRANSIT`，将 `FOREIGN` 锁定 `STATIC-EGRESS` 后再次验证。若全部 AI 服务通过，可把它用于静态中转，但记录回退到机场直出时 Google AI 不保证可用。

### 4. 不受支持的 GeoSite 分类导致配置校验失败

**症状：** `verge-mihomo -t` 报某分类不存在。

**修复：** 根据本机 App 路径和已有规则证据，改用精确进程路径与域名。出现下一个未知分类时停止，不连续猜改、不下载新规则、不临场升级 GeoData。

### 5. UI 入口与文档假设不一致

**症状：** 计划写了“编辑扩展”或“重新激活”，当前版本只有订阅卡片菜单中的“编辑规则”“使用”。

**修复：** 以本机版本的真实 UI 为证据写明入口。若已激活订阅无法再次“使用”且生成文件不变化，停止，不通过重启 Clash 绕过。

### 6. 旧故障目录中的 Script 被误当成最终来源

**风险：** 旧 Script 仍含 `TRANSIT-AUTO`、`url-test` 或已废弃逻辑，复制后会恢复耦合和自动选错节点。

**修复：** 最终 Script 的来源必须是已批准架构和当前需要保留的行为；故障目录最多作为恢复证据，不能直接复用代码或凭据。

### 7. OpenAI OAuth 在规则模式下通过 QUIC 直连

复现时 TUN 已开启，`DOMAIN-SUFFIX,openai.com,FOREIGN` 位于大陆规则之前。`auth.openai.com` 的运行时连接却显示 `network=udp`、目标端口 443、空 `rule`/`rulePayload` 和 `chains=[DIRECT]`，并有真实收发数据。普通 TCP OpenAI 流量能正常命中代理规则。

静态 SOCKS5 出口设置了 `udp: false`。Mihomo 路由文档说明，UDP 请求遇到不支持 UDP 的代理会继续向下匹配。本次证据指向 OAuth QUIC 与出口 UDP 能力不匹配，最终形成直连。排障时应同时检查协议、命中规则、代理链和出口能力。[Mihomo 路由规则](https://wiki.metacubex.one/en/config/rules/#priority)

在 `DOMAIN-SUFFIX,openai.com,FOREIGN` 之前加入精确规则，让浏览器回落 TCP。

```javascript
"AND,((DOMAIN,auth.openai.com),(NETWORK,UDP)),REJECT",
```

应用后检查目标规则恰好一条并位于 OpenAI 域名规则之前，再对真实最终配置执行 Mihomo 校验。创建专用后台页访问 `https://auth.openai.com/choose-an-account`，仅观察页面和连接。验收要求新连接为 TCP 443，`rule=DomainSuffix`、`rulePayload=openai.com`，代理链包含静态出口和业务策略组，且新请求没有 UDP 直连。若回归连接使用 `TRANSIT`，应记录自动回退状态，并在静态链路恢复后用新连接复核。

此修复仅拒绝指定 OAuth 主机的 UDP。全局封锁 UDP 443 会扩大到视频、通话等其他业务。`udp: true` 必须以代理服务真实能力为依据，修改声明无法赋予代理 UDP 支持。切换 global 会改变全部规则行为，也无法证明当前出口可承载 QUIC。

服务模式下，本地控制器实际 socket 可能与生成配置记录不同。以运行进程参数确认实际入口。读取 `/connections` 时先处理 HTTP chunked 编码，再解析 JSON，只输出目标主机的安全字段。解码异常时抑制响应正文，避免错误信息带出其他连接、IP 或节点数据。

### 8. Gemini 区域错误 1060 与旧回退连接

静态出口探测短暂失败后，`FOREIGN-AUTO` 可回退机场。静态出口恢复时，Gemini 的已建立长连接可能继续使用机场出口。若该机场已证实不支持 Google AI，App 可提示区域不可用。检查 `robinfrontend-pa.googleapis.com` 等核心接口的连接建立时间和实际代理链，不能仅查看策略组当前选择。

本次将现有 Google AI 精确域名规则固定为 `STATIC-EGRESS`，补充已观察到的 Gemini 网页接口与资源域名，同时将 `FOREIGN` 恢复为 `FOREIGN-AUTO`，保留 Codex/ChatGPT 回退。重建 Gemini 连接后，真实回答成功且核心请求直接命中静态出口。静态出口故障时 Google AI 暂时不可用，待链路恢复后重试。

短时对比中机场和静态路径各 18 次探测均成功，历史探测失败的底层原因仍未查明。这项修复防止 Google AI 回退到能力不匹配的机场出口，不能将其视作静态链路稳定性的保证。系统代理经过本地转发程序时，Clash 进程字段可能显示转发程序名，应结合 App 本地连接与目标域名判断归属。

### 9. 静态路由被不支持的 UDP 跳过，最终默认直连

后续复现显示 `gemini.google.com` 使用 UDP 443，运行规则指向 `STATIC-EGRESS`，但连接的规则字段为空且代理链为 `DIRECT`，并存在实际数据传输。静态 SOCKS5 节点设置了 `udp: false`。

在实际运行的 Mihomo v1.19.34 中，`match()` 遇到 UDP 且目标 adapter 不支持 UDP 时执行 `continue`。`select` 将 UDP 能力委托给当前节点，`fallback` 将其委托给当前健康节点。后续 `FOREIGN` 和 `MATCH` 也可能因为同一能力限制被跳过。遍历结束后函数返回 `proxies["DIRECT"], nil, nil`，形成空规则字段的默认直连。[选路源码](https://github.com/MetaCubeX/mihomo/blob/v1.19.34/tunnel/tunnel.go#L684)、[Selector UDP 能力](https://github.com/MetaCubeX/mihomo/blob/v1.19.34/adapter/outboundgroup/selector.go#L42)、[Fallback UDP 能力](https://github.com/MetaCubeX/mihomo/blob/v1.19.34/adapter/outboundgroup/fallback.go#L66)

前一版只固定了域名的策略名，验收侧重 TCP 成功，遗漏了协议不支持时的落点。审计还发现 Claude 没有专用静态规则。完整修复以 `STATIC_DOMAIN_MATCHERS` 统一管理已确认域名，为每项生成下列配对，并置于普通应用直连与地理规则之前。

```text
AND,((DOMAIN,example-ai.example),(NETWORK,UDP)),REJECT
DOMAIN,example-ai.example,STATIC-EGRESS
```

该机制同时支持 `DOMAIN-SUFFIX`，确保 Claude 认证、API、内容子域名沿用同一策略。UDP 被明确拒绝后，支持协议降级的客户端可重试 TCP。静态链路连接失败时，受保护的 TCP 请求保留错误或等待恢复，Codex/ChatGPT 继续使用各自的回退策略。

回归脚本 `tests/static-routing.test.cjs` 对旧脚本复现 `DIRECT`，对新脚本验证每个保护项的 TCP/UDP 落点、优先级、后缀边界、去重与 Codex 回退。实际内核另用独立 UDP 源端口测试全部 44 个匹配项，44 个拒绝规则均产生命中，受保护域名直连连接数为 0。共享一个 UDP 源端口的首轮探针只命中部分规则，原因是复用了 UDP 会话，因此后续真实探针必须隔离源端口。

已确认域名清单与协议测试不能替代已登录 App 的回答验证。分别记录规则加载、实际 UDP 拒绝、TCP 静态代理链、账号会话四类结果。发现缺少 App 或登录态时，保留该项待验收并说明具体原因。

### 10. 清单全通过，反重力仍报地区限制

`Agent execution terminated due to error` 只说明任务中断。展开调试信息，若同时出现 HTTP 400、`FAILED_PRECONDITION` 和 `User location is not supported`，可以确认这次请求被地区检查拒绝。没有同时段的连接记录时，不能据此断言发生了回退、IPv6 泄漏或账号异常。

| 现象 | 下一步 |
|---|---|
| 清单内的协议测试全部通过 | 独立提取每款应用的新连接主机名，对照真实生成文件做[域名覆盖验收](cutover-runbook.md#域名覆盖验收)。|
| 链中有静态出口，同时有 `FOREIGN-AUTO` | 查看 `rule` 和 `rulePayload`。如果命中通用 GeoSite，静态出口只是当前选择。|
| 已有相似域名规则 | `cloudcode-pa.googleapis.com` 不匹配 `daily-cloudcode-pa.googleapis.com`，`businessaicode.googleapis.com` 也不匹配 `aicode.googleapis.com`。逐个核对实际主机名。|
| 只发现程序常量或共用域名 | 先分辨模型、登录、更新、遥测和其他应用请求。避免整段固定 `googleapis.com`，也不要从未知进程的 OpenAI UDP 连接推断 Codex 直连。|
| 缺少登录态、日志或新连接 | 分应用标记待验收。旧连接、单次成功、清单大小均不能替代缺失的证据。|

## 脱敏读取日志

不要直接输出完整日志。先通过白名单提取时间、级别、组件、错误类别和不含查询参数的主机名，再屏蔽：

- `token`、`secret`、`password`、`username`。
- `Authorization`、Cookie、订阅 URL 查询串。
- 代理节点 server/port/UUID/密钥组合。

如果日志中已经出现凭据，停止复制该行，记录“发现凭据泄露”，并建议用户在服务商后台轮换。

## 证据优先级

从高到低：

1. 用户在目标应用中的完整成功交互。
2. Clash Verge 代理页中当前策略选择和实际分支。
3. 真实生成的最终配置与 Mihomo 校验。
4. 脱敏连接日志和目标域名命中记录。
5. HTTP 204、延迟、端口、进程状态。

低优先级证据不能推翻高优先级的真实业务结果，也不能替代首次上线门槛。

## 停止条件

出现任一情况立即停止扩大变更：

- Codex 超过 15 秒持续重连或连续重连两次。
- Mihomo 拒绝配置、循环重启或策略引用不完整。
- 应急 VPN 本身未经真实业务验证。
- 不确定哪个隧道正在接管。
- 新订阅的局部扩展作用不明确。
- 读取可能暴露秘密，且无法先安全脱敏。
- 当前版本没有可靠的配置应用入口。
- 同一轮已经连续失败两个候选节点。

恢复独立通道并确认 Codex 在线后，报告事实、实验和最小下一步，不在故障状态下重新设计整个系统。

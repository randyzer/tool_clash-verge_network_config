# 解耦架构与配置边界

## 1. 设计目标

机场是可替换的节点供应商，不应控制业务规则、DNS、稳定策略名或静态出口。每次只激活一个机场；切换机场只替换 `TRANSIT` 的候选节点集合。

核心需求：

- 中国大陆服务优先 `DIRECT`。
- 普通境外服务和 OpenAI 引用 `FOREIGN`，Gemini、Google AI、Antigravity、Claude 的已确认关键域名固定引用 `STATIC-EGRESS`，对应 UDP 先由精确规则拒绝。
- `FOREIGN` 正常优先固定静态出口。
- 静态出口基础连通性失败时，可回退当前机场以优先维持 Codex/ChatGPT。
- 修改失败可恢复到实施前状态，且回滚不依赖 Codex 在线。

## 2. 数据路径

```text
中国大陆流量 ─────────────────────────────→ DIRECT

受保护 AI 域名 UDP → REJECT
受保护 AI 域名 TCP → STATIC-EGRESS → TRANSIT → 当前机场节点 → 固定静态出口

其他境外流量
   ↓
FOREIGN（select，人工控制总入口）
   ↓ 默认选择
FOREIGN-AUTO（fallback）
   ├─ STATIC-EGRESS（select/use provider）
   │       ↓ provider override.dialer-proxy
   │    TRANSIT（select）
   │       ↓
   │    当前机场节点 → 固定静态出口 → 目标服务
   │
   └─ TRANSIT → 当前机场出口 → 目标服务
```

`FOREIGN` 同时暴露 `FOREIGN-AUTO`、`STATIC-EGRESS`、`TRANSIT`：

- 日常：`FOREIGN-AUTO`。
- 登录、改密、支付等高敏操作：人工锁定 `STATIC-EGRESS`，避免会话期间公网 IP 自动变化。
- 服务级故障排查：人工锁定 `TRANSIT` 或 `STATIC-EGRESS`，分别验证两条路径。

## 3. 控制面

只保留三个核心产物：

| 文件 | 职责 | 不应包含 |
|---|---|---|
| 全局 `Merge.yaml` | 注册本地 `STATIC-EGRESS-PROVIDER`，保留既有全局行为 | 静态代理凭据、整个机场节点列表 |
| 本地 `static-egress-provider.yaml` | 保存唯一静态代理及认证信息 | 业务规则、机场组名；不得进入 Git |
| 全局 `Script.js` | 从当前订阅读取节点，生成固定策略组、规则和 DNS | 订阅 URL、凭据、机场名、按节点名判断 AI 能力 |

其他文件的定位：

- `profiles.yaml`：订阅和扩展绑定注册表，只读审计，优先由 UI 更新。
- `verge.yaml`：应用设置与 TUN 状态，只读核对。
- `config.yaml`：运行基础配置，只读核对。
- `clash-verge.yaml`：Clash Verge 生成的真实最终配置，只验证、不手工编辑。
- 当前订阅 YAML：节点供应，只读审计，不写业务规则。
- GeoData、数据库、缓存、日志：不是本方案的控制面。

## 4. 固定策略组

### `TRANSIT`

- 类型为 `select`，只包含当前激活订阅的真实节点。
- 过滤明显的流量、套餐、到期、重置、官网等元数据伪节点。
- 不用 `url-test` 自动决定承担 Codex 的节点。
- 不按 `GPT`、`AI`、地区或机场名筛选能力。
- 候选节点只有在真实接管后完成业务验证，才能记录为已验证。

机场直出能力与链式中转能力必须分别记录。节点可能无法直出 Gemini/Antigravity，却能稳定连接静态出口，并通过静态出口完成全部 Google AI 业务。

### `STATIC-EGRESS`

- 类型为 `select`，通过 `use` 引用本地 file provider。
- provider 使用 `override.dialer-proxy: TRANSIT`。
- 凭据只存在于权限为 `0600` 的本地 provider 文件。
- UDP 能力按静态代理服务商实际支持设置，不从经验猜测。

### `FOREIGN-AUTO`

- 类型为 `fallback`，顺序固定：`STATIC-EGRESS`、`TRANSIT`。
- HTTPS 204 只判断基础连通性，不能认证 ChatGPT 登录、Codex WebSocket、Gemini 会话或 Antigravity gRPC。
- 推荐起始参数：`interval: 60`、`timeout: 5000`、`lazy: true`、`expected-status: 204`。
- 自动回退会改变公网 IP；这是连续性优先的显式取舍，不代表适合高敏账号操作。

### `FOREIGN`

- 类型为 `select`，成员为 `FOREIGN-AUTO`、`STATIC-EGRESS`、`TRANSIT`。
- 普通境外业务与 OpenAI 规则引用该稳定名称，受保护 AI 关键域名直接引用 `STATIC-EGRESS`。

## 5. 路由顺序

Mihomo 自上而下评估规则。目标策略不支持请求协议时，匹配成功的规则仍可能被跳过。实施顺序如下。

1. 私有域名、局域网和私有 IP → `DIRECT`。
2. 受保护 AI 域名 UDP → `REJECT`，同一域名的 TCP → `STATIC-EGRESS`。
3. 普通应用的精确直连路径 → `DIRECT`，受保护 AI 域名优先采用上一项。
4. OpenAI、ChatGPT、Codex → `FOREIGN`，保留 OAuth UDP 拒绝。
5. X、Instagram、Threads、Reddit 等境外社交 → `FOREIGN`。
6. Lark 国际域名 → `FOREIGN`。
7. 飞书中国大陆域名 → `DIRECT`。
8. 微信、小红书、抖音、哔哩哔哩等大陆核心服务 → `DIRECT`。
9. `GEOSITE,cn` → `DIRECT`。
10. `GEOIP,CN` → `DIRECT`。
11. `GEOSITE,geolocation-!cn` → `FOREIGN`。
12. `MATCH` → `FOREIGN`。

静态链路故障时，受保护 AI 域名的 TCP 请求等待恢复或报错，Codex/ChatGPT 仍可经 `FOREIGN-AUTO` 回退机场。`STATIC_DOMAIN_MATCHERS` 是规则生成的唯一域名清单，自动生成每项的 UDP 拒绝和静态路由，避免手写规则不同步。验收样本另在 `tests/required-hosts.json` 独立维护，实际日志中的未知域名仍需反查；清单内全部通过不代表服务域名已经完整。

清单保留实测的 Gemini 核心、网页、资源域名，补充 Antigravity 官方列出的精确 API 端点、Google 登录，以及 Claude 的 API、认证和内容域名。Claude 登录所需的 hCaptcha 与 Cloudflare 检查使用明确域名纳入同一出口。共享登录与验证域名的其他使用者也会采用该静态策略。代理只能根据可见的域名元数据匹配，新增服务域名需要依据官方资料或实际连接补充。

2026-12-14 补入 `daily-cloudcode-pa.googleapis.com`、`aicode.googleapis.com`、`enterprise.gemini.google.com`、`antigravity.google.com`，保护项由 44 增至 48。共享的 `www.googleapis.com`、`play.googleapis.com` 等保留原策略。未知主机先核对实际用途，不以宽后缀替代证据。

Antigravity 模型/API 端点可见于官方网络清单，更新下载中共享的整个存储域名没有纳入静态清单。Claude 的网络说明同时列出了 API、登录与内容来源。[Antigravity 网络清单](https://antigravity.google/docs/enterprise/#network-allowlists-and-mtls-endpoints)、[Claude 网络要求](https://code.claude.com/docs/en/network-config#network-access-requirements)

关键边界：

- 不使用 `PROCESS-NAME,Electron,DIRECT`；它会误伤所有 Electron 应用。使用精确 App 路径。
- 不按 Lark/Feishu 整个进程直连；飞书大陆域名与 Lark 国际域名必须分开。
- 不使用过宽的 `DOMAIN-KEYWORD,openai` 或整个 `auth0.com`。
- 不默认全局拒绝 UDP 443。只有日志证明特定 Google AI 域名因 QUIC 稳定复现超时时，才做窄范围规则并回归测试。
- GeoSite 分类必须以本机 GeoData 实测为准；缺失分类时采用精确进程路径和已证实域名，不要现场升级数据源或连续猜改。

## 6. DNS

统一 DNS 不接受机场注入的架构：

- `enhanced-mode: fake-ip`。
- `respect-rules: true`。
- 第一阶段 `prefer-h3: false`、IPv6 关闭。
- 大陆/私有域名使用可信大陆 DNS，并从 `DIRECT` 发出。
- 境外域名使用海外 DoH，并遵循 `FOREIGN`。
- 设置独立 `proxy-server-nameserver`，防止代理服务器域名解析形成启动循环。
- 设置 `direct-nameserver`。
- 保留现有必要的 `fake-ip-filter`，例如本机已证实需要真实 IP 的域名。

DNS 字段需用当前 Mihomo 版本验证，不能假设未来版本永久兼容。

## 7. 订阅局部扩展

Clash Verge 的订阅局部扩展可能在全局控制面之后执行并覆盖结果。切换机场时逐项检查：Merge、Script、Rules、Proxies、Groups。

- 只停用有实际内容且会冲突的项目。
- 空 Merge、无操作 Script、空 Proxies/Groups 保持不动。
- 不删除扩展文件；保留原内容用于回滚。
- UI 入口随版本变化。先以当前版本真实界面为证据，不猜测不存在的“编辑扩展”按钮。

## 8. 兼容性

依赖公开稳定能力：

- Clash Verge 全局 Merge 与 `main(config, profileName)` Script。
- Mihomo 标准 `proxy-providers`、`proxy-groups`、`rules`、`dns`。
- `select`、`fallback`、`dialer-proxy`。

Script 应具备：输入检查、固定名称冲突检查、空节点保护、去重、幂等和异常时返回原配置。升级后必须重新生成真实最终配置并运行 Mihomo 检查；验证失败时不应用半成品。

## 9. 模板

- [Merge.yaml](../assets/templates/Merge.yaml)
- [Script.js](../assets/templates/Script.js)
- [static-egress-provider.example.yaml](../assets/templates/static-egress-provider.example.yaml)

模板是起点，不是覆盖命令。先读取现有全局行为，再做小范围合并。

## 10. 官方参考资料

- [Clash Verge Rev](https://github.com/clash-verge-rev/clash-verge-rev)
- [Clash Verge Rev 链式代理](https://www.clashverge.dev/guide/proxy_chain.html)
- [Clash Verge Rev 自定义脚本](https://www.clashverge.dev/guide/script.html)
- [Clash Verge Rev 扩展配置](https://www.clashverge.dev/guide/extend.html)
- [Mihomo 代理字段与 dialer-proxy](https://wiki.metacubex.one/en/config/proxies/)
- [Mihomo Proxy Providers](https://wiki.metacubex.one/en/config/proxy-providers/)
- [Mihomo 策略组](https://wiki.metacubex.one/en/config/proxy-groups/)
- [Mihomo fallback](https://wiki.metacubex.one/en/config/proxy-groups/fallback/)
- [Mihomo 路由规则](https://wiki.metacubex.one/en/config/rules/)
- [Mihomo DNS](https://wiki.metacubex.one/en/config/dns/)
- [OpenAI 网络建议](https://help.openai.com/en/articles/9247338-network-recommendations-for-chatgpt-errors-on-web-and-apps)
- [Gemini Code Assist 网络访问](https://docs.cloud.google.com/gemini/docs/codeassist/network-access)

链接和字段可能随版本变化。实际实施前以当前版本官方文档、本机生成配置和 `verge-mihomo -t` 为准。

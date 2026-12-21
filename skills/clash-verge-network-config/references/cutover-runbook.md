# 安全部署、切换与回滚 Runbook

## 1. 进入条件

以下任一条件不满足就停止：

- 用户本人在电脑前，知道 15 秒救援规则。
- 独立应急 VPN 已连接到经过真实 ChatGPT、Gemini、Antigravity、Codex 验证的节点。
- Clash TUN 关闭。
- 已确认当前订阅、当前策略选择和目标文件。
- 已准备时间戳完整备份，位于 Git 仓库之外，且没有覆盖旧备份。
- 用户已轮换任何曾经暴露的静态代理凭据。

准备阶段不得同时让两个 TUN 长时间接管。应急 VPN 在线、Clash TUN 关闭是安全基线。

## 2. 文件与秘密检查

直接变更仅限：

1. 全局 `Merge.yaml`。
2. 全局 `Script.js`。
3. 本地 `static-egress-provider.yaml`。

只读检查：`profiles.yaml`、`verge.yaml`、`config.yaml`、当前订阅、真实最终 `clash-verge.yaml`。

安全检查只输出：文件是否存在、权限、校验值、顶层键、节点数量、策略组名和规则计数。不得输出订阅 URL、`secret`、server、username、password、token、完整代理对象或未经脱敏的日志行。

provider 要求：

- 顶层只有预期结构，节点数量符合设计。
- 权限为 `0600`。
- 不复制到临时目录、Git、对话或命令参数中。

## 3. 备份与恢复清单

完整备份应记录：

- 时间戳与绝对路径。
- 当前订阅的显示名和内部标识；对外文档只保留脱敏名称。
- TUN、系统代理、DNS 覆写、IPv6 状态。
- 当前 `TRANSIT`、`FOREIGN` 选择。
- 三个核心文件及当前冲突 Rules 文件的校验值。
- 不含秘密的一键恢复说明。

不要在公共文档中写死某台机器的恢复路径。实际执行时先解析并核对明确的源、目标绝对路径；不要用 `~`、未赋值环境变量、通配符或根目录作为覆盖目标。

## 4. 生成并验证真实最终配置

1. 保持应急 VPN 在线、Clash TUN 关闭。
2. 小范围合并全局 Merge；不要整文件覆盖既有行为。
3. 写入一个最终版 Script；不要设计预览版、模式开关或第二份 Script。
4. 写入本地 provider 并设置 `0600`。
5. 审计当前订阅的 Merge、Script、Rules、Proxies、Groups，只处理实际冲突项。
6. 通过当前 Clash Verge 版本真实存在的 UI 入口保存全局 Merge 和 Script，并对当前订阅重新执行“使用/应用”。若没有可靠入口，立即停止，不通过重启、切换机场或猜 UI 绕过。
7. 确认生成文件的修改时间或校验值变化。
8. 对真实生成的 `clash-verge.yaml` 检查：
   - `TRANSIT`、`STATIC-EGRESS`、`FOREIGN-AUTO`、`FOREIGN` 各恰好一个；
   - 无 `TRANSIT-AUTO`；
   - `TRANSIT` 只包含真实节点名，不包含策略组；
   - `FOREIGN-AUTO` 顺序为静态出口、机场回退；
   - 订阅专属业务规则已消失，统一规则没有重复；
   - provider 存在且引用关系无循环。
   - 每个 `STATIC_DOMAIN_MATCHERS` 条目恰好对应一条 UDP `REJECT` 和一条静态路由，位于普通应用直连和大陆分类之前。
9. 使用 Clash Verge 内置的 Mihomo 对真实最终文件执行配置检查。退出码非 0 时，在进入切换窗口前恢复文件。

Mihomo 不执行 Clash Verge 的 JavaScript。不能把三个源文件复制到临时目录后直接用 `mihomo -t`，并声称验证了真实最终配置。

域名清单修改后运行 `node tests/static-routing.test.cjs`。在实际内核的 SOCKS UDP 入口为各域名使用独立源端口发送探针，比较规则命中增量，同时检查受保护域名没有 `DIRECT` 连接。共用源端口可能复用 UDP 会话，导致多个探针无法产生独立规则命中。完成协议验证后，分别验收 Gemini 真实回复及 Claude、Antigravity 的已登录业务。未取得真实业务结果时保留待验收标记。

### 域名覆盖验收

应用升级、地区拒绝、域名规则变动后，从仓库根目录执行。先将 `C` 设为已核实的 Clash Verge 数据目录，将 `APP_LOG` 设为单个应用的诊断日志路径。也可用 `-` 从标准输入接收已脱敏的主机名。不要传入聊天记录、认证文件或订阅。

```sh
node tests/static-routing.test.cjs
node tests/static-routing.test.cjs "$C/profiles/Script.js"
node --test tests/audit-domains.test.cjs
node tests/audit-domains.cjs "$C/clash-verge.yaml" "$APP_LOG"
```

1. 分别采集 Gemini、Antigravity、Claude 的登录、模型列表和对话样本。每个应用单独运行最后一条，防止其他应用掩盖缺样。工具只处理已列入脚本的域名家族。
2. 返回 1 时检查 `missing`、`incomplete` 和 `review`。先用独立样本复现，再改匹配项。返回 2 时检查输入、格式或缺样。返回 0 仍需核对共享服务用途和运行路径。
3. 对新连接记录时间、主机名、协议、命中规则及脱敏策略链。确认受保护 TCP 直接命中 `STATIC-EGRESS`，没有经过 `FOREIGN-AUTO`。另查每项 UDP 拒绝计数增量。
4. 单独记录三款应用的完整回答和 Codex 新请求。确认 Codex TCP 使用 `FOREIGN`，自动组仍按 `STATIC-EGRESS`、`TRANSIT` 排序。没有单独授权时不主动制造断网。

## 5. 候选 `TRANSIT`

从当前订阅中人工选择候选节点。只排除明显元数据伪节点；不要用名字判断能力。

在仍由应急 VPN 接管时：

- 选择候选 `TRANSIT`。
- 将 `FOREIGN` 锁定为 `TRANSIT`。
- 再次打开策略组，确认运行选择已写入。

此时只能称为“候选”，不能称为“已验证”。

## 6. 最小重叠接管

真实实操表明，先断开应急 VPN、再开启 Clash TUN 会产生足以让 Codex 卡死的空窗；两个 TUN 长时间同时开启又可能破坏 Gemini/Antigravity。

因此在一个连续操作窗口内：

1. 开启 Clash TUN。
2. 立即断开应急 VPN，但保持应用打开。
3. 两步之间不执行 curl、HTTP 204、截图、日志查询或等待。
4. 接管后立即进行真实业务验收。

这不是允许长期双隧道；目标是把重叠压缩为一次 UI 操作序列，并消除无网络空窗。

## 7. 分层验收

### 7.1 机场直出

`FOREIGN=TRANSIT` 时验证：

- 普通大陆和境外网页。
- ChatGPT 一次真实回答。
- 当前 Codex 会话和一条新请求的完整回复。
- 如需验证 Gemini、Antigravity、Claude 的机场直出能力，先核对它们的目标策略。模板中的关键域名固定为 `STATIC-EGRESS`，仅选择 `FOREIGN=TRANSIT` 不会改变这些域名的路径。单独授权并制定可回滚实验后，才可将其结果记为机场直出证据。

结果分类：

- 全部通过：可作为完整业务回退。
- ChatGPT/Codex 通过、Google AI 失败：可继续评估为静态出口前置中转，但必须记录回退能力边界。
- Codex 失败：候选不合格，立即救援，不继续静态出口测试。

### 7.2 静态出口链路

1. 将 `FOREIGN` 锁定为 `STATIC-EGRESS`。
2. 验证普通网页、ChatGPT、Gemini、Antigravity、Claude 和一条新的 Codex 完整回复。
3. 通过后才确认链路“当前机场节点 → 静态出口 → 目标服务”可用。

节点机场直出不支持 Google AI，并不等于不能作为静态出口中转。两条路径必须分别实测。

每款受保护应用分别记录登录、模型列表和一次完整回复所用的新连接：时间、主机、协议、命中规则与实际策略链。旧连接不作为修复后的证据。TCP 静态链、UDP 拒绝、完整业务交互分别记录通过或待验收；如果操作没有产生可归属的新样本，不能填通过。Codex 另发新请求核对 `FOREIGN` 路径与回复，保留自动回退，不为验收主动制造断线。

### 7.3 正常模式

1. 将 `FOREIGN` 改为 `FOREIGN-AUTO`。
2. 确认当前实际分支仍为 `STATIC-EGRESS`。
   同时确认受保护 AI 关键域名的 TCP 命中 `STATIC-EGRESS`、UDP 命中 `REJECT`，OpenAI 仍命中 `FOREIGN`。策略变更后以新建连接为准，已有长连接可能继续使用旧出口。
3. 保持 Clash TUN 开启，应急 VPN 断开、应用打开。
4. 不因一次 UI 健康检查 `Error` 立刻改配置；真实业务仍正常时先观察并记录。

上线后再检查文件上传、Codex 长任务、WebSocket/流式输出、Antigravity Agent 请求和大陆核心应用。不要让这些扩展检查阻塞核心切换窗口。

## 8. 15 秒救援

触发条件：Codex 持续显示重新连接超过 15 秒，或同一步骤连续重连两次。

固定顺序：

1. 用户立即连接应急 VPN。
2. 先确认当前 Codex 会话恢复。
3. 停止所有自动操作和节点尝试。
4. 关闭 Clash TUN。
5. 只读确认应急 VPN 已连接、Clash TUN 已关闭。
6. 再分析失败点；未经用户重新批准，不进入下一个候选。

本地命令仍能执行，不证明 Codex 与服务端在线。Codex 离线时不得继续重载 Clash 或猜测网络已恢复。

## 9. 回滚

任何回滚都先执行救援顺序，再恢复 Clash：

1. 恢复原全局 Merge、Script 和被处理的局部 Rules 状态。
2. 通过当前版本已验证的 UI 入口重新应用当前订阅。
3. 检查真实最终配置回到原策略组和规则。
4. 必要时才做完整目录恢复；先退出 Clash Verge，并对源、目标绝对路径再次人工核对。

provider 可作为未引用的本地秘密文件保留；不要为了回滚做不必要的删除。

## 10. 切换新机场的标准流程

1. 应急 VPN 接管，Clash TUN 关闭。
2. 备份当前状态。
3. 使用目标订阅并审计其五类局部扩展，只处理实际冲突。
4. 生成并验证真实最终配置。
5. 人工选择候选 `TRANSIT`，先验机场直出能力。
6. 再验静态出口链路。
7. 通过后恢复 `FOREIGN-AUTO` 并确认实际仍使用静态出口。
8. 记录候选的直接能力、静态中转能力、回退边界和恢复快照。

不要为每个机场重建控制面，也不要提前建立六机场离线流水线。

## 11. 升级

备份优先的受控升级方案及 `safe-upgrade.py` 用法见[升级策略](../../../docs/upgrade-recovery-policy.md)。工具已完成脱敏副本测试及 Mac 真实快照/只读预检，尚未执行真实升级或恢复。每次按需运行，备份完成后由用户执行官方升级，再做有界等待与核验；不依赖内部缓存、私有命令或 UI 自动化，不安装常驻任务。内置定时/变更备份仅作额外保护。版本变化后先确认原配置仍有效，不默认恢复目录；发现迁移或不兼容时停止，不能用控制器重载冒充全局脚本重新生成。

升级后先保持应急通道，重新检查：

- 全局扩展执行顺序和 UI 入口。
- Script 是否仍被执行。
- provider 相对路径和 `dialer-proxy`。
- DNS 字段是否被应用设置回写。
- 真实最终配置与 Mihomo 检查。
- 代表性大陆、境外、ChatGPT、Gemini、Antigravity、Claude、Codex 测试。

验证失败先恢复独立应急通道。确认缺失的源文件仅在应用停止时有限恢复，再启动并重新核验；迁移、现有内容变动或版本不兼容时转人工处理，不覆盖整目录或连续猜改。配置快照不能替代旧版应用安装包，降级需单独确认。

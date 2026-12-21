---
name: clash-verge-network-config
description: Use when reviewing, deploying, switching or troubleshooting Clash Verge Rev/Mihomo with one active airport, mainland direct routing, chained static egress and controlled fallback, especially for Gemini, Antigravity or Claude region errors, missing domains, UDP leaks or Codex continuity after upgrades.
---

# Clash Verge Network Config

Build or maintain a small, reviewable Clash Verge control plane in which the active subscription supplies nodes but does not own business routing, DNS, or stable policy names.

## Preserve these invariants

- Use one active airport at a time. Do not aggregate every subscription into one pool unless the user explicitly changes the architecture.
- Keep business rules bound only to stable names: `DIRECT`, `TRANSIT`, `STATIC-EGRESS`, `FOREIGN-AUTO`, and `FOREIGN`.
- Treat `TRANSIT` as a manually selected current-airport node. Do not infer AI capability from its name, location label, latency, or HTTP 204 result.
- Route the static proxy through `TRANSIT` with `dialer-proxy`; keep its credentials only in a local, permission-restricted provider file.
- Prefer the static exit for foreign traffic. Allow fallback to the verified current-airport path only when continuity is more important than stable public IP.
- Keep the confirmed Gemini/Google AI, Antigravity, and Claude endpoints in the template's single `STATIC_DOMAIN_MATCHERS` list. Generate a UDP `REJECT` guard followed by a `STATIC-EGRESS` route for every matcher, ahead of application direct rules and geographic rules. Preserve private-network callbacks. A static route alone can be skipped for unsupported UDP, including the final MATCH, after which the core can default to DIRECT.
- Keep OpenAI/ChatGPT/Codex on `FOREIGN` with `FOREIGN-AUTO` for continuity, preserving the existing OpenAI OAuth UDP guard. Validate new connections after policy changes because established connections retain their original exit.
- Keep an independent rescue channel available during every live cutover. Codex cannot be the only recovery mechanism for its own network.
- Never output subscription URLs, tokens, Clash secrets, proxy credentials, full node definitions, or unredacted logs.

## Choose the relevant workflow

1. **Architecture or config review:** Read [references/architecture.md](references/architecture.md). Inspect the current files first; distinguish generated files, application settings, global extensions, and per-subscription extensions.
2. **Initial deployment or airport switch:** Read [references/cutover-runbook.md](references/cutover-runbook.md) completely. Produce a backup and rollback path before changing runtime state.
3. **Failure diagnosis:** Read [references/troubleshooting.md](references/troubleshooting.md). Start from observed business symptoms and use the smallest evidence-producing experiment.
4. **Generating the three core files:** Use the templates in `assets/templates/` as reviewable starting points. Merge with existing behavior; never overwrite an existing global file blindly.
5. **Safe upgrades:** In this repository, read [the upgrade backup/recovery policy](../../docs/upgrade-recovery-policy.md) before using `scripts/safe-upgrade.py`. The on-demand tool has fixture tests and a successful Mac backup/read-only preflight; actual upgrades and recovery remain unvalidated. Use OS facilities, explicit file paths and public read-only Mihomo APIs; avoid private hooks, cache watchers, UI automation and permanent jobs. Confirm directories for each deployment. Restore only confirmed missing control files with the app/core stopped; changed files require review. Configuration verification leaves real business checks pending. Do not promise uninterrupted Codex.

## Operating method

- Before edits, state 3–6 steps and the exact files in scope.
- Re-read the current state at execution time. Subscription updates, selected nodes, TUN state, and generated rules are mutable.
- Keep runtime changes limited to the global Merge, global Script, and local static provider. Handle only per-subscription extensions that actually conflict.
- Let Clash Verge generate the real final `clash-verge.yaml`, then validate that file with the bundled Mihomo binary. Mihomo does not execute Clash Verge JavaScript by itself.
- Separate three facts when reporting a node:
  - basic reachability;
  - direct-service capability;
  - capability as a transit for the chained static exit.
- Require real user-visible service checks before declaring success. A node may fail Gemini directly yet still work perfectly as the static exit's transit.
- When OAuth appears to go direct, inspect the runtime connection's `network`, `rule`, `rulePayload`, and `chains`. If a specific OAuth host uses UDP 443 while the selected static exit has `udp: false`, reject UDP for that exact host before its proxy rule, then verify TCP fallback and the actual chain. An exit observation alone does not justify switching to global mode.
- For slow pages, inspect resource hosts separately from the main document. A proxied TCP page can coexist with resource QUIC falling through to DIRECT. Follow the [GitHub resource diagnosis](references/troubleshooting.md#11-github-主页面走代理资源却直连) for a confirmed case: scope any UDP guard to the observed host, distinguish old sessions from new requests, and check automatic fallback independently of manual selections. Do not claim a speed improvement without comparable timing measurements.
- Run `node tests/static-routing.test.cjs` from the repository root for template changes. Also verify the generated config with Mihomo and send independent-source UDP probes to the live SOCKS ingress, checking per-domain REJECT hits and zero protected DIRECT connections. Record TCP static-chain evidence separately from a logged-in service response. Core reachability and UDP rejection alone do not establish account/service availability.
- Stop immediately at the runbook's rescue threshold. Restore the independent channel first, confirm Codex recovery, then close Clash TUN or roll back.

## Check endpoint coverage independently

- For region errors such as HTTP 400 `FAILED_PRECONDITION`, compare fresh application hosts with the generated rules. A successful reply through `FOREIGN-AUTO` can hide a missing route. Record the rule and chain at request time. Do not infer a past exit from the current selection.
- Keep `tests/required-hosts.json` independent of `STATIC_DOMAIN_MATCHERS`. Follow the [coverage checks](references/cutover-runbook.md#域名覆盖验收) from the repository root. Run `node --test tests/audit-domains.test.cjs` and `node tests/audit-domains.cjs` with the generated file and separate per-app samples. When the repository or samples are unavailable, report the missing check.
- Review unknown endpoints individually. Keep shared services separate. Record configuration, live protocol checks, new TCP chains, logged-in answers and Codex continuity separately.

## Scope control

Do not introduce a test framework, renderer, six-subscription offline pipeline, daemon, capability database, scheduled guard, remote rule dependency, or automatic node classifier unless repeated evidence justifies it and the user explicitly approves the added architecture.

Do not promise compatibility with every future Clash Verge/Mihomo version. Instead, preserve stable public primitives, validate the generated configuration after upgrades, and retain a tested rollback.

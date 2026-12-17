const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadScript(scriptPath) {
  const context = { console: { log() {} } };
  vm.createContext(context);
  vm.runInContext(
    fs.readFileSync(scriptPath, "utf8") +
      "\nthis.testApi = { main, buildRules, matchers: typeof STATIC_DOMAIN_MATCHERS === 'undefined' ? [] : STATIC_DOMAIN_MATCHERS };",
    context,
  );
  return context.testApi;
}

function domainMatches(matcher, host) {
  const [type, domain] = matcher.split(",");
  return type === "DOMAIN"
    ? host === domain
    : host === domain || host.endsWith("." + domain);
}

// Reproduce the v1.19.34 matcher behavior: unsupported UDP adapters are skipped,
// and exhaustion returns DIRECT. These fixtures use public, synthetic metadata.
function route(rules, host, network, foreignSupportsUdp = false) {
  for (const rule of rules) {
    const guard = /^AND,\(\((DOMAIN(?:-SUFFIX)?,[^)]+)\),\(NETWORK,UDP\)\),REJECT$/.exec(rule);
    if (guard) {
      if (network === "udp" && domainMatches(guard[1], host)) return "REJECT";
      continue;
    }
    const parts = rule.split(",");
    const target = parts[parts.length - 1];
    const matched = parts[0] === "MATCH" ||
      (["DOMAIN", "DOMAIN-SUFFIX"].includes(parts[0]) &&
        domainMatches(parts.slice(0, 2).join(","), host));
    if (!matched) continue;
    if (network === "udp" &&
        (target === "STATIC-EGRESS" || (target === "FOREIGN" && !foreignSupportsUdp))) continue;
    return target;
  }
  return "DIRECT";
}

const defaultPath = path.join(__dirname, "../skills/clash-verge-network-config/assets/templates/Script.js");
const api = loadScript(process.argv[2] || defaultPath);
const rules = Array.from(api.buildRules());
assert.equal(route(rules, "gemini.google.com", "udp"), "REJECT", "Gemini UDP must not fall through to DIRECT");
assert(api.matchers.length > 0, "protected services are missing");
assert.equal(new Set(api.matchers).size, api.matchers.length, "duplicate matchers");

const firstAppDirect = rules.findIndex(rule => rule.startsWith("PROCESS-"));
for (const matcher of api.matchers) {
  const guard = `AND,((${matcher}),(NETWORK,UDP)),REJECT`;
  const fixed = `${matcher},STATIC-EGRESS`;
  assert.equal(rules.filter(rule => rule === guard).length, 1, `missing UDP guard for ${matcher}`);
  assert.equal(rules.filter(rule => rule === fixed).length, 1, `missing static route for ${matcher}`);
  assert(rules.indexOf(guard) < rules.indexOf(fixed));
  assert(rules.indexOf(fixed) < firstAppDirect);
  const [type, domain] = matcher.split(",");
  const hosts = type === "DOMAIN-SUFFIX" ? [domain, "test." + domain] : [domain];
  for (const host of hosts) {
    assert.equal(route(rules, host, "tcp"), "STATIC-EGRESS");
    assert.equal(route(rules, host, "udp"), "REJECT");
    assert.equal(route(rules, host, "udp", true), "REJECT");
  }
}

// Keep acceptance inputs independent from the generator, including when fallback supports UDP.
const required = Object.values(require("./required-hosts.json")).flat();
assert.deepEqual(required.filter(host => route(rules, host, "tcp") !== "STATIC-EGRESS" ||
  [false, true].some(udp => route(rules, host, "udp", udp) !== "REJECT")), [], "unprotected endpoints");
for (const host of ["chatgpt.com", "ws.chatgpt.com", "codex-cloud-environments.chatgpt.com",
  "api.openai.com", "auth.openai.com", "cdn.oaistatic.com", "files.oaiusercontent.com",
  "claude.ai.example.org", "notclaude.ai", "daily-cloudcode-pa.googleapis.com.example.org",
  "www.googleapis.com", "storage.googleapis.com", "play.googleapis.com", "www.gstatic.com"]) {
  assert.equal(route(rules, host, "tcp"), "FOREIGN", host);
}
assert.equal(route(rules, "auth.openai.com", "udp"), "REJECT");
const githubGuard = "AND,((DOMAIN,github.githubassets.com),(NETWORK,UDP)),REJECT";
assert.equal(rules.filter(rule => rule === githubGuard).length, 1);
assert(rules.indexOf(githubGuard) < rules.indexOf("GEOSITE,cn,DIRECT"));
assert.equal(route(rules, "github.githubassets.com", "tcp"), "FOREIGN");
for (const udp of [false, true]) {
  assert.equal(route(rules, "github.githubassets.com", "udp", udp), "REJECT");
  for (const host of ["github.githubassets.com.example.org", "other.githubassets.com", "github.com"]) {
    assert.equal(route(rules, host, "udp", udp), udp ? "FOREIGN" : "DIRECT");
  }
}

const fakeConfig = {
  proxies: [{ name: "TEST-NODE" }, { name: "套餐到期" }],
  "proxy-providers": { "STATIC-EGRESS-PROVIDER": { type: "file" } },
  "proxy-groups": [], rules: [], dns: {},
};
const result = api.main(fakeConfig, "regression");
assert.equal(result["proxy-groups"].find(group => group.name === "TRANSIT").proxies.join(","), "TEST-NODE");
assert.equal(result["proxy-groups"].find(group => group.name === "FOREIGN-AUTO").proxies.join(","), "STATIC-EGRESS,TRANSIT");
assert.equal(result["proxy-groups"].find(group => group.name === "FOREIGN").proxies.join(","), "FOREIGN-AUTO,STATIC-EGRESS,TRANSIT");
assert.equal(result["proxy-groups"].find(group => group.name === "FOREIGN-AUTO").type, "fallback");
assert(result.rules.includes("GEOSITE,cn,DIRECT"));
assert(result.rules.includes("PROCESS-PATH-REGEX,^/Applications/WorkBuddy\\.app/.*,DIRECT"));
const before = JSON.stringify(result);
assert.equal(JSON.stringify(api.main(result, "repeat")), before);
console.log(`PASS: ${api.matchers.length} protected matchers, TCP/UDP behavior, priority, suffix boundaries, OpenAI fallback, and repeat execution`);

// Review the domain and application rules for the target machine before use.
// This script deliberately uses one active subscription and no TRANSIT-AUTO.

const STATIC_PROVIDER = "STATIC-EGRESS-PROVIDER";
const HEALTH_URL = "https://www.gstatic.com/generate_204";
const MANAGED_GROUPS = ["TRANSIT", "STATIC-EGRESS", "FOREIGN-AUTO", "FOREIGN"];
const METADATA_NODE = /(剩余流量|流量剩余|套餐|到期|过期|重置|官网|traffic|quota|expire|reset|subscription|official\s*website)/i;

function unique(items) {
  return items.filter((item, index) => items.indexOf(item) === index);
}

function buildGroups(nodeNames) {
  return [
    {
      name: "TRANSIT",
      type: "select",
      proxies: nodeNames,
    },
    {
      name: "STATIC-EGRESS",
      type: "select",
      use: [STATIC_PROVIDER],
    },
    {
      name: "FOREIGN-AUTO",
      type: "fallback",
      proxies: ["STATIC-EGRESS", "TRANSIT"],
      url: HEALTH_URL,
      interval: 60,
      timeout: 5000,
      lazy: true,
      "expected-status": 204,
    },
    {
      name: "FOREIGN",
      type: "select",
      proxies: ["FOREIGN-AUTO", "STATIC-EGRESS", "TRANSIT"],
    },
  ];
}

// Each protected matcher gets a UDP guard and a static route from this single list.
const STATIC_DOMAIN_MATCHERS = [
  "DOMAIN,gemini.google.com",
  "DOMAIN,enterprise.gemini.google.com",
  "DOMAIN,bard.google.com",
  "DOMAIN,generativelanguage.googleapis.com",
  "DOMAIN,aistudio.google.com",
  "DOMAIN,oauth2.googleapis.com",
  "DOMAIN,serviceusage.googleapis.com",
  "DOMAIN,cloudaicompanion.googleapis.com",
  "DOMAIN,cloudcode-pa.googleapis.com",
  "DOMAIN,daily-cloudcode-pa.googleapis.com",
  "DOMAIN,aicode.googleapis.com",
  "DOMAIN,antigravity.google.com",
  "DOMAIN,cloudresourcemanager.googleapis.com",
  "DOMAIN,people.googleapis.com",
  "DOMAIN,firebaselogging-pa.googleapis.com",
  "DOMAIN,feedback-pa.googleapis.com",
  "DOMAIN,apihub.googleapis.com",
  "DOMAIN,robinfrontend-pa.googleapis.com",
  "DOMAIN,geller-pa.googleapis.com",
  "DOMAIN,aisandbox-pa.googleapis.com",
  "DOMAIN,aida.googleapis.com",
  "DOMAIN,lh3.googleusercontent.com",
  "DOMAIN,lh5.googleusercontent.com",
  "DOMAIN,geminiweb-pa.clients6.google.com",
  "DOMAIN,gemini.gstatic.com",
  "DOMAIN,accounts.google.com",
  "DOMAIN,businessaicode.googleapis.com",
  "DOMAIN,businessaicode.us.rep.googleapis.com",
  "DOMAIN,businessaicode.eu.rep.googleapis.com",
  "DOMAIN,businessaicode.mtls.googleapis.com",
  "DOMAIN,aiplatform.googleapis.com",
  "DOMAIN,aiplatform.us.rep.googleapis.com",
  "DOMAIN,aiplatform.eu.rep.googleapis.com",
  "DOMAIN,aiplatform.mtls.googleapis.com",
  "DOMAIN,discoveryengine.googleapis.com",
  "DOMAIN,us-discoveryengine.googleapis.com",
  "DOMAIN,eu-discoveryengine.googleapis.com",
  "DOMAIN,discoveryengine.mtls.googleapis.com",
  "DOMAIN,us-discoveryengine.mtls.googleapis.com",
  "DOMAIN,eu-discoveryengine.mtls.googleapis.com",
  "DOMAIN-SUFFIX,antigravity.google",
  "DOMAIN-SUFFIX,claude.ai",
  "DOMAIN-SUFFIX,claude.com",
  "DOMAIN-SUFFIX,anthropic.com",
  "DOMAIN-SUFFIX,claudeusercontent.com",
  "DOMAIN-SUFFIX,claudemcpcontent.com",
  "DOMAIN-SUFFIX,hcaptcha.com",
  "DOMAIN,challenges.cloudflare.com",
];

function buildStaticRules() {
  const rules = [];
  for (const matcher of STATIC_DOMAIN_MATCHERS) {
    rules.push(`AND,((${matcher}),(NETWORK,UDP)),REJECT`);
    rules.push(`${matcher},STATIC-EGRESS`);
  }
  return rules;
}

function buildRules() {
  return [
    "GEOSITE,private,DIRECT",
    "IP-CIDR,127.0.0.0/8,DIRECT,no-resolve",
    "IP-CIDR,10.0.0.0/8,DIRECT,no-resolve",
    "IP-CIDR,172.16.0.0/12,DIRECT,no-resolve",
    "IP-CIDR,192.168.0.0/16,DIRECT,no-resolve",
    "IP-CIDR,169.254.0.0/16,DIRECT,no-resolve",
    ...buildStaticRules(),
    // Avoid QUIC falling through when the selected static proxy cannot forward UDP.
    "AND,((DOMAIN,github.githubassets.com),(NETWORK,UDP)),REJECT",

    // Optional local direct applications. Keep only verified paths.
    "PROCESS-NAME,RustDesk,DIRECT",
    "PROCESS-PATH,/Applications/RustDesk.app/Contents/MacOS/RustDesk,DIRECT",
    "PROCESS-PATH-REGEX,^/Applications/WorkBuddy\\.app/.*,DIRECT",

    // OpenAI / ChatGPT / Codex.
    "DOMAIN-SUFFIX,chatgpt.com,FOREIGN",
    "AND,((DOMAIN,auth.openai.com),(NETWORK,UDP)),REJECT",
    "DOMAIN-SUFFIX,openai.com,FOREIGN",
    "DOMAIN-SUFFIX,oaistatic.com,FOREIGN",
    "DOMAIN-SUFFIX,oaiusercontent.com,FOREIGN",

    // Foreign social and Lark international domains.
    "DOMAIN-SUFFIX,x.com,FOREIGN",
    "DOMAIN-SUFFIX,twitter.com,FOREIGN",
    "DOMAIN-SUFFIX,twimg.com,FOREIGN",
    "DOMAIN-SUFFIX,instagram.com,FOREIGN",
    "DOMAIN-SUFFIX,cdninstagram.com,FOREIGN",
    "DOMAIN-SUFFIX,threads.com,FOREIGN",
    "DOMAIN-SUFFIX,threads.net,FOREIGN",
    "DOMAIN-SUFFIX,reddit.com,FOREIGN",
    "DOMAIN-SUFFIX,redd.it,FOREIGN",
    "DOMAIN-SUFFIX,redditmedia.com,FOREIGN",
    "DOMAIN-SUFFIX,larksuite.com,FOREIGN",
    "DOMAIN-SUFFIX,larksuitecdn.com,FOREIGN",

    // Mainland services. Keep explicit rules before broad CN fallbacks.
    "DOMAIN-SUFFIX,feishu.cn,DIRECT",
    "DOMAIN-SUFFIX,feishu.net,DIRECT",
    "PROCESS-PATH-REGEX,^/Applications/WeChat\\.app/.*,DIRECT",
    "DOMAIN-SUFFIX,wechat.com,DIRECT",
    "DOMAIN-SUFFIX,weixin.com,DIRECT",
    "GEOSITE,xiaohongshu,DIRECT",
    "GEOSITE,douyin,DIRECT",
    "GEOSITE,bilibili,DIRECT",
    "GEOSITE,cn,DIRECT",
    "GEOIP,CN,DIRECT,no-resolve",
    "GEOSITE,geolocation-!cn,FOREIGN",
    "MATCH,FOREIGN",
  ];
}

function buildDns(existingDns) {
  const existingFilters = Array.isArray(existingDns["fake-ip-filter"])
    ? existingDns["fake-ip-filter"].slice()
    : [];
  const domestic = [
    "https://dns.alidns.com/dns-query#DIRECT",
    "https://doh.pub/dns-query#DIRECT",
  ];
  const foreign = [
    "https://1.1.1.1/dns-query#FOREIGN",
    "https://8.8.8.8/dns-query#FOREIGN",
  ];

  return {
    enable: true,
    ipv6: false,
    "enhanced-mode": "fake-ip",
    "fake-ip-range": "198.18.0.1/16",
    "fake-ip-filter": unique(existingFilters.concat(["mcp.scys.com", "+.lan", "+.local"])),
    "respect-rules": true,
    "prefer-h3": false,
    "default-nameserver": ["223.5.5.5", "119.29.29.29"],
    nameserver: foreign,
    "proxy-server-nameserver": [
      "https://dns.alidns.com/dns-query",
      "https://doh.pub/dns-query",
    ],
    "direct-nameserver": domestic,
    "direct-nameserver-follow-policy": true,
    "nameserver-policy": {
      "geosite:private,cn": domestic,
      "geosite:geolocation-!cn": foreign,
    },
  };
}

function main(config, profileName) {
  try {
    if (!config || !Array.isArray(config.proxies)) return config;

    const providers = config["proxy-providers"];
    if (!providers || !providers[STATIC_PROVIDER]) return config;

    const existingGroups = Array.isArray(config["proxy-groups"])
      ? config["proxy-groups"]
      : [];
    const existingGroupNames = existingGroups
      .map((group) => group && group.name)
      .filter(Boolean);
    if (MANAGED_GROUPS.some((name) => existingGroupNames.includes(name))) {
      console.log(`[static-egress] ${profileName || "unknown"}: managed group name collision`);
      return config;
    }

    const nodeNames = unique(
      config.proxies
        .map((proxy) => proxy && proxy.name)
        .filter((name) => typeof name === "string" && name.length > 0)
        .filter((name) => !MANAGED_GROUPS.includes(name))
        .filter((name) => !METADATA_NODE.test(name)),
    );
    if (nodeNames.length === 0) return config;

    config["proxy-groups"] = existingGroups.concat(buildGroups(nodeNames));
    config.rules = buildRules();
    config.dns = buildDns(config.dns || {});
    return config;
  } catch (error) {
    console.log(`[static-egress] ${profileName || "unknown"}: ${String(error)}`);
    return config;
  }
}

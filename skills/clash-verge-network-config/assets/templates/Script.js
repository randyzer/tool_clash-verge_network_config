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

function buildRules() {
  return [
    "GEOSITE,private,DIRECT",
    "IP-CIDR,127.0.0.0/8,DIRECT,no-resolve",
    "IP-CIDR,10.0.0.0/8,DIRECT,no-resolve",
    "IP-CIDR,172.16.0.0/12,DIRECT,no-resolve",
    "IP-CIDR,192.168.0.0/16,DIRECT,no-resolve",
    "IP-CIDR,169.254.0.0/16,DIRECT,no-resolve",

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

    // Gemini / Google AI / IDE endpoints verified for this architecture.
    "DOMAIN,gemini.google.com,STATIC-EGRESS",
    "DOMAIN,bard.google.com,STATIC-EGRESS",
    "DOMAIN,generativelanguage.googleapis.com,STATIC-EGRESS",
    "DOMAIN,aistudio.google.com,STATIC-EGRESS",
    "DOMAIN,oauth2.googleapis.com,STATIC-EGRESS",
    "DOMAIN,serviceusage.googleapis.com,STATIC-EGRESS",
    "DOMAIN,cloudaicompanion.googleapis.com,STATIC-EGRESS",
    "DOMAIN,cloudcode-pa.googleapis.com,STATIC-EGRESS",
    "DOMAIN,cloudresourcemanager.googleapis.com,STATIC-EGRESS",
    "DOMAIN,people.googleapis.com,STATIC-EGRESS",
    "DOMAIN,firebaselogging-pa.googleapis.com,STATIC-EGRESS",
    "DOMAIN,feedback-pa.googleapis.com,STATIC-EGRESS",
    "DOMAIN,apihub.googleapis.com,STATIC-EGRESS",
    "DOMAIN,robinfrontend-pa.googleapis.com,STATIC-EGRESS",
    "DOMAIN,geller-pa.googleapis.com,STATIC-EGRESS",
    "DOMAIN,aisandbox-pa.googleapis.com,STATIC-EGRESS",
    "DOMAIN,aida.googleapis.com,STATIC-EGRESS",
    "DOMAIN,lh3.googleusercontent.com,STATIC-EGRESS",
    "DOMAIN,lh5.googleusercontent.com,STATIC-EGRESS",
    "DOMAIN,geminiweb-pa.clients6.google.com,STATIC-EGRESS",
    "DOMAIN,gemini.gstatic.com,STATIC-EGRESS",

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

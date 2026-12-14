const fs = require("node:fs");
const { createInterface } = require("node:readline");
const required = new Set(Object.values(require("./required-hosts.json")).flat());
const shared = new Set(["play.googleapis.com", "www.googleapis.com", "storage.googleapis.com", "www.gstatic.com"]);
const service = /(?:^|\.)(?:googleapis\.com|google\.com|gstatic\.com|googleusercontent\.com|google|claude\.ai|claude\.com|anthropic\.com|claudeusercontent\.com|claudemcpcontent\.com|hcaptcha\.com|challenges\.cloudflare\.com)$/;

function hosts(line) {
  const names = line.toLowerCase().match(/(?<![@\w.-])(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}(?![\w.-])/g) || [];
  return [...new Set(names.filter(name => service.test(name)))];
}

function classify(host, rules) {
  for (const [i, rule] of rules.entries()) {
    const [type, domain, target] = rule.split(",");
    if (type !== "DOMAIN" && type !== "DOMAIN-SUFFIX") continue;
    if (host !== domain && !(type === "DOMAIN-SUFFIX" && host.endsWith("." + domain))) continue;
    const guard = "AND,((" + type + "," + domain + "),(NETWORK,UDP)),REJECT";
    if (target === "STATIC-EGRESS") return rules.slice(0, i).includes(guard) ? "covered" : "incomplete";
    break;
  }
  if (required.has(host)) return "missing";
  return shared.has(host) ? "shared" : "review";
}

async function audit([config, ...files]) {
  if (!config || !files.length) throw Error("arguments");
  // Only extract Clash Verge's generated rule list. Never print configuration or log lines.
  const rules = fs.readFileSync(config, "utf8").split(/^rules:\s*$/m)[1]?.split(/\n(?=\w[\w-]*:)/)[0]
    .split("\n").filter(s => /^\s*- /.test(s)).map(s => s.replace(/^\s*- /, "").trim().replace(/^['"]|['"]$/g, ""));
  if (!rules?.includes("MATCH,FOREIGN")) throw Error("unsupported rules");
  const counts = new Map();
  for (const file of files) {
    const input = file === "-" ? process.stdin : fs.createReadStream(file);
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      for (const name of hosts(line)) counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  let failed = false;
  for (const name of [...new Set([...required, ...counts.keys()])].sort()) {
    const status = classify(name, rules);
    if (counts.has(name) || status !== "covered") console.log(status, name, counts.get(name) || 0);
    if (["missing", "incomplete", "review"].includes(status)) failed = true;
  }
  if (!counts.size) console.error("No service hosts observed");
  process.exitCode = !counts.size ? 2 : failed ? 1 : 0;
}

module.exports = { hosts, classify };
if (require.main === module) audit(process.argv.slice(2)).catch(() => {
  console.error("Check generated clash-verge.yaml and log inputs (use - for stdin)");
  process.exitCode = 2;
});

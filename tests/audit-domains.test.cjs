const test = require("node:test");
const assert = require("node:assert/strict");
const { hosts, classify } = require("./audit-domains.cjs");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("extract only public service hosts, without paths, emails or unrelated domains", () => {
  assert.deepEqual(hosts("https://NEW.googleapis.com:443/a?q=test NEW.googleapis.com user@foo.googleapis.com " +
    "https://api.anthropic.com.example.org/ http://notclaude.ai wss://bridge.claudeusercontent.com/socket"),
    ["new.googleapis.com", "bridge.claudeusercontent.com"]);
});

test("distinguish missing, shared, covered and previously unknown hosts", () => {
  const rules = ["DOMAIN-SUFFIX,claude.ai,STATIC-EGRESS", "AND,((DOMAIN-SUFFIX,claude.ai),(NETWORK,UDP)),REJECT"];
  assert.equal(classify("aicode.googleapis.com", rules), "missing");
  assert.equal(classify("play.googleapis.com", rules), "shared");
  assert.equal(classify("www.googleapis.com", rules), "shared");
  assert.equal(classify("future.googleapis.com", rules), "review");
  assert.equal(classify("api.claude.ai", rules.reverse()), "covered");
  assert.equal(classify("api.claude.ai", rules.slice(1)), "incomplete");
  assert.equal(classify("notclaude.ai", rules), "review");
});

test("audit handles generated rules, missing hosts, unknowns and absent evidence", t => {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "routing-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = path.join(dir, "test.yaml");
  const run = input => spawnSync(process.execPath, [require.resolve("./audit-domains.cjs"), config, "-"],
    { input, encoding: "utf8" });
  const rules = Object.values(require("./required-hosts.json")).flat().map(h =>
    "- AND,((DOMAIN," + h + "),(NETWORK,UDP)),REJECT\n- DOMAIN," + h + ",STATIC-EGRESS");
  const write = () => fs.writeFileSync(config, "rules:\n" + rules.join("\n") + "\n- MATCH,FOREIGN\ndns:\n  enable: true\n");
  write();
  assert.equal(run("").status, 2);
  assert.equal(run("api.anthropic.com").status, 0);
  const unknown = run("https://future.googleapis.com/private?x=test");
  assert.equal(unknown.status, 1);
  assert.equal(unknown.stdout.trim(), "review future.googleapis.com 1");
  rules.shift();
  write();
  const missing = run("api.anthropic.com");
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /missing gemini\.google\.com 0/);
});

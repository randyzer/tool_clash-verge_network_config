const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { spawn } = require("node:child_process");

const script = path.resolve(__dirname, "../scripts/safe-upgrade.py");
// Stub only OS process observation. All filesystem and HTTP operations use isolated fixtures.
const harness = [
  "import importlib.util,json,os,sys",
  "sys.dont_write_bytecode=True",
  "s=importlib.util.spec_from_file_location('safe_upgrade',sys.argv.pop(1))",
  "m=importlib.util.module_from_spec(s);s.loader.exec_module(m)",
  "m.sys.platform='darwin'",
  "m.running_paths=lambda:set(json.loads(os.environ.get('TEST_RUNNING_PATHS','[]')))",
  "m.app_pid=lambda settings:os.environ.get('TEST_APP_PID','101')",
  "exec(os.environ.get('TEST_PATCH',''))",
  "sys.exit(m.main(sys.argv[1:]))",
].join(";");

function r(type, payload, proxy) { return { type, payload, proxy }; }
function baseline() {
  const rules = [
    r("AND", "((Domain,gemini.google.com) && (Network,udp))", "REJECT"),
    r("Domain", "gemini.google.com", "STATIC-EGRESS"),
    r("AND", "((Domain,auth.openai.com) && (Network,udp))", "REJECT"),
    r("AND", "((Domain,github.githubassets.com) && (Network,udp))", "REJECT"),
    r("DomainSuffix", "openai.com", "FOREIGN"),
    r("DomainSuffix", "chatgpt.com", "FOREIGN"),
    r("GeoSite", "cn", "DIRECT"), r("GeoIP", "CN", "DIRECT"), r("Match", "", "FOREIGN"),
  ];
  const groups = {
    TRANSIT: { type: "Selector", all: ["TEST-NODE"], now: "TEST-NODE" },
    "STATIC-EGRESS": { type: "Selector", all: ["STATIC-EGRESS-NODE"], now: "STATIC-EGRESS-NODE" },
    "FOREIGN-AUTO": { type: "Fallback", all: ["STATIC-EGRESS", "TRANSIT"], now: "STATIC-EGRESS" },
    FOREIGN: { type: "Selector", all: ["FOREIGN-AUTO", "STATIC-EGRESS", "TRANSIT"], now: "FOREIGN-AUTO" },
  };
  return { rules, groups, version: "test-core-1", mode: "rule", tun: false };
}

async function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync("/tmp/clash-upgrade-test-"));
  const data = path.join(root, "data");
  const snapshots = path.join(root, "snapshots");
  const app = path.join(root, "Test.app");
  fs.mkdirSync(data); fs.mkdirSync(snapshots, { mode: 0o700 });
  fs.mkdirSync(path.join(app, "Contents", "MacOS"), { recursive: true });
  const plist = path.join(app, "Contents", "Info.plist");
  function appVersion(version) {
    fs.writeFileSync(plist, `<?xml version="1.0"?><plist version="1.0"><dict>` +
      `<key>CFBundleShortVersionString</key><string>${version}</string>` +
      `<key>CFBundleExecutable</key><string>Test</string></dict></plist>`);
  }
  appVersion("1.0");
  const generated = path.join(data, "generated.yaml");
  fs.writeFileSync(generated, "mode: rule\ndns:\n  enable: true\nproxy-providers:\n  TEST: {}\n" +
    "proxy-groups:\n- name: TRANSIT\nrules:\n- MATCH,FOREIGN\n");
  const core = path.join(root, "test-core");
  fs.writeFileSync(core, "#!/usr/bin/env python3\nimport pathlib,sys\n" +
    "p=pathlib.Path(__file__).parent\n" +
    "(p/'core-ran').write_text('yes')\n" +
    "print('fixture-private-diagnostic',file=sys.stderr)\n" +
    "sys.exit(1 if (p/'reject').exists() else 0)\n", { mode: 0o700 });
  const files = ["merge", "script", "provider", "bindings"].map(role => {
    const file = path.join(data, role + ".txt");
    fs.writeFileSync(file, "fixture-private-" + role);
    return { role, path: file };
  });
  const socket = path.join(root, "controller.sock");
  const settings = {
    schema: 1, app_bundle: app, mihomo: core, data_dir: data, generated_config: generated,
    controller_socket: socket, snapshot_root: snapshots,
    process_paths: [path.join(app, "Contents", "MacOS", "Test"), core], files,
  };
  const settingsFile = path.join(root, "settings.json");
  const saveSettings = () => fs.writeFileSync(settingsFile, JSON.stringify(settings));
  saveSettings();
  const state = baseline();
  const requests = [];
  let badBody = false;
  let statusCode = 200;
  const server = http.createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, authorization: req.headers.authorization });
    res.statusCode = statusCode;
    const values = { "/version": { version: state.version },
      "/configs": { mode: state.mode, tun: { enable: state.tun } },
      "/rules": { rules: state.rules }, "/proxies": { proxies: state.groups } };
    const body = badBody ? "fixture-private-response" : JSON.stringify(values[req.url]);
    res.write(body.slice(0, 3)); res.end(body.slice(3)); // exercise HTTP chunk decoding
  });
  await new Promise(resolve => server.listen(socket, resolve));
  async function stop() {
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
  t.after(async () => { await stop(); fs.rmSync(root, { recursive: true, force: true }); });
  async function run(operation, extra = [], env = {}) {
    return await new Promise((resolve, reject) => {
      const child = spawn("python3", ["-c", harness, script, operation, "--settings", settingsFile, ...extra],
        { env: { ...process.env, MIHOMO_SECRET: "fixture-auth", ...env } });
      let stdout = "", stderr = "";
      child.stdout.on("data", b => stdout += b);
      child.stderr.on("data", b => stderr += b);
      child.on("error", reject);
      child.on("close", code => {
        assert.equal(stderr, "", "no diagnostic bodies or tracebacks");
        assert(!stdout.includes("fixture-private"));
        assert(!stdout.includes("fixture-auth"));
        resolve({ code, lines: stdout.trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) });
      });
    });
  }
  async function prepare() {
    const out = await run("prepare");
    assert.equal(out.code, 0, JSON.stringify(out));
    return out.lines[0].snapshot;
  }
  return { root, data, snapshots, files, generated, settings, state, requests, appVersion,
    run, prepare, stop, saveSettings,
    badBody: () => badBody = true, unauthorized: () => statusCode = 401 };
}

test("complete private snapshot and read-only verification preserve fallback and credentials", async t => {
  const f = await fixture(t); const snapshot = await f.prepare();
  const manifest = JSON.parse(fs.readFileSync(path.join(snapshot, "manifest.json")));
  assert.equal(manifest.files.length, 4);
  for (const name of fs.readdirSync(snapshot)) {
    assert.equal(fs.statSync(path.join(snapshot, name)).mode & 0o777, 0o600);
  }
  assert.equal(fs.statSync(snapshot).mode & 0o777, 0o700);
  f.state.groups["FOREIGN-AUTO"].now = "TRANSIT";
  const out = await f.run("verify", ["--snapshot", snapshot]);
  assert.equal(out.code, 0); assert.equal(out.lines[0].business, "pending");
  assert.equal(out.lines[0].upgrade_observed, false); assert.equal(out.lines[0].fallback_branch, "TRANSIT");
  assert(f.requests.every(r => r.method === "GET" && r.authorization === "Bearer fixture-auth"));
});

test("source changes during copying never produce an accepted snapshot", async t => {
  const f = await fixture(t);
  const patch = "original=m.fingerprints\ndef unstable(settings):\n v=original(settings)\n " +
    "m.Path(settings['files'][0]['path']).write_bytes(os.urandom(8))\n return v\nm.fingerprints=unstable";
  const out = await f.run("prepare", [], { TEST_PATCH: patch });
  assert.equal(out.code, 1); assert.equal(out.lines[0].reason, "source_changed_during_backup");
  const dir = path.join(f.snapshots, fs.readdirSync(f.snapshots).find(n => n.startsWith("upgrade-")));
  assert(!fs.existsSync(path.join(dir, "COMPLETE")));
  assert.equal((await f.run("restore", ["--snapshot", dir, "--rescue-ready"])).code, 1);
});

test("OS-reported protected service executable is an identity, not a readable file dependency", async t => {
  const f = await fixture(t);
  const protectedDir = path.join(f.root, "protected-service"); fs.mkdirSync(protectedDir, { mode: 0o000 });
  f.settings.process_paths[1] = path.join(protectedDir, "service-core"); f.saveSettings();
  try {
    const snapshot = await f.prepare();
    assert(fs.existsSync(path.join(snapshot, "COMPLETE")));
    assert.equal((await f.run("verify", ["--snapshot", snapshot])).code, 0);
  } finally {
    fs.chmodSync(protectedDir, 0o700);
  }
});

test("Mihomo lowercase GeoIP country payload does not falsely report a missing direct rule", async t => {
  const f = await fixture(t);
  f.state.rules.find(rule => rule.type === "GeoIP").payload = "cn";
  const snapshot = await f.prepare();
  assert.equal((await f.run("verify", ["--snapshot", snapshot])).code, 0);
});

test("existing user edits are preserved and not treated as upgrade damage", async t => {
  const f = await fixture(t); const snapshot = await f.prepare();
  fs.writeFileSync(f.files[0].path, "new user change"); await f.stop();
  const out = await f.run("restore", ["--snapshot", snapshot, "--rescue-ready"]);
  assert.equal(out.code, 1); assert.equal(out.lines[0].reason, "existing_change_requires_review");
  assert.equal(fs.readFileSync(f.files[0].path, "utf8"), "new user change");
  assert(!fs.existsSync(path.join(snapshot, "RESTORE_ATTEMPTED")));
});

test("restore supplements only missing control files, never activates or reloads the core", async t => {
  const f = await fixture(t); const snapshot = await f.prepare(); await f.stop();
  const target = f.files.find(x => x.role === "provider").path; fs.unlinkSync(target);
  const out = await f.run("restore", ["--snapshot", snapshot, "--rescue-ready"]);
  assert.equal(out.code, 0); assert.equal(out.lines[0].restored_files, 1);
  assert.equal(out.lines[0].status, "files_restored_start_app_and_verify");
  assert.equal(fs.readFileSync(target, "utf8"), "fixture-private-provider");
  assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  assert.equal(fs.readdirSync(path.join(snapshot, "after-upgrade")).length, 3);
  fs.unlinkSync(target);
  assert.equal((await f.run("restore", ["--snapshot", snapshot, "--rescue-ready"])).code, 1);
  assert(!fs.existsSync(target), "one attempt per snapshot");
});

test("running app or reachable controller blocks restoration", async t => {
  const f = await fixture(t); const snapshot = await f.prepare(); fs.unlinkSync(f.files[0].path);
  let out = await f.run("restore", ["--snapshot", snapshot, "--rescue-ready"]);
  assert.equal(out.code, 1); assert.equal(out.lines[0].reason, "controller_still_running");
  await f.stop();
  out = await f.run("restore", ["--snapshot", snapshot, "--rescue-ready"],
    { TEST_RUNNING_PATHS: JSON.stringify([f.settings.process_paths[0]]) });
  assert.equal(out.lines[0].reason, "app_or_core_still_running");
  assert(!fs.existsSync(f.files[0].path));
});

test("damaged snapshot and missing binding registry stop before any restore", async t => {
  const f = await fixture(t); const snapshot = await f.prepare(); await f.stop();
  fs.unlinkSync(f.files.find(x => x.role === "bindings").path);
  const out = await f.run("restore", ["--snapshot", snapshot, "--rescue-ready"]);
  assert.equal(out.lines[0].reason, "non_control_file_missing_requires_review");
  fs.writeFileSync(path.join(snapshot, "0000.bin"), "damaged");
  assert.equal((await f.run("verify", ["--snapshot", snapshot])).lines[0].reason, "snapshot_blob_damaged");
});

test("symlink substitution cannot redirect restore outside the original destination", async t => {
  const f = await fixture(t); const snapshot = await f.prepare(); await f.stop();
  const target = f.files[0].path; fs.unlinkSync(target);
  const elsewhere = path.join(f.root, "elsewhere"); fs.writeFileSync(elsewhere, "keep me");
  fs.symlinkSync(elsewhere, target);
  const out = await f.run("restore", ["--snapshot", snapshot, "--rescue-ready"]);
  assert.equal(out.code, 1); assert.equal(fs.readFileSync(elsewhere, "utf8"), "keep me");
});

test("nodes, rules, DNS, TUN or core validation changes cannot pass silently", async t => {
  const f = await fixture(t); const snapshot = await f.prepare();
  const check = async () => assert.equal((await f.run("verify", ["--snapshot", snapshot])).code, 1);
  f.state.groups.TRANSIT.all.push("NEW-NODE"); await check(); f.state.groups.TRANSIT.all.pop();
  f.state.rules.pop(); await check(); f.state.rules.push(r("Match", "", "FOREIGN"));
  f.state.tun = true; await check(); f.state.tun = false;
  const original = fs.readFileSync(f.generated); fs.appendFileSync(f.generated, "dns:\n  enable: false\n");
  await check(); fs.writeFileSync(f.generated, original);
  fs.writeFileSync(path.join(f.root, "reject"), "yes");
  const out = await f.run("verify", ["--snapshot", snapshot]);
  assert.equal(out.lines[0].reason, "mihomo_config_rejected");
});

test("new application version must be running in a new process", async t => {
  const f = await fixture(t); const snapshot = await f.prepare(); f.appVersion("2.0");
  let out = await f.run("verify", ["--snapshot", snapshot]);
  assert.equal(out.lines[0].reason, "new_app_not_restarted");
  out = await f.run("verify", ["--snapshot", snapshot, "--wait", "2", "--rescue-ready"], { TEST_APP_PID: "102" });
  assert.equal(out.code, 0); assert.equal(out.lines[0].upgrade_observed, true);
});

test("unchanged version times out without mutations or treating restart as upgrade", async t => {
  const f = await fixture(t); const snapshot = await f.prepare();
  const before = fs.readFileSync(f.files[0].path);
  const out = await f.run("verify", ["--snapshot", snapshot, "--wait", "1", "--rescue-ready"], { TEST_APP_PID: "102" });
  assert.equal(out.code, 1); assert.equal(out.lines[0].reason, "upgrade_wait_timed_out");
  assert.deepEqual(fs.readFileSync(f.files[0].path), before);
  assert(!fs.existsSync(path.join(snapshot, "RESTORE_ATTEMPTED")));
  assert(f.requests.every(r => r.method === "GET"));
});

test("errors suppress controller bodies and core diagnostics, including authorization errors", async t => {
  const f = await fixture(t); f.badBody();
  const out = await f.run("prepare"); assert.equal(out.code, 1);
  f.unauthorized();
  const unauthorized = await f.run("prepare"); assert.equal(unauthorized.code, 1);
  assert.equal(unauthorized.lines[0].reason, "controller_authorization_required");
});

test("authorization failure stops the upgrade wait immediately instead of hiding behind timeout", async t => {
  const f = await fixture(t); const snapshot = await f.prepare(); f.unauthorized();
  const out = await f.run("verify", ["--snapshot", snapshot, "--wait", "1", "--rescue-ready"]);
  assert.equal(out.code, 1); assert.equal(out.lines[0].reason, "controller_authorization_required");
});

test("concurrent tool invocation cannot start another snapshot or recovery", async t => {
  const f = await fixture(t);
  const holder = spawn("python3", ["-c", "import fcntl,sys,time; " +
    "f=open(sys.argv[1],'w');fcntl.flock(f,fcntl.LOCK_EX);print('ready',flush=True);time.sleep(20)",
    path.join(f.snapshots, ".operation.lock")]);
  const closed = new Promise(resolve => holder.once("close", resolve));
  t.after(() => holder.kill());
  await new Promise((resolve, reject) => { holder.stdout.once("data", resolve); holder.once("error", reject); });
  const out = await f.run("prepare");
  assert.equal(out.code, 1); assert.equal(out.lines[0].reason, "another_operation_is_running");
  assert.equal(f.requests.length, 0);
  holder.kill(); await closed;
});

test("unsafe backup locations, missing rescue confirmation and disabled guards are rejected", async t => {
  const f = await fixture(t);
  const out = await f.run("prepare", ["--wait", "1"]);
  assert.equal(out.lines[0].reason, "rescue_confirmation_required");
  f.state.rules[0].extra = { disabled: true };
  assert.equal((await f.run("prepare")).lines[0].reason, "disabled_rule");
  delete f.state.rules[0].extra;
  f.state.rules[3].payload = "((Domain,github.githubassets.com.example.org) && (Network,udp))";
  assert.equal((await f.run("prepare")).lines[0].reason, "required_udp_guard_missing");
  f.settings.snapshot_root = f.data; f.saveSettings();
  assert.equal((await f.run("prepare")).code, 1);
});

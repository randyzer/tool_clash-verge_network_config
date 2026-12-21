#!/usr/bin/env python3
"""On-demand local snapshots and read-only Mihomo upgrade checks (Python 3.9+)."""

import argparse
import contextlib
import datetime
import hashlib
import http.client
import json
import os
from pathlib import Path
import plistlib
import re
import socket
import stat
import subprocess
import sys
import tempfile
import time


GROUPS = ("TRANSIT", "STATIC-EGRESS", "FOREIGN-AUTO", "FOREIGN")
RESTORABLE = {"merge", "script", "provider"}
BLOCKS = ("dns", "proxy-providers", "proxy-groups", "rules")


class Stop(Exception):
    """Only fixed, non-sensitive messages may cross the CLI boundary."""


def need(condition, code):
    if not condition:
        raise Stop(code)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def regular(path):
    need(not path.is_symlink() and path.is_file(), "regular_file_required")
    need(path.parent.resolve() == path.parent, "path_changed")
    return path.read_bytes()


def private_write(path, data):
    with path.open("xb") as f:
        os.chmod(path, 0o600)
        f.write(data)
        f.flush()
        os.fsync(f.fileno())


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True).encode("utf-8")


def absolute(value):
    need(isinstance(value, str) and Path(value).is_absolute(), "absolute_path_required")
    p = Path(value)
    need(not p.is_symlink(), "symlink_not_allowed")
    return p.resolve()


def load_settings(path):
    raw = json.loads(Path(path).read_text())
    need(raw.get("schema") == 1, "unsupported_settings")
    result = {k: absolute(raw[k]) for k in (
        "app_bundle", "mihomo", "data_dir", "generated_config", "controller_socket", "snapshot_root"
    )}
    need(result["snapshot_root"].is_dir(), "create_approved_snapshot_root_first")
    root = result["snapshot_root"]
    need(root != Path(root.anchor), "unsafe_snapshot_root")
    need(root.stat().st_uid == os.getuid() and stat.S_IMODE(root.stat().st_mode) == 0o700,
         "snapshot_root_must_be_private")
    repo = Path(__file__).resolve().parent.parent
    for protected in (repo, result["data_dir"], result["app_bundle"]):
        need(root != protected and protected not in root.parents and root not in protected.parents,
             "snapshot_root_overlaps_live_data_or_repository")
    # ps can report a protected or unlinked service executable. These are process
    # identities, not files to open or resolve; retain the exact OS-reported paths.
    result["process_paths"] = raw["process_paths"]
    need(isinstance(result["process_paths"], list) and all(
        isinstance(p, str) and Path(p).is_absolute() and os.path.normpath(p) == p
        for p in result["process_paths"]), "absolute_process_paths_required")
    need(bool(result["process_paths"]), "process_paths_required")
    result["files"] = []
    for item in raw["files"]:
        role = item["role"]
        need(isinstance(role, str) and re.fullmatch(r"[a-z][a-z0-9-]*", role), "invalid_role")
        p = absolute(item["path"])
        need(root != p and root not in p.parents, "source_inside_snapshot_root")
        result["files"].append({"path": str(p), "role": role})
    roles = [f["role"] for f in result["files"]]
    paths = [f["path"] for f in result["files"]]
    need(len(roles) == len(set(roles)) and len(paths) == len(set(paths)), "duplicate_file")
    need(RESTORABLE <= set(roles), "three_control_files_required")
    need(str(result["generated_config"]) not in paths, "generated_config_is_evidence_only")
    return result


class Controller(http.client.HTTPConnection):
    def __init__(self, path, timeout):
        super().__init__("localhost", timeout=timeout)
        self.path = str(path)

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self.path)


def query(settings, endpoint, timeout=3):
    need(endpoint in ("/version", "/configs", "/rules", "/proxies"), "unsupported_query")
    headers = {}
    secret = os.environ.get("MIHOMO_SECRET")
    if secret:
        headers["Authorization"] = "Bearer " + secret
    c = Controller(settings["controller_socket"], timeout)
    try:
        c.request("GET", endpoint, headers=headers)
        response = c.getresponse()
        need(response.status not in (401, 403), "controller_authorization_required")
        need(response.status == 200, "controller_not_ready")
        body = response.read(4 * 1024 * 1024 + 1)
        need(len(body) <= 4 * 1024 * 1024, "controller_response_too_large")
        return json.loads(body)
    finally:
        c.close()


def checked_core(settings, timeout=30):
    need(0 < timeout <= 30, "invalid_core_timeout")
    with tempfile.TemporaryFile() as output:
        result = subprocess.run(
            [str(settings["mihomo"]), "-t", "-d", str(settings["data_dir"]),
             "-f", str(settings["generated_config"])],
            stdout=output, stderr=output, timeout=timeout,
        )
    need(result.returncode == 0, "mihomo_config_rejected")


def app_version(settings):
    p = settings["app_bundle"] / "Contents" / "Info.plist"
    value = plistlib.loads(regular(p)).get("CFBundleShortVersionString")
    need(isinstance(value, str) and bool(value), "app_version_unavailable")
    return value


def configured_blocks(raw):
    # Compare exact blocks, not a partial YAML interpretation. Mihomo validates syntax.
    # Unsupported serialization or any migration requires review instead of a guessed conversion.
    lines = raw.decode("utf-8").splitlines()
    result = {}
    starts = [i for i, line in enumerate(lines) if line and not line[0].isspace()
              and not line.startswith(("-", "#")) and ":" in line]
    for name in BLOCKS:
        indexes = [i for i in starts if lines[i].startswith(name + ":")]
        need(len(indexes) == 1, "config_block_missing_or_unsupported")
        start = indexes[0]
        end = next((i for i in starts if i > start), len(lines))
        result[name] = digest("\n".join(lines[start:end]).rstrip().encode())
    return result


def live_state(settings, timeout=3):
    version = query(settings, "/version", timeout).get("version")
    cfg = query(settings, "/configs", timeout)
    rules = query(settings, "/rules", timeout)["rules"]
    proxies = query(settings, "/proxies", timeout)["proxies"]
    need(isinstance(version, str) and cfg.get("mode") == "rule", "unexpected_core_or_mode")
    need(isinstance(cfg.get("tun", {}).get("enable"), bool), "tun_state_unavailable")
    need(isinstance(rules, list) and bool(rules), "rules_unavailable")
    definitions = []
    for r in rules:
        need(all(k in r for k in ("type", "payload", "proxy")), "unsupported_rule_shape")
        need(not r.get("extra", {}).get("disabled", False), "disabled_rule")
        definitions.append({k: r[k] for k in ("type", "payload", "proxy")})
    groups = {}
    for name in GROUPS:
        g = proxies.get(name, {})
        need(g.get("type") == ("Fallback" if name == "FOREIGN-AUTO" else "Selector"),
             "managed_group_missing_or_changed")
        need(isinstance(g.get("all"), list) and g.get("now") in g["all"], "group_selection_invalid")
        groups[name] = {"type": g["type"], "all": g["all"], "now": g["now"]}
    need(groups["FOREIGN-AUTO"]["all"] == ["STATIC-EGRESS", "TRANSIT"], "fallback_order_changed")
    need(groups["FOREIGN"]["all"] == ["FOREIGN-AUTO", "STATIC-EGRESS", "TRANSIT"],
         "foreign_choices_changed")
    def guard_for(kind, host):
        return "((%s,%s)&&(network,udp))" % (kind.lower(), host.lower())

    def has_guard(kind, host, before):
        expected = guard_for(kind, host)
        return any(r["type"] == "AND" and r["proxy"] == "REJECT"
                   and re.sub(r"\s+", "", r["payload"]).lower() == expected
                   for r in definitions[:before])

    for host in ("auth.openai.com", "github.githubassets.com"):
        need(has_guard("Domain", host, len(definitions)), "required_udp_guard_missing")
    static = [(i, r) for i, r in enumerate(definitions) if r["proxy"] == "STATIC-EGRESS"]
    need(bool(static), "static_rules_missing")
    first_direct_app = next((i for i, r in enumerate(definitions)
                             if r["type"].startswith("Process") and r["proxy"] == "DIRECT"), len(definitions))
    for i, r in static:
        need(r["type"] in ("Domain", "DomainSuffix") and has_guard(r["type"], r["payload"], i)
             and i < first_direct_app, "static_guard_or_priority_invalid")
    for kind, host, target in (("DomainSuffix", "openai.com", "FOREIGN"),
                               ("DomainSuffix", "chatgpt.com", "FOREIGN"),
                               ("GeoSite", "cn", "DIRECT"), ("GeoIP", "CN", "DIRECT")):
        need(any(r["type"] == kind and r["payload"].casefold() == host.casefold() and r["proxy"] == target
                 for r in definitions), "required_business_rule_missing")
    need(definitions[-1]["type"].lower() == "match" and definitions[-1]["proxy"] == "FOREIGN",
         "final_rule_changed")
    return {"app_version": app_version(settings), "app_pid": app_pid(settings),
            "core_version": version, "mode": cfg["mode"],
            "tun": cfg["tun"]["enable"], "groups": groups, "rules": definitions}


def selection_contract(state):
    return {name: {k: v for k, v in group.items() if k != "now" or name != "FOREIGN-AUTO"}
            for name, group in state["groups"].items()}


def fingerprints(settings):
    return [digest(regular(Path(f["path"]))) for f in settings["files"]]


def snapshot(settings):
    checked_core(settings)
    root = settings["snapshot_root"]
    path = Path(tempfile.mkdtemp(prefix="upgrade-", dir=str(root)))
    os.chmod(path, 0o700)
    # Interrupted directories intentionally remain incomplete and cannot be restored.
    for attempt in range(2):
        start = fingerprints(settings)
        generated = regular(settings["generated_config"])
        state = live_state(settings)
        files = []
        for i, f in enumerate(settings["files"]):
            data = regular(Path(f["path"]))
            blob = "%04d.bin" % i
            target = path / blob
            if target.exists():
                target.unlink()
            private_write(target, data)
            files.append(dict(f, blob=blob, sha256=digest(data)))
        stable = (start == [f["sha256"] for f in files] == fingerprints(settings)
                  and generated == regular(settings["generated_config"])
                  and state == live_state(settings))
        if stable:
            break
    need(stable, "source_changed_during_backup")
    private_write(path / "generated.bin", generated)
    manifest = {"schema": 1, "created_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "files": files, "generated_sha256": digest(generated),
                "blocks": configured_blocks(generated), "state": state}
    encoded = json_bytes(manifest)
    private_write(path / "manifest.json", encoded)
    private_write(path / "COMPLETE", digest(encoded).encode())
    return path


def read_snapshot(settings, path):
    path = absolute(str(path))
    need(path.parent == settings["snapshot_root"] and path.is_dir(), "snapshot_outside_approved_root")
    need(stat.S_IMODE(path.stat().st_mode) == 0o700 and path.stat().st_uid == os.getuid(),
         "snapshot_permissions_invalid")
    raw = regular(path / "manifest.json")
    need(regular(path / "COMPLETE").decode() == digest(raw), "snapshot_incomplete_or_damaged")
    m = json.loads(raw)
    need(m.get("schema") == 1, "unsupported_snapshot")
    files = m["files"]
    need([{k: f[k] for k in ("path", "role")} for f in files] == settings["files"],
         "snapshot_file_list_changed")
    for i, f in enumerate(files):
        need(f["blob"] == "%04d.bin" % i, "invalid_snapshot_blob")
        need(digest(regular(path / f["blob"])) == f["sha256"], "snapshot_blob_damaged")
    need(digest(regular(path / "generated.bin")) == m["generated_sha256"], "snapshot_blob_damaged")
    return path, m


def check_preserved(settings, manifest):
    for f in manifest["files"]:
        need(digest(regular(Path(f["path"]))) == f["sha256"], "source_changed_requires_review")


def verify(settings, manifest, require_change=False, timeout=30):
    check_preserved(settings, manifest)
    generated = regular(settings["generated_config"])
    need(configured_blocks(generated) == manifest["blocks"], "config_migration_requires_review")
    checked_core(settings, timeout)
    state = live_state(settings, min(timeout, 3))
    before = manifest["state"]
    need(state["rules"] == before["rules"], "loaded_rules_changed")
    need(selection_contract(state) == selection_contract(before), "manual_selection_or_nodes_changed")
    need(state["tun"] == before["tun"] and state["mode"] == before["mode"], "network_state_changed")
    if require_change:
        need((state["app_version"], state["core_version"]) !=
             (before["app_version"], before["core_version"]), "upgrade_not_observed")
    if state["app_version"] != before["app_version"]:
        need(state["app_pid"] != before["app_pid"], "new_app_not_restarted")
    # Recheck after API and core reads; a concurrent edit must not turn into a pass.
    check_preserved(settings, manifest)
    need(generated == regular(settings["generated_config"]), "config_changed_during_verification")
    return {"status": "config_verified", "business": "pending", "upgrade_observed":
            (state["app_version"], state["core_version"]) !=
            (before["app_version"], before["core_version"]),
            "fallback_branch": state["groups"]["FOREIGN-AUTO"]["now"]}


def wait_for_upgrade(settings, manifest, seconds):
    need(0 < seconds <= 600, "wait_must_be_between_1_and_600_seconds")
    need(manifest["state"]["tun"] is False, "close_clash_tun_before_upgrade_window")
    deadline = time.monotonic() + seconds
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise Stop("upgrade_wait_timed_out")
        try:
            versions = (app_version(settings), query(settings, "/version", min(3, remaining)).get("version"))
            need(versions != (manifest["state"]["app_version"], manifest["state"]["core_version"]),
                 "upgrade_not_observed")
            remaining = deadline - time.monotonic()
            need(remaining > 0, "upgrade_wait_timed_out")
            return verify(settings, manifest, require_change=True, timeout=min(30, remaining))
        except Stop as error:
            if str(error) not in ("upgrade_not_observed", "controller_not_ready", "app_process_not_ready",
                                  "new_app_not_restarted"):
                raise
        except (OSError, http.client.HTTPException):
            pass
        # Waiting is read-only. No recovery, restart or network mutation happens on a retry.
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise Stop("upgrade_wait_timed_out")
        time.sleep(min(5, remaining))


def running_paths():
    result = subprocess.run(["/bin/ps", "-axww", "-o", "comm="], capture_output=True, timeout=5)
    need(result.returncode == 0, "cannot_confirm_process_state")
    return set(result.stdout.decode("utf-8", errors="replace").splitlines())


def app_pid(settings):
    result = subprocess.run(["/bin/ps", "-axww", "-o", "pid=,comm="], capture_output=True, timeout=5)
    need(result.returncode == 0, "cannot_confirm_process_state")
    app_path = str(settings["app_bundle"] / "Contents" / "MacOS" /
                   plistlib.loads(regular(settings["app_bundle"] / "Contents" / "Info.plist"))["CFBundleExecutable"])
    need(app_path in settings["process_paths"], "app_process_path_not_configured")
    found = []
    for line in result.stdout.decode("utf-8", errors="replace").splitlines():
        parts = line.strip().split(None, 1)
        if len(parts) == 2 and parts[1] == app_path:
            found.append(parts[0])
    need(len(found) == 1, "app_process_not_ready")
    return found[0]


def require_stopped(settings):
    need(not set(settings["process_paths"]) & {p.strip() for p in running_paths()}, "app_or_core_still_running")
    try:
        query(settings, "/version")
    except (FileNotFoundError, ConnectionRefusedError):
        need(not set(settings["process_paths"]) & {p.strip() for p in running_paths()},
             "app_or_core_still_running")
        return
    # Authentication failures, permission errors or timeouts do not prove the core is stopped.
    raise Stop("controller_still_running")


def restore(settings, path, manifest):
    require_stopped(settings)
    missing = []
    for f in manifest["files"]:
        target = Path(f["path"])
        if target.exists() or target.is_symlink():
            need(digest(regular(target)) == f["sha256"], "existing_change_requires_review")
        else:
            need(f["role"] in RESTORABLE, "non_control_file_missing_requires_review")
            need(target.parent.is_dir() and target.parent.resolve() == target.parent, "restore_parent_changed")
            missing.append(f)
    if not missing:
        return {"status": "nothing_to_restore"}
    # Exclusive marker persists after interruption or failure: no automatic second attempt.
    private_write(path / "RESTORE_ATTEMPTED", b"one attempt\n")
    require_stopped(settings)
    # Preserve the existing post-upgrade files before making any writes.
    evidence = path / "after-upgrade"
    evidence.mkdir(mode=0o700)
    for f in manifest["files"]:
        target = Path(f["path"])
        if target.exists():
            private_write(evidence / f["blob"], regular(target))
    restored = 0
    for f in missing:
        require_stopped(settings)
        target = Path(f["path"])
        need(target.parent.resolve() == target.parent, "restore_parent_changed")
        data = regular(path / f["blob"])
        need(digest(data) == f["sha256"], "snapshot_blob_damaged")
        # link() publishes an already-fsynced file without ever overwriting an existing destination.
        fd, staged_name = tempfile.mkstemp(prefix=".upgrade-restore-", dir=str(target.parent))
        staged = Path(staged_name)
        try:
            with os.fdopen(fd, "wb") as output:
                os.fchmod(output.fileno(), 0o600)
                output.write(data)
                output.flush()
                os.fsync(output.fileno())
            os.link(str(staged), str(target))
        finally:
            staged.unlink()
        restored += 1
    private_write(path / "RESTORED", str(restored).encode())
    return {"status": "files_restored_start_app_and_verify", "restored_files": restored,
            "business": "pending"}


@contextlib.contextmanager
def operation_lock(root):
    # flock is released by the OS on exit or interruption; the file is not a permanent task.
    import fcntl
    p = root / ".operation.lock"
    fd = os.open(str(p), os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        os.fchmod(fd, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Stop("another_operation_is_running")
        yield
    finally:
        os.close(fd)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("prepare", "verify", "restore"))
    parser.add_argument("--settings", required=True, help="local explicit JSON settings; never contains credentials")
    parser.add_argument("--snapshot", help="existing snapshot directory for verify/restore")
    parser.add_argument("--wait", type=int, default=0, help="read-only wait, at most 600 seconds")
    parser.add_argument("--rescue-ready", action="store_true", help="user confirms independent rescue VPN is ready")
    args = parser.parse_args(argv)
    try:
        os.umask(0o077)
        need(sys.platform == "darwin", "only_macos_is_supported")
        need(0 <= args.wait <= 600, "invalid_wait")
        need(not args.wait or args.operation != "restore", "restore_cannot_wait")
        need(not args.wait or args.rescue_ready, "rescue_confirmation_required")
        settings = load_settings(args.settings)
        with operation_lock(settings["snapshot_root"]):
            if args.operation == "prepare":
                need(not args.snapshot, "prepare_does_not_accept_snapshot")
                path = snapshot(settings)
                print(json.dumps({"status": "backed_up", "snapshot": str(path)}, ensure_ascii=False), flush=True)
                _, manifest = read_snapshot(settings, path)
                result = wait_for_upgrade(settings, manifest, args.wait) if args.wait else None
            else:
                need(bool(args.snapshot), "snapshot_required")
                path, manifest = read_snapshot(settings, args.snapshot)
                if args.operation == "restore":
                    need(args.rescue_ready, "rescue_confirmation_required")
                    result = restore(settings, path, manifest)
                else:
                    result = (wait_for_upgrade(settings, manifest, args.wait) if args.wait
                              else verify(settings, manifest))
            if result:
                print(json.dumps(result, ensure_ascii=False))
        return 0
    except Stop as e:
        print(json.dumps({"status": "needs_attention", "reason": str(e)}))
        return 1
    except KeyboardInterrupt:
        print(json.dumps({"status": "stopped", "reason": "interrupted"}))
        return 130
    except Exception:
        # No traceback, response body, subprocess output, paths or credentials on failures.
        print(json.dumps({"status": "needs_attention", "reason": "local_io_or_response_error"}))
        return 1


if __name__ == "__main__":
    sys.exit(main())

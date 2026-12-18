"""User-selected, scoped jobs. The parent passes credentials once over stdin."""

import json
import os
import re
import signal
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

COMMANDS = {
    "disk": ["df", "-Ph"],
    "health": ["uptime"],
    "identity": ["id", "-un"],
    "memory": ["free", "-h"],
    "system": ["uname", "-sr"],
    "clock": ["date", "-u"],
}


def emit(**message):
    print(json.dumps(message, ensure_ascii=False), flush=True)


def stop(*args):
    raise InterruptedError()


def install_askpass(root, env):
    # The relocatable Python payload has no globally installed ansible console script.
    # Ansible's SSH plugin invokes that script via PATH to read its single-use shared memory.
    import shlex

    command = (
        'import sys; sys.argv[0]="ansible"; from ansible.cli.adhoc import main; main()'
    )
    wrapper = root / "ansible"
    wrapper.write_text(
        "#!/bin/sh\nexec "
        + shlex.quote(sys.executable)
        + " -I -c "
        + shlex.quote(command)
        + ' "$@"\n'
    )
    wrapper.chmod(0o700)
    env["PATH"] = str(root) + os.pathsep + env["PATH"]


def run_linux(profile, action, secret, local=False):
    if action not in COMMANDS:
        raise ValueError("未知的只读操作")
    argv = COMMANDS[action]
    if local and sys.platform == "darwin":
        argv = {"disk": ["df", "-Ph", "/"], "memory": ["vm_stat"]}.get(action, argv)
    username = profile.get("account", "")
    hosts = list(dict.fromkeys(h.strip() for h in profile["host"].split(",")))
    if len(hosts) > 20 or not all(
        re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}", h) for h in hosts
    ):
        raise ValueError("请提供合法的主机名，最多 20 台")
    port = int(profile.get("port", 22))
    if not local and (
        not 1 <= port <= 65535
        or not re.fullmatch(r"[\w][\w.-]{0,63}", username, re.ASCII)
    ):
        raise ValueError("请检查 SSH 用户和端口")
    kerberos = profile.get("auth") == "kerberos"
    if (
        not local
        and kerberos
        and subprocess.call(
            ["/usr/bin/klist", "-s"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    ):
        raise ValueError("请先完成 kinit 并检查票据有效期")
    if kerberos and profile.get("principal"):
        tickets = subprocess.run(["/usr/bin/klist"], capture_output=True, text=True)
        if not re.search(
            r"(?im)^\s*(?:Default principal|Principal)\s*:\s*"
            + re.escape(profile["principal"])
            + r"\s*$",
            tickets.stdout,
        ):
            raise ValueError("当前票据与绑定身份不符，请重新进行 kinit")
    if not local and not kerberos and not secret:
        raise ValueError("缺少 SSH 凭据")
    with tempfile.TemporaryDirectory(prefix="openskydive-run-") as folder:
        root = Path(folder)
        env = {
            k: v
            for k, v in os.environ.items()
            if k in ("HOME", "PATH", "LANG", "TMPDIR", "KRB5CCNAME", "KRB5_CONFIG")
        }
        env.update(
            ANSIBLE_HOME=folder,
            ANSIBLE_HOST_KEY_CHECKING="True",
            ANSIBLE_NOCOLOR="1",
            ANSIBLE_RETRY_FILES_ENABLED="False",
            LANG="en_US.UTF-8",
        )
        # Strict key checks, no implicit forwarding, passwords never appear on argv.
        common = "-F /dev/null -o StrictHostKeyChecking=yes -o ClearAllForwardings=yes -o ForwardAgent=no -o ConnectionAttempts=1 "
        common += (
            "-o GSSAPIAuthentication=yes -o GSSAPIDelegateCredentials=no -o PreferredAuthentications=gssapi-with-mic"
            if kerberos
            else "-o PreferredAuthentications=password -o NumberOfPasswordPrompts=1"
        )
        inventory = {
            "all": {
                "hosts": {
                    f"target{i}": {"ansible_host": host} for i, host in enumerate(hosts)
                },
                "vars": {
                    "ansible_connection": "local" if local else "ssh",
                    "ansible_port": port,
                    "ansible_user": username,
                    "ansible_ssh_common_args": common,
                    "ansible_ssh_args": "-o ControlMaster=no -o ControlPath=none",
                    "ansible_python_interpreter": sys.executable
                    if local
                    else "auto_silent",
                },
            }
        }
        (root / "inventory.json").write_text(json.dumps(inventory))
        args = [
            sys.executable,
            "-I",
            "-m",
            "ansible",
            "adhoc",
            "all",
            "-i",
            "inventory.json",
            "-f",
            "4",
            "-T",
            "12",
            "-m",
            "ansible.builtin.command",
            "-a",
            json.dumps({"argv": argv}),
            "--tree",
            "results",
        ]
        if not kerberos and not local:
            install_askpass(root, env)
            args += ["-e", "@/dev/stdin"]
        config = root / "ansible.cfg"
        config.write_text("[defaults]\nretry_files_enabled=False\n")
        env["ANSIBLE_CONFIG"] = str(config)
        child = subprocess.Popen(
            args,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=root,
            env=env,
            start_new_session=True,
        )
        try:
            child.communicate(
                json.dumps({"ansible_password": secret}).encode()
                if not local and not kerberos
                else None,
                timeout=150,
            )
        finally:
            if child.poll() is None:
                os.killpg(child.pid, signal.SIGTERM)
                child.wait(timeout=6)
        output = []
        for i, host in enumerate(hosts):
            file = root / "results" / f"target{i}"
            result = json.loads(file.read_text()) if file.exists() else {}
            ok = result.get("rc") == 0
            detail = (
                result.get("stdout", "")[:2400]
                if ok
                else "连接或认证失败，请核实网络、已知主机指纹、SSH 权限与 Python 环境"
            )
            if not ok and re.search("host key|verification failed", str(result), re.I):
                detail = "主机指纹未确认或已变化。请先通过受信渠道核实 SSH 主机指纹。"
            output.append({"host": host, "ok": ok, "text": detail})
        return output


def cloud(profile, action, secret, code="", factory=None):
    if factory is None:
        from e2b import Sandbox

        factory = Sandbox
    url = urlsplit(profile["url"])
    volcano = profile["kind"] == "volcano"
    pattern = (
        r"api\.vefaas-(?:dev-)?e2b\.sandbox-[a-z0-9-]+\.volcapig\.com"
        if volcano
        else r"api\.[a-z0-9-]+\.sandbox\.aliyuncs\.com"
    )
    if not (
        url.scheme == "https"
        and url.hostname
        and re.fullmatch(pattern, url.hostname)
        and url.port in (None, 443)
        and url.path in ("", "/")
        and not (url.username or url.password or url.query or url.fragment)
    ):
        raise ValueError("仅支持云厂商官方 HTTPS 端点，请核对地域与域名")
    domain = profile.get("domain", "")
    if (volcano and domain) or (not volcano and "api." + domain != url.hostname):
        raise ValueError("请使用与 API URL 对应的沙箱域名")
    if not profile.get("template") or not secret:
        raise ValueError("缺少模板 ID 或 E2B API Key")
    options = {"api_key": secret, "api_url": profile["url"]}
    if domain:
        options["domain"] = domain
    if action == "check":
        headers = (
            {"X-VeFaaS-Function-Id": profile["template"]}
            if profile["kind"] == "volcano"
            else {}
        )
        factory.list(limit=1, headers=headers, **options).next_items()
        return [{"host": "控制面", "ok": True, "text": "凭据检查通过，未创建实例"}]
    if action == "recover":
        if not re.fullmatch(r"[a-zA-Z0-9_-]{4,128}", code):
            raise ValueError("实例 ID 无效")
        ok = factory.kill(code, **options)
        return [
            {
                "host": code,
                "ok": bool(ok),
                "text": "已请求回收" if ok else "请在控制台确认回收状态",
            }
        ]
    if action not in COMMANDS and not (
        action == "script" and code.strip() and len(code) <= 8000
    ):
        raise ValueError("缺少可执行内容")
    sandbox = factory.create(template=profile["template"], timeout=180, **options)
    emit(instance=sandbox.sandbox_id)
    try:
        cmd = code if action == "script" else " ".join(COMMANDS[action])
        event = sandbox.commands.run(cmd, timeout=90)
        return [
            {
                "host": sandbox.sandbox_id,
                "ok": event.exit_code == 0,
                "text": event.stdout[:4000],
            }
        ]
    finally:
        if not sandbox.kill():
            raise ValueError("实例回收未确认，请在控制台核对")
        emit(released=True)


def main():
    signal.signal(signal.SIGTERM, stop)
    os.umask(0o077)
    data = json.load(sys.stdin)
    profile = data["profile"]
    secret = data.pop("secret", "")
    try:
        if profile["kind"] == "mac":
            items = run_linux(
                {"host": "localhost", "account": "local"},
                data["action"],
                "",
                local=True,
            )
        elif profile["kind"] == "linux":
            items = run_linux(profile, data["action"], secret)
        elif profile["kind"] in ("volcano", "aliyun"):
            items = cloud(profile, data["action"], secret, data.get("code", ""))
        else:
            raise ValueError("未知环境")
        for item in items:
            if secret:
                item["text"] = item["text"].replace(secret, "[已隐藏]")
        emit(results=items)
    except InterruptedError:
        emit(error="任务中止，请核对远端状态")
    except ValueError as exc:
        emit(
            error=str(exc)
            if re.match("^[一-龥]", str(exc))
            else "配置错误，请核实目标和授权"
        )
    except Exception:
        emit(error="调用失败，请检查服务是否开通、凭据、地域、模板和网络")


if __name__ == "__main__":
    main()

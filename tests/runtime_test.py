import sys, unittest, os, subprocess, tempfile, json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "runtime"))
from execute import cloud, run_linux, install_askpass


class Sandbox:
    killed = False
    sandbox_id = "fixture"

    @classmethod
    def create(cls, **opts):
        assert opts["timeout"] == 180
        return cls()

    @property
    def commands(self):
        return self

    def run(self, cmd, timeout):
        if cmd == "bad":
            raise RuntimeError()
        return SimpleNamespace(exit_code=0, stdout="ok")

    def kill(self):
        Sandbox.killed = True
        return True


class TestRuntime(unittest.TestCase):
    def test_cloud(self):
        for kind, domain in [
            ("volcano", "api.vefaas-e2b.sandbox-cn-beijing.volcapig.com"),
            ("aliyun", "api.cn-beijing.sandbox.aliyuncs.com"),
        ]:
            profile = {"kind": kind, "template": "test", "url": "https://" + domain}
            if kind == "aliyun":
                profile["domain"] = domain[4:]
            for cmd in ("echo ok", "bad"):
                Sandbox.killed = False
                with patch("execute.emit"):
                    if cmd == "bad":
                        with self.assertRaises(RuntimeError):
                            cloud(profile, "script", "stub", cmd, Sandbox)
                    else:
                        self.assertTrue(
                            cloud(profile, "script", "stub", cmd, Sandbox)[0]["ok"]
                        )
                self.assertTrue(Sandbox.killed)
            profile["url"] += ".example.net"
            with self.assertRaises(ValueError):
                cloud(profile, "script", "stub", "a", Sandbox)

    def test_mac(self):
        self.assertTrue(
            run_linux({"host": "localhost"}, "clock", "", local=True)[0]["ok"]
        )

    def test_blocked(self):
        for host in ("-F", "test host", "a,b;"):
            with self.assertRaises(ValueError):
                run_linux({"host": host, "account": "test"}, "disk", "x")
        with self.assertRaises(ValueError):
            run_linux({"host": "test"}, "script", "x")

    def test_ticket(self):
        with (
            patch("subprocess.call", return_value=1),
            self.assertRaisesRegex(ValueError, "kinit"),
        ):
            run_linux(
                {"host": "test", "auth": "kerberos", "account": "test"}, "clock", ""
            )

    def test_relocated_helper(self):
        from multiprocessing.shared_memory import SharedMemory

        shm = SharedMemory(create=True, size=16384)
        try:
            data = json.dumps({"password": "demo-input", "prompt": "assword:"}).encode()
            shm.buf[: len(data)] = data
            with tempfile.TemporaryDirectory(prefix="helper with space ") as tmp:
                env = dict(os.environ, _ANSIBLE_SSH_ASKPASS_SHM=shm.name)
                install_askpass(Path(tmp), env)
                r = subprocess.run(
                    ["ansible", "Password:"], env=env, capture_output=True
                )
                self.assertEqual(r.stdout.strip(), b"demo-input")
        finally:
            shm.close()
            try:
                shm.unlink()
            except FileNotFoundError:
                pass


if __name__ == "__main__":
    unittest.main()

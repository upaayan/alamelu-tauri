"""The tool that corrects the folder in the laptop's thread files, on made-up files and with a made-up pi."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.dont_write_bytecode = True

spec = importlib.util.spec_from_file_location("tool", Path(__file__).with_name("fix-thread-folders.py"))
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)

# Like pi: it takes a file only when its first line names this thread and the folder pi was started in, else it starts an empty one.
FAKE_PI = r'''#!%s
import json, os, subprocess, sys
args = sys.argv[1:]; folder = args[args.index("--session-dir") + 1]; thread = args[args.index("--session-id") + 1]
headers = {os.path.join(folder, n): json.loads(open(os.path.join(folder, n), encoding="utf-8").readline()) for n in os.listdir(folder)}
found = [f for f, header in headers.items() if (header["id"], header["cwd"]) == (thread, os.getcwd())]
messages = [json.loads(l)["message"] for l in open(found[0], encoding="utf-8") if '"type":"message"' in l] if found else []
for line in sys.stdin:
    ask = json.loads(line)
    data = {"get_state": {"sessionId": thread, "sessionFile": found[0] if found else os.path.join(folder, "new.jsonl")},
            "get_messages": {"messages": messages}, "bash": {"output": os.getcwd() + "\n"}}[ask["type"]]
    print(json.dumps({"type": "response", "id": ask["id"], "success": True, "data": data}), flush=True)
''' % sys.executable


class ThreadFolderTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(os.path.realpath(temp.name))
        self.app = self.root / "app data"
        (self.app / "sessions").mkdir(parents=True)
        self.folders = {name: self.root / name for name in ("lazytrade", "alamelu", "my café")}
        for folder in self.folders.values():
            folder.mkdir()
        home = self.root / "home"
        (home / "bin").mkdir(parents=True)
        (home / "bin/pi").write_text(FAKE_PI)
        (home / "bin/pi").chmod(0o755)
        # A login shell that leaves the folder it was started in, as the laptop's does.
        for name in (".bash_profile", ".bashrc"):
            (home / name).write_text(f'export PATH="{home}/bin:$PATH"\ncd "{self.folders["lazytrade"]}"\n')
        self.workspaces, self.sessions = [], []
        for patch in (mock.patch.dict(os.environ, {"HOME": str(home)}), mock.patch.object(tool, "still_open", lambda: [])):
            patch.start()
            self.addCleanup(patch.stop)

    def thread(self, thread_id, shown, noted, listed=True, first=None, stamp="2026-07-28T17-47-03-636Z"):
        path = self.app / "sessions" / f"{stamp}_{thread_id}.jsonl"
        header = first or json.dumps({"type": "session", "version": 3, "id": thread_id, "timestamp": "t", "cwd": str(noted)}, separators=(",", ":"), ensure_ascii=False)
        # Odd spacing, a carriage return and no last newline: none of it may change.
        path.write_bytes(header.encode() + b'\n{"type":"message",  "message":{"role":"user","cwd":"/elsewhere"}}\r\n{"type":"message","message":{"role":"assistant"}}\n\n{"type":"custom"}')
        if listed:
            self.sessions.append({"sessionRef": {"workspaceId": str(shown), "sessionId": thread_id}, "title": thread_id})
            if str(shown) not in [w["workspaceId"] for w in self.workspaces]:
                self.workspaces.append({"workspaceId": str(shown), "path": str(shown)})
        return path

    def named_otherwise(self, thread_id, shown, noted):
        """A second file of the thread, that only its first line gives away."""
        path = self.thread(thread_id, shown, noted, listed=False, stamp="2026-08-01T00-00-00-000Z")
        path.rename(path.with_name(f"{path.stem} copy.jsonl"))

    def run_tool(self, *args):
        (self.app / "catalogs.json").write_text(json.dumps({"workspaces": self.workspaces, "sessions": self.sessions}))
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = tool.main([str(self.app), *args])
        return code, out.getvalue()

    def bytes_now(self):
        return {path.relative_to(self.app): path.read_bytes() for path in self.app.rglob("*") if path.is_file()}

    def test_corrects_only_confirmed_wrong_folders_and_keeps_every_other_byte(self):
        lazy, alamelu, cafe = self.folders["lazytrade"], self.folders["alamelu"], self.folders["my café"]
        wrong = self.thread("aaaa", alamelu, lazy)
        accent = self.thread("bbbb", cafe, lazy)
        right = self.thread("cccc", alamelu, alamelu)
        at_home = self.thread("dddd", lazy, lazy)
        unnamed = self.thread("eeee", alamelu, self.root / "home", listed=False)
        os.utime(wrong, (1000, 2000))
        self.sessions.append({"sessionRef": {"workspaceId": str(alamelu), "sessionId": "ffff"}, "title": "never sent"})
        # The same thread listed twice with the same folder is one thread.
        self.sessions.append(self.sessions[0])

        code, said = self.run_tool()
        before = self.bytes_now()
        self.assertEqual(code, 0)
        self.assertIn("2 of 5 threads to correct. Nothing written", said)
        self.assertEqual(self.bytes_now(), before)

        code, said = self.run_tool("--apply")
        self.assertEqual(code, 0)
        self.assertIn("2 of 5 threads corrected", said)
        for path, folder in ((wrong, alamelu), (accent, cafe)):
            old = before[path.relative_to(self.app)]
            new = path.read_bytes()
            self.assertEqual(json.loads(new.split(b"\n")[0])["cwd"], str(folder))
            self.assertEqual(new, old.replace(json.dumps(str(lazy)).encode(), json.dumps(str(folder), ensure_ascii=False).encode(), 1))
            copies = list(self.app.glob(f"thread-files-before-*/{path.name}"))
            self.assertEqual([copy.read_bytes() for copy in copies], [old])
        self.assertEqual(wrong.stat().st_mtime, 2000)
        for path in (right, at_home, unnamed):
            self.assertEqual(path.read_bytes(), before[path.relative_to(self.app)])
            self.assertEqual(list(self.app.glob(f"thread-files-before-*/{path.name}")), [])

        after = self.bytes_now()
        code, said = self.run_tool("--apply")
        self.assertIn("0 of 5 threads corrected", said)
        self.assertEqual(self.bytes_now(), after)

    def test_one_unclear_thread_stops_the_whole_run(self):
        lazy, alamelu = self.folders["lazytrade"], self.folders["alamelu"]
        self.thread("good", alamelu, lazy)
        cases = {
            "more than one file": lambda: (self.thread("twin", alamelu, lazy), self.thread("twin", alamelu, alamelu, listed=False, stamp="2026-08-01T00-00-00-000Z")),
            "twice copy.jsonl)": lambda: (self.thread("twice", alamelu, lazy), self.named_otherwise("twice", alamelu, lazy)),
            "more than one folder": lambda: (self.thread("moved", alamelu, lazy), self.thread("moved", self.folders["my café"], lazy)),
            "its folder is not there": lambda: self.thread("gone", self.root / "gone", lazy),
            "can't be told": lambda: self.thread("away", r"\\wsl.localhost\Another\home\x", lazy),
            "names another thread": lambda: self.thread("mixed", alamelu, lazy, first=json.dumps({"type": "session", "id": "x", "cwd": str(lazy)})),
            "is not one of pi's": lambda: self.thread("torn", alamelu, lazy, first='{"type":"session","id":"torn"'),
            "pi did not open the copy": lambda: self.thread("lost", alamelu, self.root / "never"),
        }
        listed = list(self.sessions)
        for reason, make in cases.items():
            with self.subTest(reason), mock.patch.dict(os.environ, {"WSL_DISTRO_NAME": "Ubuntu-22.04"}):
                self.sessions = list(listed)
                kept = set((self.app / "sessions").iterdir())
                make()
                code, said = self.run_tool("--apply")
                self.assertEqual(code, 3, said)
                self.assertIn(reason, said)
                self.assertIn("Nothing changed: 1 unclear", said)
                self.assertEqual(json.loads(next((self.app / "sessions").glob("*_good.jsonl")).read_bytes().split(b"\n")[0])["cwd"], str(lazy))
                self.assertEqual(list(self.app.glob("thread-files-before-*")), [])
                for path in set((self.app / "sessions").iterdir()) - kept:
                    path.unlink()

    def test_a_different_count_or_an_open_app_leaves_everything_alone(self):
        self.thread("aaaa", self.folders["alamelu"], self.folders["lazytrade"])
        with mock.patch.object(tool, "corrected", lambda data, folder: data):
            code, said = self.run_tool("--apply")
        self.assertEqual(code, 3)
        self.assertIn("pi would open it differently", said)
        with mock.patch.object(tool, "still_open", lambda: ["the app"]):
            code, said = self.run_tool("--apply")
        self.assertEqual((code, said.split(".")[1]), (2, " Still open: the app"))
        self.assertEqual(list(self.app.glob("thread-files-before-*")), [])

    def test_reads_the_folders_as_the_laptop_shows_them(self):
        self.assertEqual(tool.linux_path(r"\\wsl.localhost\Ubuntu-22.04\home\u\my repo", "Ubuntu-22.04"), "/home/u/my repo")
        self.assertEqual(tool.linux_path(r"\\wsl$\ubuntu-22.04\home\u", "Ubuntu-22.04"), "/home/u")
        self.assertIsNone(tool.linux_path(r"\\wsl.localhost\Debian\home\u", "Ubuntu-22.04"))
        self.assertEqual(tool.linux_path(r"C:\Users\Asus\No Repository", "Ubuntu-22.04"), "/mnt/c/Users/Asus/No Repository")
        self.assertIsNone(tool.linux_path(r"\\server\share", ""))


if __name__ == "__main__":
    unittest.main()

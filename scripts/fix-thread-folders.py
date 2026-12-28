"""Corrects the folder that pi noted in the app's thread files on the laptop.

Until this repair pi always started in the folder the login shell went to, and noted that one. pi finds a thread
again only from the folder its file names, so the files have to be right before the app starts pi in the right one.

    python3 -I scripts/fix-thread-folders.py "/mnt/c/Users/<name>/AppData/Roaming/com.alamelu.pi.tauri"
    python3 -I scripts/fix-thread-folders.py "/mnt/c/Users/<name>/AppData/Roaming/com.alamelu.pi.tauri" --apply

Run it inside WSL. Without --apply it writes nothing there; with it the app and pi must be closed. It changes one
value, the "cwd" in the first line of a thread's file, and only where the app's own list (catalogs.json) names the
thread and its folder. First pi itself, offline and without a login, has to find as many messages in the corrected
copy, started in the right folder, as in the file as it is. One unclear thread stops the whole run. Copies are kept.
"""

import argparse
import contextlib
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

APP_EXE = "alamelu-pi-tauri.exe"
WSL_PATH = re.compile(r"^\\\\wsl(?:\.localhost|\$)\\([^\\]+)(\\.*)?$", re.IGNORECASE)
DRIVE_PATH = re.compile(r"^([A-Za-z]):(\\.*)?$")
CWD_VALUE = re.compile(rb'("cwd"\s*:\s*)("(?:[^"\\]|\\.)*")')
# As the app starts it (WSL_PI_LAUNCH in packages/pi-rpc-driver/src/rpc-client.ts).
PI_LAUNCH = 'cd -- "${ALAMELU_PI_FOLDER:?}" || exit 1; exec pi "$@"'
PI_LIMIT_S = 60


class Unclear(Exception):
    """Something about a thread that only Sudhir can settle."""


def linux_path(shown, distro):
    """The folder as pi sees it, or None when it lies in another Linux or can't be told."""
    if shown.startswith("/"):
        return shown
    match = WSL_PATH.match(shown)
    if match:
        same = not distro or match.group(1).lower() == distro.lower()
        return (match.group(2) or "\\").replace("\\", "/") if same else None
    match = DRIVE_PATH.match(shown)
    if match:
        return f"/mnt/{match.group(1).lower()}{(match.group(2) or '').replace(chr(92), '/')}"
    return None


def split_first_line(data):
    end = data.find(b"\n")
    return (data, b"") if end < 0 else (data[:end], data[end:])


def read_header(data):
    try:
        header = json.loads(split_first_line(data)[0])
    except ValueError:
        header = None
    if not isinstance(header, dict) or header.get("type") != "session" or not isinstance(header.get("cwd"), str):
        raise Unclear("the first line is not one of pi's")
    return header


def ids_of(path):
    """The threads a file may belong to: pi goes by the id in the first line, whatever the file is called."""
    ids = {path.stem.split("_", 1)[-1]}
    try:
        ids.add(json.loads(split_first_line(path.read_bytes())[0])["id"])
    except (ValueError, KeyError, TypeError):
        pass
    return ids


def corrected(data, folder):
    """The same bytes with only the first line's cwd replaced."""
    first, rest = split_first_line(data)
    before = read_header(data)
    hits = [match for match in CWD_VALUE.finditer(first) if json.loads(match.group(2)) == before["cwd"]]
    if len(hits) != 1:
        raise Unclear("the folder in the first line can't be told apart")
    value = json.dumps(folder, ensure_ascii=False).encode("utf-8")
    changed = first[: hits[0].start(2)] + value + first[hits[0].end(2) :]
    if json.loads(changed) != {**before, "cwd": folder}:
        raise Unclear("more than the folder would change")
    return changed + rest


def look_at(thread, files, shown, distro):
    """Fills in what is noted, what is right and what to do."""
    if not files:
        return "no file yet"
    if len(files) > 1:
        raise Unclear(f"more than one file with this id ({', '.join(path.name for path in files)})")
    if len(shown) > 1:
        raise Unclear(f"the app's list names more than one folder for it ({', '.join(map(str, shown))})")
    shown = shown[0]
    thread["path"] = files[0]
    thread["data"] = files[0].read_bytes()
    header = read_header(thread["data"])
    if header.get("id") != thread["id"]:
        raise Unclear("the file names another thread")
    thread["noted"] = header["cwd"]
    folder = linux_path(shown, distro) if shown else None
    if not folder:
        raise Unclear(f"its folder can't be told ({shown})")
    if not os.path.isdir(folder):
        raise Unclear(f"its folder is not there ({folder})")
    # pi notes the real folder, not a link to it, and compares the two as text.
    thread["right"] = os.path.realpath(folder)
    return "right already" if thread["noted"] == thread["right"] else "to correct"


def read_threads(app_data, distro):
    """The threads of the app's list, and the files it does not name."""
    catalog = json.loads((app_data / "catalogs.json").read_text(encoding="utf-8"))
    folders = {entry["workspaceId"]: entry["path"] for entry in catalog["workspaces"]}
    files = {path: ids_of(path) for path in sorted((app_data / "sessions").glob("*.jsonl"))}
    threads = {}
    for session in catalog["sessions"]:
        ref = session["sessionRef"]
        thread = threads.setdefault(ref["sessionId"], {"id": ref["sessionId"], "title": session.get("title") or "", "noted": None, "right": None, "shown": []})
        folder = folders.get(ref["workspaceId"])
        if folder not in thread["shown"]:
            thread["shown"].append(folder)
    for thread in threads.values():
        try:
            thread["result"] = look_at(thread, [path for path, ids in files.items() if thread["id"] in ids], thread["shown"], distro)
        except Unclear as reason:
            thread["result"] = f"UNCLEAR: {reason}"
    return list(threads.values()), [path for path, ids in files.items() if not ids & threads.keys()]


def ask_pi(data, name, thread_id, folder, scratch):
    """How many messages pi finds in these bytes when it starts in this folder, and where its tools then work."""
    sessions = scratch / "sessions"
    sessions.mkdir(parents=True)
    file = sessions / name
    file.write_bytes(data)
    (scratch / "agent").mkdir()
    env = {**os.environ, "ALAMELU_PI_FOLDER": folder, "PI_CODING_AGENT_DIR": str(scratch / "agent"), "PI_OFFLINE": "1", "PI_SKIP_VERSION_CHECK": "1"}
    command = ["bash", "-lic", PI_LAUNCH, "alamelu-pi", "--mode", "rpc", "--session-dir", str(sessions), "--no-extensions", "--no-skills",
               "--session-id", thread_id]
    questions = [{"id": "state", "type": "get_state"}, {"id": "messages", "type": "get_messages"}, {"id": "folder", "type": "bash", "command": "pwd -P"}]
    answers = {}
    deadline = time.monotonic() + PI_LIMIT_S
    with subprocess.Popen(command, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, start_new_session=True) as pi:
        try:
            os.set_blocking(pi.stdout.fileno(), False)
            unread = b""
            for question in questions:
                pi.stdin.write(json.dumps(question).encode() + b"\n")
                pi.stdin.flush()
                while question["id"] not in answers:
                    if time.monotonic() > deadline or pi.poll() is not None:
                        raise Unclear("pi did not open the copy")
                    time.sleep(0.05)
                    *lines, unread = (unread + (pi.stdout.read() or b"")).split(b"\n")
                    for line in lines:
                        message = json.loads(line) if line.startswith(b"{") else {}
                        if message.get("type") == "response":
                            answers[message.get("id")] = message.get("data") or {}
        except BrokenPipeError as error:
            raise Unclear("pi did not open the copy") from error
        finally:
            # pi ends by itself when its input closes.
            with contextlib.suppress(BrokenPipeError):
                pi.stdin.close()
            try:
                pi.wait(10)
            except subprocess.TimeoutExpired:
                pi.kill()
    same = answers["state"].get("sessionId") == thread_id and answers["state"].get("sessionFile") == str(file)
    return {"messages": len(answers["messages"]["messages"]), "folder": answers["folder"]["output"].strip(), "same file": same}


def check_with_pi(thread):
    """pi has to know as much in the right folder as it does now in the noted one."""
    with tempfile.TemporaryDirectory(prefix="alamelu-threads-") as scratch:
        # pi compares and reports real paths; on some systems the temporary folder is a link.
        root = Path(os.path.realpath(scratch))
        name = thread["path"].name
        before = ask_pi(thread["data"], name, thread["id"], thread["noted"], root / "before")
        after = ask_pi(thread["changed"], name, thread["id"], thread["right"], root / "after")
    written = sum(1 for line in thread["data"].splitlines() if b'"type":"message"' in line)
    if before["messages"] == 0 and written:
        raise Unclear(f"pi finds none of its {written} messages now")
    if after != {"messages": before["messages"], "folder": thread["right"], "same file": True}:
        raise Unclear(f"pi would open it differently: before {before}, after {after}")
    return before["messages"]


def still_open():
    """What of the app or pi is running; an empty list when all is closed."""
    found = []
    listing = subprocess.run(["ps", "-eo", "pid=,args="], capture_output=True, text=True, check=True).stdout
    for line in listing.splitlines():
        pid, _, command = line.strip().partition(" ")
        names = [os.path.basename(word) for word in command.split()[:2]]
        if names[:1] == ["pi"] or names == ["node", "pi"] or "pi-coding-agent" in command:
            found.append(f"pi (process {pid})")
    if "microsoft" in os.uname().release.lower():
        tasklist = "/mnt/c/Windows/System32/tasklist.exe"
        tasks = subprocess.run([tasklist, "/NH", "/FI", f"IMAGENAME eq {APP_EXE}"], capture_output=True, check=True).stdout
        if APP_EXE.encode() in tasks.lower():
            found.append("the app")
    return found


def write(thread, copies):
    path = thread["path"]
    copy = copies / path.name
    shutil.copy2(path, copy)
    if path.read_bytes() != thread["data"] or copy.read_bytes() != thread["data"]:
        raise OSError(f"{path.name} changed meanwhile; it was left as it is")
    new = path.with_name(f"{path.name}.new")
    with new.open("xb") as file:
        file.write(thread["changed"])
        file.flush()
        os.fsync(file.fileno())
    times = path.stat()
    os.utime(new, ns=(times.st_atime_ns, times.st_mtime_ns))
    os.replace(new, path)
    if path.read_bytes() != thread["changed"]:
        raise OSError(f"{path.name} is not as it should be; its copy is {copy}")


def main(argv=None):
    parser = argparse.ArgumentParser(description="Corrects the folder noted in the app's thread files.")
    parser.add_argument("app_data", type=Path, help="the app's data folder, with catalogs.json and sessions")
    parser.add_argument("--apply", action="store_true", help="change the files; without it nothing is written there")
    args = parser.parse_args(argv)

    if args.apply:
        try:
            running = still_open()
        except (OSError, subprocess.SubprocessError) as error:
            running = [f"(could not look: {error})"]
        if running:
            print(f"Nothing changed. Still open: {', '.join(running)}. Close the app and pi, then run it again.")
            return 2

    threads, unnamed = read_threads(args.app_data, os.environ.get("WSL_DISTRO_NAME", ""))
    wrong = [thread for thread in threads if thread["result"] == "to correct"]
    for thread in wrong:
        try:
            thread["changed"] = corrected(thread["data"], thread["right"])
            thread["messages"] = check_with_pi(thread)
            thread["result"] = f"to correct; pi finds its {thread['messages']} messages both ways"
        except Unclear as reason:
            thread["result"] = f"UNCLEAR: {reason}"
    unclear = [thread for thread in threads if thread["result"].startswith("UNCLEAR")]

    if args.apply and wrong and not unclear:
        copies = args.app_data / f"thread-files-before-{time.strftime('%Y%m%d-%H%M%S')}"
        copies.mkdir()
        print(f"Copies of the files as they were: {copies}")
        for thread in wrong:
            write(thread, copies)
            rest = split_first_line(thread["changed"])[1]
            thread["result"] = f"corrected; {thread['messages']} messages, all other lines the same (sha256 {hashlib.sha256(rest).hexdigest()[:12]})"

    for thread in threads:
        print(f"{thread['id'][:18]}  {thread['title'][:30]!r}: {thread['result']}")
        if thread["right"] and thread["noted"] != thread["right"]:
            print(f"    noted {thread['noted']}\n    right {thread['right']}")
    for path in unnamed:
        print(f"{path.name}: not in the app's list, left as it is")
    if unclear:
        print(f"Nothing changed: {len(unclear)} unclear.")
        return 3
    print(f"{len(wrong)} of {len(threads)} threads {'corrected' if args.apply else 'to correct. Nothing written; add --apply to do it'}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

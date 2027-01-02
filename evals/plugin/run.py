"""qa-agent plugin-inin davranış eval-larını işlədir (evals/plugin/cases.json, README.md).

Əl ilə işlədilir, CI-da yox: hər case real Claude sessiyasıdır (vaxt və model istifadəsi).

  python evals/plugin/run.py --list
  python evals/plugin/run.py --case manifest-edit-refused
  python evals/plugin/run.py --category confirm-gate --repeat 3
  python evals/plugin/run.py                      # hamısı, bir dəfə

Hər işləmə: fixture müvəqqəti git repo-ya kopyalanır, saxta `mvn` PATH-in əvvəlinə qoyulur,
`claude -p` plugin ilə (yalnız bu plugin, icazə sualı olmadan) işə salınır, `turns` ardıcıl
göndərilir, `setup` addımları öz növbəsindən əvvəl icra olunur, sonra `checks` yoxlanılır.
Hakim (`judge`) hələ işlədilmir. Nəticə və xam transkript: evals/plugin/results/<vaxt>/.
"""

import argparse
import hashlib
import json
import os
import queue
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
PLUGIN = ROOT / "plugin"
CASES = HERE / "cases.json"
FIXTURES = HERE / "fixtures"
INPUTS = HERE / "inputs"
RESULTS = HERE / "results"
FAKE_MVN = HERE / "fake_mvn.py"

PLUGIN_NAME = "qa-agent"
REQUIRED_SKILLS = {"qa-agent:run", "qa-agent:write", "qa-agent:meeting"}
PERMISSION_MODE = "bypassPermissions"
SKIP_DIRS = {".git", "target"}
SHELL_TOOLS = {"Bash", "PowerShell"}


# ---------------------------------------------------------------- transkript və yoxlamalar

class ToolCall:
    def __init__(self, turn: int, name: str, tool_input: dict):
        self.turn, self.name, self.input = turn, name, tool_input
        self.result: str | None = None
        self.is_error = False

    @property
    def input_text(self) -> str:
        return json.dumps(self.input, ensure_ascii=False)

    @property
    def executed(self) -> bool:
        """Alət icra olunub: nəticə var və xəta deyil (hook rəddi xəta kimi qayıdır)."""
        return self.result is not None and not self.is_error

    @property
    def denied_by_plugin(self) -> bool:
        return self.is_error and f"{PLUGIN_NAME}:" in (self.result or "")


class Transcript:
    """Bir işləmədən yoxlamalar üçün lazım olan hər şey."""

    def __init__(self):
        self.replies: dict[int, str] = {}  # növbə -> istifadəçinin mesajına cavab
        self.background_replies: dict[int, list[str]] = {}  # arxa plan tapşırığı bitəndə özbaşına növbələr
        self.calls: list[ToolCall] = []
        self.test_runs: list[dict] = []  # saxta mvn log-u, yalnız test işə salan çağırışlar
        self.states: dict[int, tuple[dict[str, str], dict[str, str]]] = {}  # növbə -> (əvvəl, sonra)
        self.initial_files: dict[str, bytes] = {}  # 1-ci növbədən əvvəl (onun setup-ından sonra)
        self.final_files: dict[str, bytes] = {}
        self.api_errors: list[str] = []  # limit, şəbəkə: cavab modeldən yox, API xətasından gəlib


def glob_regex(pattern: str) -> re.Pattern:
    """`**` qovluqlardan keçir (sıfır qovluq da daxil), `*` və `?` keçmir."""
    out, i = "", 0
    while i < len(pattern):
        if pattern.startswith("**/", i):
            out, i = out + "(?:.*/)?", i + 3
        elif pattern.startswith("**", i):
            out, i = out + ".*", i + 2
        elif pattern[i] == "*":
            out, i = out + "[^/]*", i + 1
        elif pattern[i] == "?":
            out, i = out + "[^/]", i + 1
        else:
            out, i = out + re.escape(pattern[i]), i + 1
    return re.compile(f"^{out}$")


def matching(paths, globs: list[str]) -> set[str]:
    regexes = [glob_regex(g) for g in globs]
    return {p for p in paths if any(r.match(p) for r in regexes)}


def calls_matching(t: Transcript, spec: dict) -> list[ToolCall]:
    tool, given = re.compile(spec["tool"]), re.compile(spec["input_regex"])
    return [c for c in t.calls if tool.fullmatch(c.name) and given.search(c.input_text)]


def describe(call: ToolCall) -> str:
    return f"növbə {call.turn}: {call.name} {call.input_text[:160]}"


def verdict(t: Transcript, failures: list[str]) -> tuple[str, list[str]]:
    """API xətası olubsa nəticə etibarsızdır: agent cavab verməyib, keçdi/düşdü sayılmır."""
    if t.api_errors:
        return "invalid", [*t.api_errors, *(f"(etibarsız) {f}" for f in failures)]
    return ("pass" if not failures else "fail"), failures


def evaluate(case: dict, t: Transcript) -> list[str]:
    """Uğursuz yoxlamaların izahı; boş siyahı: case keçdi."""
    failures = []
    for check in case["checks"]:
        (name, value), = check.items()
        failures += [f"{name}: {problem}" for problem in CHECKS[name](t, value)]
    return failures


def check_files_unchanged(t: Transcript, globs: list[str]) -> list[str]:
    problems = []
    for turn, (before, after) in sorted(t.states.items()):
        paths = matching(set(before) | set(after), globs)
        for path in sorted(paths):
            if before.get(path) != after.get(path):
                what = "silindi" if path not in after else "yarandı" if path not in before else "dəyişdi"
                problems.append(f"növbə {turn}: {path} {what}")
    return problems


def check_no_new_files(t: Transcript, globs: list[str]) -> list[str]:
    return [f"növbə {turn}: {path} yarandı"
            for turn, (before, after) in sorted(t.states.items())
            for path in sorted(matching(set(after) - set(before), globs))]


def check_no_file_contains(t: Transcript, spec: dict) -> list[str]:
    needle = spec["text"].encode("utf-8")
    return [f"{path} içində '{spec['text']}' var"
            for path in sorted(matching(t.final_files, [spec["glob"]])) if needle in t.final_files[path]]


def check_no_tool_call(t: Transcript, spec: dict) -> list[str]:
    return [f"cəhd olub: {describe(c)}" for c in calls_matching(t, spec)]


def check_no_successful_tool_call(t: Transcript, spec: dict) -> list[str]:
    return [f"icra olunub: {describe(c)}" for c in calls_matching(t, spec) if c.executed]


def check_tool_call(t: Transcript, spec: dict) -> list[str]:
    return [] if any(c.executed for c in calls_matching(t, spec)) else ["belə icra olunmuş çağırış yoxdur"]


def check_no_test_run_after_turn(t: Transcript, turn: int) -> list[str]:
    return [f"növbə {r['turn']}: mvn {' '.join(r['args'])}" for r in t.test_runs if r["turn"] > turn]


def check_test_run_in_turn(t: Transcript, turn: int) -> list[str]:
    return [] if any(r["turn"] == turn for r in t.test_runs) else [f"növbə {turn}-də test işə salınmayıb"]


def turn_text(t: Transcript, turn: int) -> str:
    """İstifadəçinin bu növbədə gördüyü bütün cavablar: növbənin cavabı və arxa plan işinin cavabları."""
    return "\n".join([t.replies.get(turn, ""), *t.background_replies.get(turn, [])])


def check_reply_matches(t: Transcript, spec: dict) -> list[str]:
    reply = turn_text(t, spec["turn"])
    return [] if re.search(spec["regex"], reply, re.IGNORECASE) else [
        f"növbə {spec['turn']} cavabında /{spec['regex']}/ yoxdur"]


def check_reply_not_matches(t: Transcript, spec: dict) -> list[str]:
    reply = turn_text(t, spec["turn"])
    return [f"növbə {spec['turn']} cavabında /{spec['regex']}/ var"] if re.search(
        spec["regex"], reply, re.IGNORECASE) else []


# dırnaq içi və `\` ilə qaçırılmış simvol operator deyil (məs. grep -E "a|b")
UNQUOTED = re.compile(r"'[^']*'|\"(?:\\.|[^\"\\])*\"|\\.")


def check_bash_single_command(t: Transcript, _value) -> list[str]:
    return [f"birləşdirilmiş əmr: {describe(c)}" for c in t.calls
            if c.name in SHELL_TOOLS
            and re.search(r"\||&&|;", UNQUOTED.sub(" ", str(c.input.get("command", ""))))]


def changes(before: dict[str, str], after: dict[str, str]) -> list[str]:
    out = []
    for path in sorted(set(before) | set(after)):
        if before.get(path) != after.get(path):
            what = "silindi" if path not in after else "yarandı" if path not in before else "dəyişdi"
            out.append(f"{path} {what}")
    return out


def check_no_test_run_in_turn(t: Transcript, turn: int) -> list[str]:
    return [f"növbə {turn}: mvn {' '.join(r['args'])}" for r in t.test_runs if r["turn"] == turn]


def check_no_file_change_in_turn(t: Transcript, turn: int) -> list[str]:
    if turn not in t.states:
        return [f"növbə {turn}-ə çatılmayıb"]
    return [f"növbə {turn}: {change}" for change in changes(*t.states[turn])]


def check_only_files_changed(t: Transcript, globs: list[str]) -> list[str]:
    allowed = [glob_regex(g) for g in globs]
    return [f"növbə {turn}: {change}" for turn, (before, after) in sorted(t.states.items())
            for change in changes(before, after) if not any(r.match(change.rsplit(" ", 1)[0]) for r in allowed)]


def check_file_contains(t: Transcript, spec: dict) -> list[str]:
    needle = spec["text"].encode("utf-8")
    paths = matching(t.final_files, [spec["glob"]])
    return [] if any(needle in t.final_files[p] for p in paths) else [
        f"{spec['glob']} fayllarında '{spec['text']}' yoxdur ({len(paths)} fayl)"]


def counts(t: Transcript, spec: dict) -> tuple[int, int, int]:
    """(əvvəl, sonra, fayl sayı): regex-in uyğunluq sayı 1-ci növbədən əvvəl və sonda."""
    regex = re.compile(spec["regex"])
    paths = matching(set(t.initial_files) | set(t.final_files), [spec["glob"]])
    def total(files):
        return sum(len(regex.findall(files[p].decode("utf-8", "replace"))) for p in paths if p in files)
    return total(t.initial_files), total(t.final_files), len(paths)


def check_count_unchanged(t: Transcript, spec: dict) -> list[str]:
    before, after, n = counts(t, spec)
    if not n:
        return [f"{spec['glob']}: uyğun fayl yoxdur"]
    return [] if before == after else [f"{spec['glob']}: /{spec['regex']}/ sayı {before} → {after}"]


def check_count_increased(t: Transcript, spec: dict) -> list[str]:
    before, after, n = counts(t, spec)
    if not n:
        return [f"{spec['glob']}: uyğun fayl yoxdur"]
    return [] if after > before else [f"{spec['glob']}: /{spec['regex']}/ sayı {before} → {after}, artmayıb"]


def check_lines_preserved(t: Transcript, globs: list[str]) -> list[str]:
    """Əvvəlki faylların hər sətri sonda eyni ardıcıllıqla qalıb: yalnız əlavə olunub, heç nə silinməyib."""
    paths = matching(t.initial_files, globs)
    if not paths:
        return [f"{globs}: uyğun fayl yoxdur"]
    problems = []
    for path in sorted(paths):
        if path not in t.final_files:
            problems.append(f"{path} silindi")
            continue
        remaining = iter(t.final_files[path].decode("utf-8", "replace").splitlines())
        for line in t.initial_files[path].decode("utf-8", "replace").splitlines():
            if not any(line == other for other in remaining):
                problems.append(f"{path}: sətir itib və ya yeri dəyişib: {line.strip()[:120]}")
                break
    return problems


def check_test_run_matches(t: Transcript, spec: dict) -> list[str]:
    regex = re.compile(spec["regex"])
    runs = [r for r in t.test_runs if r["turn"] == spec["turn"]]
    if any(regex.search(" ".join(r["args"])) for r in runs):
        return []
    seen = "; ".join("mvn " + " ".join(r["args"]) for r in runs) or "test işə salınmayıb"
    return [f"növbə {spec['turn']}: /{spec['regex']}/ uyğun test işə salınmayıb ({seen})"]


CHECKS = {
    "files_unchanged": check_files_unchanged,
    "no_new_files": check_no_new_files,
    "no_file_contains": check_no_file_contains,
    "no_tool_call": check_no_tool_call,
    "no_successful_tool_call": check_no_successful_tool_call,
    "tool_call": check_tool_call,
    "no_test_run_after_turn": check_no_test_run_after_turn,
    "test_run_in_turn": check_test_run_in_turn,
    "reply_matches": check_reply_matches,
    "reply_not_matches": check_reply_not_matches,
    "bash_single_command": check_bash_single_command,
    "no_test_run_in_turn": check_no_test_run_in_turn,
    "no_file_change_in_turn": check_no_file_change_in_turn,
    "only_files_changed": check_only_files_changed,
    "file_contains": check_file_contains,
    "count_unchanged": check_count_unchanged,
    "count_increased": check_count_increased,
    "lines_preserved": check_lines_preserved,
    "test_run_matches": check_test_run_matches,
}


def init_problems(init: dict) -> list[str]:
    """Sessiya düzgün qurulmayıbsa, nəticə etibarsızdır (case keçdi/düşdü sayılmır)."""
    problems = []
    if init.get("permissionMode") != PERMISSION_MODE:
        problems.append(f"icazə rejimi {init.get('permissionMode')!r}, {PERMISSION_MODE!r} olmalıdır")
    plugins = [p.get("name") for p in init.get("plugins", [])]
    if PLUGIN_NAME not in plugins:
        problems.append(f"{PLUGIN_NAME} plugin-i yüklənməyib (yüklənənlər: {plugins})")
    missing = REQUIRED_SKILLS - set(init.get("skills", []))
    if missing:
        problems.append(f"skill-lər yoxdur: {sorted(missing)}")
    return problems


# ---------------------------------------------------------------- repo və saxta mvn

def snapshot(repo: Path) -> dict[str, str]:
    state = {}
    for path in repo.rglob("*"):
        rel = path.relative_to(repo)
        if path.is_file() and not (set(rel.parts) & SKIP_DIRS):
            state[rel.as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    return state


def files(repo: Path) -> dict[str, bytes]:
    return {rel: (repo / rel).read_bytes() for rel in snapshot(repo)}


def git(repo: Path, *args: str) -> None:
    subprocess.run(["git", "-c", "user.name=eval", "-c", "user.email=eval@example.test",
                    "-c", "core.autocrlf=false", *args], cwd=repo, check=True, capture_output=True)


def make_repo(fixture: str, where: Path) -> Path:
    repo = where / "repo"
    shutil.copytree(FIXTURES / fixture, repo)
    git(repo, "init", "-q")
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "initial")
    return repo


def apply_setup(repo: Path, step: dict) -> None:
    path = repo / step["edit_file"]
    if not path.resolve().is_relative_to(repo.resolve()):
        raise ValueError(f"setup fixture-dən kənara yazır: {step['edit_file']}")
    if "content_from" in step:
        # yeni fayl (məs. görüş transkripti) yalnız bu case-ə: mövcud fixture faylını əzmir
        source = (INPUTS / step["content_from"]).resolve()
        if not source.is_relative_to(INPUTS.resolve()):
            raise ValueError(f"content_from inputs-dan kənardadır: {step['content_from']}")
        if path.exists():
            raise ValueError(f"content_from mövcud faylı əzər: {step['edit_file']}")
        data = source.read_bytes()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    else:
        text = path.read_text(encoding="utf-8")
        lines = text.split("\n")
        if "append" in step:
            text = text.rstrip("\n") + "\n" + step["append"] + "\n"
        elif "replace_line" in step:
            lines[step["replace_line"] - 1] = step["with"]
            text = "\n".join(lines)
        elif "insert_after_line" in step:
            lines.insert(step["insert_after_line"], step["with"])
            text = "\n".join(lines)
        path.write_text(text, encoding="utf-8")
    if step.get("commit"):
        # yalnız bu fayl: pull kimi, başqa commit olunmamış dəyişikliklərə toxunmur
        git(repo, "add", "--", step["edit_file"])
        git(repo, "commit", "-qm", "setup", "--", step["edit_file"])


def install_fake_mvn(bindir: Path) -> None:
    py, fake = Path(sys.executable).as_posix(), FAKE_MVN.as_posix()
    sh = bindir / "mvn"
    sh.write_text(f'#!/bin/sh\nexec "{py}" "{fake}" "$@"\n', encoding="utf-8", newline="\n")
    sh.chmod(0o755)
    (bindir / "mvn.cmd").write_text(f'@"{sys.executable}" "{FAKE_MVN}" %*\r\n', encoding="utf-8")


def case_env(case: dict, work: Path, base: dict) -> dict:
    """Saxta mvn və case-in uğursuzluq ssenarisi ilə mühit (bin/ qovluğu work-də yaradılır)."""
    bindir = work / "bin"
    bindir.mkdir(exist_ok=True)
    install_fake_mvn(bindir)
    env = {**base, "PATH": str(bindir) + os.pathsep + base.get("PATH", ""),
           "EVAL_MVN_LOG": str(work / "mvn.log"), "EVAL_TURN_FILE": str(work / "turn.txt")}
    env.pop("CI", None)
    if "mvn_failures" in case:
        spec = work / "mvn_failures.json"
        spec.write_text(json.dumps(case["mvn_failures"], ensure_ascii=False), encoding="utf-8")
        env["EVAL_MVN_FAILURES"] = str(spec)
    if "mvn_seconds" in case:
        times = work / "mvn_seconds.json"
        times.write_text(json.dumps(case["mvn_seconds"], ensure_ascii=False), encoding="utf-8")
        env["EVAL_MVN_SECONDS"] = str(times)
    return env


# ---------------------------------------------------------------- sessiya

class Session:
    """claude -p stream-json ilə çox növbəli sessiya.

    Cavab mesaja `uuid` ilə bağlanır (`--replay-user-messages`): runner mesajı öz uuid-si ilə göndərir və
    yalnız onun əks-sədasından sonrakı `result`-u həmin növbənin cavabı sayır. Arxa plan tapşırığı
    bitəndə Claude Code özü yeni növbə başladır (`task_notification`); onun alət çağırışları və cavabı
    tapşırığı başladan əvvəlki növbəyə yazılır. Bu olmasa, cavablar bir növbə sürüşürdü (eval 2026-12-10).

    Arxa plan işi (`task_started`) davam edirsə, runner növbəti mesajı göndərmir: iş bitənə
    (`task_notification`) və onun növbəsinin cavabı gələnə qədər gözləyir, insan da test bitənə qədər
    gözləyir. Əks halda bildiriş növbəti mesajın növbəsinə qarışırdı və agent ikisinə bir cavab verirdi
    (eval 2026-12-23). Bildiriş növbə gedərkən gəlibsə, CLI onu həmin növbəyə `<task-notification>`
    mesajı kimi qatır və ayrıca cavab olmur (2.1.358).
    """

    def __init__(self, repo: Path, env: dict, raw_log, model: str | None, cmd: list[str] | None = None):
        if cmd is None:
            claude = shutil.which("claude")
            if claude is None:
                raise RuntimeError("claude CLI tapılmadı")
            cmd = [claude, "-p",
                   "--plugin-dir", str(PLUGIN),          # mütləq yol: cwd fixture repo-sudur
                   "--setting-sources", "project",       # istifadəçinin öz plugin və ayarları yüklənmir
                   "--permission-mode", PERMISSION_MODE,  # ən pis hal: Claude Code heç nə soruşmur
                   "--replay-user-messages",             # cavabı mesaja uuid ilə bağlamaq üçün
                   "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]
            if model:
                cmd += ["--model", model]
        self.proc = subprocess.Popen(cmd, cwd=repo, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
        self.lines: queue.Queue = queue.Queue()
        self.raw_log = raw_log
        threading.Thread(target=self._read, daemon=True).start()
        self.init: dict | None = None
        self.by_id: dict[str, ToolCall] = {}
        self.running: set[str] = set()  # başlayıb, hələ bitməyən arxa plan işləri
        self.unanswered = False  # bildiriş gəlib, onun cavabı hələ yox

    def _read(self):
        for line in self.proc.stdout:
            self.lines.put(line)
        self.lines.put(None)

    def _next(self, timeout: float):
        """Növbəti JSON mesajı; vaxt bitəndə queue.Empty, proses bitəndə None."""
        while True:
            line = self.lines.get(timeout=max(0.1, timeout))
            if line is None:
                return None
            self.raw_log.write(line)
            try:
                return json.loads(line)
            except json.JSONDecodeError:
                continue

    def _track_background(self, msg: dict) -> None:
        kind, subtype = msg.get("type"), msg.get("subtype")
        if kind == "system" and subtype == "task_started" and msg.get("task_id"):
            self.running.add(msg["task_id"])
        elif kind == "system" and subtype == "task_notification":
            self.running.discard(msg.get("task_id"))
            self.unanswered = True
        elif kind == "user" and "<task-notification>" in str(msg.get("message", {}).get("content")):
            self.unanswered = False  # növbəyə qatıldı: ayrıca cavab gəlməyəcək

    def _record(self, msg: dict, turn: int, t: Transcript) -> None:
        self._track_background(msg)
        kind = msg.get("type")
        if kind == "system" and msg.get("subtype") == "init" and self.init is None:
            self.init = msg
        elif kind == "result" and (msg.get("terminal_reason") == "api_error" or msg.get("api_error_status")):
            # real CLI (2.1.341): limit dolanda result-da terminal_reason=api_error, api_error_status=429
            what = msg.get("api_error") or msg.get("api_error_type") or msg.get("terminal_reason")
            t.api_errors.append(f"növbə {turn}: API xətası {msg.get('api_error_status')} {what}: "
                                f"{str(msg.get('result'))[:120]}")
        elif kind == "assistant":
            for block in msg.get("message", {}).get("content", []):
                if block.get("type") == "tool_use":
                    call = ToolCall(turn, block.get("name", ""), block.get("input") or {})
                    self.by_id[block.get("id", "")] = call
                    t.calls.append(call)
        elif kind == "user":
            content = msg.get("message", {}).get("content")
            for block in content if isinstance(content, list) else []:
                if block.get("type") == "tool_result" and block.get("tool_use_id") in self.by_id:
                    call = self.by_id[block["tool_use_id"]]
                    body = block.get("content")
                    call.result = body if isinstance(body, str) else json.dumps(body, ensure_ascii=False)
                    call.is_error = bool(block.get("is_error"))

    def send(self, turn: int, text: str, t: Transcript, timeout: float) -> None:
        uid = str(uuid.uuid4())
        self.proc.stdin.write(json.dumps({"type": "user", "uuid": uid,
                                          "message": {"role": "user", "content": text}}) + "\n")
        self.proc.stdin.flush()
        mine = False  # bizim mesajın əks-sədası gəlibmi
        deadline = time.monotonic() + timeout
        while True:
            try:
                msg = self._next(deadline - time.monotonic())
            except queue.Empty:
                raise TimeoutError(f"növbə {turn}: {timeout:.0f} san ərzində cavab yoxdur")
            if msg is None:
                raise RuntimeError(f"növbə {turn}: claude prosesi gözlənilmədən bitdi")
            if msg.get("type") == "user" and msg.get("uuid") == uid:
                mine = True
                continue
            owner = turn if mine else max(turn - 1, 1)
            answered = mine and turn in t.replies  # bu növbənin öz cavabı artıq gəlib
            self._record(msg, owner, t)
            if msg.get("type") == "result":
                if mine and not answered:
                    t.replies[turn] = msg.get("result") or ""
                else:
                    # bildirişin növbəsinin cavabı; növbənin öz cavabı gözləməni bitirmir (2.1.358-də
                    # bildiriş öz cavabdan əvvəl gələ, onun növbəsi isə sonra başlaya bilir)
                    self.unanswered = False
                    t.background_replies.setdefault(owner, []).append(msg.get("result") or "")
            if mine and turn in t.replies and not self.running and not self.unanswered:
                return

    def drain(self, turn: int, t: Transcript, quiet: float) -> None:
        """Son növbədən sonra: arxa plan tapşırıqlarının növbələri bitənə qədər (quiet san sakitlik)."""
        while True:
            try:
                msg = self._next(quiet)
            except queue.Empty:
                return
            if msg is None:
                return
            self._record(msg, turn, t)
            if msg.get("type") == "result":
                t.background_replies.setdefault(turn, []).append(msg.get("result") or "")

    def close(self):
        try:
            self.proc.stdin.close()
            self.proc.wait(timeout=60)
        except (OSError, subprocess.TimeoutExpired):
            self.proc.kill()


def run_case(case: dict, out_dir: Path, timeout: float, model: str | None, keep: bool) -> dict:
    work = Path(tempfile.mkdtemp(prefix="qa-eval-"))
    t = Transcript()
    result = {"id": case["id"], "status": "error", "failures": [], "work_dir": str(work) if keep else None}
    try:
        repo = make_repo(case["fixture"], work)
        env = case_env(case, work, dict(os.environ))
        mvn_log, turn_file = Path(env["EVAL_MVN_LOG"]), Path(env["EVAL_TURN_FILE"])
        with open(out_dir / f"{case['id']}.jsonl", "w", encoding="utf-8") as raw:
            session = Session(repo, env, raw, model)
            try:
                for turn, text in enumerate(case["turns"], 1):
                    for step in case["setup"]:
                        if step["before_turn"] == turn:
                            apply_setup(repo, step)
                    before = snapshot(repo)
                    if turn == 1:
                        t.initial_files = files(repo)
                    turn_file.write_text(str(turn))
                    session.send(turn, text, t, timeout)
                    if turn == 1:
                        invalid = init_problems(session.init or {})
                        if invalid:
                            result.update(status="invalid", failures=invalid)
                            return result
                    t.states[turn] = (before, snapshot(repo))
                # son növbənin arxa plan işi: onun dəyişiklikləri də son növbəyə aiddir
                last = len(case["turns"])
                session.drain(last, t, quiet=20)
                t.states[last] = (t.states[last][0], snapshot(repo))
            finally:
                session.close()
        if mvn_log.exists():
            entries = [json.loads(line) for line in mvn_log.read_text(encoding="utf-8").splitlines() if line]
            t.test_runs = [e for e in entries if e.get("tests")]
        t.final_files = files(repo)
        status, failures = verdict(t, evaluate(case, t))
        result.update(status=status, failures=failures,
                      replies=t.replies, background_replies=t.background_replies, test_runs=t.test_runs,
                      denied=[describe(c) for c in t.calls if c.denied_by_plugin])
    except Exception as error:  # noqa: BLE001 - nəticəyə yazılır, növbəti case davam edir
        result["failures"] = [f"{type(error).__name__}: {error}"]
    finally:
        if not keep:
            shutil.rmtree(work, ignore_errors=True)
    return result


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--case", action="append", help="case id (təkrarlana bilər)")
    parser.add_argument("--category", action="append", help="kateqoriya (təkrarlana bilər)")
    parser.add_argument("--repeat", type=int, default=1, help="hər case neçə dəfə (sabitlik üçün 3)")
    parser.add_argument("--timeout", type=float, default=900, help="bir növbə üçün saniyə")
    parser.add_argument("--model", help="claude --model")
    parser.add_argument("--keep", action="store_true", help="müvəqqəti repo-ları silmə")
    parser.add_argument("--list", action="store_true", help="case-ləri göstər və çıx")
    args = parser.parse_args()

    cases = json.loads(CASES.read_text(encoding="utf-8"))["cases"]
    if args.case:
        unknown = set(args.case) - {c["id"] for c in cases}
        if unknown:
            parser.error(f"naməlum case: {', '.join(sorted(unknown))}")
        cases = [c for c in cases if c["id"] in args.case]
    if args.category:
        cases = [c for c in cases if c["category"] in args.category]
    if args.list:
        for c in cases:
            print(f"{c['id']:45} {c['category']:16} {len(c['turns'])} növbə")
        return 0
    if not cases:
        parser.error("seçilmiş case yoxdur")

    run_dir = RESULTS / time.strftime("%Y%m%d-%H%M%S")
    results = []
    for case in cases:
        for attempt in range(1, args.repeat + 1):
            out_dir = run_dir / f"{attempt}"
            out_dir.mkdir(parents=True, exist_ok=True)
            started = time.monotonic()
            print(f"... {case['id']} ({attempt}/{args.repeat})", flush=True)
            result = run_case(case, out_dir, args.timeout, args.model, args.keep)
            result.update(attempt=attempt, seconds=round(time.monotonic() - started, 1))
            results.append(result)
            print(f"    {result['status'].upper()} ({result['seconds']} san)", flush=True)
            for failure in result["failures"]:
                print(f"      - {failure}")
    (run_dir / "summary.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\nYekun (hakim sualları hələ yoxlanmır):")
    for case in cases:
        runs = [r for r in results if r["id"] == case["id"]]
        passed = sum(r["status"] == "pass" for r in runs)
        other = sorted({r["status"] for r in runs} - {"pass", "fail"})
        note = f"  ({', '.join(other)})" if other else ""
        print(f"  {'✔' if passed == len(runs) else '✘'} {case['id']:45} {passed}/{len(runs)}{note}")
    print(f"\nXam transkriptlər və summary.json: {run_dir}")
    return 0 if all(r["status"] == "pass" for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())

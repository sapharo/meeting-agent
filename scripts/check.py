"""Bütün regression yoxlamaları bir əmrlə. Hər dəyişiklikdən sonra və commit-dən əvvəl işə salın:

  python scripts/check.py

Addımlar (hamısı keçməlidir, biri uğursuz olsa çıxış kodu 1):
  1. policy/*.json-dan yaradılan TS faylları aktualdır
  2. Python regression testləri (meeting_agent.py, siyasət): sinif-sinif, paralel proseslərdə
  3. claude plugin validate: manifest, hook-lar, $.state müqaviləsi, TypeScript tip yoxlaması
     və plugin kodunun çağırdığı $ metodlarının icazəli siyahısı (ALLOWED_CALLS)
  4. claude plugin test: hook testləri (əmr siyasəti, yol siyasəti, guard-ların qoşulması)

Python tərəfi (1, 2) və claude tərəfi (3, 4) eyni vaxtda işləyir, nəticə sabit ardıcıllıqla çap olunur.
CI eyni skripti işlədir (.github/workflows/tests.yml).
"""

import os
import re
import shutil
import subprocess
import sys
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# QA-ya yalnız bu qovluq gedir (marketplace.json: "source": "./plugin")
PLUGIN_DIR = "plugin"

# validate tip xətalarını xəbərdarlıq kimi çap edir və 0 ilə çıxır, ona görə çıxışı oxuyuruq.
# Plugin kataloqunun öz tələbləri (LICENSE, icon) bu repo üçün nəzərə alınmır.
DIRECTORY_ONLY = "the plugin directory refuses"

# Plugin kodunun çağıra biləcəyi $ metodları (validate "calls:" sətrində sadalayır).
# Bu siyahı təhlükəsizlik sərhədidir: məsələn $.tool.call aləti İCAZƏ SUALI OLMADAN işə salır,
# $.process əmr icra edir, $.fs.write/remove fayl dəyişir. Yeni metod əlavə etmək bilərəkdən
# edilən qərardır: bu siyahını və SECURITY.md-ni birlikdə yeniləyin.
ALLOWED_CALLS = {
    "$.agent.list",      # qa-executor subagent-ini tanımaq
    "$.fs.exists",       # qa_detect: fayl varmı
    "$.fs.list",         # diff qapısı: izlənməyən qovluğun içi (ad, ölçü, vaxt; məzmun yox)
    "$.fs.read",         # qa_detect: sabit adlı konfiqurasiya faylları (512 KB-a qədər)
    "$.fs.stat",         # real yolu (symlink) həll etmək
    "$.session.cwd",     # layihə kökü
    "$.session.info",    # sessiyanın çıxış qovluqları (uzun alət çıxışını oxumaq üçün)
    "$.state.get",       # QA rejimi
    "$.state.set",       # QA rejimi
    "$.tool.register",   # qa_detect alətini elan etmək
    "$.ui.status",       # istifadəçiyə QA rejimini göstərmək
    "$.vcs.status",      # diff qapısı: təsdiqdən sonra repo dəyişibmi (yalnız oxuyur, git status)
}
CALL_RE = re.compile(r"\$\.[a-zA-Z]+\.[a-zA-Z]+")


def validate_problems(output: str) -> list[str]:
    problems = [line.strip() for line in output.splitlines() if "error TS" in line]
    problems += [line.strip() for line in output.splitlines()
                 if line.lstrip().startswith("✘") and DIRECTORY_ONLY not in line]
    call_lines = [line for line in output.splitlines() if " calls: " in line]
    if not call_lines:
        problems.append("validate çıxışında 'calls:' sətri tapılmadı: icazəli siyahı yoxlanıla bilmədi")
    for line in call_lines:
        for call in sorted(set(CALL_RE.findall(line.split(" calls: ", 1)[1])) - ALLOWED_CALLS):
            problems.append(f"icazəli siyahıda olmayan $ çağırışı: {call} (scripts/check.py: ALLOWED_CALLS)")
    return problems


class Step:
    """Bir yoxlama addımının nəticəsi. Addımlar paralel işləyir, nəticə sabit ardıcıllıqla çap olunur."""

    def __init__(self, name: str, header: str, ok: bool, lines: list[str], seconds: float):
        self.name, self.header, self.ok, self.lines, self.seconds = name, header, ok, lines, seconds

    def print(self) -> None:
        print(f"\n=== {self.header}")
        for line in self.lines:
            print(f"    {line}")
        print(f"--- {'KEÇDİ' if self.ok else 'UĞURSUZ'} ({self.seconds:.1f} san)", flush=True)


def shown(cmd: list[str]) -> str:
    return " ".join(Path(cmd[0]).name if i == 0 else c for i, c in enumerate(cmd))


def capture(cmd: list[str], env: dict[str, str] | None = None) -> tuple[int, str]:
    r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace", env=env)
    return r.returncode, r.stdout + r.stderr


def run(name: str, title: str, cmd: list[str], judge=None) -> Step:
    started = time.monotonic()
    code, output = capture(cmd)
    problems = judge(output) if judge else []
    ok = code == 0 and not problems
    lines = output.strip().splitlines()[-15:] if not ok else output.strip().splitlines()[-3:]
    lines += [f"PROBLEM: {p}" for p in problems]
    return Step(name, f"{title}: {shown(cmd)}", ok, lines, time.monotonic() - started)


RAN_RE = re.compile(r"^Ran (\d+) tests? in ", re.MULTILINE)


def test_groups(start_dir: str = "tests") -> list[tuple[str, int]]:
    """unittest-in tapdığı test sinifləri (modul.Sinif) və hər birində neçə test olduğu.
    Adlar `unittest discover -s tests` ilə eynidir: tests paket deyil, modul adı fayl adıdır."""
    def flatten(suite):
        for item in suite:
            if isinstance(item, unittest.TestSuite):
                yield from flatten(item)
            else:
                yield item
    loader = unittest.TestLoader()
    tests = list(flatten(loader.discover(str(ROOT / start_dir))))
    broken = [t.id() for t in tests if type(t).__name__ in ("_FailedTest", "ModuleImportFailure")]
    if broken:
        raise RuntimeError(f"test modulu yüklənmədi: {', '.join(broken)}")
    groups: dict[str, int] = {}
    for test in tests:
        group = test.id().rsplit(".", 1)[0]
        groups[group] = groups.get(group, 0) + 1
    return sorted(groups.items())


def combine(expected: dict[str, int], results: dict[str, tuple[int, str]]) -> list[str]:
    """Paralel qrupların nəticəsindəki problemlər: uğursuz qrup, işləməyən və ya sayı tutmayan qrup.
    Sayın yoxlanması vacibdir: qrup səssizcə az test işlədərsə, regression keçmiş görünərdi."""
    problems = []
    for group, count in expected.items():
        if group not in results:
            problems.append(f"{group}: işə düşmədi")
            continue
        code, output = results[group]
        ran = [int(n) for n in RAN_RE.findall(output)]
        if code != 0:
            problems.append(f"{group}: uğursuz (çıxış kodu {code})")
        elif ran != [count]:
            problems.append(f"{group}: {count} test gözlənilirdi, işləyən: {ran or 'yoxdur'}")
    return problems


def run_python_tests(py: str, workers: int) -> Step:
    """Python testləri sinif-sinif, paralel prosesdə: siniflər bir-birindən asılı deyil (hər test öz
    müvəqqəti qovluğunda işləyir). Ardıcıl işləmə ~70 san idi, əsasən git və saxta claude prosesləri."""
    title = "Python regression testləri"
    started = time.monotonic()
    try:
        groups = test_groups()
    except RuntimeError as error:
        return Step("Python testləri", title, False, [str(error)], time.monotonic() - started)
    expected = dict(groups)
    # cwd kök qalır (discover -s tests kimi), modullar tests/-dən import olunur
    env = {**os.environ, "PYTHONPATH": os.pathsep.join(filter(None, [str(ROOT / "tests"), os.environ.get("PYTHONPATH")]))}
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {group: pool.submit(capture, [py, "-m", "unittest", group], env) for group in expected}
        results = {group: future.result() for group, future in futures.items()}
    problems = combine(expected, results) if expected else ["heç bir test tapılmadı"]
    lines = []
    for group, (code, output) in results.items():
        if code != 0:
            lines += [f"[{group}]"] + output.strip().splitlines()[-15:]
    total = sum(expected.values())
    lines.append(f"{total} test, {len(expected)} sinif, {workers} paralel proses")
    lines += [f"PROBLEM: {p}" for p in problems]
    return Step("Python testləri", f"{title}: {shown([py, '-m', 'unittest'])} (sinif-sinif, paralel)",
                not problems, lines, time.monotonic() - started)


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    py = sys.executable
    claude = shutil.which("claude")
    workers = max(2, os.cpu_count() or 2)

    def python_side() -> list[Step]:
        return [run("siyasət faylları", "Siyasət faylları aktualdır", [py, "scripts/gen_policy.py", "--check"]),
                run_python_tests(py, workers)]

    def claude_side() -> list[Step]:
        # claude addımları öz aralarında ardıcıldır (eyni plugin qovluğunu oxuyurlar), Python ilə paralel
        if claude is None:
            return [Step("plugin yoxlamaları", "claude CLI", False,
                         ["XƏTA: claude CLI tapılmadı. Plugin yoxlamaları buraxıla bilməz "
                          "(quraşdırın: npm install -g @anthropic-ai/claude-code)."], 0.0)]
        return [
            # Kök: marketplace faylı və onun göstərdiyi plugin (QA-nın quraşdırdığı yol)
            run("marketplace validate", "Marketplace validate (kök)", [claude, "plugin", "validate", "."],
                validate_problems),
            # plugin/: QA-ya gedən yeganə qovluq
            run("plugin validate", "Plugin validate (+ TypeScript, $ siyahısı)",
                [claude, "plugin", "validate", PLUGIN_DIR], validate_problems),
            run("plugin testləri", "Plugin hook testləri", [claude, "plugin", "test", PLUGIN_DIR]),
        ]

    started = time.monotonic()
    with ThreadPoolExecutor(max_workers=2) as pool:
        sides = [pool.submit(python_side), pool.submit(claude_side)]
        steps = [step for side in sides for step in side.result()]
    for step in steps:
        step.print()
    print(f"\nYekun ({time.monotonic() - started:.1f} san):")
    for step in steps:
        print(f"  {'✔' if step.ok else '✘'} {step.name}")
    return 0 if all(step.ok for step in steps) else 1


if __name__ == "__main__":
    sys.exit(main())

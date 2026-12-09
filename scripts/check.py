"""Bütün regression yoxlamaları bir əmrlə. Hər dəyişiklikdən sonra və commit-dən əvvəl işə salın:

  python scripts/check.py

Addımlar (hamısı keçməlidir, biri uğursuz olsa çıxış kodu 1):
  1. policy/*.json-dan yaradılan TS faylları aktualdır
  2. Python regression testləri (meeting_agent.py, siyasət)
  3. claude plugin validate: manifest, hook-lar, $.state müqaviləsi, TypeScript tip yoxlaması
     və plugin kodunun çağırdığı $ metodlarının icazəli siyahısı (ALLOWED_CALLS)
  4. claude plugin test: hook testləri (əmr siyasəti, yol siyasəti, guard-ların qoşulması)

CI eyni skripti işlədir (.github/workflows/tests.yml).
"""

import re
import shutil
import subprocess
import sys
import time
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


def run(name: str, cmd: list[str], judge=None) -> bool:
    print(f"\n=== {name}: {' '.join(Path(cmd[0]).name if i == 0 else c for i, c in enumerate(cmd))}",
          flush=True)
    started = time.monotonic()
    r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True,
                       encoding="utf-8", errors="replace")
    output = r.stdout + r.stderr
    problems = judge(output) if judge else []
    ok = r.returncode == 0 and not problems
    tail = output.strip().splitlines()[-15:] if not ok else output.strip().splitlines()[-3:]
    for line in tail:
        print(f"    {line}")
    for p in problems:
        print(f"    PROBLEM: {p}")
    print(f"--- {'KEÇDİ' if ok else 'UĞURSUZ'} ({time.monotonic() - started:.1f} san)", flush=True)
    return ok


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    py = sys.executable
    claude = shutil.which("claude")
    results = [
        ("siyasət faylları", run("Siyasət faylları aktualdır",
                                 [py, "scripts/gen_policy.py", "--check"])),
        ("Python testləri", run("Python regression testləri",
                                [py, "-m", "unittest", "discover", "-s", "tests"])),
    ]
    if claude is None:
        print("\nXƏTA: claude CLI tapılmadı. Plugin yoxlamaları buraxıla bilməz "
              "(quraşdırın: npm install -g @anthropic-ai/claude-code).")
        results.append(("plugin yoxlamaları", False))
    else:
        # Kök: marketplace faylı və onun göstərdiyi plugin (QA-nın quraşdırdığı yol)
        results.append(("marketplace validate", run("Marketplace validate (kök)",
                                                     [claude, "plugin", "validate", "."],
                                                     validate_problems)))
        # plugin/: QA-ya gedən yeganə qovluq
        results.append(("plugin validate", run("Plugin validate (+ TypeScript, $ siyahısı)",
                                               [claude, "plugin", "validate", PLUGIN_DIR],
                                               validate_problems)))
        results.append(("plugin testləri", run("Plugin hook testləri",
                                                [claude, "plugin", "test", PLUGIN_DIR])))
    print("\nYekun:")
    for name, ok in results:
        print(f"  {'✔' if ok else '✘'} {name}")
    return 0 if all(ok for _, ok in results) else 1


if __name__ == "__main__":
    sys.exit(main())

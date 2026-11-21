"""
Görüş agenti (test versiyası)

İş axını:
  1. Transkript faylını oxuyur
  2. Claude Code ilə tapşırıqları çıxarır
  3. Hər tapşırığı sənə göstərir, təsdiq istəyir
  4. Təsdiqlənənləri ayrıca git branch-da Claude Code ilə icra edir
  5. Hər şeyi log faylına yazır

İstifadə:
  python meeting_agent.py transkript.txt /yol/test-repo

Tələblər:
  - Claude Code quraşdırılıb və giriş edilib (terminalda `claude` işləyir)
  - Repo git repo-sudur
"""

import json
import subprocess
import sys
from datetime import datetime
from pathlib import Path

EXTRACT_PROMPT = """Aşağıdakı görüş transkriptindən yalnız AYDIN şəkildə verilmiş QA tapşırıqlarını çıxar.
Qaydalar:
- Fikir müzakirəsi, zarafat, sual və qeyri-müəyyən cümlələri daxil etmə.
- Silmə, prod mühitinə toxunma kimi təhlükəli tapşırıqları "təhlükəli": true ilə işarələ.
- Cavabı YALNIZ JSON massivi kimi ver, başqa heç nə yazma:
[{"tapşırıq": "...", "kim_dedi": "...", "əminlik": "yüksək|orta|aşağı", "təhlükəli": false}]

Transkript:
"""

EXECUTE_PROMPT = """Sən bu repo-da işləyən QA köməkçisisən. Aşağıdakı tapşırığı yerinə yetir.
Qaydalar:
- Mövcud testləri silmə, yalnız yenilərini əlavə et və ya göstərilən faylı dəyiş.
- Commit etmə və push etmə, dəyişiklikləri sadəcə fayllarda saxla.
- Sonda nə etdiyini 3-5 cümlə ilə xülasə et.

Tapşırıq: {task}
"""


def run_claude(prompt: str, cwd: str | None = None, allow_edits: bool = False) -> str:
    cmd = ["claude", "-p", prompt, "--output-format", "json"]
    if allow_edits:
        cmd += ["--permission-mode", "acceptEdits"]
    result = subprocess.run(cmd, capture_output=True, text=True, cwd=cwd)
    if result.returncode != 0:
        raise RuntimeError(f"Claude Code xətası:\n{result.stderr}")
    return json.loads(result.stdout)["result"]


def parse_tasks(text: str) -> list[dict]:
    text = text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1].rsplit("```", 1)[0]
    return json.loads(text)


def git(repo: str, *args: str) -> str:
    r = subprocess.run(["git", *args], capture_output=True, text=True, cwd=repo)
    if r.returncode != 0:
        raise RuntimeError(f"git xətası:\n{r.stderr}")
    return r.stdout.strip()


def log(log_file: Path, text: str) -> None:
    with log_file.open("a", encoding="utf-8") as f:
        f.write(text + "\n")


def main() -> None:
    if len(sys.argv) != 3:
        print("İstifadə: python meeting_agent.py transkript.txt /yol/test-repo")
        sys.exit(1)

    transcript = Path(sys.argv[1]).read_text(encoding="utf-8")
    repo = sys.argv[2]
    stamp = datetime.now().strftime("%Y%m%d-%H%M")
    log_file = Path(f"agent_log_{stamp}.txt")

    # 1-2. Tapşırıqları çıxar
    print("Transkript analiz olunur...")
    tasks = parse_tasks(run_claude(EXTRACT_PROMPT + transcript))
    log(log_file, f"Tapılan tapşırıqlar:\n{json.dumps(tasks, ensure_ascii=False, indent=2)}\n")

    if not tasks:
        print("Heç bir aydın tapşırıq tapılmadı.")
        return

    # 3. Təsdiq
    approved = []
    for i, t in enumerate(tasks, 1):
        warn = "  [TƏHLÜKƏLİ]" if t.get("təhlükəli") else ""
        print(f"\n[{i}/{len(tasks)}] {t['tapşırıq']}")
        print(f"    Kim dedi: {t.get('kim_dedi', '?')} | Əminlik: {t.get('əminlik', '?')}{warn}")
        if t.get("təhlükəli"):
            print("    Təhlükəli tapşırıq avtomatik keçildi.")
            continue
        answer = input("    İcra edilsin? (b = bəli / x = xeyr / d = düzəlt): ").strip().lower()
        if answer == "b":
            approved.append(t["tapşırıq"])
        elif answer == "d":
            approved.append(input("    Yeni mətn: ").strip())

    if not approved:
        print("\nHeç nə təsdiqlənmədi.")
        return

    # 4. Ayrıca branch-da icra
    branch = f"agent/{stamp}"
    git(repo, "checkout", "-b", branch)
    print(f"\nBranch yaradıldı: {branch}")

    for task in approved:
        print(f"\nİcra olunur: {task}")
        try:
            summary = run_claude(EXECUTE_PROMPT.format(task=task), cwd=repo, allow_edits=True)
            print(summary)
            log(log_file, f"TAPŞIRIQ: {task}\nNƏTİCƏ: {summary}\n")
        except RuntimeError as e:
            print(e)
            log(log_file, f"TAPŞIRIQ: {task}\nXƏTA: {e}\n")

    # 5. Yekun
    print(f"\nHazırdır. Dəyişiklikləri yoxla: cd {repo} && git diff")
    print(f"Log: {log_file}")


if __name__ == "__main__":
    main()

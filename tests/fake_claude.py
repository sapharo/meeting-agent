"""Testlər üçün saxta `claude -p` CLI. Davranış FAKE_MODE mühit dəyişəni ilə seçilir."""

import json
import os
import sys
import time
from pathlib import Path

TASKS = [
    {"task": "Login testi yaz", "speaker": "Aynur", "assignee": "Rəşad",
     "confidence": "yüksək", "dangerous": False},
    {"task": "Test bazasını təmizlə", "speaker": "Aynur", "assignee": None,
     "confidence": "orta", "dangerous": True},
]


def counter() -> int:
    """Bu prosesdən əvvəl neçə dəfə çağırılıb (FAKE_STATE faylında saxlanılır)."""
    p = Path(os.environ["FAKE_STATE"])
    n = int(p.read_text()) if p.exists() else 0
    p.write_text(str(n + 1))
    return n


def reply(result, **extra):
    print(json.dumps({"result": result, "is_error": False, "total_cost_usd": 0.0, **extra}))


def main():
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    prompt = sys.stdin.read()
    mode = os.environ.get("FAKE_MODE", "extract")
    executing = "--allowedTools" in sys.argv

    if mode == "extract" or (mode == "extract_and_write" and not executing):
        reply("Budur:\n" + json.dumps(TASKS, ensure_ascii=False))
    elif mode == "extract_and_write":
        Path("test_login.py").write_text("def test_x():\n    assert True\n", encoding="utf-8")
        reply("test_login.py əlavə edildi.")
    elif mode == "empty":
        reply("[]")
    elif mode == "echo_len":
        reply(str(len(prompt)))
    elif mode == "echo_args":
        reply(json.dumps(sys.argv[1:]))
    elif mode == "exit1":
        print("daxili xəta", file=sys.stderr)
        sys.exit(3)
    elif mode == "garbage":
        print("bu JSON deyil")
    elif mode == "is_error":
        print(json.dumps({"result": "limit", "is_error": True}))
    elif mode == "no_result":
        print(json.dumps({"is_error": False}))
    elif mode == "sleep":
        time.sleep(30)
    elif mode == "bad_then_good":
        reply("bağışla" if counter() == 0 else json.dumps(TASKS, ensure_ascii=False))
    elif mode == "always_bad":
        reply("JSON yoxdur")
    elif mode == "write":
        n = counter()
        Path(f"test_{n}.py").write_text(f"# {n}\n", encoding="utf-8")
        reply(f"test_{n}.py yazıldı")
    elif mode == "write_prompt":
        # Repo-dan kənara yazılır: icra olunan repo-da dəyişiklik yaranmasın
        n = counter()
        Path(os.environ["FAKE_STATE"]).with_name(f"prompt_{n}.txt").write_text(prompt, encoding="utf-8")
        reply("ok")
    elif mode == "extract_cwd":
        # Extraction hansı qovluqda və hansı fayllarla işə salınıb
        cwd = Path.cwd()
        info = {"cwd": str(cwd), "files": sorted(p.name for p in cwd.iterdir())}
        Path(os.environ["FAKE_STATE"]).write_text(json.dumps(info), encoding="utf-8")
        reply(json.dumps(TASKS, ensure_ascii=False))
    elif mode == "write_paths":
        # FAKE_PATHS: "|" ilə ayrılmış nisbi yollar
        for rel in os.environ["FAKE_PATHS"].split("|"):
            p = Path(rel)
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text("# agent\n", encoding="utf-8")
        reply("yazıldı")
    elif mode == "delete_paths":
        for rel in os.environ["FAKE_PATHS"].split("|"):
            Path(rel).unlink()
        reply("silindi")
    elif mode == "write_then_fail_first":
        n = counter()
        Path(f"test_{n}.py").write_text("x\n", encoding="utf-8")
        if n == 0:
            sys.exit(1)
        reply("ok")
    elif mode == "nothing":
        reply("Bu test artıq var, heç nə dəyişmədim.")
    else:
        sys.exit(f"naməlum FAKE_MODE: {mode}")


if __name__ == "__main__":
    main()

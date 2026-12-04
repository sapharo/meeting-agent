"""policy/*.json-dan hook-lar üçün TypeScript faylları yaradır.

Siyasətin tək mənbəyi policy/policy.json-dur: Python onu birbaşa oxuyur, hook-lar isə
fayl oxuya bilmədiyi üçün (fs-siz mühit) onun bu skriptlə yaradılan surətini import edir.

  python scripts/gen_policy.py          # faylları yenidən yaradır
  python scripts/gen_policy.py --check  # köhnəlibsə 1 ilə çıxır (CI və testlər üçün)
"""

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
POLICY = ROOT / "policy" / "policy.json"
CASES = ROOT / "policy" / "cases.json"
OUT_POLICY = ROOT / "plugin" / "hooks" / "policy" / "generated.ts"
OUT_CASES = ROOT / "plugin" / "hooks" / "policy" / "cases.generated.ts"

HEADER = ("// YARADILIB: python scripts/gen_policy.py ({source}). Əl ilə dəyişməyin:\n"
          "// mənbəni dəyişib skripti yenidən işlədin. Köhnəlməsini testlər yoxlayır.\n")


def ts_value(value) -> str:
    """JSON dəyəri TS literalı kimi (JSON TS-in alt çoxluğudur), sabit formatda."""
    return json.dumps(value, ensure_ascii=False, indent=2)


def render_policy(policy: dict) -> str:
    return (HEADER.format(source="policy/policy.json") + "\n"
            f"export const POLICY_VERSION = {policy['version']}\n\n"
            f"export const ALLOWED_PATHS_DEFAULT: readonly string[] = "
            f"{ts_value(policy['allowed_paths_default'])}\n\n"
            f"export const FORBIDDEN_PATHS: readonly string[] = {ts_value(policy['forbidden_paths'])}\n\n"
            f"export const SECRET_READ_PATHS: readonly string[] = "
            f"{ts_value(policy['secret_read_paths'])}\n")


def render_cases(cases: dict) -> str:
    return (HEADER.format(source="policy/cases.json") + "\n"
            "export type Case = readonly [path: string, expected: string]\n\n"
            f"export const WRITE_CASES: readonly Case[] = {ts_value(cases['write'])}\n\n"
            f"export const READ_CASES: readonly Case[] = {ts_value(cases['read'])}\n")


def outputs() -> dict[Path, str]:
    policy = json.loads(POLICY.read_text(encoding="utf-8"))
    cases = json.loads(CASES.read_text(encoding="utf-8"))
    return {OUT_POLICY: render_policy(policy), OUT_CASES: render_cases(cases)}


def stale_files() -> list[Path]:
    return [path for path, text in outputs().items()
            if not path.exists() or path.read_text(encoding="utf-8") != text]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--check", action="store_true", help="yalnız yoxla, yazma")
    args = ap.parse_args()
    if args.check:
        stale = stale_files()
        for path in stale:
            print(f"köhnəlib: {path.relative_to(ROOT).as_posix()} "
                  "(python scripts/gen_policy.py işlədin)", file=sys.stderr)
        return 1 if stale else 0
    for path, text in outputs().items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8", newline="\n")
        print(f"yazıldı: {path.relative_to(ROOT).as_posix()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

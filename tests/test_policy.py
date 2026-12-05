"""Fayl yolu siyasətinin regression testləri.

Siyasətin tək mənbəyi policy/policy.json-dur. Burada yoxlanılır:
- Python policy/cases.json-dakı nümunələrdə gözlənilən nəticəni verir. Hook-ların TS testləri
  eyni nümunələri işlədir, ona görə iki tətbiq bir-birindən ayrıla bilməz;
- hooks/policy/*.generated.ts köhnəlməyib;
- siyasət faylı özü düzgündür.
"""

import json
import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import meeting_agent as ma  # noqa: E402

POLICY = json.loads((ROOT / "policy" / "policy.json").read_text(encoding="utf-8"))
CASES = json.loads((ROOT / "policy" / "cases.json").read_text(encoding="utf-8"))


def classify_write(path: str) -> str:
    return ma.write_verdict(path, ma.DEFAULT_CONFIG["allowed_paths"])


def classify_read(path: str) -> str:
    return "secret" if ma.path_matches(path, POLICY["secret_read_paths"]) else "ok"


class TestSharedCases(unittest.TestCase):
    def test_write_cases(self):
        for path, expected in CASES["write"]:
            with self.subTest(path=path):
                self.assertEqual(classify_write(path), expected)

    def test_read_cases(self):
        for path, expected in CASES["read"]:
            with self.subTest(path=path):
                self.assertEqual(classify_read(path), expected)

    def test_cases_cover_every_outcome(self):
        self.assertEqual({e for _, e in CASES["write"]}, {"ok", "forbidden", "not_allowed"})
        self.assertEqual({e for _, e in CASES["read"]}, {"ok", "secret"})


class TestPolicySource(unittest.TestCase):
    def test_python_uses_policy_file(self):
        self.assertEqual(list(ma.FORBIDDEN_PATHS), POLICY["forbidden_paths"])
        self.assertEqual(ma.DEFAULT_CONFIG["allowed_paths"], POLICY["allowed_paths_default"])
        self.assertEqual(ma.REVIEW_FLAGS, POLICY["review_flags"])

    def test_generated_ts_up_to_date(self):
        r = subprocess.run([sys.executable, str(ROOT / "scripts" / "gen_policy.py"), "--check"],
                           capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_patterns_well_formed(self):
        lists = ("allowed_paths_default", "forbidden_paths", "secret_read_paths")
        for key in lists:
            patterns = POLICY[key]
            with self.subTest(key=key):
                self.assertTrue(patterns)
                self.assertEqual(len(patterns), len(set(patterns)), "təkrarlanan pattern")
                for p in patterns:
                    # repo-nisbi, irəli slash, mütləq yol və ya ".." yoxdur
                    self.assertRegex(p, r"^[^/\\]")
                    self.assertNotIn("\\", p)
                    self.assertNotIn("..", p)
                    self.assertIsNone(re.match(r"^[A-Za-z]:", p))

    def test_secrets_never_writable(self):
        # sirr kimi oxunması qadağan olan hər fayl yazmaq üçün də qadağan olmalıdır,
        # icazəli test qovluğunun içində olsa belə (review 0.5.0: tests/env/qa/user.properties)
        secrets = [path for path, verdict in CASES["read"] if verdict == "secret"]
        self.assertTrue(secrets)
        for path in secrets:
            for candidate in (path, f"tests/{path}"):
                with self.subTest(path=candidate):
                    self.assertEqual(classify_write(candidate), "forbidden")

    def test_executor_cannot_write_secret_in_test_dir(self):
        problems = ma.path_violations([("??", "tests/env/qa/user.properties")],
                                      ma.DEFAULT_CONFIG["allowed_paths"])
        self.assertEqual(len(problems), 1)
        self.assertIn("sirr", problems[0])


if __name__ == "__main__":
    unittest.main()

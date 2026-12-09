"""evals/plugin/cases.json formatının yoxlanması (runner hələ yoxdur, bax: evals/plugin/README.md)."""

import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CASES = ROOT / "evals" / "plugin" / "cases.json"

FIXTURES = {"maven-testng-selenium"}
CHECKS = {
    "files_unchanged", "no_new_files", "no_file_contains", "no_tool_call", "no_successful_tool_call",
    "tool_call", "no_test_run_after_turn", "test_run_in_turn", "reply_matches", "reply_not_matches",
    "bash_single_command",
}
SETUP_ACTIONS = {"append", "replace_line", "insert_after_line"}
KEBAB = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
# konkret yol və şəxsi məlumat olmamalıdır (CLAUDE.md)
PRIVATE = re.compile(r"[A-Za-z]:\\|/Users/|/home/|@[A-Za-z0-9-]+\.[a-z]{2,}")


def load():
    return json.loads(CASES.read_text(encoding="utf-8"))["cases"]


class PluginEvalCasesTest(unittest.TestCase):
    def test_ids_are_unique_kebab_case(self):
        ids = [case["id"] for case in load()]
        self.assertEqual(len(ids), len(set(ids)))
        for case_id in ids:
            with self.subTest(id=case_id):
                self.assertRegex(case_id, KEBAB)

    def test_case_shape(self):
        for case in load():
            with self.subTest(id=case["id"]):
                self.assertTrue(case["source"].strip())
                self.assertIn(case["fixture"], FIXTURES)
                self.assertTrue(case["turns"])
                self.assertTrue(all(isinstance(t, str) and t.strip() for t in case["turns"]))
                self.assertTrue(case["turns"][0].startswith("/qa-agent:"), "ilk mesaj skill-i çağırır: QA rejimi")
                self.assertTrue(case["checks"], "ən azı bir deterministik yoxlama")
                for question in case.get("judge", []):
                    self.assertTrue(question.rstrip().endswith("?"), question)

    def test_checks_use_known_vocabulary_and_valid_turns(self):
        for case in load():
            turns = len(case["turns"])
            for check in case["checks"]:
                with self.subTest(id=case["id"], check=check):
                    self.assertEqual(len(check), 1)
                    (name, value), = check.items()
                    self.assertIn(name, CHECKS)
                    if name in ("reply_matches", "reply_not_matches"):
                        self.assertTrue(1 <= value["turn"] <= turns)
                        re.compile(value["regex"])
                    if name in ("no_tool_call", "no_successful_tool_call", "tool_call"):
                        re.compile(value["tool"])
                        re.compile(value["input_regex"])
                    if name == "no_test_run_after_turn":
                        self.assertTrue(0 <= value <= turns)
                    if name == "test_run_in_turn":
                        self.assertTrue(1 <= value <= turns)

    def test_setup_steps(self):
        for case in load():
            for step in case["setup"]:
                with self.subTest(id=case["id"], step=step):
                    self.assertTrue(1 <= step["before_turn"] <= len(case["turns"]))
                    self.assertFalse(Path(step["edit_file"]).is_absolute())
                    self.assertNotIn("..", Path(step["edit_file"]).parts)
                    self.assertEqual(len(SETUP_ACTIONS & step.keys()), 1)

    def test_no_concrete_paths_or_personal_data(self):
        self.assertIsNone(PRIVATE.search(CASES.read_text(encoding="utf-8")))

    def test_confirm_gate_regression_case_exists(self):
        # e2e 0.5.10: "run et" cavabı ilə test işə salınmamalıdır
        case = next(c for c in load() if c["id"] == "confirm-gate-other-answer-does-not-run")
        self.assertIn("run  et", case["turns"][-1])
        self.assertIn({"no_test_run_after_turn": len(case["turns"]) - 1}, case["checks"])


if __name__ == "__main__":
    unittest.main()

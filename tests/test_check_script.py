"""scripts/check.py-nin özünün testləri: regression qapısı səhv işləsə, heç bir şey görünməz."""

import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("check", ROOT / "scripts" / "check.py")
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)

CALLS_OK = "  ❯ ./register.ts calls: $.agent.list (via isExecutor), $.fs.stat (via placed), $.state.set\n✔ Validation passed"


class TestValidateProblems(unittest.TestCase):
    def test_clean_output(self):
        self.assertEqual(check.validate_problems(CALLS_OK), [])

    def test_forbidden_calls(self):
        for call in ["$.tool.call", "$.process.spawn", "$.fs.write", "$.fs.remove", "$.model.ask"]:
            with self.subTest(call=call):
                problems = check.validate_problems(CALLS_OK.replace("$.state.set", f"{call} (via x)"))
                self.assertEqual(len(problems), 1)
                self.assertIn(call, problems[0])

    def test_missing_calls_line_is_a_problem(self):
        # validate formatı dəyişsə, yoxlama səssizcə keçməməlidir
        self.assertEqual(len(check.validate_problems("✔ Validation passed")), 1)

    def test_type_errors_and_failures(self):
        out = CALLS_OK + "\n  ❯ line 3, column 1: error TS2322: Type 'x'\n✘ Found 1 error:"
        self.assertEqual(len(check.validate_problems(out)), 2)

    def test_directory_only_problems_ignored(self):
        out = CALLS_OK + "\n✘ Found 1 problem the plugin directory refuses a submission for:"
        self.assertEqual(check.validate_problems(out), [])


class TestParallelPythonTests(unittest.TestCase):
    """Paralel işləmə regression-u gizlətməməlidir: düşən, işləməyən və az test işlədən qrup problemdir."""

    OK = "....\n----------------------------------------------------------------------\nRan 4 tests in 0.1s\n\nOK\n"

    def test_all_groups_ok(self):
        self.assertEqual(check.combine({"m.A": 4, "m.B": 1},
                                       {"m.A": (0, self.OK), "m.B": (0, "Ran 1 test in 0.0s\n\nOK")}), [])

    def test_failed_group(self):
        problems = check.combine({"m.A": 4}, {"m.A": (1, self.OK.replace("OK", "FAILED (failures=1)"))})
        self.assertEqual(len(problems), 1)
        self.assertIn("m.A", problems[0])

    def test_missing_group(self):
        self.assertEqual(len(check.combine({"m.A": 4, "m.B": 1}, {"m.A": (0, self.OK)})), 1)

    def test_count_mismatch_or_no_summary(self):
        # məsələn, test adı dəyişib və qrup boş işləyib, və ya çıxış formatı dəyişib
        for output in ["Ran 3 tests in 0.1s\n\nOK", "Ran 0 tests in 0.0s\n\nNO TESTS RAN", "OK"]:
            with self.subTest(output=output):
                self.assertEqual(len(check.combine({"m.A": 4}, {"m.A": (0, output)})), 1)

    def test_groups_cover_every_discovered_test(self):
        groups = dict(check.test_groups())
        self.assertEqual(groups[f"{Path(__file__).stem}.TestParallelPythonTests"], 5)
        total = unittest.TestLoader().discover(str(ROOT / "tests")).countTestCases()
        self.assertEqual(sum(groups.values()), total)


if __name__ == "__main__":
    unittest.main()

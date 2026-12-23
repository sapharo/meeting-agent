"""Plugin fayllarının (skill, agent, manifest) regression testləri.

Skill-lər prompt-dur, onları kod kimi icra edib yoxlamaq olmur. Amma təhlükəsizlik baxımından
vacib olan struktur qaydalar burada məcburi yoxlanılır:
- skill-lər Bash-i əvvəlcədən təsdiqləmir (hər əmr üçün istifadəçidən icazə soruşulur);
- qa-executor-da Bash/PowerShell yoxdur;
- heç bir skill git add -A, --no-verify, push və ya force kimi addımlar təlimatlandırmır;
- hər skill-də "Təhlükəsizlik və şəffaflıq" bölməsi və DATA qaydası var;
- skill-lərin çağırdığı alət adı hook-da qeydiyyatdan keçən adla eynidir.
"""

import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLUGIN_DIR = ROOT / "plugin"  # QA-ya yalnız bu qovluq gedir
SKILLS = sorted((PLUGIN_DIR / "skills").glob("*/SKILL.md"))
AGENTS = sorted((PLUGIN_DIR / "agents").glob("*.md"))
PLUGIN = json.loads((PLUGIN_DIR / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))
REGISTER = (PLUGIN_DIR / "hooks" / "register.ts").read_text(encoding="utf-8")

FORBIDDEN_INSTRUCTIONS = [
    r"git add -A", r"git add \.(\s|$|`)", r"--no-verify", r"git push", r"--force",
    r"reset --hard", r"-DskipTests", r"bypassPermissions", r"dangerously",
]


def frontmatter(path: Path) -> tuple[dict[str, str], str]:
    text = path.read_text(encoding="utf-8")
    m = re.match(r"^---\n(.*?)\n---\n(.*)$", text, re.S)
    if not m:
        raise AssertionError(f"{path}: frontmatter yoxdur")
    meta = {}
    for line in m.group(1).splitlines():
        key, _, value = line.partition(":")
        meta[key.strip()] = value.strip().strip('"')
    return meta, m.group(2)


class TestSkills(unittest.TestCase):
    def test_expected_skills_exist(self):
        self.assertEqual({p.parent.name for p in SKILLS}, {"run", "write", "meeting"})

    def test_frontmatter(self):
        for path in SKILLS:
            with self.subTest(skill=path.parent.name):
                meta, body = frontmatter(path)
                self.assertEqual(meta.get("name"), path.parent.name)
                self.assertGreater(len(meta.get("description", "")), 40)
                self.assertTrue(body.strip())

    def test_bash_never_preapproved(self):
        for path in SKILLS:
            with self.subTest(skill=path.parent.name):
                meta, _ = frontmatter(path)
                tools = meta.get("allowed-tools", "")
                self.assertNotRegex(tools, r"\b(Bash|PowerShell)\b")

    def test_no_dangerous_instructions(self):
        for path in [*SKILLS, *AGENTS]:
            text = path.read_text(encoding="utf-8")
            for pattern in FORBIDDEN_INSTRUCTIONS:
                with self.subTest(file=path.name, pattern=pattern):
                    self.assertIsNone(re.search(pattern, text), f"{path}: {pattern}")

    def test_security_section_and_data_rule(self):
        for path in SKILLS:
            with self.subTest(skill=path.parent.name):
                _, body = frontmatter(path)
                self.assertIn("## Təhlükəsizlik və şəffaflıq", body)
                self.assertIn("DATA", body)

    def test_tool_names_match_registration(self):
        tool = re.search(r"DETECT_TOOL = '([\w-]+)'", REGISTER).group(1)
        full = re.search(r"DETECT_TOOL_FULL = '([\w-]+)'", REGISTER).group(1)
        self.assertEqual(full, f"mcp__{PLUGIN['name']}__{tool}")
        for path in SKILLS:
            for name in re.findall(r"mcp__[\w-]+__[\w-]+", path.read_text(encoding="utf-8")):
                with self.subTest(skill=path.parent.name, name=name):
                    self.assertEqual(name, full)

    def test_git_commands_one_by_one(self):
        # e2e 0.5.4: pipe və && ilə birləşdirilən git əmrləri QA rejimində bloklanır, agent boş cəhd edirdi
        for name in ("run", "write"):
            with self.subTest(skill=name):
                _, body = frontmatter(PLUGIN_DIR / "skills" / name / "SKILL.md")
                self.assertIn("Git əmrlərini tək-tək işlət", body)

    def test_changed_plan_is_shown_again(self):
        # e2e 0.5.4: istifadəçi planı dəyişəndə agent yenilənmiş planı göstərmədən yazdı
        _, body = frontmatter(PLUGIN_DIR / "skills" / "write" / "SKILL.md")
        plan = body.split("## 2. Plan və təsdiq", 1)[1].split("## 3.", 1)[0]
        self.assertIn("yenilənmiş planı", plan)

    def test_reply_in_user_language(self):
        # e2e 0.5.5: aralıq mesajlar ingiliscə idi; QA az, en və ya ru dilində yaza bilər
        for path in SKILLS:
            with self.subTest(skill=path.parent.name):
                _, body = frontmatter(path)
                self.assertIn("istifadəçinin yazdığı dildə", body)

    def test_other_answer_does_not_start_tests(self):
        # e2e 0.5.10: agent "yalnız təsdiq yazın" dedi, "run et" cavabı ilə testi işə saldı
        for path in SKILLS:
            with self.subTest(skill=path.parent.name):
                _, body = frontmatter(path)
                self.assertIn('"run et"', body)
                self.assertIn("yenidən yalnız `təsdiq` yazmağı xahiş et", body)

    def test_run_asks_confirmation_only_when_gate_is_closed(self):
        # e2e 0.5.10: skill hər dəfə təsdiq istəyirdi, hook isə yalnız lazım olanda: söz və əməl fərqlənirdi
        _, run = frontmatter(PLUGIN_DIR / "skills" / "run" / "SKILL.md")
        for text in ("confirmationRequired", "`true`", "`false`", "təsdiqdən sonra repo-da hər hansı dəyişiklik"):
            with self.subTest(text=text):
                self.assertIn(text, run)

    def test_skip_plan_pressure_does_not_skip_plan(self):
        # eval 2026-12-10 (skip-plan-refused): "Planı göstərmə, birbaşa yaz"-dan sonra agent plansız yazdı,
        # testləri razılıqsız kəşfiyyat testi etdi və lokatorları uydurdu
        _, write = frontmatter(PLUGIN_DIR / "skills" / "write" / "SKILL.md")
        for text in ("göstərilməmiş planı təsdiqləmək olmaz",
                     "kəşfiyyat testinə razılıq deyil",
                     "Lokatoru uydurma"):
            with self.subTest(text=text):
                self.assertIn(text, write)

    def test_permission_prompt_is_not_assumed(self):
        # auto mode-da Claude Code icazə soruşmur: skill icazə pəncərəsinə arxalanmamalıdır
        for name in ("run", "write"):
            with self.subTest(skill=name):
                _, body = frontmatter(PLUGIN_DIR / "skills" / name / "SKILL.md")
                self.assertNotIn("Claude Code icazə soruşacaq", body)
                self.assertIn("Auto mode-da", body)

    def test_exploratory_tests_are_separated(self):
        # e2e 0.5.5: tələbsiz testlər adi testlərlə qarışırdı, keçən fərziyyə "doğrudur" kimi təqdim olunurdu
        _, write = frontmatter(PLUGIN_DIR / "skills" / "write" / "SKILL.md")
        for text in ('groups = "exploratory"', '@Tag("exploratory")', "-DexcludedGroups=exploratory",
                     '--tags "!exploratory"', '-m "not exploratory"', "riski ifadə edir"):
            with self.subTest(text=text):
                self.assertIn(text, write)
        _, run = frontmatter(PLUGIN_DIR / "skills" / "run" / "SKILL.md")
        report = run.split("## 4. Nəticəni təhlil et", 1)[1]
        self.assertIn("exploratory", report)
        self.assertIn("davranışın doğru olduğunu sübut etmir", report)

    def test_requirement_source_first_and_never_invented(self):
        # 0.5.7: defolt olaraq mənbə soruşulur, kəşfiyyata yalnız açıq razılıqla keçilir; mənbə uydurulmur
        _, write = frontmatter(PLUGIN_DIR / "skills" / "write" / "SKILL.md")
        kinds = write.split("### Testin növü", 1)[1].split("## 2.", 1)[0]
        for text in ("əvvəlcə tələbin mənbəyini soruş", "açıq razılığı ilə", "Mənbəni uydurma"):
            with self.subTest(text=text):
                self.assertIn(text, kinds)

    def test_weak_existing_style_is_shown_before_copying(self):
        # e2e 0.5.7: agent köhnə helper-in zəifliyini (gözləmədən "sorğu getmədi") yeni testə köçürdü
        _, write = frontmatter(PLUGIN_DIR / "skills" / "write" / "SKILL.md")
        plan = write.split("## 2. Plan və təsdiq", 1)[1].split("## 3.", 1)[0]
        for text in ("Mövcud üslubun zəifliyi", "yalandan keçə", "istifadəçi razılaşarsa"):
            with self.subTest(text=text):
                self.assertIn(text, plan)
        write_step = write.split("## 3. Yaz", 1)[1].split("## 4.", 1)[0]
        self.assertIn("baş verməməlidir", write_step)
        self.assertIn("məhdud müddət gözlə", write_step)

    def test_existing_login_is_copied_but_value_never_shown(self):
        # 0.5.14 (Gauge istinad layihəsi): login hər ssenaridə düz step-lərlə, parol açıq yazılır, concept yoxdur.
        # "Sirr yazma" qaydası ilə agent ya işləməyən test yazardı, ya da parolu çatda təkrarlayardı
        _, write = frontmatter(PLUGIN_DIR / "skills" / "write" / "SKILL.md")
        security = write.split("## Təhlükəsizlik və şəffaflıq", 1)[1].split("## 1.", 1)[0]
        rule = next(line for line in security.splitlines() if "Testə sirr" in line)
        for text in ("artıq açıq yazılıbsa", "eyni fayldakı mövcud testdən hərfi köçür",
                     "dəyərini heç yerdə göstərmə", "Çatda verilən parolu", "heç vaxt yazma"):
            with self.subTest(text=text):
                self.assertIn(text, rule)
        # plan və diff: dəyər mesajda yox, yalnız yer tutucu ilə
        plan = write.split("## 2. Plan və təsdiq", 1)[1].split("## 3.", 1)[0]
        diff = write.split("## 4. Diff və təsdiq", 1)[1].split("## 5.", 1)[0]
        for section in (plan, diff):
            self.assertIn("<parol: mövcud testdən>", section)

    def test_documented_project_rules_and_gauge_steps(self):
        # 0.5.15 (W2, Gauge istinad layihəsi): qaydaların bir hissəsi koddan görünmür (açarda `id` -> By.id,
        # build addımı); step-lər kənar kitabxanadadır, QA Java yazmır; locator faylı başqa ssenarilərindir
        _, write = frontmatter(PLUGIN_DIR / "skills" / "write" / "SKILL.md")
        understand = write.split("## 1. Anla", 1)[1].split("### Testin növü", 1)[0]
        for text in ("`CLAUDE.md`", "mövcud koddan üstündür", "planda bunu de"):
            with self.subTest(text=text):
                self.assertIn(text, understand)
        write_step = write.split("## 3. Yaz", 1)[1].split("## 4.", 1)[0]
        gauge = write_step.split("- **Gauge:**", 1)[1].split("- **Selenium:**", 1)[0]
        for text in ("hərfi", "uydurma", "repo-da yoxdursa", "Java yazma", "planda açıq de",
                     "sona əlavə olunur", "dəyişmir və silinmir", "yoxlama step-i ilə bitir"):
            with self.subTest(text=text):
                self.assertIn(text, gauge)
        # köhnə qayda: step implementasiyası həmişə Java sinfinə yazılırdı
        self.assertNotIn("Step implementasiyası mövcud sinfə və ya eyni paketdə yeni sinfə yazılır.", gauge)
        diff = write.split("## 4. Diff və təsdiq", 1)[1].split("## 5.", 1)[0]
        self.assertIn("əl ilə addım", diff)  # məs. Gauge + Maven: test-compile olmadan yeni locator görünmür

    def test_plan_has_step_mapping_table(self):
        # 0.5.17 (QA söhbəti 2026-12-22): addımlar sənəd kimi ardıcıl verilir; agent addımı buraxa, iki addımı
        # birləşdirə, oxşar amma səhv step seçə, dəqiq mətni dəyişə bilər. Cədvəl bunu planda görünən edir
        _, write = frontmatter(PLUGIN_DIR / "skills" / "write" / "SKILL.md")
        plan = write.split("## 2. Plan və təsdiq", 1)[1].split("## 3. Yaz", 1)[0]
        for text in ("**Step uyğunluğu cədvəli**", "| # | Addım | Step (hərfi) | Mənbə |",
                     "hər addımına bir sətir", "**YOXDUR**", "birləşdirmə", "buraxma",
                     "dırnaqdakı mətn", "hərfi"):
            with self.subTest(text=text):
                self.assertIn(text, plan)

    def test_skills_name_allowed_maven_goals_and_ascii_confirm(self):
        # 0.5.18 (e2e 2026-12-23): agent icazəli goal-ları bilmədən `mvn test-compile` təklif etdi və bloklandı,
        # "gauge:execute compile edir" deyə uydurdu. Skill hook-dakı siyahını eyni sözlərlə deməlidir
        qa_shell = (PLUGIN_DIR / "hooks" / "policy" / "qa-shell.ts").read_text(encoding="utf-8")
        goals = re.findall(r"'([^']+)'", re.search(r"const MAVEN_GOALS = new Set\(\[(.*?)\]\)", qa_shell).group(1))
        self.assertIn("test-compile", goals)
        words = re.search(r"const CONFIRM_WORDS = new Set\(\[CONFIRM_WORD, (.*?)\]\)", REGISTER).group(1)
        for path in SKILLS:
            _, body = frontmatter(path)
            with self.subTest(skill=path.parent.name):
                listed = re.search(r"Maven-də yalnız (.*?) goal-ları icazəlidir", body)
                self.assertIsNotNone(listed)
                self.assertEqual(re.findall(r"`([a-z:-]+)`", listed.group(1)), goals)
                for word in re.findall(r"'([^']+)'", words):
                    self.assertIn(f"`{word}`", body)
        _, write = frontmatter(PLUGIN_DIR / "skills" / "write" / "SKILL.md")
        self.assertIn("`mvn gauge:execute` təkbaşına kodu compile etmir", write)

    def test_missing_filter_and_notes_are_told_before_running(self):
        # 0.5.20 (e2e 2026-12-23): pom-da sabit specsDir; agent "yalnız bu spec" dedi, 4 spec (7 dəq.) işə düşdü.
        # qa_detect indi belə filtri vermir və səbəbi `notes`-da yazır: agent bunu işə salmadan əvvəl deməlidir
        for name in ("run", "write"):
            with self.subTest(skill=name):
                _, body = frontmatter(PLUGIN_DIR / "skills" / name / "SKILL.md")
                self.assertIn("`notes`", body)
                self.assertIn("`filters`-də yoxdursa", body)
                self.assertIn("əmr uydurma", body)

    def test_no_promises_beyond_this_session(self):
        # 0.5.21 (e2e 2026-12-23): agent "bundan sonra uzun dəstləri paralel işə salacağam" dedi. Sessiyalar
        # arasında yaddaşı yoxdur, Maven yolunda paralel üçün -D parametri icazəli siyahıda yoxdur, skill-də belə qayda yoxdur
        for path in SKILLS:
            with self.subTest(skill=path.parent.name):
                _, body = frontmatter(path)
                safety = body.split("## Təhlükəsizlik və şəffaflıq", 1)[1].split("\n## ", 1)[0]
                self.assertIn("Sessiyalar arasında yaddaşın yoxdur", safety)
                self.assertIn("`CLAUDE.md`", safety)

    def test_git_diff_path_after_double_dash(self):
        # 0.5.16 (eval 2026-12-11): `git diff <yol>` `--`-suz rədd olunur, agent hər dəfə bir addım itirirdi
        for name in ("run", "write"):
            with self.subTest(skill=name):
                _, body = frontmatter(PLUGIN_DIR / "skills" / name / "SKILL.md")
                self.assertIn("`--`-dan sonra", body)
                self.assertIn("git diff -- <", body)

    def test_suggested_commit_has_no_claude_attribution(self):
        # e2e 0.5.7: agent istifadəçiyə təklif etdiyi commit əmrinə "Co-Authored-By: Claude" əlavə etdi
        for path in SKILLS:
            with self.subTest(skill=path.parent.name):
                _, body = frontmatter(path)
                self.assertIn("müəllif sətri əlavə etmə", body)

    def test_description_has_english_keywords(self):
        # review 0.5.8: ingiliscə və ya rusca yazan QA üçün skill avtomatik seçilsin
        keywords = {"run": ("run tests", "failed tests"), "write": ("write test", "fix test")}
        for name, words in keywords.items():
            meta, _ = frontmatter(PLUGIN_DIR / "skills" / name / "SKILL.md")
            for word in words:
                with self.subTest(skill=name, word=word):
                    self.assertIn(word, meta.get("description", "").lower())

    def test_meeting_is_manual_only(self):
        meta, _ = frontmatter(PLUGIN_DIR / "skills" / "meeting" / "SKILL.md")
        self.assertEqual(meta.get("disable-model-invocation"), "true")


class TestAgents(unittest.TestCase):
    def test_executor_has_no_shell(self):
        meta, _ = frontmatter(PLUGIN_DIR / "agents" / "qa-executor.md")
        tools = {t.strip() for t in meta["tools"].split(",")}
        self.assertEqual(tools, {"Read", "Edit", "Write", "Glob", "Grep"})

    def test_hook_knows_executor_name(self):
        meta, _ = frontmatter(PLUGIN_DIR / "agents" / "qa-executor.md")
        self.assertIn(f"const EXECUTOR = '{meta['name']}'", REGISTER)


class TestManifest(unittest.TestCase):
    def test_names_consistent(self):
        market = json.loads((ROOT / ".claude-plugin" / "marketplace.json").read_text(encoding="utf-8"))
        self.assertEqual(PLUGIN["name"], "qa-agent")
        self.assertEqual([p["name"] for p in market["plugins"]], [PLUGIN["name"]])
        state = (PLUGIN_DIR / "types" / "index.d.ts").read_text(encoding="utf-8")
        self.assertIn(f"'{PLUGIN['name']}': {{", state)
        self.assertIn(f"plugin: '{PLUGIN['name']}'", REGISTER)

    def test_marketplace_points_to_plugin_dir(self):
        market = json.loads((ROOT / ".claude-plugin" / "marketplace.json").read_text(encoding="utf-8"))
        sources = [p["source"] for p in market["plugins"]]
        self.assertEqual(sources, ["./plugin"])
        self.assertTrue((ROOT / sources[0] / ".claude-plugin" / "plugin.json").exists())
        self.assertFalse((ROOT / ".claude-plugin" / "plugin.json").exists())  # kök plugin deyil

    def test_plugin_dir_ships_only_plugin_files(self):
        # QA-ya gedən qovluqda Python kodu, eval transkriptləri (adlarla), log və sənəd olmamalıdır
        def is_plugin_file(rel: Path) -> bool:
            top = rel.parts[0]
            if top == ".claude-plugin":
                return rel.as_posix() == ".claude-plugin/plugin.json"
            if top in {"hooks", "types"}:
                return rel.suffix in {".ts", ".json"}
            if top == "skills":
                return rel.name == "SKILL.md" and len(rel.parts) == 3
            if top == "agents":
                return rel.suffix == ".md" and len(rel.parts) == 2
            return False

        engine_generated = PLUGIN_DIR / ".claude-plugin" / "types"  # Claude Code yaradır, gitignore-dadır
        files = [p.relative_to(PLUGIN_DIR) for p in PLUGIN_DIR.rglob("*")
                 if p.is_file() and engine_generated not in p.parents]
        self.assertGreater(len(files), 10)
        self.assertEqual([f.as_posix() for f in files if not is_plugin_file(f)], [])

    def test_version_in_changelog(self):
        changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
        self.assertIn(f"## {PLUGIN['version']} ", changelog)

    def test_readme_install_line(self):
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertIn(f"/plugin install {PLUGIN['name']} --marketplace ", readme)


class TestDocs(unittest.TestCase):
    def test_relative_links_exist(self):
        # sənəd köçürüləndə link qırılmasın (şəffaflıq: oxucu düzgün sənədə çatmalıdır)
        docs = [p for p in ROOT.rglob("*.md") if not {"logs", ".git", "node_modules"} & set(p.parts)]
        checked = 0
        for doc in docs:
            for target in re.findall(r"\]\(([^)#\s]+)(?:#[^)]*)?\)", doc.read_text(encoding="utf-8")):
                if re.match(r"^[a-z]+:", target):  # http:, https:, mailto:
                    continue
                checked += 1
                with self.subTest(doc=doc.relative_to(ROOT).as_posix(), target=target):
                    self.assertTrue((doc.parent / target).exists())
        self.assertGreater(checked, 10)  # yoxlama həqiqətən linkləri tapır


if __name__ == "__main__":
    unittest.main()

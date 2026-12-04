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
SKILLS = sorted((ROOT / "skills").glob("*/SKILL.md"))
AGENTS = sorted((ROOT / "agents").glob("*.md"))
PLUGIN = json.loads((ROOT / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))
REGISTER = (ROOT / "hooks" / "register.ts").read_text(encoding="utf-8")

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

    def test_meeting_is_manual_only(self):
        meta, _ = frontmatter(ROOT / "skills" / "meeting" / "SKILL.md")
        self.assertEqual(meta.get("disable-model-invocation"), "true")


class TestAgents(unittest.TestCase):
    def test_executor_has_no_shell(self):
        meta, _ = frontmatter(ROOT / "agents" / "qa-executor.md")
        tools = {t.strip() for t in meta["tools"].split(",")}
        self.assertEqual(tools, {"Read", "Edit", "Write", "Glob", "Grep"})

    def test_hook_knows_executor_name(self):
        meta, _ = frontmatter(ROOT / "agents" / "qa-executor.md")
        self.assertIn(f"const EXECUTOR = '{meta['name']}'", REGISTER)


class TestManifest(unittest.TestCase):
    def test_names_consistent(self):
        market = json.loads((ROOT / ".claude-plugin" / "marketplace.json").read_text(encoding="utf-8"))
        self.assertEqual(PLUGIN["name"], "qa-agent")
        self.assertEqual([p["name"] for p in market["plugins"]], [PLUGIN["name"]])
        state = (ROOT / "types" / "index.d.ts").read_text(encoding="utf-8")
        self.assertIn(f"'{PLUGIN['name']}': {{", state)
        self.assertIn(f"plugin: '{PLUGIN['name']}'", REGISTER)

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

# Dəyişikliklər

Format: hər buraxılış üçün nə dəyişdi, xüsusilə **davranış dəyişiklikləri** (bir şey əvvəl işləyirdisə, indi bloklanırsa).

Ətraflı iş hesabatları (niyə, necə yoxlanıldı, açıq qalanlar): [docs/changes/](docs/changes/). 0.2.0 və 0.3.0 üçün: [2026-12-04-qa-agent-0.2-0.3.md](docs/changes/2026-12-04-qa-agent-0.2-0.3.md).

## 0.3.0 (2026-12-04)

QA-nın gündəlik işi üçün skill-lər. Real layihədə e2e yoxlama hələ edilməyib.

**Yeni**
- `/qa-agent:run`:
  - testləri tanıyır və işə salır: Gauge (`mvn gauge:execute`, `gauge run`), Maven (JUnit/TestNG), Gradle, npm, pytest;
  - uğursuz testləri qruplaşdırır: assertion, lokator, gözləmə/flaky, mühit, kompilyasiya;
  - Selenium UI testlərini nəzərə alır.
- `/qa-agent:write`: plan, təsdiq, `qa-executor` ilə yazmaq, diff, təsdiq, yalnız yeni testləri işə salmaq. Gauge spec, Java step-lər və Page Object üslubunda yazır. Commit etmir.
- `qa_detect` aləti: framework-ləri kodla tanıyır.
  - Yalnız sabit fayl adlarını oxuyur (512 KB-a qədər), layihədən kənara aparan symlink-i oxumur.
  - Əmrlər faylın məzmunundan yox, koddakı şablonlardan gəlir, faylın məzmunu modelə qaytarılmır.

**Davranış dəyişiklikləri**
- **QA rejimində Bash/PowerShell icazəli siyahı ilə məhdudlaşdırılır.** İcazəlidir: test runner-ləri, yalnız-oxuyan git, versiya yoxlaması, `cd`. Yönləndirmə, pipe, `$(...)`, `deploy`/`release`/`install` rədd edilir.
  - Səbəb: əvvəl `echo > pom.xml` və `cat .env` fayl və sirr guard-larını keçə bilirdi.
- `meeting` skill-i yenidən yazıldı:
  - tapşırıqlar transkriptdən hərfi sitatla verilir, sitat yoxlanılır;
  - icra `write` addımları ilə gedir;
  - branch açmır, commit etmir.

**Regression**
- `scripts/check.py` plugin kodunun çağırdığı `$` metodlarını icazəli siyahı ilə yoxlayır. `$.tool.call`, `$.process`, `$.fs.write` qadağandır, çünki birincisi alətləri icazə sualı olmadan işə salardı.
- `tests/test_plugin_files.py`:
  - skill-lərdə Bash əvvəlcədən təsdiqlənmir;
  - `git add -A`, `--no-verify`, push kimi təlimatlar yoxdur;
  - hər skill-də təhlükəsizlik bölməsi var;
  - alət, agent və plugin adları uyğundur;
  - sənədlərdəki nisbi linklər qırılmayıb.
- `tests/test_check_script.py`: regression qapısının özü test olunur.
- Yeni guard-lar mutasiya ilə yoxlanılıb.

**Sənədlər**
- README QA üçün qısa bələdçiyə çevrildi. Python skripti `docs/PYTHON_SCRIPT.md`-yə, inkişaf qaydaları `docs/DEVELOPMENT.md`-yə köçdü.

## 0.2.0 (2026-12-04)

Plugin `meeting-agent`-dən `qa-agent`-ə çevrildi: istənilən QA-nın lokal Claude Code-una qoşulan ümumi agent. Bu buraxılış onun infrastrukturudur.

**Davranış dəyişiklikləri**
- Plugin-in adı `qa-agent` oldu. Skill: `/qa-agent:meeting` (əvvəl `/meeting-agent:qa-meeting`).
- **QA rejimi:** plugin-in skill-i işə salınan sessiyada `Write`/`Edit`/`NotebookEdit` yalnız test yollarına yazır, sirr faylları `Read` ilə oxunmur. `qa-executor` subagent-i həmişə bu qaydalara tabedir, layihədən kənarı da oxumur.
- Fayl yoxlaması real yola görə aparılır: symlink, `..` və layihədən kənar yollar rədd edilir.

**Infrastruktur**
- Fayl yolu siyasətinin tək mənbəyi: `policy/policy.json`. Python onu oxuyur, hook-lar üçün `scripts/gen_policy.py` TS faylı yaradır. Ortaq nümunələr (`policy/cases.json`) hər iki tətbiqin eyni nəticə verdiyini yoxlayır.
- Hook kodu modullara bölündü: `hooks/policy/commands.ts`, `hooks/policy/paths.ts`, `hooks/register.ts`.
- `python scripts/check.py`: bütün regression yoxlamaları bir əmrlə (siyasət faylları, Python testləri, `claude plugin validate` + TypeScript, hook testləri).
- CI eyni skripti Windows və Linux-da, sabit Claude Code versiyası ilə işlədir.
- `SECURITY.md`: hər qorumanın harada və hansı güclə tətbiq olunduğu.

**Düzəlişlər**
- README-dəki quraşdırma əmri bu Claude Code versiyasının formasına qaytarıldı: `/plugin install qa-agent --marketplace <owner>/<repo>`.
- `meeting` skill-i artıq `git add -A` etmir, faylları adları ilə əlavə edir; testlərdən əvvəl diff təsdiqi istəyir.

## 0.1.1

- Executor izolyasiyası (`--restricted`, worktree, git hook-larının söndürülməsi), şəffaflıq log-u, hook gücləndirilməsi və CI.

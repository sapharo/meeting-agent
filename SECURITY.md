# Təhlükəsizlik modeli

qa-agent QA mühəndisinin **öz kompüterində, öz Claude Code-u ilə** işləyir və onun repo-larına yazır. Ona görə əsas risklər bunlardır:
- model səhv edir;
- transkriptdə, ticket-də və ya repo faylında gizli göstəriş olur (prompt injection);
- agentin yazdığı kod icra olunur.

Bu sənəd hər qorumanın **harada** və **hansı güclə** tətbiq olunduğunu göstərir.

- **Məcburi:** kod tətbiq edir, model onu keçə bilməz.
- **Yumşaq:** yalnız prompt təlimatıdır, model səhv edə bilər.

## Qorumalar

| Qoruma | Harada | Güc |
|---|---|---|
| Təhlükəli əmrlər bloklanır: rekursiv silmə, force push, `reset --hard`, `DROP TABLE`, prod... | hook, **bütün** sessiyalarda | məcburi, amma əlavə qatdır (aşağıya bax) |
| QA rejimində `Write`/`Edit`/`NotebookEdit` yalnız test yollarına yazır | hook | məcburi |
| QA rejimində Bash/PowerShell yalnız icazəli siyahıdır: test runner-ləri (`mvn`, `gauge`, `gradle`, `pytest`, `npm test`), yalnız-oxuyan git, versiya yoxlaması, `cd`. Yönləndirmə, pipe, `$(...)`, `deploy`/`release`/`install` qadağandır | hook | məcburi |
| Plugin kodu `$` üzərində yalnız icazəli metodları çağırır (məs. `$.tool.call` alətləri icazə sualı olmadan işə salardı, ona görə qadağandır) | `scripts/check.py` (`ALLOWED_CALLS`) + CI | məcburi (regression qapısı) |
| `qa_detect` aləti yalnız oxuyur: sabit fayl adları, 512 KB limiti, layihədən kənara aparan symlink oxunmur; əmrlər faylın məzmunundan yox, koddakı şablonlardan gəlir, faylın məzmunu modelə qaytarılmır | hook (`hooks/detect.ts`) | məcburi |
| Skill-lər Bash-i əvvəlcədən təsdiqləmir; `git add -A`, `--no-verify`, push kimi təlimat yoxdur | `tests/test_plugin_files.py` | məcburi (regression qapısı) |
| Qadağan fayllar: git/CI, `.claude/`, `CLAUDE.md`, `.env*`, manifest və runner konfiqurasiyaları | hook + `meeting_agent.py` | məcburi |
| Layihədən kənara yazmaq olmaz; symlink və `..` real yola görə yoxlanılır | hook (`realPath`) + `meeting_agent.py` (worktree, `core.symlinks=false`) | məcburi |
| QA rejimində sirr faylları (`.env*`, `*.pem`, `id_rsa`...) `Read` ilə oxunmur | hook | məcburi (yalnız `Read` aləti) |
| `qa-executor` layihədən kənarı oxumur, ona yazmır | hook | məcburi |
| `qa-executor`-da Bash yoxdur | agent faylı (`tools:`) + `meeting_agent.py` (`--tools`) | məcburi |
| Yoxlama xəta verərsə, əməliyyat rədd edilir (fail-closed) | hook (`.catch`) | məcburi |
| Push, merge, deploy etmir | hook (subagent-də) + təlimat | qismən məcburi |
| Agentin yazdığı testlər yalnız diff göstərilib təsdiq alındıqdan sonra işə düşür | `meeting_agent.py` | məcburi |
| Eyni qayda skill-lərdə | skill təlimatı | **yumşaq** |
| İnsan təsdiqi olmadan tapşırıq icra olunmur | `meeting_agent.py` (məcburi), skill-lər (yumşaq) | qarışıq |

**QA rejimi:** sessiyada `qa-agent` skill-i işə salınanda açılır və sessiya bitənə qədər qalır. `qa-executor` subagent-i isə həmişə məhdudlaşdırılır. Plugin qlobal olduğu üçün fayl qaydaları yalnız bu iki halda tətbiq olunur: başqa layihələrdə Claude Code-un adi işinə mane olmamaq üçün.

**Siyasətin tək mənbəyi:** `policy/policy.json`. Python onu birbaşa oxuyur, hook-lar onun yaradılan surətini (`hooks/policy/generated.ts`) işlədir. `policy/cases.json`-dakı ortaq nümunələri hər iki test dəsti yoxlayır, ona görə iki tətbiq bir-birindən ayrıla bilməz.

## Bilinən məhdudiyyətlər

1. **Əmr hook-u təhlükəsizlik sərhədi deyil.** O, regex və sözlərə bölmə ilə işləyir; alias, dəyişən, kodlaşdırılmış əmr kimi yazılışları tuta bilməz. Əsas qoruma Bash-in agentə verilməməsi və Claude Code-un icazə sualıdır.
2. **Test runner-i kod icra edir.** QA rejimində Bash icazəli siyahı ilə məhdudlaşıb, amma `mvn test` və ya `gauge run` repo-dakı kodu, Maven plugin-lərini və testləri işə salır. Bu, agentin əsas işidir və qoruması Claude Code-un hər əmr üçün verdiyi icazə sualıdır. Test əmrlərini avtomatik təsdiqə əlavə edərkən bunu nəzərə alın. QA rejimində icazəli siyahıdan kənar əmr lazımdırsa, onu öz terminalınızda işlədin və ya yeni sessiya açın.
3. **Sirr qoruması yalnız `Read` alətinə aiddir.** `Grep` qovluq üzrə axtarışda `.gitignore`-a düşməyən sirr faylının məzmununu göstərə bilər. Əsas qoruma: sirrləri repo-da saxlamamaq.
4. **QA rejimi sessiya ilə bağlıdır.** Söhbət `--resume` ilə yenidən açılanda rejim sıfırlanır və skill yenidən çağırılana qədər fayl qaydaları əsas sessiyada tətbiq olunmur (`qa-executor` üçün həmişə tətbiq olunur).
5. **`meeting_agent.py`-nin executor-u (`claude -p --restricted`) plugin hook-larına arxalanmır.** Öz qorumaları var: alət siyahısı, worktree, fayl yolu yoxlaması, git hook-larının söndürülməsi.
6. **İcazəli test faylının məzmunu yoxlanılmır.** Test faylı da koddur: işə salmazdan əvvəl diff-ə baxın.

## Dəyişiklik qaydaları

- Hər dəyişiklikdən sonra: `python scripts/check.py`. Bütün yoxlamalar keçməlidir, CI da eyni skripti işlədir.
- Hər təhlükəsizlik düzəlişi **əvvəlcə uğursuz olan** regression testi ilə gəlir.
- Siyasət yalnız `policy/policy.json`-da dəyişdirilir, sonra `python scripts/gen_policy.py` işlədilir.
- Yeni qoruma bu cədvələ yazılır, gücü dürüst göstərilir.

## Problem bildirmək

Təhlükəsizlik problemini public issue kimi açmayın, repo sahibinə şəxsi yazın.

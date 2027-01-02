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
| QA rejimində Bash/PowerShell yalnız icazəli siyahıdır, **həm əmr adı, həm hər arqument**:<br>• Maven: yalnız `test`/`test-compile`/`verify`/`clean`/`gauge:execute` fazaları; `-D` açarları siyahı ilə; `-f`, `-s`, `-l`, `-P`, `exec:`, `antrun:` qadağandır<br>• pytest: `--junitxml`, `--basetemp`, `-p`, `-c`, `-o`, `--rootdir` qadağandır<br>• gradle: yalnız `test`/`check`; `-I`, `-p` qadağandır<br>• gauge: yalnız `run`<br>• npm: yalnız `npm test`, arqumentsiz<br>• git: yalnız oxumaq; `--output`, `--no-index` və sirr yolları (`HEAD:.env`, `-- .env`) qadağandır. Tarixçənin məzmunu göstərilmir: `log` yalnız siyahı/xülasə (`-p`, `-u`, `-L`, `-G`, `--word-diff` yoxdur), `git show` icazəli deyil (`git show <blob-sha>` faylı çap edir, `--stat`/`-s` bunu dəyişmir; commit xülasəsi üçün `git log --stat -1 <rev>`), `ls-files` yalnız fayl adları (`-s`/`--stage`/`--format` blob SHA-sını verir), `rev-parse` `rev:yol`-suz, `diff` yalnız işçi qovluq/`--cached`/`HEAD` ilə, `blame` revizyasız. Səbəb: köhnə commit-də sonradan silinmiş parol qala bilər<br>Proqram yalnız çılpaq adla (`mvn`, `gauge`...) və ya kökdəki `./mvnw`, `./gradlew` ilə işə salınır: `tests/mvn.cmd`, `../x/mvn` rədd edilir. Yollar layihənin içində qalmalıdır. Shell dırnaqlar nəzərə alınaraq təhlil olunur: yönləndirmə, pipe, `$`, backtick, `\` və dırnaqsız glob rədd edilir | hook (`plugin/hooks/policy/qa-shell.ts`) | məcburi |
| **Diff təsdiqi qapısı:** QA rejimi sessiyada açılanda və agent hər dəfə fayl yazandan sonra test runner-ləri bloklanır. Başlanğıcdakı qapı əvvəlki sessiyadan qalmış, təsdiqlənməmiş test kodunu tutur. Təsdiq repo-nun o anki vəziyyətinə bağlıdır (HEAD və commit olunmamış faylların yolu, ölçüsü, dəyişmə vaxtı; `pull`, `switch` və commit də dəyişiklikdir): təsdiqdən sonra kim nəyi dəyişibsə, yeni təsdiq lazımdır. Vəziyyət bilinmirsə, təsdiq bir işə salma üçündür. Qapını yalnız **insanın özünün** ayrıca mesajda yazdığı `təsdiq` (və ya ASCII `tesdiq`) açır. Hərf ölçüsü fərq etmir, `TƏSDİQ` də keçir; başqa söz və ya əlavə mətn keçmir: terminal, Remote Control və ya VS Code/SDK. Başqa sessiyanın model mesajı, kanal relay-i, planlaşdırılmış tapşırıq, bildiriş və `isMeta` prompt sayılmır | hook (`prompt.submit`, mühərrikin qoyduğu `origin`) | məcburi |
| QA rejimində `Read`/`Grep`/`Glob` yalnız layihənin içindədir (yol, symlink, `..`, mütləq və brace pattern-ləri, məs. `{..,x}`). Əsas sessiya üçün istisna: Claude Code-un **yalnız bu sessiya** üçün yazdığı çıxış qovluqları (`<id>/tool-results`, `<id>/tasks`), çünki uzun test çıxışı orada saxlanılır. Yollar pattern-dən yox, `$.session.info()`-nun verdiyi dəqiq transkript və scratchpad yolundan hesablanır. `tasks` yalnız `<temp>/claude/<qovluq>/<sessiyanın id-si>/tasks` formasındadır. `<temp>/claude` scratchpad-dan 3 səviyyə yuxarıdır. Bu quruluş interaktiv rejimdə və `claude -p`-də eynidir: `-p`-də scratchpad `claude/s/<n>`-dədir, 2.1.358-də yoxlanılıb. Quruluş uyğun gəlməsə, oxumaq rədd olunur. Sessiya və ya çıxış qovluğu symlink-dirsə, istisna verilmir. Oxunan faylın real yolu qovluğun içində olmalıdır: içəridəki symlink və `..` kənara çıxarmır. Transkript, başqa sessiyalar və başqa layihələr daxil deyil. Sirr faylında axtarmaq və `glob` ilə sirr seçmək olmaz. Qovluq üzrə Grep-in `content`/`count` rejimi yalnız kod/test tiplərinə məhdudlaşdırılanda icazəlidir (`type`: java, py, js, ts, csharp, go; `glob`: hər hissəsi `*.java`, `*.spec`... kimi uzantı ilə). `files_with_matches` yalnız fayl adlarını qaytarır | hook (`plugin/hooks/policy/search.ts`) | məcburi |
| QA rejimində yalnız icazəli alətlər işləyir: `Read`, `Glob`, `Grep`, `Write`, `Edit`, `NotebookEdit`, `Bash`, `PowerShell` (öz yoxlamaları ilə), `qa_detect`, `Task`/`Agent`, `Skill`, `ToolSearch`, `AskUserQuestion`, `TaskStop`, `EnterPlanMode`, `ExitPlanMode`. Qalan hər şey rədd olunur: `WebFetch`, `WebSearch`, `Monitor` (shell əmri işlədir), `CronCreate`, `RemoteTrigger`, `SendMessage`, `PushNotification` və sonradan əlavə olunacaq naməlum alətlər. Subagent-in çağırışları da daxildir (məs. `web-fetch` agentinin `WebFetch`-i). MCP alətləri yalnız server onu oxuma aləti kimi işarələyibsə (`readOnlyHint`) işləyir: Jira-dan test case oxumaq olar, ticket yaratmaq, dəyişmək, məktub göndərmək olmaz | hook (`tool.call` matcher-siz, MCP üçün `tool.check`-in `isReadOnly` sahəsi; CLI 2.1.341-də bypass rejimində yoxlanılıb) | məcburi (MCP üçün bax: məhdudiyyət 9) |
| Plugin kodu `$` üzərində yalnız icazəli metodları çağırır (məs. `$.tool.call` alətləri icazə sualı olmadan işə salardı, ona görə qadağandır) | `scripts/check.py` (`ALLOWED_CALLS`) + CI | məcburi (regression qapısı) |
| `qa_detect` aləti yalnız oxuyur: sabit fayl adları, 512 KB limiti, layihədən kənara aparan symlink oxunmur. Əmrlər koddakı şablonlardan gəlir. Nəticədə repo fayllarından sərbəst mətn yoxdur (məs. Gauge dili yalnız məlum siyahıdandır, əks halda `naməlum`) | hook (`plugin/hooks/detect.ts`) | məcburi |
| Skill-lər Bash-i əvvəlcədən təsdiqləmir; `git add -A`, `--no-verify`, push kimi təlimat yoxdur | `tests/test_plugin_files.py` | məcburi (regression qapısı) |
| Qadağan fayllar: git/CI, `.claude/`, `CLAUDE.md`, `.env*`, manifest və runner konfiqurasiyaları; test yollarında da skriptlər (`*.cmd`, `*.bat`, `*.ps1`, `*.sh`, `*.exe`), runner adlı fayllar (`mvn`, `gauge`, `pytest`...) və sirr siyahısındakı bütün fayllar (məs. `tests/env/qa/user.properties`) | hook + `meeting_agent.py` | məcburi |
| Layihədən kənara yazmaq olmaz; symlink və `..` real yola görə yoxlanılır | hook (`realPath`) + `meeting_agent.py` (worktree, `core.symlinks=false`) | məcburi |
| QA rejimində sirr faylları `Read` ilə oxunmur: `.env*`, `*.pem`, `id_rsa`, `~/.m2/settings.xml`, `settings-security.xml`, `~/.gradle/gradle.properties`, `.pgpass`, `.kube/`, `.docker/config.json`, Gauge-un `env/**/*.properties` faylları... | hook | məcburi |
| `qa-executor` layihədən kənarı oxumur, axtarmır, ona yazmır (sessiyanın çıxış qovluqları istisnası ona aid deyil). Layihə kökü git köküdür, Claude alt qovluqda açılsa da eyni işləyir | hook | məcburi |
| `qa-executor`-da Bash yoxdur | agent faylı (`tools:`) + `meeting_agent.py` (`--tools`) | məcburi |
| Yoxlama xəta verərsə, əməliyyat rədd edilir (fail-closed) | hook (`.catch`) | məcburi |
| Push, merge, deploy etmir | hook (subagent-də) + təlimat | qismən məcburi |
| Agentin yazdığı testlər yalnız diff göstərilib təsdiq alındıqdan sonra işə düşür | `meeting_agent.py` + plugin (diff təsdiqi qapısı) | məcburi |
| Diff-in **göstərilməsi** (testdən əvvəl) | `meeting_agent.py` (məcburi), skill-lər (təlimat) | qarışıq: plugin-də qapı məcburidir, diff-i göstərmək isə modelin işidir |
| Plan təsdiqi (fayl yazmazdan əvvəl) | skill təlimatı | **yumşaq** |
| İnsan təsdiqi olmadan tapşırıq icra olunmur | `meeting_agent.py` (məcburi), skill-lər (yumşaq) | qarışıq |
| QA-ya yalnız `plugin/` qovluğu gedir: Python kodu, testlər, eval transkriptləri paylanmır | `marketplace.json` (`"source": "./plugin"`) + `tests/test_plugin_files.py` | məcburi (regression qapısı) |

**QA rejimi:** sessiyada `qa-agent` skill-i işə salınanda açılır və sessiya bitənə qədər qalır. `qa-executor` subagent-i isə həmişə məhdudlaşdırılır. Plugin qlobal olduğu üçün fayl qaydaları yalnız bu iki halda tətbiq olunur: başqa layihələrdə Claude Code-un adi işinə mane olmamaq üçün.

**Siyasətin tək mənbəyi:** `policy/policy.json`. Python onu birbaşa oxuyur, hook-lar onun yaradılan surətini (`plugin/hooks/policy/generated.ts`) işlədir. `policy/cases.json`-dakı ortaq nümunələri hər iki test dəsti yoxlayır, ona görə iki tətbiq bir-birindən ayrıla bilməz.

## Bilinən məhdudiyyətlər

1. **Əmr hook-u təhlükəsizlik sərhədi deyil.** O, regex və sözlərə bölmə ilə işləyir; alias, dəyişən, kodlaşdırılmış əmr kimi yazılışları tuta bilməz. Əsas qoruma Bash-in agentə verilməməsi və Claude Code-un icazə sualıdır. Auto mode-da icazə sualı yoxdur (bax: 8).
2. **Test runner-i kod icra edir.** QA rejimində runner-lərin arqumentləri icazəli siyahı ilə yoxlanılır. Agentin yazdığı kod isə yalnız insanın `təsdiq`-indən sonra işə düşür. Amma `mvn test` repo-dakı kodu, `pom.xml`-də olan Maven plugin-lərini və testləri işə salır. `mvn test-compile` testləri işə salmır, amma compile fazasına bağlı plugin-lər onda da işləyir, ona görə o da qapının arxasındadır. Bu, agentin əsas işidir. `pom.xml` agent tərəfindən dəyişdirilə bilməz, onun məzmunu isə layihəyə etibar məsələsidir. QA rejimində icazəli siyahıdan kənar əmr lazımdırsa, onu öz terminalınızda işlədin və ya yeni sessiya açın.
3. **Sirr kod faylında və ya cari dəyişiklikdə ola bilər.** Qovluq üzrə Grep sətirləri yalnız kod/test fayllarında göstərir, amma parol `LoginTest.java`-ya yazılıbsa, görünəcək. `git diff` cari, commit olunmamış dəyişiklikləri göstərir; istifadəçi özü sirr faylını dəyişib commit etməyibsə, o da görünür. `files_with_matches` rejimində qəsdən qurulmuş regex ilə təxmin edilən dəyərin faylda olub-olmadığını yoxlamaq olar (məzmun yox, yalnız "var/yox"). Bu, adi iş axını deyil, qəsdli hücumdur. Onu bağlamaq adi axtarışı xeyli çətinləşdirərdi. Əsas qoruma: sirləri repo-da və kodda saxlamamaq. Login hər testdə açıq parolla yazılıbsa (Gauge-da düz login step-ləri), `write` skill-i yeni testdə həmin sətirləri eyni fayldakı mövcud testdən köçürür (0.5.14): sirr yeni yerə yayılmır, eyni faylda təkrarlanır. Parolun dəyərini çatda göstərməmək skill qaydasıdır, hook bunu tətbiq etmir: agent faylı oxuyur. Çatda verilən yeni parol yazılmır, bu da skill qaydasıdır.
4. **QA rejimi sessiya ilə bağlıdır.** Söhbət `--resume` ilə yenidən açılanda rejim sıfırlanır və skill yenidən çağırılana qədər fayl qaydaları əsas sessiyada tətbiq olunmur (`qa-executor` üçün həmişə tətbiq olunur). Skill yenidən çağırılanda diff qapısı bağlı başlayır, ona görə əvvəlki sessiyada təsdiqlənməmiş kod təsdiqsiz işə düşmür. Skill çağırılmayan sessiyada isə (adi `claude`, öz əlinizlə `mvn test`) plugin testlərə qarışmır.
5. **`meeting_agent.py`-nin executor-u (`claude -p --restricted`) plugin hook-larına arxalanmır.** Öz qorumaları var: alət siyahısı, worktree, fayl yolu yoxlaması, git hook-larının söndürülməsi.
6. **İcazəli test faylının məzmunu yoxlanılmır.** Test faylı da koddur. Diff təsdiqi qapısı məcburidir, amma qapı diff-i göstərmir: `təsdiq` yazmazdan əvvəl diff-ə özünüz baxın. Qapı dəyişikliyi faylın ölçüsü və dəyişmə vaxtı ilə tanıyır, məzmunla yox: faylı eyni ölçüdə yazıb dəyişmə vaxtını geri qaytaran proses qapını keçə bilər. `.gitignore`-dakı fayllar (məs. `target/`) izlənmir.
7. **Shell icazəli siyahısı dar və konservativdir.** Layihənin xüsusi `-D` açarı, Maven profili (`-P`) və ya `npm test -- ...` arqumentləri rədd edilir. Belə hallarda əmri öz terminalınızda işlədin. Siyahını genişləndirmək bilərəkdən edilən dəyişiklikdir: əvvəlcə test yazılır (`plugin/hooks/guards.test.ts`).
8. **Auto mode-da Claude Code icazə soruşmur, qoruma yalnız hook-lara əsaslanır.** Adi rejimdə hər Bash əmri icra olunmazdan əvvəl sizə göstərilir və təsdiqinizi gözləyir. Auto mode-da isə əmr soruşulmadan icra olunur: onu Claude Code özü qiymətləndirir, siz görmürsünüz. Bypass rejimində (`--dangerously-skip-permissions`) heç bir yoxlama olmur. Plugin Claude Code-un bu qərarına arxalanmır. Hər iki rejimdə qalan qorumalar:
   - plugin hook-ları (bu sənəddəki "məcburi" sətirlər). Onlar icazə rejimindən asılı olmayaraq hər alət çağırışından əvvəl işləyir;
   - `təsdiq` qapısı: onu yalnız sizin özünüzün yazdığınız mesaj açır, ona görə testlərdən əvvəl insan yoxlaması auto mode-da da qalır.
   
   İtən şey hook-ların tutmadığı hər şeydir. Əmr hook-unun boşluqları (məhdudiyyət 1) artıq heç bir insan baxışı ilə tutulmur. QA rejimindən kənarda isə yalnız qlobal təhlükəli əmrlər bloklanır. Tövsiyə: QA sessiyalarını adi (default) rejimdə işlədin.
9. **MCP alətinin "oxuma aləti" olması serverin öz sözüdür.** Plugin MCP alətini `readOnlyHint` annotasiyasına görə buraxır. Annotasiyanı server özü qoyur, plugin alətin həqiqətən heç nə dəyişmədiyini yoxlaya bilmir: səhv işarələnmiş və ya zərərli server yazan aləti "oxuma" kimi göstərə bilər. Əsas qoruma: yalnız etibar etdiyiniz MCP serverlərini qoşmaq. Alət qadağası bütün sessiyaya aiddir: skill çağırılandan sonra həmin sessiyada `WebSearch`, Gmail və s. işləmir. Onlar üçün ayrı sessiya açın.

## Dəyişiklik qaydaları

- Hər dəyişiklikdən sonra: `python scripts/check.py`. Bütün yoxlamalar keçməlidir, CI da eyni skripti işlədir.
- Hər təhlükəsizlik düzəlişi **əvvəlcə uğursuz olan** regression testi ilə gəlir.
- Siyasət yalnız `policy/policy.json`-da dəyişdirilir, sonra `python scripts/gen_policy.py` işlədilir.
- Yeni qoruma bu cədvələ yazılır, gücü dürüst göstərilir.

## Problem bildirmək

Təhlükəsizlik problemini public issue kimi açmayın, repo sahibinə şəxsi yazın.

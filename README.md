# qa-agent

Lokal Claude Code üçün QA köməkçisi. Testlərinizi tapır, işə salır, nəticəni izah edir və yeni testlər yazır.
- Əsas stack: **Gauge, Maven, Selenium**.
- Bunlar da tanınır: JUnit/TestNG, Gradle, pytest, npm.

> **Status:** plugin-in qorumaları avtomatik testlərlə yoxlanılıb. `run` və `write` real Maven + TestNG + Selenium layihəsində başdan sona (e2e) yoxlanılıb (0.5.3–0.5.9). Gauge layihəsində e2e və `meeting` hələ yoxlanmayıb. Problem görsəniz, bildirin.

## Nə lazımdır

- **Claude Code**, terminalda işləyən versiya.
- **Test layihənizin öz alətləri:**
  - Java və Maven (`mvn`);
  - Gauge layihəsidirsə, Gauge CLI (`gauge`);
  - Selenium UI testləri üçün brauzer (Chrome, Firefox...). Driver-i Selenium 4.6+ özü yükləyir.
- Repo private-dırsa, GitHub-da bu repo-ya çıxış və kompüterdə github.com üçün git girişi.

## Quraşdırma

Claude Code terminalında:

```
/plugin install qa-agent --marketplace sapharo/meeting-agent
```

Sonra marketplace-i əlavə etmək üçün `y` yazın və scope seçin. `user` tövsiyə olunur: plugin bütün layihələrinizdə əlçatan olur.

## İstifadə

Test repo-nuzun qovluğunda `claude` işə salın və yazın:

| Nə etmək istəyirsiniz | Yazın |
|---|---|
| Bütün testləri işə salmaq | `/qa-agent:run` |
| Tag, spec və ya test sinfi | `/qa-agent:run login`, `/qa-agent:run specs/login.spec`, `/qa-agent:run LoginTest` |
| Yalnız uğursuzları təkrar işə salmaq | `/qa-agent:run failed` |
| Yeni test yazmaq və ya testi düzəltmək | `/qa-agent:write <ssenari>` |
| Görüş transkriptindən tapşırıqlar | `/qa-agent:meeting <transkript-faylı>` (experimental; fayl layihə qovluğunda olmalıdır) |

Adi dillə də yaza bilərsiniz, məsələn: "login testlərini işə sal və uğursuzların səbəbini de".

**Nümunə:**

```
/qa-agent:write yanlış şifrə ilə 3 cəhddən sonra hesab bloklanır
```

Agent bu ardıcıllıqla işləyir:
1. Mövcud spec-ləri, step-ləri və Page Object-ləri öyrənir.
2. Hansı faylları yaradacağını və dəyişəcəyini plan kimi göstərir, təsdiqinizi gözləyir.
3. Testi yazır.
4. Diff-i göstərir və testi işə salmaq üçün yenidən icazə istəyir.
5. Nəticəni izah edir. Commit-i siz edirsiniz.

## Agent nə edir və nə etmir

| Edir | Etmir |
|---|---|
| Test framework-ünü tanıyır və işə salmazdan əvvəl dəqiq əmri göstərir | Commit, push, deploy |
| Uğursuz testləri qruplaşdırır: assertion, lokator, gözləmə/flaky, mühit | Məhsul kodunu dəyişmək |
| Test yazır: Gauge spec, Java step-lər, Page Object | `pom.xml`, `package.json`, `.env` və digər konfiqurasiyaya toxunmaq |
| Bug report qaralaması yazır (söhbətdə) | Prod mühitinə toxunmaq, sirri əmrə və ya testə yazmaq (layihədə artıq açıq yazılmış login yeni testə yalnız köçürülür, dəyəri çatda göstərilmir) |
| Qoşulu MCP-dən yalnız oxuyur (məs. Jira-dan test case) | Ticket yaratmaq, məktub göndərmək, veb səhifə və veb axtarış (QA rejimində bu alətlər bloklanır) |

Adi rejimdə Claude Code hər əmr üçün sizdən icazə soruşur. Test yazmazdan əvvəl plan, testləri işə salmazdan əvvəl isə diff göstərilir.

> **Auto mode-da icazə sualı olmur.** Əmrlər sizə göstərilmədən icra olunur və qoruma yalnız plugin-in hook-larına əsaslanır (QA rejiminin qaydaları və `təsdiq` qapısı). Hook-ların tutmadığı hər şey heç bir insan baxışı olmadan keçir. QA sessiyalarını adi rejimdə işlədin. Ətraflı: [SECURITY.md](SECURITY.md), məhdudiyyət 8.

## QA rejimi

`qa-agent` skill-ini işə saldığınız sessiyada plugin bu qaydaları **kodla** tətbiq edir. Bunlar prompt təlimatı deyil, model onları keçə bilməz:
- fayl yazmaq yalnız test yollarında mümkündür: `tests/`, `test/` (məs. `src/test/java`), `specs/`, `*.spec`, `*_test.*`...;
- `pom.xml`, `manifest.json`, `.env`, `.github/` və bənzər fayllar, eləcə də layihədən kənar yollar bloklanır;
- sirr faylları (`.env*`, `*.pem`, `id_rsa`, `~/.m2/settings.xml`, Gauge-un `env/**/*.properties`...) oxunmur, axtarılmır və yazılmır. Qovluq üzrə axtarış sətirləri yalnız kod və test fayllarında göstərir (`*.java`, `*.spec`...): "password" axtarışı konfiqurasiyadakı parolu göstərməsin;
- git tarixçəsinin məzmunu (`git log -p`, `git show`, köhnə commit ilə `git diff`) göstərilmir, yalnız cari dəyişikliklər və xülasə (`git log --stat`, `--oneline`);
- layihədən kənar fayllar oxunmur və axtarılmır (Claude Code-un uzun test çıxışını yazdığı sessiya faylları istisnadır);
- Bash yalnız test runner-ləri (`mvn`, `gauge`, `gradle`, `pytest`, `npm test`) və yalnız-oxuyan git əmrləri üçündür. Runner adı ilə (`mvn`) və ya kökdəki `./mvnw` ilə işə salınır, arqumentləri də yoxlanılır: məsələn `tests/mvn.cmd`, `mvn exec:exec` və ya `-f başqa/pom.xml` olmaz;
- **testlər siz `təsdiq` yazana qədər işə düşmür:** sessiyada ilk dəfə, agent test yazandan sonra və təsdiqdən sonra repo-da hər hansı dəyişiklik olanda (sizin IDE-dəki redaktəniz, commit, `git pull` və branch dəyişikliyi də daxil). Agent `git status` və diff-i göstərir. Ona baxın, sonra ayrıca mesajda yalnız `təsdiq` yazın (Azərbaycan klaviaturası yoxdursa, `tesdiq`). Seçim düyməsi ilə verilən cavab təsdiq sayılmır.

Bu rejim sessiya bitənə qədər qalır. Başqa iş üçün yeni Claude Code sessiyası açın.

## Problem olarsa

- **"qa-agent: bloklandı (...)"**: agent qaydadan kənar bir şey etmək istəyib. Mötərizədəki səbəbi oxuyun. Bu əməliyyat həqiqətən lazımdırsa, onu özünüz edin.
- **"QA rejimində icazəli deyil"**: əmr icazəli siyahıdan kənardadır, məsələn layihənin xüsusi `-D` açarı, Maven profili (`-P`) və ya `npm test -- ...`. Əmri öz terminalınızda işlədin.
- **Testlər "hələ təsdiqlənməyib" deyə bloklanır:** diff-ə baxın və ayrıca mesajda `təsdiq` yazın.
- **Framework tanınmadı:** agent test əmrini soruşacaq, əmri özünüz deyin.
- **Kəşfiyyat (exploratory) testləri:** tələb olmadan, risk fərziyyəsi ilə yazılan testlər `exploratory` qrupu və ya tag-i ilə işarələnir. Onlar CI-ı qırmızı etməsin deyə nightly əmrinə istisna əlavə edin: Maven `-DexcludedGroups=exploratory`, Gauge `--tags "!exploratory"`, pytest `-m "not exploratory"`. Uğursuz kəşfiyyat testi tapıntıdır (bug namizədi və ya tələb sualı), keçən test isə davranışın doğru olduğunu sübut etmir.
- **Testlər çox uzun çəkir:** agent bütün dəsti və UI testlərini arxa planda işə salır, çünki bir əmrin gözləmə limiti 10 dəqiqədir. Bitəndə nəticəni özü göstərir. Daha tez nəticə üçün filtr işlədin, məsələn `/qa-agent:run <tag>`.
- **Plugin-in əmr qaydası bütün sessiyalarda işləyir.** `git reset --hard`, `rm -r`, force push və `prod` sözü olan əmrlər hər yerdə bloklanır. Lazımdırsa, özünüz terminalda icra edin və ya plugin-i söndürün: `/plugin disable qa-agent`.

## Əlavə sənədlər

- [SECURITY.md](SECURITY.md): qorumalar, onların gücü və məhdudiyyətləri.
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md): plugin-i inkişaf etdirmək və regression.
- [docs/PYTHON_SCRIPT.md](docs/PYTHON_SCRIPT.md): `meeting_agent.py`, avtomatlaşdırma və CI üçün ayrıca yol.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): arxitektura və plan.
- [CHANGELOG.md](CHANGELOG.md): dəyişikliklər.

# Meeting Agent

Görüş transkriptindən QA tapşırıqlarını çıxarır, təsdiq istəyir və təsdiqlənənləri ayrıca git branch-da Claude Code ilə icra edir.

İki cür işlədilir:
- **Python skripti** (əsas və təhlükəsiz yol): bütün qorumalar burada işləyir, aşağıda
- **Claude Code plugin-i** (**experimental**): QA repo-da Claude Code açıb `/meeting-agent:qa-meeting <transkript-faylı>` yazırsınız. Skriptin qorumaları hələ burada yoxdur.

## Plugin

```
/plugin marketplace add sapharo/meeting-agent
/plugin install meeting-agent@meeting-agent
```

Repo private-dır: onu yalnız GitHub-da bu repo-ya çıxışı olanlar quraşdıra bilər.

Lokal inkişaf üçün: `claude --plugin-dir <meeting-agent-qovluğu>`

> **Hook qlobaldır.** Plugin quraşdırılandan sonra hook yalnız skill daxilində deyil, Claude Code-un **bütün** sessiyalarında işləyir. Məsələn, `git reset --hard`, `git clean -f`, `rm -r`, force push və `prod` sözü olan əmrlər (`ssh prod`, `psql -h prod-db`) istənilən layihədə bloklanır. Belə əmr lazımdırsa, onu özünüz terminalda icra edin və ya plugin-i həmin sessiyada söndürün: `/plugin disable meeting-agent`.

| Hissə | Fayl | Nə edir |
|---|---|---|
| Skill | `skills/qa-meeting/SKILL.md` | Tapşırıqları çıxarır, təsdiq alır, branch açır, hər tapşırığı ayrıca commit edir, testləri işə salır |
| Subagent | `agents/qa-executor.md` | Bir tapşırığı icra edir. Yalnız `Read, Edit, Write, Glob, Grep` alətləri, Bash yoxdur |
| Hook | `hooks/register.ts` | Təhlükəli əmrləri bloklayır: rekursiv silmə, force push, `reset --hard`, `clean -f`, `DROP TABLE`, `prod`... `git -C <yol>`, `sudo`, `bash -c "..."` kimi yazılışlar da tutulur. Subagent daxilində `git push/commit/merge/rebase` və `deploy` də bloklanır |

> **Experimental.** Skill hələ skriptin qorumalarını işlətmir: ayrıca worktree, fayl yolu yoxlaması, `--restricted`, git hook-larının söndürülməsi, testlərdən əvvəl təsdiq. Sizin işçi qovluğunuzda branch açır və `git add -A` edir. Ona görə yalnız əl ilə (`/meeting-agent:qa-meeting`) çağırılır, model onu özü işə sala bilmir. Bax: [ARCHITECTURE.md, bölmə 13](docs/ARCHITECTURE.md#13-bilinən-məhdudiyyətlər).

## Python skripti

### Tələblər

- Python 3.11+
- Claude Code: `claude` CLI PATH-dədir və ya VS Code extension qurulub (skript onun `claude.exe`-sini özü tapır)
- Hədəf repo git repo-sudur və commit edilməmiş dəyişikliyi yoxdur

Xarici Python paketi lazım deyil.

### İstifadə

Windows-da `python` əvəzinə `py` da yazmaq olar.

```powershell
python meeting_agent.py <transkript-faylı> <qa-repo-qovluğu>
python meeting_agent.py <transkript-faylı> <qa-repo-qovluğu> --config config.toml
python meeting_agent.py <transkript-faylı> --dry-run   # yalnız tapşırıqları göstər, heç nə icra etmə
```

Konfiqurasiya üçün `config.example.toml` faylını `config.toml` adı ilə kopyalayın. Naməlum açar və ya səhv tip olarsa, skript işə düşməzdən əvvəl xəta verir.

### Necə işləyir

1. Əvvəlcə yoxlanılır: transkript (UTF-8, boş deyil), repo (təmiz, branch üzərində, `user.email` var). Problem olarsa Claude çağırılmır. Baza commit-i (SHA) elə bu anda sabitlənir. Təsdiq gözlənərkən öz branch-ınızda commit etsəniz də, agent və göstərilən diff bu commit-dən qurulur.
2. Transkript Claude-a göndərilir, cavab JSON sxemi ilə yoxlanılır. Xətalı cavab gələrsə bir dəfə yenidən cəhd edilir.
   - Bu addımda Claude heç bir alət almır, MCP serverləri bağlıdır, Claude ayarları yüklənmir (`--restricted`) və o, boş müvəqqəti qovluqda işləyir: transkriptdəki gizli göstəriş fayl oxuya və ya əmr icra edə bilməz.
   - Model sabitdir (`model`, default `claude-opus-5-5`), hər Claude çağırışının xərci `max_budget_usd` ilə məhdudlaşır.
   - Hər tapşırıq üçün model transkriptdən dəqiq sitat (`evidence`) verir. Skript bu sitatın transkriptdə həqiqətən olduğunu yoxlayır: uydurma tapşırığa qarşı ucuz qorumadır.
3. Hər tapşırıq göstərilir (kim dedi, kimə verildi, mənbə sitatı): `b` icra et, `x` keç, `d` mətni düzəlt.
4. Təhlükəli və şübhəli tapşırıqlar:
   - model `dangerous` işarələyibsə, avtomatik keçilir;
   - bu hallarda `[DİQQƏT]` göstərilir və icra üçün `təsdiq` yazmaq lazımdır:
     - mətndə təhlükəli söz var (`dangerous_patterns`: `prod`, `sil`, `delete`, `deploy`, `.env`, `secret`, `curl`, URL...);
     - model `dangerous` sahəsini verməyib (yoxluq təhlükəsiz sayılmır);
     - mənbə sitatı transkriptdə tapılmayıb.
   - Hər tapşırıq üzrə qərar log-a yazılır: təsdiqləndi, düzəldildi (orijinal → yeni), keçildi, avtomatik rədd edildi, təsdiqlənmədi.
5. Təsdiqlənənlər `agent/<tarix>` branch-ında, **ayrıca müvəqqəti git worktree-də** icra olunur. Sizin işçi qovluğunuza və cari branch-ınıza toxunulmur.
   - Claude yalnız `Read, Edit, Write, Glob, Grep` alətlərini alır, `Bash`/`PowerShell` və MCP serverləri bağlıdır.
   - `--restricted`: fayl alətləri yalnız worktree daxilində işləyir, ondan kənara (əsas repo, ev qovluğu) çıxa bilmir. Hədəf repo-nun `.claude/` ayarları və hook-ları, sizin plugin-ləriniz yüklənmir.
   - Agentin bütün git əmrlərində git hook-ları (`post-checkout`, `pre-commit`, husky, lint-staged) söndürülür: onlar agentin fayllarını sizin təsdiqinizdən əvvəl icra edərdi.
   - Ekrana çıxan bütün model, agent və test mətnləri control simvollarından (ANSI kodları, `\r`, bidi) təmizlənir. Bu simvollar ekranı silib saxta sətir göstərə və təsdiqi aldada bilər. Log-a xam mətn yazılır.
   - Hər tapşırıqdan sonra dəyişən fayllar yoxlanılır (bax: [Fayl yolu siyasəti](#fayl-yolu-siyasəti)). İcazəsiz dəyişiklik varsa, həmin tapşırığın bütün dəyişiklikləri commit olunmadan atılır.
   - Repo-dakı symlink-lər worktree-də adi fayl kimi açılır: agent symlink vasitəsilə worktree-dən kənar fayla yaza bilməz. Bu faylın mətnini dəyişmək isə linkin hədəfini dəyişərdi, ona görə izlənən symlink-lərin dəyişməsi həmişə rədd edilir.
   - Executor-un hər alət çağırışı (hansı faylı oxudu, yazdı, nəyi axtardı) log-a yazılır. Faylların məzmunu log-a yazılmır.
   - Hər tapşırıq ayrıca commit olunur. Executor-a digər tapşırıqlar da bildirilir ki, onlara toxunmasın.
   - Commit-lər sizin git adınızla gedir, amma agentə aid olduqları trailer-lərdən görünür: `Agent-Run`, `Model`, `Prompt-Version`, `Transcript-SHA256`, `Approved-by`.
6. `test_command` təyin edilibsə və ən azı bir commit varsa, dəyişikliklər yerində göstərilir: fayl siyahısı (yeni fayllar ayrıca işarələnir) və diff (400 sətrə qədər, qalanı üçün tam diff əmri verilir). Testlər agentin yazdığı kodu sizin kompüterdə icra etdiyi üçün yalnız `təsdiq` yazdıqdan sonra bir dəfə, bütün branch üçün işə düşür.
   - `setup_command` təyin edilibsə (məs. `npm ci --prefer-offline`), o, eyni təsdiqlə testlərdən əvvəl worktree-də işə düşür. Uğursuz olarsa, testlər işə salınmır.
   - Timeout olanda əmr açdığı bütün proseslərlə (pytest, node...) birlikdə dayandırılır.
7. Sonda (Ctrl+C olsa belə) müvəqqəti worktree silinir, commit-lər branch-da qalır. Heç bir commit olmayıbsa, agentin yaratdığı boş branch silinir.
   - Log skriptin yanındakı `logs/agent_<tarix>.jsonl` faylına yazılır: model, Claude versiyası, prompt versiyası, transkriptin hash-i, qərarlar, alət çağırışları və xərc.
   - Log-larda görüş məzmunu olduğu üçün `log_retention_days` (default 30) gündən köhnə log-lar avtomatik silinir. `0` yazsanız, silinmir.
8. Proses zorla dayandırılıbsa və ya kompüter sönübsə, worktree qala bilər. Belə olanda həmin branch-a keçmək mümkün olmur. Növbəti işləmə bu qalıqları özü tapıb silir. Hələ işləyən başqa işləmənin worktree-si kilidli olduğu üçün ona toxunulmur.

### Diqqətdə saxlanılan məsələ: asılılıqlar hər dəfə yenidən qurulur

Agent hər işləmədə təzə worktree açır, ona görə asılılıqlar (`node_modules`, `.venv`) hər dəfə `setup_command` ilə sıfırdan qurulur. Bu, təmiz və təhlükəsizdir, amma yavaşdır.

**İndiki qərar:** `setup_command` paket menecerinin öz cache-i ilə işləyir (`npm ci --prefer-offline`, `pnpm`, `uv`). Asılılıqlar internetdən yox, cache-dən qurulur. Java (Maven/Gradle) layihələrində asılılıqlar onsuz da qlobal cache-dədir.

Hələ yavaş olarsa, baxılacaq variantlar:

| Variant | Sürət | Risk |
|---|---|---|
| Lockfile hash-inə görə asılılıq snapshot-u, worktree-yə kopya | yüksək | testlər snapshot-dan əvvəl işləsə və ya link verilsə, agentin kodu cache-i korlaya bilər |
| Konteyner image-i, lockfile-a görə cache-lənir (Faza C) | yüksək | ən təmiz variantdır, amma Docker asılılığı əlavə olunur |
| Daimi worktree | ən yüksək | əvvəlki işləmədə agentin yazdığı kod qalır: **qəbul edilmir** |
| İstifadəçinin öz `node_modules`/`.venv`-inə link | ən yüksək | agentin kodu sizin mühitinizi dəyişə bilər: **qəbul edilmir** |

Əsas qayda: agentin icra etdiyi kod sonrakı işləmələrin işlətdiyi heç nəyə yaza bilməməlidir (cache poisoning).

### Fayl yolu siyasəti

- Executor yalnız `allowed_paths`-a uyğun faylları yarada və dəyişə bilər. Default: `tests/`, `test/`, `specs/`, `spec/`, `__tests__/` qovluqları (istənilən dərinlikdə), həmçinin `test_*.py`, `*_test.*`, `*.test.*`, `*.spec.*`, `*.spec` faylları. Öz repo-nuza uyğunlaşdırmaq üçün config-də dəyişin.
- Bunlar `allowed_paths`-dan asılı olmayaraq həmişə qadağandır:
  - git və CI ayarları: `.git/`, `.gitignore`, `.gitattributes`, `.gitmodules`, `.githooks/`, `.husky/`, `.github/`, `.gitlab-ci.yml`;
  - agent və IDE ayarları: `.claude/`, `CLAUDE.md`, `CLAUDE.local.md`, `.mcp.json`, `.vscode/`, `.idea/`;
  - sirlər: `.env*`;
  - paket manifestləri və build/test runner konfiqurasiyaları, test qovluğunun içində olsa belə: `package.json` və lock faylları, `.npmrc`, `pom.xml`, `build.gradle*`, `pyproject.toml`, `setup.py`, `requirements*.txt`, `pytest.ini`, `tox.ini`, `Makefile`, `jest/vitest/playwright/cypress` config-ləri, `tsconfig*.json` və s. Bunlar setup zamanı kod icra edir (`postinstall`) və ya testlərin necə işlədiyini dəyişir.
- `conftest.py` icazəlidir, amma pytest onu avtomatik yüklədiyi üçün diff-də ayrıca xəbərdarlıqla göstərilir.
- Fayl silmək və `.gitignore`-a düşən fayl yaratmaq olmaz. Belə fayl diff-də görünmür, amma testlər zamanı icra oluna bilər.

### Testlər

```powershell
python -m unittest discover -s tests -v    # skriptin regression testləri (real Claude çağırılmır)
claude plugin test .                       # plugin hook-larının testləri
```

`evals/cases/` qovluğunda nümunə transkript və gözlənilən nəticə var.

Dəyişikliklərə baxmaq:

```powershell
git -C <qa-repo-qovluğu> log --stat <əsas-branch>..agent/<tarix>
```

# Meeting Agent

Görüş transkriptindən QA tapşırıqlarını çıxarır, təsdiq istəyir və təsdiqlənənləri ayrıca git branch-da Claude Code ilə icra edir.

İki cür işlədilir:
- **Claude Code plugin-i** (əsas yol): QA repo-da Claude Code açıb `/meeting-agent:qa-meeting transkript.txt` yazırsınız
- **Python skripti**: avtomatlaşdırma və CI üçün, aşağıda

## Plugin

```
/plugin install meeting-agent --marketplace sapharo/meeting-agent
```

Lokal inkişaf üçün: `claude --plugin-dir <meeting-agent-qovluğu>`

| Hissə | Fayl | Nə edir |
|---|---|---|
| Skill | `skills/qa-meeting/SKILL.md` | Tapşırıqları çıxarır, təsdiq alır, branch açır, hər tapşırığı ayrıca commit edir, testləri işə salır |
| Subagent | `agents/qa-executor.md` | Bir tapşırığı icra edir. Yalnız `Read, Edit, Write, Glob, Grep` alətləri, Bash yoxdur |
| Hook | `hooks/register.ts` | Təhlükəli əmrləri bloklayır: rekursiv silmə, force push, `reset --hard`, `clean -f`, `DROP TABLE`, `prod`... `git -C <yol>`, `sudo`, `bash -c "..."` kimi yazılışlar da tutulur. Subagent daxilində `git push/commit/merge/rebase` və `deploy` də bloklanır |

> Skill hələ skriptin təhlükəsizlik addımlarını (worktree, fayl yolu yoxlaması, testdən əvvəl təsdiq) işlətmir. Bax: [ARCHITECTURE.md, bölmə 13](docs/ARCHITECTURE.md#13-bilinən-məhdudiyyətlər).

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

1. Əvvəlcə yoxlanılır: transkript (UTF-8, boş deyil), repo (təmiz, branch üzərində, `user.email` var). Problem olarsa Claude çağırılmır.
2. Transkript Claude-a göndərilir, cavab JSON sxemi ilə yoxlanılır. Xətalı cavab gələrsə bir dəfə yenidən cəhd edilir.
   - Bu addımda Claude heç bir alət almır, MCP serverləri bağlıdır və o, boş müvəqqəti qovluqda işləyir: transkriptdəki gizli göstəriş fayl oxuya və ya əmr icra edə bilməz.
3. Hər tapşırıq göstərilir (kim dedi, kimə verildi): `b` icra et, `x` keç, `d` mətni düzəlt.
4. Təhlükəli tapşırıqlar:
   - model `dangerous` işarələyibsə, avtomatik keçilir
   - yalnız mətndə təhlükəli söz varsa (`dangerous_patterns`: `prod`, `sil`, `delete`, `deploy`...), `[DİQQƏT]` göstərilir və icra üçün `təsdiq` yazmaq lazımdır
5. Təsdiqlənənlər `agent/<tarix>` branch-ında, **ayrıca müvəqqəti git worktree-də** icra olunur. Sizin işçi qovluğunuza və cari branch-ınıza toxunulmur.
   - Claude yalnız `Read, Edit, Write, Glob, Grep` alətlərini alır, `Bash`/`PowerShell` və MCP serverləri bağlıdır.
   - Hər tapşırıqdan sonra dəyişən fayllar yoxlanılır (bax: [Fayl yolu siyasəti](#fayl-yolu-siyasəti)). İcazəsiz dəyişiklik varsa, həmin tapşırığın bütün dəyişiklikləri commit olunmadan atılır.
   - Hər tapşırıq ayrıca commit olunur. Executor-a digər tapşırıqlar da bildirilir ki, onlara toxunmasın.
6. `test_command` təyin edilibsə və ən azı bir commit varsa, dəyişən faylların siyahısı (`diff --stat`) və tam diff əmri göstərilir. Testlər agentin yazdığı kodu sizin kompüterdə icra etdiyi üçün yalnız `təsdiq` yazdıqdan sonra bir dəfə, bütün branch üçün işə düşür.
   - `setup_command` təyin edilibsə (məs. `npm ci --prefer-offline`), o, eyni təsdiqlə testlərdən əvvəl worktree-də işə düşür. Uğursuz olarsa, testlər işə salınmır.
   - Timeout olanda əmr açdığı bütün proseslərlə (pytest, node...) birlikdə dayandırılır.
7. Sonda (Ctrl+C olsa belə) müvəqqəti worktree silinir, commit-lər branch-da qalır. Log skriptin yanındakı `logs/agent_<tarix>.jsonl` faylına yazılır, xərc də daxil olmaqla.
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
  - sirlər: `.env*`.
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

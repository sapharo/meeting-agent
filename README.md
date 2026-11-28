# Meeting Agent

Görüş transkriptindən QA tapşırıqlarını çıxarır, təsdiq istəyir və təsdiqlənənləri ayrıca git branch-da Claude Code ilə icra edir.

İki cür işlədilir:
- **Claude Code plugin-i** (əsas yol): QA repo-da Claude Code açıb `/meeting-agent:qa-meeting transkript.txt` yazırsınız
- **Python skripti**: avtomatlaşdırma və CI üçün, aşağıda

## Plugin

```
/plugin install meeting-agent --marketplace sapharo/meeting-agent
```

Lokal inkişaf üçün: `claude --plugin-dir C:\Users\Nigar\meeting-agent`

| Hissə | Fayl | Nə edir |
|---|---|---|
| Skill | `skills/qa-meeting/SKILL.md` | Tapşırıqları çıxarır, təsdiq alır, branch açır, hər tapşırığı ayrıca commit edir, testləri işə salır |
| Subagent | `agents/qa-executor.md` | Bir tapşırığı icra edir. Yalnız `Read, Edit, Write, Glob, Grep` alətləri, Bash yoxdur |
| Hook | `hooks/register.ts` | Təhlükəli əmrləri bloklayır: `rm -rf`, force push, `reset --hard`, `DROP TABLE`, `prod`... Subagent daxilində `git push/commit/merge` və `deploy` də bloklanır |

## Python skripti

### Tələblər

- Python 3.11+
- Claude Code: `claude` CLI PATH-dədir və ya VS Code extension qurulub (skript onun `claude.exe`-sini özü tapır)
- Hədəf repo git repo-sudur və commit edilməmiş dəyişikliyi yoxdur

Xarici Python paketi lazım deyil.

### İstifadə

```powershell
py meeting_agent.py transkript.txt C:\yol\test-repo
py meeting_agent.py transkript.txt C:\yol\test-repo --config config.toml
py meeting_agent.py transkript.txt --dry-run   # yalnız tapşırıqları göstər, heç nə icra etmə
```

Konfiqurasiya üçün `config.example.toml` faylını `config.toml` adı ilə kopyalayın. Naməlum açar və ya səhv tip olarsa, skript işə düşməzdən əvvəl xəta verir.

### Necə işləyir

1. Əvvəlcə yoxlanılır: transkript (UTF-8, boş deyil), repo (təmiz, branch üzərində, `user.email` var). Problem olarsa Claude çağırılmır.
2. Transkript Claude-a göndərilir, cavab JSON sxemi ilə yoxlanılır. Xətalı cavab gələrsə bir dəfə yenidən cəhd edilir.
3. Hər tapşırıq göstərilir (kim dedi, kimə verildi): `b` icra et, `x` keç, `d` mətni düzəlt.
4. Təhlükəli tapşırıqlar:
   - model `dangerous` işarələyibsə, avtomatik keçilir
   - yalnız mətndə təhlükəli söz varsa (`dangerous_patterns`: `prod`, `sil`, `delete`, `deploy`...), `[DİQQƏT]` göstərilir və icra üçün `təsdiq` yazmaq lazımdır
5. Təsdiqlənənlər `agent/<tarix>` branch-ında icra olunur:
   - Claude yalnız `Read, Edit, Write, Glob, Grep` alətlərini işlədə bilər, `Bash`/`PowerShell` qadağandır
   - hər tapşırıq ayrıca commit olunur, executor-a digər tapşırıqlar da bildirilir ki, onlara toxunmasın
   - `test_command` təyin edilibsə, hər tapşırıqdan sonra testlər işə salınır və uğursuz testlər göstərilir
6. Sonda (Ctrl+C olsa belə) yarımçıq dəyişikliklər atılır və əvvəlki branch-a qayıdılır. Log `logs/agent_<tarix>.jsonl` faylına yazılır, xərc də daxil olmaqla.

### Testlər

```powershell
py -m unittest discover -s tests -v        # skriptin regression testləri (real Claude çağırılmır)
claude plugin test .                       # plugin hook-larının testləri
```

`evals/cases/` qovluğunda nümunə transkript və gözlənilən nəticə var.

Dəyişikliklərə baxmaq:

```powershell
git -C C:\yol\test-repo log --stat main..agent/<tarix>
```

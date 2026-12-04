# Plugin-i inkişaf etdirmək

Qaydaların qısa forması: [CLAUDE.md](../CLAUDE.md). Qorumalar: [SECURITY.md](../SECURITY.md).

## Quruluş

| Fayl | Nə edir |
|---|---|
| `.claude-plugin/plugin.json`, `marketplace.json` | Manifest (`qa-agent`) və marketplace |
| `skills/run/SKILL.md` | `/qa-agent:run`: testləri tanıyır, işə salır, nəticəni təhlil edir |
| `skills/write/SKILL.md` | `/qa-agent:write`: plan, təsdiq, `qa-executor` ilə yazmaq, diff, təsdiq, test |
| `skills/meeting/SKILL.md` | `/qa-agent:meeting`: transkriptdən sitatla tapşırıqlar, sonra `write` addımları (experimental) |
| `agents/qa-executor.md` | Yazan subagent: `Read, Edit, Write, Glob, Grep`, Bash yoxdur |
| `hooks/register.ts` | Qoşulmalar: əmr guard-ı, QA rejimi, fayl, sirr və Bash guard-ları, `qa_detect` aləti |
| `hooks/policy/commands.ts` | Təhlükəli əmrlər və QA rejimində Bash üçün icazəli siyahı (saf funksiyalar) |
| `hooks/policy/paths.ts` | Glob, yol və sirr siyasəti (saf funksiyalar, Python ilə eyni semantika) |
| `hooks/policy/generated.ts`, `cases.generated.ts` | `policy/*.json`-dan **yaradılır**, əl ilə redaktə edilmir |
| `hooks/detect.ts` | Framework tanıma (saf funksiya): Gauge, Maven, Gradle, Selenium, npm, pytest |
| `types/index.d.ts` | `$.state` müqaviləsi (`qaMode`) |
| `policy/policy.json`, `policy/cases.json` | Fayl yolu siyasətinin tək mənbəyi və ortaq test nümunələri |
| `scripts/check.py` | Bütün regression yoxlamaları |
| `scripts/gen_policy.py` | `policy/*.json` → `hooks/policy/*.ts` |

## Lokal işlətmək

```
claude --plugin-dir <qa-agent-qovluğu>
```

## Regression: hər dəyişiklikdən sonra

```
python scripts/check.py
```

Bütün addımlar keçməlidir:
1. **Siyasət faylları aktualdır:** `hooks/policy/*.generated.ts` `policy/*.json`-a uyğundur.
2. **Python testləri:**
   - `meeting_agent.py`;
   - siyasət, o cümlədən ortaq nümunələr;
   - plugin faylları: skill-lərdə Bash əvvəlcədən təsdiqlənmir, təhlükəli təlimat yoxdur, adlar uyğundur;
   - `check.py`-nin özü.
3. **`claude plugin validate`:**
   - manifest, hook-lar, `$.state` müqaviləsi;
   - **TypeScript tip yoxlaması**;
   - plugin kodunun çağırdığı `$` metodlarının **icazəli siyahısı** (`ALLOWED_CALLS`).
4. **`claude plugin test`:** hook testləri. Fayl sistemi simulyasiya olunur: symlink, `..`, olmayan qovluqlar.

CI (`.github/workflows/tests.yml`) eyni skripti Windows və Linux-da, sabit Claude Code versiyası ilə işlədir. Versiyanı yeniləmək bilərəkdən edilən dəyişiklikdir: `CLAUDE_CODE_VERSION`-u qaldırın, `check.py` keçsin.

## Qaydalar

- **Hər bug və təhlükəsizlik düzəlişi əvvəlcə uğursuz olan testlə gəlir.**
- **Yeni guard üçün mutasiya yoxlaması:** plugin-in surətində guard-ı söndürün və testin uğursuz olduğunu görün.
- **Fayl yolu siyasəti yalnız `policy/policy.json`-da dəyişir,** sonra `python scripts/gen_policy.py` işlədilir. Python və TS eyni nəticəni `policy/cases.json` ilə sübut edir.
- **Yeni `$` metodu** (`$.process`, `$.tool.call`, `$.fs.write`...) yalnız bilərəkdən əlavə olunur: `ALLOWED_CALLS` və `SECURITY.md` birlikdə yenilənir.
- **Guard-lar fail-closed-dur** (`.catch` rədd edir). Fayl və Bash qaydaları yalnız QA rejimində və `qa-executor`-da tətbiq olunur, çünki plugin qlobaldır.
- **Skill-lərdə qorumanı yalnız prompt-a etibar etməyin.** Vacib qaydanı koda (hook) keçirin və `SECURITY.md`-də gücünü dürüst yazın.
- **Buraxılış:** davranış dəyişikliyi `CHANGELOG.md`-yə yazılır, `.claude-plugin/plugin.json`-da versiya qaldırılır. Versiya ilə changelog-un uyğunluğunu test yoxlayır.

## Bilinən texniki qeydlər

- Lokal Claude Code (2.1.330) `ToolSpec`-də `isReadOnly`, `whenToUse`, `title` sahələrini, `$.state.set`-də isə `lasts` seçimini tanımır. `validate` onları tip xətası kimi tutur.
- Test kit-ində `$` çağırışına cavab `{ value }` ilə, rədd isə `{ deny }` ilə verilir. Mesaj real mühərrik kimi ` failed: ENOENT` ilə bitə bilər. Hadisənin öz nəticəsi olan çağırışlar (`skill.prompt`) nəticəni birbaşa qaytarır.

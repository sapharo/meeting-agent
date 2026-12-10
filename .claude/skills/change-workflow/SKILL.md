---
name: change-workflow
description: Bu repoda istənilən dəyişiklikdən əvvəl istifadə et (bug fix, feature, review və ya e2e tapıntısının düzəlişi, skill, hook, siyasət, Python skripti, sənəd). Use before any code, policy, skill or doc change in qa-agent / meeting-agent.
---

# Dəyişiklik prosesi (qa-agent)

Qaydaların özü: `CLAUDE.md`, `docs/DEVELOPMENT.md`, `SECURITY.md`. Bu skill onları təkrarlamır, onlara **hansı ardıcıllıqla** əməl edildiyini deyir. Addım atlanmır. Addım mümkün deyilsə, dayan və istifadəçiyə yaz.

## 0. Əhatəni sabitlə (kod yazmadan əvvəl)

İstifadəçiyə 3–6 sətirlə yaz və təsdiq gözlə:
- **Tapşırıq:** nə düzəlir və ya əlavə olunur (bir cümlə).
- **Mənbə:** review bəndi, e2e logu, issue və ya istifadəçinin mesajı.
- **Dəyişəcək fayllar:** dəqiq siyahı.
- **Dəyişməyəcəklər:** tapşırığa aid olmayan, amma toxunmaq istəyi yarada biləcək yerlər.
- **Açıq suallar:** varsa.

Sonra bu qaydalara əməl et:
- **Fərziyyə yoxdur.** Claude Code-un davranışı haqqında hər iddia (sahə, flag, `$` metodu, hadisə, versiya) yoxlanılmış olmalıdır: real CLI probe-u, `claude --help`, `plugin/types` və ya rəsmi sənəd. Mənbəni və versiyanı iş hesabatına yaz. Yoxlamaq mümkün deyilsə, implementasiya etmə: sual kimi istifadəçiyə ver.
- **Qeyri-müəyyənlik varsa, soruş.** "Ehtimal ki belədir" deyib davam etmə.
- **Əhatə genişlənmir.** İş zamanı tapılan başqa problem düzəldilmir: hesabatın "Açıq qalanlar" bölməsinə yazılır.

## 1. Baza vəziyyəti

```
python scripts/check.py
```
Dəyişiklikdən **əvvəl** hamısı yaşıl olmalıdır. Qırmızıdırsa, işə başlama: nəyin qırmızı olduğunu istifadəçiyə yaz.

## 2. Əvvəlcə uğursuz test

Bug və təhlükəsizlik düzəlişi, həmçinin davranış dəyişikliyi üçün:
1. Problemi göstərən testi yaz. Yer seçimi:
   - hook davranışı: `plugin/hooks/*.test.ts`;
   - fayl yolu siyasəti: `policy/cases.json` (Python və TS birlikdə yoxlayır);
   - Python skripti: `tests/test_meeting_agent.py`;
   - skill mətni (yoxlanıla bilən qayda): `tests/test_plugin_files.py`;
   - modelin davranışı (yalnız insan və ya model qiymətləndirə bilər): `evals/plugin/cases.json`.
2. `check.py`-ni işlət və testin **məhz gözlənilən səbəbdən** uğursuz olduğunu gör. Çıxışdakı sətri hesabata yaz.

Test uğursuz olmursa, problem başa düşülməyib: dayan, yenidən təhlil et.

## 3. Minimal dəyişiklik

- Yalnız testi keçirmək üçün lazım olanı dəyiş. Eyni commit-də refactoring, adların dəyişdirilməsi, formatlama və "yeri gəlmişkən" düzəlişlər edilmir.
- Yeni asılılıq, yeni `$` metodu, yeni fayl tipi yalnız 0-cı addımda razılaşdırılıbsa əlavə olunur. Yeni `$` metodu üçün `ALLOWED_CALLS` (`scripts/check.py`) və `SECURITY.md` birlikdə yenilənir.
- Fayl yolu siyasəti yalnız `policy/policy.json`-da dəyişir, sonra `python scripts/gen_policy.py`. `*.generated.ts` əl ilə dəyişmir.
- Ölü kod, şərhə alınmış kod, debug çapı, sahibsiz `TODO` qalmır.

## 4. Hər məntiqi addımdan sonra regression

```
python scripts/check.py
```
- Qırmızıdırsa, növbəti addıma keçilmir.
- Səbəb aydın deyilsə, dəyişikliyi geri götür və istifadəçiyə yaz. Testi zəiflətməklə, silməklə və ya keçməklə "yaşıl" etmək **qadağandır**.
- `claude plugin test` lokalda işləmirsə (mühitdə hook-lar söndürülüb), bunu hesabata yaz. Bu addım CI-ın nəticəsi ilə bağlanır (bax `release-check`).

## 5. Guard üçün mutasiya yoxlaması

Yeni və ya dəyişən hər guard üçün:
1. Plugin-in **surətində** guard-ı söndür (şərti `false` et və ya yoxlamanı sil).
2. Testlər **uğursuz** olmalıdır. Hansı testin uğursuz olduğunu və sayını hesabata yaz.
3. Surəti sil. Repoda mutasiya izi qalmamalıdır.

## 6. Sənədləri sinxronlaşdır

| Nə dəyişib | Nəyi yenilə |
|---|---|
| Plugin davranışı | `CHANGELOG.md` + `plugin/.claude-plugin/plugin.json`-da versiya |
| Qorumanın gücü və ya məhdudiyyəti | `SECURITY.md` (cədvəl və məhdudiyyətlər) |
| Arxitektura qərarı | `docs/ARCHITECTURE.md` |
| E2E və ya review tapıntısının düzəlişi | `docs/changes/<YYYY-MM-DD>-qa-agent-<versiya>.md`: tapıntı, seçilən həll, testlər və mutasiya, açıq qalanlar |
| Quraşdırma və ya istifadə | `README.md` |
| E2E-də tapılan model davranışı | `evals/plugin/cases.json`-a case |

Sənəddə yazılan hər iddia kodla və ya testlə təsdiqlənməlidir. "Məcburi" sözü yalnız hook-la qorunan qaydaya yazılır.

## 7. Öz diff-inə review

```
git status
git diff --stat
git diff
```
Hər hissə üçün özündən soruş: bu, 0-cı addımdakı tapşırığa aiddirmi? Aid deyilsə, geri götür. Konkret istifadəçi yolu, real ad, parol və ya token olmamalıdır.

## 8. Hesabat (istifadəçiyə, qısa)

```
Tapşırıq: ...
Dəyişən fayllar: ...
Uğursuz test (əvvəl): <test adı> → <səbəb>
Mutasiya: <guard> söndürüləndə <N> test uğursuz
Regression: check.py ✔ (və ya hansı addım lokalda işləmədi)
Yoxlanılmış faktlar: <iddia> → <mənbə, versiya>
Açıq qalanlar: ...
```
Commit və push etmə. Bunun üçün `release-check` skill-i və istifadəçinin açıq icazəsi lazımdır.

## Dayanıb soruşmalı olduğun hallar

- Tapşırıq iki cür başa düşülə bilir.
- Düzəliş təhlükəsizlik qaydasını zəiflədir və ya `SECURITY.md`-dəki iddianı dəyişir.
- Testi keçirmək üçün mövcud testi dəyişmək lazım gəlir.
- Claude Code-un davranışını yoxlamaq mümkün deyil.
- Dəyişiklik 0-cı addımda razılaşdırılmış fayl siyahısından kənara çıxır.

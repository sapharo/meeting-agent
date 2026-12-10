---
name: release-check
description: Commit və push-dan əvvəl və sonra istifadə et (qa-agent buraxılışı). Use before committing or pushing a change in this repo, and after push to verify CI.
disable-model-invocation: true
---

# Buraxılış yoxlaması (qa-agent)

Yalnız `change-workflow`-un 8-ci addımı bitəndən sonra işlədilir. Hər bənd yoxlanılır, nəticə istifadəçiyə yazılır. Bir bənd keçmirsə, commit edilmir.

## Commit-dən əvvəl

1. **Regression yaşıldır:** `python scripts/check.py` son dəyişiklikdən **sonra** işlədilib və hamısı keçib.
2. **Versiya və changelog uyğundur:** davranış dəyişibsə, `plugin/.claude-plugin/plugin.json`-da versiya qaldırılıb və `CHANGELOG.md`-də eyni versiyanın bölməsi var. Davranış dəyişməyibsə (yalnız sənəd və ya test), versiya qaldırılmır.
3. **İş hesabatı var:** e2e və ya review düzəlişi üçün `docs/changes/`-da fayl var və orada "Açıq qalanlar" bölməsi doldurulub.
4. **Diff yalnız tapşırığa aiddir:** `git diff --stat`-dakı hər fayl `change-workflow`-un 0-cı addımındakı siyahıdadır.
5. **Təmizlik:** mutasiya surəti, debug çapı, müvəqqəti fayl, `__pycache__`, `logs/` commit-ə düşmür. `git status`-da gözlənilməyən fayl yoxdur.
6. **Məxfilik:** konkret istifadəçi qovluğu, disk yolu, real ad, parol və token yoxdur (`<qa-repo-qovluğu>` kimi şərti nümunə işlədilir).

## Commit

- Mesaj formatı repodakı kimidir, ASCII hərflərlə: `qa-agent <versiya>: <qısa təsvir>`.
- Yalnız konkret fayllar əlavə olunur: `git add <fayl> <fayl>`. `git add .` və `git add -A` işlədilmir.
- **Push yalnız istifadəçinin açıq icazəsi ilə** edilir. Force push heç vaxt edilmir.

## Push-dan sonra

1. CI-ın bitməsini gözlə: `gh run list -L 1`.
2. **4 job-un hamısı** (Windows və Linux) yaşıl olmalıdır. Hook testlərinin sayı əvvəlki buraxılışdan az olmamalıdır.
3. Qırmızıdırsa: düzəliş yeni commit-lə, `change-workflow` prosesi ilə edilir. Köhnə commit-in üzərinə yazılmır.
4. İstifadəçiyə yekun yaz:

```
Versiya: <versiya>, commit <qısa SHA>
CI: 4/4 ✔ (Python <N> test, hook <M> test)
Lokalda yoxlanmayanlar: ...
E2E-də yoxlanmalı olanlar: ...
```

## Etmə

- Testləri keçirmək üçün CI-dakı Claude Code versiyasını dəyişmə. Versiyanın yenilənməsi ayrıca, razılaşdırılmış tapşırıqdır.
- Qırmızı CI ilə istifadəçiyə "hazırdır" demə.

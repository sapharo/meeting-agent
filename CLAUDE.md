# qa-agent

QA mühəndisinin lokal Claude Code-una qoşulan ümumi QA agenti (Claude Code plugin-i): testləri tapır, işə salır, yazır (Gauge, Maven, Selenium), görüşdən tapşırıq çıxarır. `meeting_agent.py` avtomatlaşdırma və CI üçün ayrıca, daha sərt qorunan yoldur.

- **Birinci prioritet təhlükəsizlik və şəffaflıqdır.** Qorumaların siyahısı və gücü: [SECURITY.md](SECURITY.md). Arxitektura və plan: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Böyük dəyişiklikdən əvvəl oxu, qərar dəyişəndə yenilə.
- **Regression:** hər dəyişiklikdən sonra `python scripts/check.py` (siyasət faylları, Python testləri, `claude plugin validate` + TypeScript, hook testləri). Hamısı keçməlidir; CI eyni skripti işlədir.
- **Hər bug və təhlükəsizlik düzəlişi əvvəlcə uğursuz olan regression testi ilə gəlir.** Yeni guard üçün mutasiya yoxlaması et: guard-ı söndürəndə test uğursuz olmalıdır.
- **Fayl yolu siyasəti yalnız `policy/policy.json`-da** dəyişir, sonra `python scripts/gen_policy.py`. `plugin/hooks/policy/generated.ts` və `cases.generated.ts` əl ilə redaktə edilmir. Python və TS eyni nəticəni `policy/cases.json` ilə sübut edir.
- **Hook-lar fail-closed-dur:** guard `.catch` ilə rədd edir. Plugin qlobaldır, fayl qaydaları yalnız QA rejimində və `qa-executor`-da tətbiq olunur.
- Executor-a Bash verilmir. İnsan təsdiqi olmadan xarici dəyişiklik (push, merge, deploy, ticket) edilmir.
- Davranış dəyişikliyi `CHANGELOG.md`-yə yazılır, `plugin/.claude-plugin/plugin.json`-da versiya qaldırılır. QA-ya yalnız `plugin/` qovluğu gedir.
- **Python 3.11+**, yalnız stdlib. Hook-lar: TypeScript, fs/Node yoxdur, hər şey `$` vasitəsilə. Yeni asılılığı səbəbi olmadan əlavə etmə.
- Layihə bir neçə kompüterdə işlənir: sənəd və kodda konkret yol (istifadəçi qovluğu, disk) yazma, `<qa-repo-qovluğu>` kimi şərti nümunə işlət. Windows-da `python` əvəzinə `py` da olar.
- İstifadəçi Azərbaycan dilində yazır. Cavablar qısa və lakonik olsun.

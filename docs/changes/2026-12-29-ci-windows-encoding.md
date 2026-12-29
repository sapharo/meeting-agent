# CI Windows job-ları: `fake_mvn` çıxışının kodlaşması

Plugin dəyişməyib, versiya qaldırılmayıb. Dəyişiklik yalnız eval alətinə və testlərə aiddir.

## Tapıntı

Review (2026-12-29): CI 0.5.13-dən bəri qırmızıdır. GitHub API ilə yoxlanıldı:
- 0.5.13 (`ccad086`) – 0.5.21 (`b282102`): 9 buraxılışın hamısında `check (windows-latest, 3.11)` və `check (windows-latest, 3.13)` uğursuz olub, "Bütün regression yoxlamaları" addımında;
- Ubuntu job-ları keçib;
- 0.5.12 və ondan əvvəl hamısı yaşıl idi.

Səbəb: `evals/plugin/fake_mvn.py` (0.5.13-də eval runner ilə gəlib) çıxışı sistemin kodlaşması ilə yazır. Windows-da pipe-ın kodlaşması cp1252-dir. Uğursuz testin Azərbaycan hərfli mesajı (`Hazırlaş`) çap olunanda skript `UnicodeEncodeError` ilə dayanır.

Lokalda `PYTHONIOENCODING=cp1252` ilə təkrarlandı: `TestFakeMvnFailures`-də 2 failure və 6 error. Lokal `check.py` UTF-8 mühitdə işlədiyi üçün problem görünmürdü. CI-ın öz logları login tələb edir, oxunmadı.

Proses səbəbi: `release-check` skill-i push-dan sonra CI-ı yoxlamağı tələb edir, amma bu addım 9 dəfə edilmədi. Bundan sonra agent hər push-dan sonra CI-ı yoxlayır: repo public olduğu müddətdə GitHub API ilə, private olanda `gh` ilə.

## Seçilən həll

- `fake_mvn.py`: `main()`-in əvvəlində `stdout` və `stderr` UTF-8-ə keçirilir (`reconfigure`).
- `tests/test_eval_runner.py`, `TestFakeMvnFailures.mvn`: `fake_mvn` hər maşında Windows CI-dakı kimi işə salınır (`PYTHONIOENCODING=cp1252`, `PYTHONUTF8` silinir). Problem artıq yalnız Windows-da yox, hər yerdə görünür.

## Testlər

- Əvvəl: test mühiti cp1252-yə keçiriləndən sonra bu kompüterdə də 2 failure və 6 error, CI-dakı kimi.
- Sonra: `python scripts/check.py`, hamısı keçdi.
- Əlavə yoxlama: bütün Python testləri `PYTHONIOENCODING=cp1252` ilə, 268 test keçdi.
- Mutasiya: `reconfigure` sətri olmayan vəziyyət elə ilk uğursuz işləmədir.

Yekun yoxlama push-dan sonra CI-dır: 4/4 job yaşıl olmalıdır.

## Açıq qalanlar (review-dan, istifadəçinin qərarını gözləyir)

- `test_no_email`: `GIT_CONFIG_GLOBAL` testin mühitindən silinmir.
- `detect`: atributlu `<specsDir combine.self="...">` tutulmur. Aktiv olmayan `<profile>` içindəki plugin sabit sayılır, bu təhlükəsiz tərəfə səhvdir.
- `TƏSDİQ` böyük hərflə qəbul olunmur (`İ` → `i̇`). Qapı bağlı qalır, yəni təhlükəsiz tərəfə səhvdir.
- 0.5.18–0.5.21 üçün davranış eval-ı yoxdur.
- Skill-lərin həcmi böyüyür (progressive disclosure).

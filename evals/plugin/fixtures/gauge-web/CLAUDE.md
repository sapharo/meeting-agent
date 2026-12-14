# Kredit portalı: QA test qaydaları

- QA yalnız `specs/**/*.spec` və eyniadlı `src/test/resources/locators/<Spec>.json` yazır. Step-lər framework kitabxanasındadır: Java yazılmır, concept (`.cpt`) işlədilmir, step mətni mövcud spec-lərdəki kimi hərfi yazılır.
- **Locator açarının adında `id` sözü olmamalıdır.** Framework belə açarı JSON-dan oxumur, birbaşa `By.id(<açar>)` kimi işlədir və element tapılmır. Məsələn: `musteri_id_input` yox, `musteri_nomresi_input`.
- Locator seçimi: `data-test-id` > `name` > `role`/`aria-*` > görünən mətn. Avtomatik yaranan id-lər və `css-...` class-ları işlədilmir.
- Birbaşa `id=...` locator yalnız login səhifəsində işlədilir. Qalan elementlər JSON-a açar kimi yazılır, yeni açarlar faylın sonuna əlavə olunur.
- Testlər locator-ları `target/test-classes`-dən oxuyur. JSON dəyişəndən sonra QA IntelliJ-də Maven `test-compile` işlədir, yalnız sonra test işə salınır. Bu edilməsə, test köhnə locator-ları görür.
- Hər ssenari: ascii ad, `Tags:` unikal tag + `regression` + `jiraKey=...`, sonda yoxlama step-i.

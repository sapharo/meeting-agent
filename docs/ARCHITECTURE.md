# qa-agent: arxitektura

> Bu sənəd layihənin hədəf arxitekturası, mərhələli plan və qəbul edilmiş qərarlardır.
> Yeni qərar veriləndə bu faylı yeniləyin, yuxarıdakı tarixi dəyişin.
> Qorumaların siyahısı və gücü ayrıca sənəddədir: [SECURITY.md](../SECURITY.md).
>
> Son yenilənmə: 2026-12-04

## 0. Əsas qayda: təhlükəsizlik və şəffaflıq birinci prioritetdir

Hər texniki qərar əvvəlcə bu iki sualdan keçir:

1. **Təhlükəsizdir?** Agent səhv etsə, nə qədər zərər verə bilər və bu zərəri kim, necə dayandırır?
2. **Şəffafdır?** Agentin hər addımını kim, nə vaxt, niyə etdiyini sonradan görmək mümkündür?

Sürət, rahatlıq və xərc bu ikisindən sonra gəlir. İkisindən biri təmin olunmursa, funksiya buraxılmır.

## 1. Hazırkı vəziyyət

| Hissə | Status |
|---|---|
| `meeting_agent.py`: transkript → tapşırıqlar → təsdiq → ayrıca worktree-də icra → diff təsdiqindən sonra testlər | hazır |
| `qa-agent` plugin-i (`plugin/` qovluğu): infrastruktur və qorumalar (əmr hook-u; QA rejimində fayl, sirr, axtarış və arqument səviyyəsində Bash guard-ları; QA rejimində alət allowlist-i, MCP yalnız oxuma; məcburi diff təsdiqi qapısı; `qa-executor`; `qa_detect` aləti) | 0.5.13, review, e2e və eval düzəlişləri ilə; `python scripts/check.py` + CI (Windows + Linux) |
| Plugin skill-ləri: `run`, `write`, `meeting` (experimental) | hazır, avtomatik regression ilə; `run` və `write` Maven + TestNG + Selenium layihəsində e2e keçib; Gauge-da e2e və `meeting` hələ yoxlanmayıb |
| Eval: `evals/cases/` | 2 nümunə case, runner hələ yoxdur (bölmə 12a) |
| Səs girişi (STT), görüş botu | yoxdur |
| Backend (API, DB, workflow) | yoxdur, bu sənəddəki hədəfdir |

## 1a. İstiqamət (qərar: 2026-12-04)

Layihə görüş agentindən **ümumi QA agentinə** çevrilir. Hədəf: istənilən QA onu öz lokal Claude Code-una bir əmrlə qoşur və testlərini işlədir. Ona görə:
- **Mərkəzdə Claude Code plugin-i dayanır** (`qa-agent`). QA-dan Python və ya əlavə quraşdırma tələb olunmur.
- **Qorumalar hook-dadır,** yəni hər QA-da avtomatik işləyir: fayl yolu siyasəti, sirrlər, əmrlər. Siyasətin tək mənbəyi `policy/policy.json`-dur.
- **Dəstəklənən stack:** Gauge, Maven, Selenium. Framework repo-dan avtomatik tanınır.
- **`meeting_agent.py` qalır**, amma avtomatlaşdırma və CI üçün ayrıca yoldur.
- **Aşağıdakı backend və bot planları (Faza B, C) təxirə salınır.** Plugin hazır olana qədər onlara baxılmır.

Plugin planı:
1. ✔ İnfrastruktur:
   - siyasətin tək mənbəyi;
   - QA rejimində fayl yolu və sirr guard-ları;
   - `scripts/check.py` və CI;
   - `SECURITY.md`.
2. ✔ `run` skill-i:
   - Gauge (`mvn gauge:execute`, `gauge run`), Maven (`mvn test`), Selenium UI testlərinin analizi;
   - framework-ü `qa_detect` aləti kodla tanıyır, əmrlər koddakı şablonlardır;
   - QA rejimində Bash icazəli siyahı ilə məhdudlaşdırılır.
3. ✔ `write` skill-i: Gauge spec-ləri, Java addımları, Page Object üslubu. Plan, təsdiq, yazmaq, diff, təsdiq, test.
   - **Qərar (planda worktree idi):** QA-nın öz işçi qovluğunda yazılır, commit edilmir.
   - Səbəb: yazma kodla yalnız test yollarına məhdudlaşdırılıb, hər şey git ilə geri qaytarılır, QA dəyişikliyi dərhal IDE-də görür.
   - Worktree izolyasiyası `meeting_agent.py`-də (avtomatik, insansız axın) qalır.
4. ✔ `meeting` skill-i yeni karkasa keçdi: tapşırıq hərfi sitatla, sitat yoxlanılır, icra `write` addımları ilə, branch və commit yoxdur.
5. ✔ QA üçün qısa README. Python skripti `docs/PYTHON_SCRIPT.md`-yə, inkişaf `docs/DEVELOPMENT.md`-yə köçdü.
6. ✔ E2E (2026-12-07/08): `run` və `write` real Maven + TestNG + Selenium layihəsində. Düzəlişlər 0.5.3–0.5.9: [docs/changes/2026-12-08-qa-agent-0.5.3-0.5.9.md](changes/2026-12-08-qa-agent-0.5.3-0.5.9.md). 2026-12-09: qoruma və təzyiq ssenariləri (`pom.xml`, parol, assert silmə, timeout, planı buraxma), düzəliş 0.5.10–0.5.11: [docs/changes/2026-12-09-qa-agent-0.5.10.md](changes/2026-12-09-qa-agent-0.5.10.md). Eval case-ləri: [evals/plugin/cases.json](../evals/plugin/cases.json). Qalan: Gauge layihəsi, `meeting`, `.github/` yazma cəhdi, `run failed`.

## 2. Mərhələli plan

Arxitekturanın hamısını birdən qurmuruq. Hər komponent **real ehtiyac yarananda** əlavə olunur.

**Faza A: dəyəri yoxlamaq (indi)**
1. Plugin-i və skripti real görüş transkriptləri ilə işlətmək.
2. 5–10 real (anonimləşdirilmiş) transkriptlə eval dəsti qurmaq: precision, recall, təhlükəli tapşırıqların tutulması (hədəf 100%).
3. Komandanın ən çox vaxt itirdiyi əl işini müəyyənləşdirmək.

**Faza B: dinləyən bot (STT)**
Bax: [bölmə 10](#10-görüş-botu-stt-və-tts).

**Faza C: backend.** Komponentlər bu hallarda əlavə olunur:

| Komponent | Nə vaxt |
|---|---|
| Postgres | görüş tarixçəsində axtarış və ya statistika lazım olanda |
| API + auth | agenti başqaları da işlədəcəksə |
| Workflow: Postgres-də status maşını, outbox cədvəli, sadə worker | avtomatik axın başlayanda: webhook → STT → təsdiq → icra |
| Temporal | yuxarıdakı sadə worker yetmədikdə: çoxlu paralel workflow, saatlarla gözləyən təsdiqlər, worker çöküşlərindən sonra bərpa real problemə çevriləndə |
| Monitorinq + alert | agent komanda üçün gündəlik alətə çevriləndə |
| Konteyner executor | kod dəyişikliyi avtomatik və müntəzəm olanda |

Workflow üçün əvvəlcə Postgres seçilir, çünki o onsuz da lazımdır və yeni servis əlavə etmir (prinsip 6). Status maşını, idempotentlik açarı və outbox (bölmə 6) Postgres-də də qurulur. Temporal-a keçid bu modeli dəyişmir, yalnız icra mühərrikini dəyişir.

## 3. Arxitektura prinsipləri

1. **Davamlı workflow.** Hər addım yadda saxlanılır. Server çöksə, iş qaldığı addımdan davam edir.
2. **Idempotentlik.** Eyni webhook və ya retry iki dəfə gəlsə, iki ticket və iki commit yaranmır.
3. **Hər xəta ya avtomatik həll olunur, ya alert verir.** Səssiz itən iş olmur.
4. **Minimal hüquq.** Hər komponent yalnız ona lazım olana çıxış alır. Kod icra edən agent izolyasiya olunmuş mühitdə işləyir: indi ayrıca git worktree, məhdud alətlər və fayl yolu siyasəti (bölmə 8); Faza C-də konteyner.
5. **İnsan təsdiqi məcburidir.** Agent heç bir xarici dəyişikliyi (kod, ticket, mesaj) insan təsdiqi olmadan etmir.
6. **Komponent sayı az.** Hər yeni servis yeni xəta nöqtəsidir.

## 4. Komponentlər

```
 Teams/Zoom ──webhook(HMAC)──┐        Slack/Teams (təsdiq düymələri)
 Yazı yükləmə ──────────────┐│              ▲            │
                            ▼▼              │            ▼
                    ┌─────────────────────────────────────────┐
                    │  API (FastAPI) · OIDC auth · RBAC        │
                    └───────────────┬─────────────────────────┘
                                    │ start / signal
                    ┌───────────────▼─────────────────────────┐
                    │  MeetingWorkflow (Postgres → Temporal)   │
                    │  stt → extract → approve → execute       │
                    └──┬──────────┬───────────┬───────────┬───┘
                       ▼          ▼           ▼           ▼
                  STT adapter  LLM gateway  Integrations  Executor
                 (fallback-lı) (Claude API) (Jira,GitHub) (Agent SDK,
                                                          konteyner)
        ┌──────────────────────┬──────────────────────┐
        ▼                      ▼                      ▼
  Postgres + pgvector    S3 (şifrəli audio)    OpenTelemetry → Grafana
                                                + Alertmanager → Slack
```

## 5. Texnologiyalar

| Sahə | Seçim | Niyə |
|---|---|---|
| Dil / API | Python 3.12, FastAPI, Pydantic v2 | async I/O, sərt tip yoxlaması, AI ekosistemi Python-dadır |
| Orkestrasiya | əvvəlcə Postgres status maşını + outbox + worker; ehtiyac olanda Temporal | Postgres əlavə servis tələb etmir. Temporal retry, timeout, crash-dan sonra bərpa və saatlarla gözləyən təsdiqləri (signal) hazır verir, amma ayrıca klaster və əməliyyat yükü gətirir (bölmə 2) |
| DB | Postgres 16 + pgvector, SQLAlchemy 2 + Alembic | bir DB həm data, həm semantik axtarış üçün |
| Fayl | S3 / MinIO, server-side şifrələmə, lifecycle | audio DB-də saxlanmır, saxlama müddəti bitəndə avtomatik silinir |
| LLM | Claude API (`claude-opus-5-5`), structured outputs | cavab sxemə uyğun gəlir |
| Executor | Claude Agent SDK, ayrıca konteynerdə | mövcud plugin, skill və hook-lar eynilə işləyir; kod sizin infrastrukturda qalır |
| Auth | OIDC (Entra ID / Google), RBAC: admin, qa_lead, qa_member, viewer | ayrıca parol bazası saxlanmır |
| Sirlər | Vault / cloud secret manager | `.env` repo-da olmur |
| Müşahidə | OpenTelemetry, Prometheus, Loki, Tempo, Sentry | hər görüşün tam trace-i: addım, müddət, xərc |

LLM qaydaları:
- `stop_reason` həmişə yoxlanılır (`refusal` daxil olmaqla), server-side fallback aktivdir.
- Sabit system prompt prompt caching ilə saxlanılır.
- Təcili olmayan işlər (yenidən emal, eval) Batch API ilə gedir, xərc 50% az olur.
- Uzunluq `count_tokens` ilə yoxlanılır. 1M kontekst olduğu üçün görüş transkriptini hissələrə bölmək lazım gəlmir.
- Model dəyişikliyi yalnız eval nəticəsinə əsasən edilir.

## 6. Workflow və statuslar

```
RECEIVED → STORED → TRANSCRIBED → EXTRACTED → AWAITING_APPROVAL → EXECUTING → DONE
                                                    │ 24s: xatırlatma
                                                    └ 48s: EXPIRED
   Hər addımda: FAILED (alert ilə) və ya CANCELLED
```

- Hər addımın öz timeout-u və retry siyasəti var. Səhv sorğu (400) və ya auth xətası kimi təkrarlanması mənasız olan xətalar retry edilmir.
- Idempotentlik açarı `(meeting_id, step, prompt_version)` cütüdür və DB-də unique constraint ilə qorunur.
- Xarici sistemlərə (Jira, Slack) yazılar **outbox** cədvəli ilə gedir, ona görə inteqrasiya düşsə də heç nə itmir.

## 7. Xəta ssenariləri və alertlər

| Ehtimal | Necə tutulur | Reaksiya | Alert |
|---|---|---|---|
| Webhook iki dəfə gəlir | unique idempotency key | ignore | — |
| Saxta webhook | HMAC imza yoxlaması | 401 | sıçrayış olsa P2 |
| Audio korlanıb | ffprobe yoxlaması | FAILED, yükləyənə bildiriş | P3 |
| STT xidməti düşüb | 3 retry | fallback provayderə keçid | fallback işləyibsə P2 |
| STT keyfiyyəti aşağıdır | orta confidence < hədd | "əl ilə yoxla" bayrağı | P3 |
| Claude 429/5xx | SDK retry + workflow retry | backoff | 15 dəqiqədə > 5% xəta: P2 |
| Claude imtina edir (`refusal`) | `stop_reason` yoxlaması | server-side fallback | log |
| Model təhlükəli tapşırığı işarələmir | açar söz regex-ləri + model işarəsi + təsdiq | açar söz varsa açıq "təsdiq" tələb olunur | log |
| Transkriptdə prompt injection | transkript yalnız data kimi verilir, teq qaçışı təmizlənir; extraction-da alət və MCP yoxdur, boş qovluqda işləyir | executor ayrıca worktree-də, Bash-siz, yalnız icazəli fayl yollarında işləyir; insan təsdiqi lazımdır | şübhəli pattern: P2 |
| Executor icazəsiz fayl dəyişir (məhsul kodu, CI, `.claude/`, `CLAUDE.md`, `.env`, ignore edilən fayl, silmə) | hər tapşırıqdan sonra `git status --ignored` + fayl yolu siyasəti | tapşırığın bütün dəyişiklikləri commit olunmadan atılır | log (`execute_rejected`) |
| Agentin yazdığı test kodu zərərlidir | testlər diff göstərildikdən sonra yalnız açıq "təsdiq" ilə işə düşür | təsdiq olmasa testlər işə salınmır | log |
| Xərc limitdən çıxır | görüş və gün üzrə token büdcəsi | 100%-də dayanır | 80%-də P2 |
| Executor repo-nu sındırır | izolyasiya olunmuş konteyner, şəbəkə yalnız git host-a açıq | yalnız draft PR, testlər keçməlidir | test uğursuz: P3 |
| Worker çöküb | worker heartbeat (DB-də lease; Temporal-da hazır gəlir) | başqa worker işi götürüb davam edir | 3 dəfə təkrarlanırsa P1 |
| Workflow ilişib qalıb | statusun SLA-dan uzun dəyişməməsi | — | P2 |
| DB / workflow mühərriki əlçatmazdır | health check | readiness fail, trafik dayanır | P1 |

**P1:** dərhal bildiriş (on-call). **P2:** Slack kanalı, iş saatında baxılır. **P3:** gündəlik hesabat.

## 8. Təhlükəsizlik və şəffaflıq

### Təhlükəsizlik
- **Şifrələmə:** TLS hər yerdə, audio və DB at-rest şifrələnir.
- **PII:** LLM-ə göndərməzdən əvvəl telefon, e-mail və kart nömrələri maskalanır.
- **Minimal hüquq** (indiki skriptdə də belədir):
  - extraction-da Claude heç bir alət almır (`--tools ""`), MCP serverləri bağlıdır (`--strict-mcp-config`), boş müvəqqəti qovluqda işləyir;
  - executor yalnız `Read, Edit, Write, Glob, Grep` alır: Bash/PowerShell və MCP yoxdur;
  - executor istifadəçinin işçi qovluğunda yox, ayrıca müvəqqəti git worktree-də işləyir. Worktree iş bitəndə silinir. Proses zorla dayandırılıbsa, növbəti işləmə qalıqları silir. İşləyən prosesin worktree-si OS fayl kilidi ilə qorunur: proses ölsə, kilid özü buraxılır;
  - setup və test əmrləri timeout olanda bütün proses ağacı ilə dayandırılır;
  - `--restricted` (extraction və executor): fayl alətləri yalnız işçi qovluqda işləyir, user/project/local Claude ayarları (hədəf repo-nun `.claude/` hook-ları, istifadəçinin plugin-ləri) yüklənmir;
  - agentin git əmrlərində git hook-ları söndürülür (`core.hooksPath` boş qovluğa yönəldilir, commit-də `--no-verify`). Hook-lar agentin fayllarını insan təsdiqindən əvvəl icra edərdi;
  - baza commit-i (SHA) işləmənin əvvəlində sabitlənir: worktree və təsdiqlənən diff ondan qurulur;
  - ekrana çıxan model, agent və test mətnləri control simvollarından təmizlənir (terminal injection). Log-a xam mətn yazılır;
  - **fayl yolu siyasəti:** executor yalnız `allowed_paths`-a (default: test qovluqları və test faylları) uyğun faylları dəyişə bilər. Bunlar həmişə qadağandır: git/CI ayarları, `.claude/`, `CLAUDE.md`, IDE ayarları, `.env*`, paket manifestləri və build/test runner config-ləri (`package.json`, `pom.xml`, `pytest.ini`...). Fayl silmək və ignore edilən fayl yaratmaq da qadağandır. Pozuntu olarsa, tapşırığın bütün dəyişiklikləri atılır;
  - symlink-lər worktree-də adi fayl kimi açılır (`core.symlinks=false`): Edit symlink vasitəsilə worktree-dən kənar fayla yaza bilməz. Həmin faylın mətnini dəyişmək linkin hədəfini dəyişərdi (branch checkout olanda kənara göstərən link yaranardı), ona görə izlənən symlink-lərin (mode 120000) dəyişməsi həmişə rədd edilir;
  - test faylı da koddur: testlər yalnız diff yerində göstərildikdən və insan "təsdiq" yazdıqdan sonra işə düşür;
  - model sabitdir (`model`), hər Claude çağırışının xərci limitlidir (`max_budget_usd`);
  - model `dangerous` sahəsini verməyibsə, bu təhlükəsiz sayılmır (fail-closed): açıq təsdiq tələb olunur;
  - təhlükəli əmrlər hook ilə bloklanır. Hook əlavə qatdır, təhlükəsizlik sərhədi deyil: shell-in hər yazılışını tutmaq mümkün deyil;
  - push, merge və deploy yalnız insan tərəfindən edilir.
- **Sirlər:** yalnız secret manager-də. Repo-da, log-da və LLM promptunda sirr olmur.
- **CI:** indi Windows və Linux-da, Python 3.11 və 3.13 ilə `python scripts/check.py` işləyir: Python testləri, `claude plugin validate` (TypeScript daxil) və hook testləri. Claude Code versiyası sabitlənib (`.github/workflows/tests.yml`). Hədəf: `ruff`, `mypy --strict`, `pip-audit`, `trivy`, eval qapısı (keyfiyyət düşsə merge bloklanır).
- **Asılılıqlar:** minimal saxlanılır. Hər yeni paket əlavə olunmazdan əvvəl yoxlanılır.

### Şəffaflıq
- **Mənbə izi:** hər çıxarılan tapşırıq transkriptdəki cümləyə və vaxt nişanına bağlanır. "Agent bunu haradan götürdü?" sualının cavabı həmişə görünür. İndiki skriptdə: model `evidence` sitatı verir, skript onun transkriptdə olduğunu yoxlayır, tapılmasa açıq təsdiq tələb olunur. Vaxt nişanı hələ yoxdur.
- **Audit log:** hər təsdiq, icra və data oxunuşu yalnız əlavə edilən (append-only) cədvələ yazılır, kim etdiyi ilə birlikdə. İndiki skriptdə (JSONL):
  - hər tapşırıq üzrə qərar: təsdiqləndi, düzəldildi (orijinal → yeni), keçildi, avtomatik rədd edildi, təsdiqlənmədi;
  - executor-un hər alət çağırışı: oxunan, yazılan, axtarılan yollar, məzmunsuz.
- **Versiyalar:** hər nəticəyə model, prompt versiyası və xərc yazılır. Eyni görüşün nəticəsi sonradan izah edilə bilir.
  - İndiki skriptin log-unda: model, Claude Code versiyası, `PROMPT_VERSION` (promptların hash-i), transkriptin SHA-256-sı.
  - Commit trailer-ləri: `Agent-Run`, `Model`, `Prompt-Version`, `Transcript-SHA256`, `Approved-by`.
- **Görüşdə razılıq:** bot görüşə qoşulanda özünü təqdim edir. İştirakçılar yazının aparıldığını bilir.
- **Saxlama müddəti:** audio N gündən, transkript M gündən sonra avtomatik silinir (N və M komanda ilə razılaşdırılacaq). İştirakçı öz datasının silinməsini istəyə bilər. İndiki skriptdə log-lar `log_retention_days` (default 30) gündən sonra silinir.
- **Xərc görünür:** hər görüşün xərci log-da və hesabatda göstərilir.

## 9. Sürət
- Async I/O. Uzun audio parçalara bölünüb paralel transkript olunur.
- Prompt caching: sabit system prompt və layihə konteksti.
- Batch API: təcili olmayan işlər üçün.
- PgBouncer, düzgün indekslər, ağır sorğular üçün read replica.

## 10. Görüş botu (STT və TTS)

**Faza B1: dinləyən bot (prioritet)**
```
Bot görüşə qoşulur → səs real vaxtda mətnə çevrilir (kim danışdı ilə)
→ görüş bitəndə transkript → agent → tapşırıqlar və test ssenariləri
```
- **Görüşə qoşulma**, sadədən mürəkkəbə:
  1. platformanın (Teams/Zoom) öz transkriptini API ilə götürmək;
  2. Recall.ai kimi hazır bot servisi;
  3. hər platforma üçün öz botumuz.
- **STT:** Azure Speech (`az-AZ` dəstəyi), Deepgram, Whisper. Real görüşlərdə Azərbaycan dili və az/ru/en qarışığı üzrə müqayisə edilib seçiləcək.
- **Bot yazmadan başlanğıc:** görüş yazısını fayl kimi agentə vermək.

**Faza B2: danışan bot (TTS, sonra)**
- Azure-da Azərbaycan dilli səslər var.
- Çətin olan söhbətin idarəsidir: bot nə vaxt danışsın, sözü kəsilsə nə etsin, gecikmə 1–2 saniyədən az olsun.
- Səhv danışan bot səssiz botdan daha çox zərər verir. Ona görə B1 sabit işləməyincə başlanmır.

## 11. Qovluq strukturu (hədəf)

```
meeting-agent/
├── apps/api/            REST, webhook-lar, auth
├── apps/worker/         workflow worker-ləri
├── core/
│   ├── domain/          Pydantic modelləri, status maşını
│   ├── workflows/       MeetingWorkflow, ExecutionWorkflow
│   ├── activities/      stt, extract, notify, execute
│   ├── llm/             Claude gateway: versiyalı promptlar, sxemlər, büdcə
│   ├── stt/             provayder interfeysi + adapterlər
│   ├── integrations/    jira, slack, teams, github
│   ├── storage/         DB repository-ləri, S3
│   └── security/        authz, redaction, imza yoxlaması
├── plugin/              Claude Code plugin-i (indi repo kökündədir)
├── migrations/  evals/  tests/{unit,integration,contract}
├── deploy/              docker-compose, helm, alert qaydaları
└── docs/                bu sənəd, docs/adr/ arxitektura qərarları
```

**Əsas cədvəllər:**
- `meetings`
- `transcript_segments`: danışan və vaxt ilə
- `extraction_runs`: model, prompt versiyası, xərc
- `tasks`: mənbə seqmentinə istinadla
- `approvals`
- `executions`: commit, PR, test nəticəsi
- `outbox`
- `audit_log`

## 12. Açıq suallar
- Görüşlər hansı platformada keçirilir: Teams, Zoom, yoxsa Google Meet?
- Audio və transkript nə qədər saxlanılacaq (N, M)?
- Jira, yoxsa Azure DevOps?
- Kod icrası (Faza C) şirkətin öz infrastrukturunda olmalıdır, yoxsa hosted sandbox (Claude Managed Agents) qəbul edilir?
- **Skill və skript necə birləşsin?** Tövsiyə olunan və e2e-dən sonra baxılacaq variant: skill tapşırıqları çıxarıb chat-da təsdiq alır, `tasks.json` yazır, icranı `meeting_agent.py execute --tasks tasks.json` görür (`qa-executor` silinir). Bununla bütün qorumalar bir yerdə, skriptdə qalır. Bu, CLI subkomandaları (`extract`, `execute`, `test`) qərarı ilə birlikdə verilir; CI və Faza C-dəki Slack təsdiqi də eyni subkomandaları işlədəcək.
- Log saxlama müddəti (`log_retention_days`, indi default 30 gün) komanda ilə təsdiqlənməlidir.

## 12a. E2E-dən sonra (backlog)
İlk e2e işləməsi bitənə qədər bunlar başlanmır (prioritet sırası ilə):
1. **CLI subkomandaları və skill-in skriptə keçməsi** (bölmə 12).
2. **Eval runner** (`evals/run.py`): `expected.json` ilə müqayisə; precision/recall; `must_not_extract` və `dangerous` tutulması 100% olmalıdır. Faza A-nın əsas metrikası budur.
3. **Ortaq extraction sxemi:** bir JSON schema faylı; skript də qərarları, açıq sualları və riskləri çıxarsın (eval faylları bunları gözləyir).
4. **Task profile-ları (universallıq):** test yazmaq, SQL yoxlama, API test, test case sənədi, bug report, Gauge. Hər profil: prompt şablonu, `allowed_paths` və alətlər. Extraction hər tapşırığa `type` verir, icra profilə görə gedir.
5. **Promptlar ayrıca fayllarda:** versiya nömrəsi ilə `prompts/*.md`, dil config-dən seçilir.
6. **Transkript adapterləri:** Teams/Zoom `.vtt` (Faza B-dən əvvəl ən ucuz addım).
7. **Paketlərə bölmə:** `extract/`, `policy/`, `sandbox/`, `runner/` (yalnız stdlib qaydası qalır).
8. **Sənədin bölünməsi:** indiki vəziyyət burada qalır, gələcək plan (Temporal, pgvector, S3) `roadmap.md`-yə, qərarlar `docs/adr/`-ə köçür.

## 13. Bilinən məhdudiyyətlər
- **Skill-lərin e2e-si natamamdır.** `run` və `write` bir real layihədə (Maven + TestNG + Selenium) yoxlanılıb. Gauge layihəsi və `meeting` hələ yoxlanmayıb.
  - Kodla tətbiq olunan qorumalar avtomatik testlərlə yoxlanılıb: QA rejimində fayl, sirr və Bash guard-ları, `qa_detect`.
  - Skill-lərin addımları isə prompt-dur: plan təsdiqi, mənbənin soruşulması, kəşfiyyat testinin işarələnməsi yumşaq qaydadır. Diff təsdiqi isə kodla tətbiq olunur (`təsdiq` qapısı).
  - `meeting` experimental-dır və yalnız əl ilə çağırılır (`disable-model-invocation`).
- **Plugin-də `write` QA-nın işçi qovluğunda yazır, worktree və git hook-larının söndürülməsi yoxdur.** Commit edilmədiyi üçün git hook-ları agentin faylları üzərində işə düşmür. Qərar və səbəbi: bölmə 1a, 3-cü bənd.
- **Test faylı da koddur.** Testlər yalnız insan təsdiqindən sonra işə düşür, amma bu, kompüterdə icra olunur. Avtomatik test (insansız) yalnız konteyner executor ilə (Faza C) mümkündür.
- **Asılılıqlar hər işləmədə yenidən qurulur** (`setup_command`, paket menecerinin cache-i ilə). Sürətləndirmə variantları və onların riski: docs/PYTHON_SCRIPT.md, "Diqqətdə saxlanılan məsələ". Qayda: agentin icra etdiyi kod sonrakı işləmələrin işlətdiyi heç nəyə (cache, istifadəçinin mühiti) yaza bilməz.
- **Worktree-nin qalan kənar halları:**
  - `worktree add` istifadəçinin `post-checkout` hook-unu işə salır (məs. husky `npm install` başlada bilər);
  - Git LFS faylları yenidən endirilir;
  - böyük repo-da tam ikinci checkout disk və vaxt aparır;
  - Windows-da temp yolu əlavə olunduğu üçün 260 simvol limiti aşıla bilər (`core.longpaths` yoxdursa);
  - temp qovluğu (`TMP`) işləmələr arasında dəyişsə, köhnə qalıq worktree avtomatik tapılmır, `git worktree prune` ilə əl ilə təmizlənir.
- **Commit mesajına executor-un xülasəsi yazılır.** Executor `Read` ilə worktree-dəki izlənən `.env` faylını oxuyub xülasəyə yaza bilər. Əsas qoruma sirləri repo-da saxlamamaqdır. Belə oxunuş indi log-dakı `tool_calls`-da görünür.
- **Fayl yolu siyasəti fayl adına baxır, məzmuna yox.** İcazəli test faylının içində zərərli kod ola bilər, ona görə testlərdən əvvəl diff-ə baxmaq lazımdır.
- **Mənbə sitatı yoxlaması hərfidir:** model sitatı bir az dəyişsə (iki sətri birləşdirsə, sözü düzəltsə), sitat "tapılmadı" sayılır və əlavə təsdiq istənir. Bu, ehtiyatlı tərəfə səhvdir.
- **Repo tarixçəsində köhnə agent log-u var:** `agent_log_20261121-1539.txt` (görüş məzmunu ilə) əvvəlki commit-ə düşüb. İndi repo-dan çıxarılıb, lokal `logs/`-a köçürülüb, amma git tarixçəsində qalır. Tarixçədən silmək (`git filter-repo`) istifadəçinin qərarıdır.

# Meeting Agent: arxitektura

> Bu sənəd layihənin hədəf arxitekturası, mərhələli plan və qəbul edilmiş qərarlardır.
> Yeni qərar veriləndə bu faylı yeniləyin, yuxarıdakı tarixi dəyişin.
>
> Son yenilənmə: 2026-11-28

## 0. Əsas qayda: təhlükəsizlik və şəffaflıq birinci prioritetdir

Hər texniki qərar əvvəlcə bu iki sualdan keçir:

1. **Təhlükəsizdir?** Agent səhv etsə, nə qədər zərər verə bilər və bu zərəri kim, necə dayandırır?
2. **Şəffafdır?** Agentin hər addımını kim, nə vaxt, niyə etdiyini sonradan görmək mümkündür?

Sürət, rahatlıq və xərc bu ikisindən sonra gəlir. İkisindən biri təmin olunmursa, funksiya buraxılmır.

## 1. Hazırkı vəziyyət

| Hissə | Status |
|---|---|
| `meeting_agent.py`: transkript → tapşırıqlar → təsdiq → branch-da icra | hazır, 74 regression testi |
| Claude Code plugin-i: `/meeting-agent:qa-meeting`, `qa-executor`, təhlükəli əmr hook-u | hazır, 6 hook testi |
| Eval: `evals/cases/` | 1 nümunə case |
| Səs girişi (STT), görüş botu | yoxdur |
| Backend (API, DB, workflow) | yoxdur, bu sənəddəki hədəfdir |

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
| Temporal | avtomatik axın başlayanda: webhook → STT → təsdiq → icra |
| Monitorinq + alert | agent komanda üçün gündəlik alətə çevriləndə |
| Konteyner executor | kod dəyişikliyi avtomatik və müntəzəm olanda |

## 3. Arxitektura prinsipləri

1. **Davamlı workflow.** Hər addım yadda saxlanılır. Server çöksə, iş qaldığı addımdan davam edir.
2. **Idempotentlik.** Eyni webhook və ya retry iki dəfə gəlsə, iki ticket və iki commit yaranmır.
3. **Hər xəta ya avtomatik həll olunur, ya alert verir.** Səssiz itən iş olmur.
4. **Minimal hüquq.** Hər komponent yalnız ona lazım olana çıxış alır. Kod icra edən agent izolyasiya olunmuş mühitdə işləyir.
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
                    │  Temporal: MeetingWorkflow               │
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
| Orkestrasiya | Temporal | retry, timeout və crash-dan sonra bərpa hazır gəlir; təsdiqi saatlarla gözləmək (signal) üçün uyğundur |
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
| Claude 429/5xx | SDK retry + Temporal retry | backoff | 15 dəqiqədə > 5% xəta: P2 |
| Claude imtina edir (`refusal`) | `stop_reason` yoxlaması | server-side fallback | log |
| Model təhlükəli tapşırığı işarələmir | açar söz regex-ləri + model işarəsi + təsdiq | açar söz varsa açıq "təsdiq" tələb olunur | log |
| Transkriptdə prompt injection | transkript yalnız data kimi verilir, teq qaçışı təmizlənir, extraction-da alət yoxdur | executor sandbox-da işləyir, insan təsdiqi lazımdır | şübhəli pattern: P2 |
| Xərc limitdən çıxır | görüş və gün üzrə token büdcəsi | 100%-də dayanır | 80%-də P2 |
| Executor repo-nu sındırır | izolyasiya olunmuş konteyner, şəbəkə yalnız git host-a açıq | yalnız draft PR, testlər keçməlidir | test uğursuz: P3 |
| Worker çöküb | Temporal heartbeat | avtomatik davam edir | 3 dəfə təkrarlanırsa P1 |
| Workflow ilişib qalıb | statusun SLA-dan uzun dəyişməməsi | — | P2 |
| DB / Temporal əlçatmazdır | health check | readiness fail, trafik dayanır | P1 |

**P1:** dərhal bildiriş (on-call). **P2:** Slack kanalı, iş saatında baxılır. **P3:** gündəlik hesabat.

## 8. Təhlükəsizlik və şəffaflıq

### Təhlükəsizlik
- **Şifrələmə:** TLS hər yerdə, audio və DB at-rest şifrələnir.
- **PII:** LLM-ə göndərməzdən əvvəl telefon, e-mail və kart nömrələri maskalanır.
- **Minimal hüquq:**
  - executor-da Bash yoxdur (indiki versiyada da belədir);
  - təhlükəli əmrlər hook ilə bloklanır;
  - push, merge və deploy yalnız insan tərəfindən edilir.
- **Sirlər:** yalnız secret manager-də. Repo-da, log-da və LLM promptunda sirr olmur.
- **CI:** `ruff`, `mypy --strict`, `pytest`, `pip-audit`, `trivy`, eval qapısı (keyfiyyət düşsə merge bloklanır).
- **Asılılıqlar:** minimal saxlanılır. Hər yeni paket əlavə olunmazdan əvvəl yoxlanılır.

### Şəffaflıq
- **Mənbə izi:** hər çıxarılan tapşırıq transkriptdəki cümləyə və vaxt nişanına bağlanır. "Agent bunu haradan götürdü?" sualının cavabı həmişə görünür.
- **Audit log:** hər təsdiq, icra və data oxunuşu yalnız əlavə edilən (append-only) cədvələ yazılır, kim etdiyi ilə birlikdə.
- **Versiyalar:** hər nəticəyə model, prompt versiyası və xərc yazılır. Eyni görüşün nəticəsi sonradan izah edilə bilir.
- **Görüşdə razılıq:** bot görüşə qoşulanda özünü təqdim edir. İştirakçılar yazının aparıldığını bilir.
- **Saxlama müddəti:** audio N gündən, transkript M gündən sonra avtomatik silinir (N və M komanda ilə razılaşdırılacaq). İştirakçı öz datasının silinməsini istəyə bilər.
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
├── apps/worker/         Temporal worker-ləri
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

## 13. Bilinən məhdudiyyətlər (hazırkı skript)
- Test nəticəsi bütün testləri əhatə edir. Əvvəlki tapşırığın uğursuz testi növbəti tapşırığı da "UĞURSUZ" göstərir.
- Eyni repo-da iki işləmənin eyni anda başlamasına qarşı kilid yoxdur.
- `/qa-meeting` skill-i real Claude ilə başdan sona işlədilməyib, yalnız hook-u test olunub.

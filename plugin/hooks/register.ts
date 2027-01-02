import type { EngineInterface, Register } from 'claude-code'

import { detect, type Probe } from './detect'
import { commandReason } from './policy/commands'
import { qaModeCommandReason, runsTests } from './policy/qa-shell'
import { ALLOWED_PATHS_DEFAULT } from './policy/generated'
import { checkWrite, isPlaceableSpelling, isSecret, normalize, relativeInside } from './policy/paths'
import { lineSearchReason, type LineSearch } from './policy/search'

// Hook-lar Claude Code-un BÜTÜN sessiyalarında işləyir (plugin qlobaldır):
// - təhlükəli əmrlər hər yerdə bloklanır;
// - fayl yolu siyasəti yalnız QA rejimində tətbiq olunur ki, digər layihələrdə adi işə mane olmasın.
//   QA rejimi: bu sessiyada plugin-in skill-i işə salınıb, və ya çağırış qa-executor subagent-indəndir.
// Guard-lar fail-closed-dur: yoxlama xəta versə, çağırış rədd edilir (.catch).

type $ = EngineInterface

const QA_MODE = { plugin: 'qa-agent', key: 'qaMode' } as const
// Agent QA rejimində fayl yazıb, istifadəçi hələ "təsdiq" yazmayıb: test runner-ləri bloklanır
const REVIEW_PENDING = { plugin: 'qa-agent', key: 'reviewPending' } as const
// İstifadəçinin "təsdiq" anındakı repo vəziyyəti (commit olunmamış fayllar, ölçü və dəyişmə vaxtı).
// Testlər yalnız vəziyyət o vaxtdan dəyişməyibsə işə düşür: faylı kim dəyişibsə (agent, istifadəçi,
// IDE, başqa proses), yeni təsdiq lazımdır.
const CONFIRMED = { plugin: 'qa-agent', key: 'confirmedSnapshot' } as const
// Təsdiq anında vəziyyəti bilmək olmadı: təsdiq yalnız növbəti bir işə salma üçün keçərlidir
const ONCE = 'once'
const MAX_SNAPSHOT_ENTRIES = 2000
const CONFIRM_WORD = 'təsdiq'
// Azərbaycan klaviaturası olmayanda ASCII yazılış da qəbul olunur; başqa söz yox
const CONFIRM_WORDS = new Set([CONFIRM_WORD, 'tesdiq'])
const HUMAN_ORIGINS = new Set(['composer', 'bridge', 'sdk'])
const EXECUTOR = 'qa-executor'
const MAX_DEPTH = 64

// QA rejimində işləyən alətlər (allowlist). Bunlardan başqa hər şey rədd olunur: xarici sistemlər
// (MCP, WebFetch, WebSearch, Cron, RemoteTrigger, SendMessage), shell-i yan keçən alətlər (Monitor) və
// Claude Code-a sonradan əlavə olunacaq naməlum alətlər. Adlar real sessiyalardan götürülüb (CLI 2.1.341).
// Read/Glob/Grep/Write/Edit/NotebookEdit/Bash/PowerShell-in öz yoxlaması aşağıdadır. MCP alətləri
// tool.check-də ayrıca yoxlanılır: yalnız server onu oxuma aləti (readOnlyHint) kimi işarələyibsə.
const QA_TOOLS = new Set([
  'Read', 'Glob', 'Grep', 'Write', 'Edit', 'NotebookEdit', 'Bash', 'PowerShell',
  'Task', 'Agent', 'Skill', 'ToolSearch', 'AskUserQuestion', 'TaskStop', 'EnterPlanMode', 'ExitPlanMode',
])
const MCP_PREFIX = 'mcp__'

const denyText = (plugin: string, reason: string) =>
  `${plugin}: bloklandı (${reason}). Lazımdırsa bu əməliyyatı istifadəçi özü icra etməlidir.`

/** Plugin agentlərinin tipi "<plugin>:<agent>" formasındadır. */
const isExecutorType = (type: string) => type === EXECUTOR || type.endsWith(`:${EXECUTOR}`)

async function isExecutor($: $, agentId: string | undefined): Promise<boolean> {
  if (agentId === undefined) return false
  const agents = await $.agent.list()
  return agents.some(a => a.id === agentId && isExecutorType(a.type))
}

async function inQaScope($: $, agentId: string | undefined): Promise<boolean> {
  if (await isExecutor($, agentId)) return true
  const { value } = await $.state.get(QA_MODE)
  return value === true
}

const ENOENT = / failed: ENOENT$/

/**
 * Yolun həqiqətən hara düşdüyü: symlink-lər açılır, `.` və `..` qatlanır. Hələ olmayan fayl
 * (və ya qovluq) üçün ən yaxın mövcud yuxarı qovluq həll olunur və qalan adlar ona əlavə edilir.
 * Müəyyən etmək olmursa (qəribə yazılış, icazəsiz baxış, qalan hissədə `..`) undefined: guard rədd edir.
 */
async function placed($: $, path: string): Promise<string | undefined> {
  if (!isPlaceableSpelling(path)) return undefined
  const parts = normalize(path).split('/')
  const tail: string[] = []
  for (let i = parts.length; i > 0 && tail.length <= MAX_DEPTH; i--) {
    const head = parts.slice(0, i).join('/') || '/'
    let stat
    try {
      stat = await $.fs.stat(head, { resolve: true })
    } catch (no) {
      if (!ENOENT.test(String((no as Error)?.message))) return undefined
      tail.unshift(parts[i - 1] ?? '')
      continue
    }
    if (stat.realPath === undefined) return undefined
    if (tail.some(s => s === '' || s === '.' || s === '..')) return undefined
    return [normalize(stat.realPath), ...tail].join('/')
  }
  return undefined
}

/**
 * Layihə kökü: cari qovluqdan yuxarıya doğru `.git` olan ilk qovluq (qovluq və ya worktree-nin
 * `.git` faylı). Tapılmasa, cari qovluğun özü. Claude alt qovluqda açılsa da siyasət eyni işləyir.
 */
async function projectRoot($: $): Promise<string | undefined> {
  const stat = await $.fs.stat(await $.session.cwd(), { resolve: true })
  if (stat.realPath === undefined) return undefined
  const cwd = normalize(stat.realPath)
  let dir = cwd
  for (let depth = 0; depth < MAX_DEPTH && dir !== ''; depth++) {
    if (await $.fs.exists(`${dir}/.git`)) return dir
    const cut = dir.lastIndexOf('/')
    if (cut <= 0 || /^[A-Za-z]:$/.test(dir)) break
    dir = dir.slice(0, cut)
  }
  return cwd
}

/** QA rejimində yazmağa icazə yoxdursa səbəbi, varsa undefined. */
async function writeDenial($: $, target: string, agentId: string | undefined): Promise<string | undefined> {
  if (!(await inQaScope($, agentId))) return undefined
  const [real, root] = await Promise.all([placed($, target), projectRoot($)])
  const rel = real !== undefined && root !== undefined ? relativeInside(real, root) : undefined
  if (rel === undefined) return `${target}: layihə qovluğundan kənardadır və ya yolu müəyyən etmək olmur`
  switch (checkWrite(rel)) {
    case 'ok':
      // yazıya icazə verilir: indi testlər istifadəçinin "təsdiq"-inə qədər bloklanır
      await $.state.set(REVIEW_PENDING, true)
      return undefined
    case 'forbidden':
      return `${rel}: qadağan olunmuş fayl (git/CI ayarı, agent ayarı, sirr, paket manifesti və ya runner konfiqurasiyası)`
    case 'not_allowed':
      return `${rel}: QA rejimində yalnız test faylları dəyişdirilə bilər (${ALLOWED_PATHS_DEFAULT.join(', ')})`
  }
}

/** Bash/PowerShell: əvvəl qlobal təhlükəli əmrlər, sonra QA rejimində icazəli siyahı. */
async function shellDenial($: $, command: string, agentId: string | undefined): Promise<string | undefined> {
  const reason = commandReason(command, agentId !== undefined)
  if (reason !== undefined) return reason
  if (!(await inQaScope($, agentId))) return undefined
  const qaReason = qaModeCommandReason(command)
  if (qaReason !== undefined) {
    return `QA rejimində icazəli deyil: ${qaReason}. Bu rejimdə Bash yalnız test runner-ləri (mvn, gauge, ` +
      'gradle, pytest, npm test) və yalnız-oxuyan git əmrləri üçündür; başqa əmri istifadəçi öz terminalında ' +
      'işlətməli və ya yeni sessiya açmalıdır'
  }
  if (runsTests(command) && (await consumeGate($))) {
    return 'repo-dakı test kodu bu sessiyada hələ təsdiqlənməyib və ya son təsdiqdən sonra dəyişib (agentin, ' +
      'istifadəçinin və ya başqa prosesin commit olunmamış dəyişiklikləri). Testlər bu kodu icra edir: əvvəl ' +
      `"git status" və "git diff" ilə dəyişiklikləri göstər və istifadəçidən ayrıca mesajda yalnız "${CONFIRM_WORD}" ` +
      'yazmasını istə. Başqa cavab ("bəli", "run et") qapını açmır'
  }
  return undefined
}

const isEnoent = (no: unknown) => ENOENT.test(String((no as Error)?.message))

/**
 * Repo-nun vəziyyəti: HEAD (commit, pull, branch dəyişikliyi təmiz repo-da da görünsün) və hər
 * commit olunmamış faylın yolu, növü, ölçüsü və dəyişmə vaxtı, sıralanmış mətn kimi. İzlənməyən
 * qovluğun içi gəzilir (git onu bir sətirdə verir); symlink-in içinə girilmir. Bilmək olmursa
 * (git yoxdur, HEAD bilinmir, oxuma xətası, limit) undefined.
 * Məzmun oxunmur: eyni ölçü və dəyişmə vaxtı ilə yazılmış fayl fərqlənmir (SECURITY.md).
 */
async function snapshot($: $, root: string): Promise<string | undefined> {
  try {
    const status = await $.vcs.status({ path: root })
    if (status.changes === undefined || !status.revision) return undefined
    const lines: string[] = [`HEAD\t${status.revision}`]
    const full = () => lines.length >= MAX_SNAPSHOT_ENTRIES
    // qovluğun içi: fayl və symlink-in ölçüsü və vaxtı siyahının özündən, symlink-ə girilmir
    const walk = async (rel: string, state: string, depth: number): Promise<boolean> => {
      if (depth > MAX_DEPTH) return false
      for (const entry of await $.fs.list(`${root}/${rel}`)) {
        if (full()) return false
        const path = `${rel}/${entry.name}`
        if (entry.kind !== 'dir') {
          lines.push(`${state}\t${path}\t${entry.kind}\t${entry.size}\t${entry.mtimeMs}`)
          continue
        }
        lines.push(`${state}\t${path}\tdir`)
        if (!(await walk(path, state, depth + 1))) return false
      }
      return true
    }
    for (const change of status.changes) {
      if (full()) return undefined
      const rel = change.path.replace(/\/+$/, '')
      let stat
      try {
        stat = await $.fs.stat(`${root}/${rel}`)
      } catch (no) {
        if (!isEnoent(no)) return undefined
        lines.push(`${change.state}\t${rel}\tgone`)
        continue
      }
      if (stat.kind !== 'dir' || stat.isLink) {
        lines.push(`${change.state}\t${rel}\t${stat.kind}\t${stat.size}\t${stat.mtimeMs}`)
        continue
      }
      lines.push(`${change.state}\t${rel}\tdir`)
      if (!(await walk(rel, change.state, 1))) return undefined
    }
    return lines.sort().join('\n')
  } catch {
    return undefined
  }
}

/** Testləri işə salmaq üçün yeni təsdiq lazımdırmı. Vəziyyəti dəyişmir (qa_detect üçün). */
async function gateClosed($: $): Promise<boolean> {
  if ((await $.state.get(REVIEW_PENDING)).value !== false) return true
  const confirmed = (await $.state.get(CONFIRMED)).value
  if (confirmed === ONCE) return false
  const root = await projectRoot($)
  const now = root === undefined ? undefined : await snapshot($, root)
  return now === undefined || now !== confirmed
}

/**
 * Test runner-i işə salmazdan əvvəl: qapı bağlıdırsa true. Açıqdırsa və təsdiq bir dəfəlikdirsə,
 * qapı bu işə salma ilə bağlanır. Bağlananda REVIEW_PENDING qoyulur ki, sonrakı yoxlamalar da
 * təsdiq tələb etsin (vəziyyət geri qayıtsa belə).
 */
async function consumeGate($: $): Promise<boolean> {
  const closed = await gateClosed($)
  const once = !closed && (await $.state.get(CONFIRMED)).value === ONCE
  if (closed || once) await $.state.set(REVIEW_PENDING, true)
  return closed
}

const dirName = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0))

/**
 * `base/<id>/<leaf>` qovluğunun real yolu, yalnız `<id>` və `<leaf>` symlink deyilsə: real yol
 * `real(base)/<id>/<leaf>` olmalıdır. Symlink olsaydı, istisna onun hədəfini (məs. ev qovluğunu) açardı.
 */
async function ownDir($: $, base: string, id: string, leaf: string): Promise<string | undefined> {
  const [realBase, realDir] = await Promise.all([placed($, base), placed($, `${base}/${id}/${leaf}`)])
  if (realBase === undefined || realDir === undefined) return undefined
  return realDir === `${realBase}/${id}/${leaf}` ? realDir : undefined
}

/**
 * Claude Code-un YALNIZ bu sessiya üçün yazdığı çıxış qovluqları. Yollar pattern-dən yox,
 * `$.session.info()`-nun verdiyi dəqiq yollardan hesablanır:
 * - `<projects>/<layihə>/<id>.jsonl` -> `<projects>/<layihə>/<id>/tool-results`: uzun alət çıxışı
 *   (Bash nəticəsindəki persistedOutputPath);
 * - `<baza>/<qovluq>/<id>/tasks`: arxa plan tapşırıqlarının çıxışı. `<baza>` scratchpad-dan 3 səviyyə
 *   yuxarıdır (`<temp>/claude`). İnteraktiv rejimdə scratchpad `<temp>/claude/<hash>/<id>/scratchpad`,
 *   `claude -p`-də isə `<temp>/claude/s/<n>/scratchpad`, tasks hər ikisində `<temp>/claude/<hash>/<id>/tasks`
 *   (2.1.358, eval 2026-12-29). Qovluq sessiyanın id-si ilə adlanmalıdır: ortaq qovluq başqa sessiyaları
 *   da açardı. Yol oxunan faylın real yolundan hesablanır.
 * Model onları Read ilə oxuyur, məsələn uzun `mvn test` çıxışını. Transkriptin özü, başqa sessiyalar
 * və symlink ilə kənara aparan qovluqlar daxil deyil.
 */
async function sessionOutputDirs($: $, real: string): Promise<string[]> {
  const { transcriptPath, scratchpadDir } = await $.session.info()
  const transcript = normalize(transcriptPath)
  const match = /^(.+)\/([^/]+)\.jsonl$/i.exec(transcript)
  if (match === null) return []
  const [, projectDir = '', id = ''] = match
  const candidates = [ownDir($, projectDir, id, 'tool-results')]
  const base = scratchpadDir === undefined ? '' : dirName(dirName(dirName(normalize(scratchpadDir))))
  const realBase = base === '' ? undefined : await placed($, base)
  // <hash> oxunan faylın yolundan götürülür; id və tasks-ı ownDir yoxlayır, faylın içində olmasını isInside
  const hash = realBase === undefined ? '' : (relativeInside(real, realBase) ?? '').split('/')[0] ?? ''
  if (hash !== '') candidates.push(ownDir($, base, `${hash}/${id}`, 'tasks'))
  return (await Promise.all(candidates)).filter((dir): dir is string => dir !== undefined)
}

const isInside = (real: string, dir: string) => real === dir || relativeInside(real, dir) !== undefined

/**
 * QA rejimində oxumaq və axtarmaq olan yer: layihənin içi. Əsas sessiya üçün həm də sessiyanın öz
 * çıxış qovluqları; executor-un Bash-i yoxdur, ona görə ona bu istisna lazım deyil.
 */
async function inReadableArea($: $, real: string, agentId: string | undefined): Promise<boolean> {
  const root = await projectRoot($)
  if (root !== undefined && isInside(real, root)) return true
  if (await isExecutor($, agentId)) return false
  return (await sessionOutputDirs($, real)).some(dir => isInside(real, dir))
}

const OUTSIDE = 'QA rejimində layihə qovluğundan kənar oxunmur və axtarılmır'

/** QA rejimində oxumağa icazə yoxdursa səbəbi: sirr faylları və layihədən kənar yollar. */
async function readDenial($: $, target: string, agentId: string | undefined): Promise<string | undefined> {
  if (!(await inQaScope($, agentId))) return undefined
  const real = await placed($, target)
  if (real === undefined) return `${target}: yolu müəyyən etmək olmur`
  if (isSecret(normalize(target)) || isSecret(real)) return `${target}: sirr faylıdır`
  if (!(await inReadableArea($, real, agentId))) return `${target}: ${OUTSIDE}`
  return undefined
}

/**
 * Glob pattern-i layihədən kənara çıxa bilərmi: mütləq yol, sürücü, `~` və ya `..` hissəsi.
 * Brace-lər (`{..,x}`, `{/etc,x}`) açılmış kimi yoxlanılır: hər alternativ ayrıca.
 */
function escapesRoot(pattern: string): boolean {
  const p = normalize(pattern)
  const starts = p.split(/[{,]/)
  const segments = p.split(/[/{},]/)
  return starts.some(s => s.startsWith('/') || s.startsWith('~') || /^[A-Za-z]:/.test(s)) || segments.includes('..')
}

type SearchInput =
  | { tool: 'Glob'; path?: string; pattern: string }
  | ({ tool: 'Grep'; path?: string; pattern: string } & LineSearch)

/**
 * Grep və Glob: Read-dəki qaydaların axtarış üçün qarşılığı (QA rejimində):
 * - sirr faylının özündə axtarmaq və Grep-in `glob`-u ilə sirr fayllarını seçmək olmaz;
 * - axtarış qovluğu və pattern-lər layihədən kənara çıxa bilməz (əsas sessiyanın çıxış qovluqları istisnadır);
 * - qovluq üzrə Grep sətirləri yalnız kod/test fayl tiplərində göstərir (bax: policy/search.ts).
 */
async function searchDenial($: $, input: SearchInput, agentId: string | undefined): Promise<string | undefined> {
  if (!(await inQaScope($, agentId))) return undefined
  const base = input.path ?? await $.session.cwd()
  const real = await placed($, base)
  if (real === undefined) return `${base}: yolu müəyyən etmək olmur`
  if (input.path !== undefined && (isSecret(normalize(input.path)) || isSecret(real))) {
    return `${input.path}: sirr faylıdır`
  }
  if (input.tool === 'Grep' && input.glob !== undefined && isSecret(input.glob)) {
    return `${input.glob}: sirr fayllarında axtarmaq olmaz`
  }
  const patterns = input.tool === 'Glob' ? [input.pattern] : input.glob !== undefined ? [input.glob] : []
  if (patterns.some(escapesRoot) || !(await inReadableArea($, real, agentId))) return `${base}: ${OUTSIDE}`
  if (input.tool === 'Grep' && (await $.fs.stat(real, { resolve: true })).kind !== 'file') {
    return lineSearchReason(input)
  }
  return undefined
}

// qa_detect: modelin çağırdığı yalnız-oxuyan alət (bax: hooks/detect.ts)
export const DETECT_TOOL = 'qa_detect'
const DETECT_TOOL_FULL = 'mcp__qa-agent__qa_detect'
const MAX_READ_BYTES = 512 * 1024

/** Layihə kökündə sabit fayllara baxan Probe. Kökdən kənara aparan (symlink) və böyük fayllar oxunmur. */
function repoProbe($: $, root: string): Probe {
  const abs = (rel: string) => `${root}/${rel}`
  return {
    exists: rel => $.fs.exists(abs(rel)).catch(() => false),
    read: async rel => {
      try {
        const stat = await $.fs.stat(abs(rel), { resolve: true })
        if (stat.kind !== 'file' || stat.size > MAX_READ_BYTES || stat.realPath === undefined) return undefined
        if (relativeInside(normalize(stat.realPath), root) === undefined) return undefined
        return await $.fs.read(abs(rel))
      } catch {
        return undefined
      }
    },
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: DETECT_TOOL,
      description:
        'Cari repo-da test framework-lərini tanıyır (Gauge, Maven, Gradle, Selenium, JUnit/TestNG, npm, pytest) ' +
        'və onları işə salan əmrləri, filtr şablonlarını, hesabatların yerini qaytarır. Yalnız oxuyur, heç nə icra etmir.',
      // Giriş parametri yoxdur: model alətə yol və ya əmr ötürə bilməz. Alətin yalnız oxuması
      // kodla təmin olunur (hooks/detect.ts); isReadOnly isə bu versiyada yoxdur və heç bir yoxlamanı
      // dəyişmir, ona görə işlədilmir.
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      isDeferred: false,
    })
    return next(e)
  })

  on('tool.run', { tool: DETECT_TOOL_FULL }, async $ => {
    const root = await projectRoot($)
    if (root === undefined) return { deny: 'Layihə qovluğunu müəyyən etmək olmadı.' }
    // Mühərrik plugin alətinin nəticəsini MCP forması ilə yoxlayır (string, content massivi və ya
    // undefined): obyekt qaytarılsa, alət xəta verir. Ona görə nəticə JSON mətnidir.
    // Skill "təsdiq"-i yalnız qapı bağlı olanda istəyir; bilinməsə, bağlı sayılır
    const confirmationRequired = await gateClosed($).catch(() => true)
    const text = JSON.stringify({ ...(await detect(repoProbe($, root))), confirmationRequired }, null, 2)
    return { result: text, content: [{ type: 'text', text }] }
  })

  // QA rejimi: plugin-in skill-i bu sessiyada işə salınanda açılır, sessiya ərzində bağlanmır.
  // Açılanda diff qapısı bağlı başlayır: repo-da əvvəlki sessiyadan qalan, təsdiqlənməmiş test kodu
  // ola bilər (agent yazıb, istifadəçi "təsdiq" yazmadan sessiyanı bağlayıb). Skill-in təkrar
  // çağırılması verilmiş təsdiqi sıfırlamır.
  on('skill.prompt', async ($, e, next) => {
    const isOurs = (e.source === 'plugin' && e.pluginName === $.plugin.name) ||
      e.skill.startsWith(`${$.plugin.name}:`)
    if (isOurs && (await $.state.get(QA_MODE)).value !== true) {
      await $.state.set(REVIEW_PENDING, true) // QA_MODE-dan əvvəl: ikincisi alınmasa, qapı yenə bağlıdır
      await $.state.set(QA_MODE, true)
      $.ui.status('QA rejimi: fayl yazma test qovluqları ilə məhdudlaşdırılıb, testlər təsdiqdən sonra')
    }
    return next(e)
  })

  // Diff təsdiqi: yalnız insanın özünün yazdığı "təsdiq" prompt-u qapını açır. Mənbə mühərrikin
  // qoyduğu origin-dən oxunur: terminal (composer), Remote Control (bridge), VS Code/SDK host-u (sdk).
  // Başqa sessiyanın modelinin mesajı (peer-send-message), kanal relay-i, planlaşdırılmış tapşırıq,
  // bildiriş, isMeta və slash əmr prompt-ları sayılmır.
  on('prompt.submit', async ($, e, next) => {
    const fromPerson = HUMAN_ORIGINS.has(e.origin?.kind ?? '')
    const isConfirm = fromPerson && e.isMeta !== true && e.command === undefined &&
      // böyük "İ" toLowerCase()-də "i̇" (i + U+0307) olur: "TƏSDİQ" də qəbul olunsun
      CONFIRM_WORDS.has(e.text.trim().replace(/İ/g, 'i').toLowerCase())
    if (isConfirm && (await $.state.get(QA_MODE)).value === true) {
      // təsdiqlənən vəziyyət əvvəl yazılır: ikinci addım alınmasa, qapı bağlı qalır
      const root = await projectRoot($)
      const state = root === undefined ? undefined : await snapshot($, root)
      await $.state.set(CONFIRMED, state ?? ONCE)
      await $.state.set(REVIEW_PENDING, false)
      $.ui.status(state === undefined
        ? 'QA rejimi: təsdiqləndi, repo-nun vəziyyəti bilinmir: təsdiq yalnız bir işə salma üçündür'
        : 'QA rejimi: dəyişikliklər təsdiqləndi, repo dəyişməsə testləri işə salmaq olar')
    }
    return next(e)
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const reason = await shellDenial($, e.command, e.agentId)
    return reason ? { deny: denyText($.plugin.name, reason) } : next(e)
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `${$.plugin.name}: təhlükəsizlik yoxlaması xəta verdi.` },
  )

  on('tool.call', { tool: 'PowerShell' }, async ($, e, next) => {
    const reason = await shellDenial($, e.command, e.agentId)
    return reason ? { deny: denyText($.plugin.name, reason) } : next(e)
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `${$.plugin.name}: təhlükəsizlik yoxlaması xəta verdi.` },
  )

  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const reason = await writeDenial($, e.file_path, e.agentId)
    return reason ? { deny: denyText($.plugin.name, reason) } : next(e)
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `${$.plugin.name}: fayl yolu yoxlaması xəta verdi.` },
  )

  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const reason = await writeDenial($, e.file_path, e.agentId)
    return reason ? { deny: denyText($.plugin.name, reason) } : next(e)
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `${$.plugin.name}: fayl yolu yoxlaması xəta verdi.` },
  )

  on('tool.call', { tool: 'NotebookEdit' }, async ($, e, next) => {
    const reason = await writeDenial($, e.notebook_path, e.agentId)
    return reason ? { deny: denyText($.plugin.name, reason) } : next(e)
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `${$.plugin.name}: fayl yolu yoxlaması xəta verdi.` },
  )

  on('tool.call', { tool: 'Grep' }, async ($, e, next) => {
    const input = { tool: 'Grep', path: e.path, pattern: e.pattern, glob: e.glob, type: e.type, output_mode: e.output_mode } as const
    const reason = await searchDenial($, input, e.agentId)
    return reason ? { deny: denyText($.plugin.name, reason) } : next(e)
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `${$.plugin.name}: axtarış yoxlaması xəta verdi.` },
  )

  on('tool.call', { tool: 'Glob' }, async ($, e, next) => {
    const reason = await searchDenial($, { tool: 'Glob', path: e.path, pattern: e.pattern }, e.agentId)
    return reason ? { deny: denyText($.plugin.name, reason) } : next(e)
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `${$.plugin.name}: axtarış yoxlaması xəta verdi.` },
  )

  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    const reason = await readDenial($, e.file_path, e.agentId)
    return reason ? { deny: denyText($.plugin.name, reason) } : next(e)
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `${$.plugin.name}: oxuma yoxlaması xəta verdi.` },
  )

  // QA rejimində allowlist-də olmayan alət rədd olunur. MCP burada buraxılır, qərar tool.check-dədir.
  on('tool.call', async ($, e, next) => {
    const tool: string = e.tool
    const allowed = QA_TOOLS.has(tool) || tool === DETECT_TOOL_FULL || tool.startsWith(MCP_PREFIX)
    if (allowed || !(await inQaScope($, e.agentId))) return next(e)
    return {
      deny: denyText($.plugin.name, `${tool} QA rejimində bağlıdır: plugin yalnız test işi üçün lazım olan alətlərə ` +
        'icazə verir, xarici sistemlər, şəbəkə və planlaşdırma alətləri işləmir'),
    }
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `${$.plugin.name}: alət yoxlaması xəta verdi.` },
  )

  // QA rejimində MCP aləti yalnız server onu oxuma aləti (readOnlyHint) kimi işarələyibsə işləyir: Jira-dan
  // test case oxumaq olar, ticket yaratmaq, dəyişmək və məktub göndərmək olmaz. isReadOnly mühərrikin
  // tool.check-də verdiyi sahədir (bypassPermissions-da da, CLI 2.1.341-də yoxlanılıb).
  on('tool.check', async ($, e, next) => {
    const external = e.tool.startsWith(MCP_PREFIX) && e.tool !== DETECT_TOOL_FULL
    if (!external || e.isReadOnly === true || !(await inQaScope($, e.agentId))) return next(e)
    return {
      decision: 'deny',
      reason: denyText($.plugin.name, `${e.tool} QA rejimində işləmir: MCP serveri onu oxuma aləti kimi ` +
        'işarələməyib. Ticket yaratmaq, dəyişmək və göndərmək insan təsdiqi olmadan edilmir'),
    }
  }).catch(($, e, next) =>
    next.called ? next(e) : { decision: 'deny', reason: `${$.plugin.name}: MCP yoxlaması xəta verdi.` },
  )
}

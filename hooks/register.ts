import type { EngineInterface, Register } from 'claude-code'

import { detect, type Probe } from './detect'
import { commandReason, qaModeCommandReason } from './policy/commands'
import { ALLOWED_PATHS_DEFAULT } from './policy/generated'
import { checkWrite, isPlaceableSpelling, isSecret, normalize, relativeInside } from './policy/paths'

// Hook-lar Claude Code-un BÜTÜN sessiyalarında işləyir (plugin qlobaldır):
// - təhlükəli əmrlər hər yerdə bloklanır;
// - fayl yolu siyasəti yalnız QA rejimində tətbiq olunur ki, digər layihələrdə adi işə mane olmasın.
//   QA rejimi: bu sessiyada plugin-in skill-i işə salınıb, və ya çağırış qa-executor subagent-indəndir.
// Guard-lar fail-closed-dur: yoxlama xəta versə, çağırış rədd edilir (.catch).

type $ = EngineInterface

const QA_MODE = { plugin: 'qa-agent', key: 'qaMode' } as const
const EXECUTOR = 'qa-executor'
const MAX_DEPTH = 64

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

async function projectRoot($: $): Promise<string | undefined> {
  const stat = await $.fs.stat(await $.session.cwd(), { resolve: true })
  return stat.realPath === undefined ? undefined : normalize(stat.realPath)
}

/** QA rejimində yazmağa icazə yoxdursa səbəbi, varsa undefined. */
async function writeDenial($: $, target: string, agentId: string | undefined): Promise<string | undefined> {
  if (!(await inQaScope($, agentId))) return undefined
  const [real, root] = await Promise.all([placed($, target), projectRoot($)])
  const rel = real !== undefined && root !== undefined ? relativeInside(real, root) : undefined
  if (rel === undefined) return `${target}: layihə qovluğundan kənardadır və ya yolu müəyyən etmək olmur`
  switch (checkWrite(rel)) {
    case 'ok':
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
  return qaReason === undefined ? undefined
    : `QA rejimində icazəli deyil: ${qaReason}. Bu rejimdə Bash yalnız test runner-ləri (mvn, gauge, ` +
      'gradle, pytest, npm test) və yalnız-oxuyan git əmrləri üçündür; başqa əmri istifadəçi öz terminalında ' +
      'işlətməli və ya yeni sessiya açmalıdır'
}

/** QA rejimində oxumağa icazə yoxdursa səbəbi: sirr faylları; executor üçün layihədən kənar. */
async function readDenial($: $, target: string, agentId: string | undefined): Promise<string | undefined> {
  if (!(await inQaScope($, agentId))) return undefined
  const real = await placed($, target)
  if (real === undefined) return `${target}: yolu müəyyən etmək olmur`
  if (isSecret(normalize(target)) || isSecret(real)) return `${target}: sirr faylıdır`
  if (await isExecutor($, agentId)) {
    const root = await projectRoot($)
    if (root === undefined || relativeInside(real, root) === undefined) {
      return `${target}: executor layihə qovluğundan kənarı oxuya bilməz`
    }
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
    const detection = await detect(repoProbe($, root))
    return { result: detection, content: [{ type: 'text', text: JSON.stringify(detection, null, 2) }] }
  })

  // QA rejimi: plugin-in skill-i bu sessiyada işə salınanda açılır, sessiya ərzində bağlanmır
  on('skill.prompt', async ($, e, next) => {
    const isOurs = (e.source === 'plugin' && e.pluginName === $.plugin.name) ||
      e.skill.startsWith(`${$.plugin.name}:`)
    if (isOurs) {
      await $.state.set(QA_MODE, true)
      $.ui.status('QA rejimi: fayl yazma test qovluqları ilə məhdudlaşdırılıb')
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

  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    const reason = await readDenial($, e.file_path, e.agentId)
    return reason ? { deny: denyText($.plugin.name, reason) } : next(e)
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `${$.plugin.name}: oxuma yoxlaması xəta verdi.` },
  )
}

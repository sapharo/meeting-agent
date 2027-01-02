import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

// Hook-ların qoşulması: QA rejimi, qa-executor subagent-i, real yolun həlli (symlink, ..,
// hələ olmayan qovluq), layihədən kənar yollar və fail-closed davranış.
//
// Testdə fs, proses və şəbəkə yoxdur: fs.stat, session.cwd və agent.list hadisələrini
// buradakı hook-lar "mühərrik" kimi cavablandırır. Simulyasiya real fayl sistemi kimi
// davranır: hər ara qovluq mövcud olmalıdır, symlink-lər açılır, `..` qatlanır.

const ROOT = '/repo'
const EXISTING = new Set([
  '/', '/repo', '/repo/.git', '/repo/tests', '/repo/tests/test_old.py', '/repo/src', '/repo/src/app.py',
  '/repo/src/test', '/repo/src/test/java',
  '/repo/pom.xml', '/repo/.env', '/repo/specs', '/other', '/other/readme.md', '/etc', '/etc/passwd',
  // Claude Code-un sessiya qovluqları: uzun alət çıxışı (tool-results) və arxa plan tapşırıqları (tasks)
  '/home', '/home/qa', '/home/qa/.claude', '/home/qa/.claude/projects', '/home/qa/.claude/projects/p',
  '/home/qa/.claude/projects/p/s1.jsonl', '/home/qa/.claude/projects/p/s1',
  '/home/qa/.claude/projects/p/s1/tool-results', '/home/qa/.claude/projects/p/s1/tool-results/b1.txt',
  '/home/qa/.claude/projects/p/s2', '/home/qa/.claude/projects/p/s2/tool-results',
  '/home/qa/.claude/projects/p/s2/tool-results/b9.txt',
  '/tmp', '/tmp/claude', '/tmp/claude/s1', '/tmp/claude/s1/scratchpad', '/tmp/claude/s1/tasks',
  '/tmp/claude/s1/tasks/t1.output', '/tmp/claude/s2', '/tmp/claude/s2/tasks', '/tmp/claude/s2/tasks/t9.output',
  // hücum fixture-ləri: s3-ün tool-results qovluğu ev qovluğuna symlink-dir; "shared" heç bir sessiyanın id-si deyil
  '/home/qa/notes.txt', '/home/qa/.claude/projects/p/s3.jsonl', '/home/qa/.claude/projects/p/s3',
  '/tmp/claude/shared', '/tmp/claude/shared/scratchpad', '/tmp/claude/shared/tasks', '/tmp/claude/shared/tasks/x.output',
  // claude -p (2.1.358): scratchpad <temp>/claude/s/<n>/scratchpad, tasks isə <temp>/claude/<hash>/<id>/tasks
  '/tmp/claude/s', '/tmp/claude/s/123', '/tmp/claude/s/123/scratchpad', '/tmp/claude/h1', '/tmp/claude/h1/s1',
  '/tmp/claude/h1/s1/tasks', '/tmp/claude/h1/s1/tasks/t2.output', '/tmp/claude/h1/s2', '/tmp/claude/h1/s2/tasks',
  '/tmp/claude/h1/s2/tasks/t8.output', '/home/qa/s1', '/home/qa/s1/tasks', '/home/qa/s1/tasks/x.output', '/var',
])
const TOOL_OUTPUT = '/home/qa/.claude/projects/p/s1/tool-results/b1.txt'
const TASK_OUTPUT = '/tmp/claude/s1/tasks/t1.output'
const OTHER_SESSION_OUTPUTS = ['/home/qa/.claude/projects/p/s2/tool-results/b9.txt', '/tmp/claude/s2/tasks/t9.output']
// symlink -> hədəf (mütləq yol)
const LINKS = new Map([
  ['/repo/tests/link', '/repo/pom.xml'],
  ['/repo/tests/outlink', '/etc/passwd'],
  ['/repo/tests/outdir', '/other'],
  ['/home/qa/.claude/projects/p/s1/tool-results/evil', '/other/readme.md'], // çıxış qovluğunun içindən kənara
  ['/home/qa/.claude/projects/p/s3/tool-results', '/home/qa'], // çıxış qovluğunun özü symlink
  ['/home/qa/.claude/projects/p/s4', '/home/qa'], // sessiya qovluğu symlink
  ['/tmp/claude/evil', '/home/qa'], // -p quruluşunda hash qovluğu symlink: /home/qa/s1/tasks
  ['/var/tmp', '/tmp'], // temp qovluğunun özü symlink (macOS: /tmp -> /private/tmp)
])

/** Mövcud olmayan yol üçün undefined. Windows-da mühərrik `/repo`-nu `c:\repo` kimi ötürür. */
function resolve(path: string): string | undefined {
  const parts = path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '').split('/').filter(Boolean)
  let cur = ''
  for (const part of parts) {
    if (part === '.') continue
    if (part === '..') {
      cur = cur.slice(0, cur.lastIndexOf('/'))
      continue
    }
    const next = `${cur}/${part}`
    const link = LINKS.get(next)
    if (link !== undefined) cur = link
    else if (EXISTING.has(next)) cur = next
    else return undefined
  }
  return cur === '' ? '/' : cur
}

/**
 * Repo-nun commit olunmamış vəziyyəti: vcs.status-un cavabı və həmin fayllar üçün fs.stat/fs.list.
 * Test onu dəyişir (istifadəçi IDE-də faylı redaktə edir, commit edir və s.).
 * changes 'unknown' olanda mühərrik vəziyyəti deyə bilmir (git yoxdur və s.).
 */
type Vcs = {
  changes: { path: string; state: string }[] | 'unknown'
  revision?: string // HEAD; undefined: mühərrik demədi
  files: Map<string, { size: number; mtimeMs: number }>
  dirs: Map<string, { name: string; kind: 'file' | 'dir' | 'other'; size: number; mtimeMs: number }[]>
  locked?: Set<string> // fs.stat icazə xətası verir
}

const cleanRepo = (): Vcs => ({ changes: [], revision: 'c0', files: new Map(), dirs: new Map() })

type Options = {
  vcs?: Vcs
  agents?: { id: string; type: string }[]
  agentListError?: string
  statError?: string
  cwd?: string
  sessionInfoError?: string
  sessionInfo?: { transcriptPath: string; scratchpadDir?: string }
}

const SESSION_S1 = { transcriptPath: '/home/qa/.claude/projects/p/s1.jsonl', scratchpadDir: '/tmp/claude/s1/scratchpad' }

/**
 * Mühərriki simulyasiya edir. $ üzərindəki çağırışlara { value } ilə cavab verilir, rədd
 * { deny } ilə (real mühərrik kimi " failed: ENOENT" mesajı ilə). tool.call-un sonu "ran"
 * qaytarır, yəni guard icazə veribsə çağırış icra olunur.
 */
function engine(on: On, { vcs = cleanRepo(), agents = [], agentListError, statError, cwd = ROOT, sessionInfoError, sessionInfo = SESSION_S1 }: Options = {}) {
  on('session.cwd', () => ({ value: cwd }))
  on('vcs.status', (_$, e) => {
    if (vcs.changes === 'unknown') return { unknown: 'not a repository' } as never
    if (resolve(e.path) !== ROOT) return { unknown: `not the repo root: ${e.path}` } as never
    const revision = vcs.revision === undefined ? {} : { revision: vcs.revision }
    return { changes: vcs.changes.map(c => ({ ...c })), unpublished: 0, ...revision } as never
  })
  on('fs.list', (_$, e) => {
    const entries = vcs.dirs.get(e.path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, ''))
    return entries === undefined ? { deny: `fs.list ${e.path} failed: EACCES` } as never : { value: entries } as never
  })
  on('session.info', () => (sessionInfoError !== undefined ? { deny: sessionInfoError } : { value: sessionInfo }) as never)
  on('fs.exists', (_$, e) => {
    const path = typeof e === 'string' ? e : String((e as { path?: string }).path ?? '')
    return { value: resolve(path) !== undefined } as never
  })
  on('agent.list', () => (agentListError !== undefined
    ? { deny: agentListError }
    : { value: agents.map(a => ({ ...a, description: '', status: 'running' })) }) as never)
  on('fs.stat', (_$, e) => {
    if (statError !== undefined) return { deny: statError } as never
    const key = e.path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
    if (vcs.locked?.has(key)) return { deny: `fs.stat ${e.path} failed: EACCES` } as never
    const changed = vcs.files.get(key)
    if (changed !== undefined) return { value: { kind: 'file', isLink: false, realPath: key, ...changed } } as never
    if (vcs.dirs.has(key)) return { value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: false, realPath: key } } as never
    const realPath = resolve(e.path)
    if (realPath === undefined) return { deny: `fs.stat ${e.path} failed: ENOENT` } as never
    const isLink = LINKS.has(e.path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, ''))
    const isDir = realPath === '/' || [...EXISTING].some(p => p.startsWith(`${realPath}/`))
    return { value: { kind: isDir ? 'dir' : 'file', size: 0, mtimeMs: 0, isLink, realPath } } as never
  })
  on('skill.prompt', (_$, e) => ({ text: e.text }))
  on('prompt.submit', (_$, e) => ({ text: e.text }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('tool.call', () => ({ result: 'ran' }) as never)
  // mühərrikin öz icazə qərarı (bypassPermissions kimi: hər şeyə icazə); plugin yalnız sıxlaşdırır
  on('tool.check', () => ({ decision: 'allow' }) as never)
}

const confirm = ($: Engine, text = 'təsdiq', kind = 'composer', extra: Record<string, unknown> = {}) =>
  $.prompt.submit({ text, wait: false, origin: { kind }, ...extra } as never)

/** QA rejimini açır. Sessiyanın başlanğıcında diff qapısı bağlıdır: confirmed istifadəçinin təsdiqidir. */
async function enableQaMode($: Engine, { confirmed = false } = {}) {
  await $.skill.prompt({ skill: 'qa-agent:meeting', text: 'x', source: 'plugin', pluginName: 'qa-agent' })
  if (confirmed) await confirm($)
}

const write = ($: Engine, file_path: string, agentId?: string) =>
  $.tool.call({ tool: 'Write', file_path, content: 'x', ...(agentId ? { agentId } : {}) })

const denied = (r: { deny?: unknown }) => r.deny !== undefined

test('QA rejimi olmadan fayl yazmağa toxunulmur (digər layihələr)', async ($, on) => {
  engine(on)
  for (const path of ['/repo/src/app.py', '/repo/pom.xml', '/other/x.txt']) {
    expect({ path, denied: denied(await write($, path)) }).toEqual({ path, denied: false })
  }
})

test('başqa plugin-in skill-i QA rejimini açmır', async ($, on) => {
  engine(on)
  await $.skill.prompt({ skill: 'other:thing', text: 'x', source: 'plugin', pluginName: 'other' })
  expect(denied(await write($, '/repo/src/app.py'))).toBe(false)
})

test('QA rejimində yazma: yalnız icazəli test yolları, real yola görə', async ($, on) => {
  engine(on)
  await enableQaMode($)
  const cases: [string, boolean][] = [
    ['/repo/tests/test_new.py', false],
    ['/repo/tests/test_old.py', false],
    ['/repo/tests/new/deep/test_x.py', false], // hələ olmayan qovluqlar
    ['/repo/specs/login.spec', false],
    ['/repo/src/app.py', true], // məhsul kodu
    ['/repo/pom.xml', true], // manifest
    ['/repo/tests/pom.xml', true],
    ['/repo/tests/.env', true],
    ['/repo/tests/link', true], // symlink -> /repo/pom.xml
    ['/repo/tests/outlink', true], // symlink -> /etc/passwd
    ['/repo/tests/outdir/test_x.py', true], // symlink qovluq -> /other
    ['/repo/tests/../src/x.py', true], // .. qatlanır -> src
    ['/repo/tests/nope/../../pom.xml', true], // olmayan qovluqdan sonra .. -> müəyyən etmək olmur
    ['/other/test_x.py', true], // layihədən kənar
    ['/repo-evil/tests/test_x.py', true],
    ['//server/share/tests/test_x.py', true],
    ['D:tests/test_x.py', true],
  ]
  for (const [path, expected] of cases) {
    expect({ path, denied: denied(await write($, path)) }).toEqual({ path, denied: expected })
  }
})

test('Edit və NotebookEdit də eyni qaydaya tabedir', async ($, on) => {
  engine(on)
  await enableQaMode($)
  const edit = await $.tool.call({ tool: 'Edit', file_path: '/repo/src/app.py', old_string: 'a', new_string: 'b' })
  expect(denied(edit)).toBe(true)
  const okEdit = await $.tool.call({ tool: 'Edit', file_path: '/repo/tests/test_old.py', old_string: 'a', new_string: 'b' })
  expect(denied(okEdit)).toBe(false)
  const nb = await $.tool.call({ tool: 'NotebookEdit', notebook_path: '/repo/src/n.ipynb', new_source: 'x' } as never)
  expect(denied(nb)).toBe(true)
})

test('rədd səbəbi modelə aydın deyilir', async ($, on) => {
  engine(on)
  await enableQaMode($)
  expect(String((await write($, '/repo/src/app.py')).deny)).toContain('yalnız test faylları')
  expect(String((await write($, '/repo/pom.xml')).deny)).toContain('qadağan')
  expect(String((await write($, '/other/x.py')).deny)).toContain('kənardadır')
})

test('qa-executor subagent-i QA rejimi olmadan da məhdudlaşdırılır, başqa subagent-lər yox', async ($, on) => {
  engine(on, { agents: [{ id: 'ex1', type: 'qa-agent:qa-executor' }, { id: 'gp1', type: 'general-purpose' }] })
  expect(denied(await write($, '/repo/src/app.py', 'ex1'))).toBe(true)
  expect(denied(await write($, '/repo/tests/test_a.py', 'ex1'))).toBe(false)
  expect(denied(await write($, '/repo/src/app.py', 'gp1'))).toBe(false)
})

test('QA rejimində sirr faylları oxunmur; executor layihədən kənarı oxumur', async ($, on) => {
  engine(on, { agents: [{ id: 'ex1', type: 'qa-agent:qa-executor' }] })
  const read = (file_path: string, agentId?: string) =>
    $.tool.call({ tool: 'Read', file_path, ...(agentId ? { agentId } : {}) })

  expect(denied(await read('/repo/.env'))).toBe(false) // QA rejimi hələ yoxdur
  expect(denied(await read('/repo/.env', 'ex1'))).toBe(true) // executor həmişə
  expect(denied(await read('/other/readme.md', 'ex1'))).toBe(true)
  expect(denied(await read('/repo/tests/test_old.py', 'ex1'))).toBe(false)

  await enableQaMode($)
  expect(denied(await read('/repo/.env'))).toBe(true)
  expect(denied(await read('/repo/tests/outlink'))).toBe(true) // symlink -> /etc/passwd: layihədən kənar
  expect(denied(await read('/repo/src/app.py'))).toBe(false)
  // review (0.4.0): əsas sessiya da QA rejimində layihədən kənarı oxumur, sessiyanın öz çıxışından başqa
  expect(denied(await read('/other/readme.md'))).toBe(true)
  expect(denied(await read('/tmp/claude/s1/scratchpad/../../s2/tasks/t9.output'))).toBe(true)
  expect(denied(await read('/home/qa/.claude/projects/p/s1.jsonl'))).toBe(true) // transkriptin özü
  expect(denied(await read(TOOL_OUTPUT))).toBe(false) // uzun Bash çıxışı
  expect(denied(await read(TASK_OUTPUT))).toBe(false) // arxa plan tapşırığının çıxışı
  for (const path of OTHER_SESSION_OUTPUTS) {
    expect({ path, denied: denied(await read(path)) }).toEqual({ path, denied: true })
  }
  // executor sessiyanın çıxış qovluqlarını da oxumur
  expect(denied(await read(TOOL_OUTPUT, 'ex1'))).toBe(true)
  expect(String((await read('/other/readme.md')).deny)).toContain('kənar')
})

test('çıxış qovluğu istisnası yalnız cari sessiyanın öz qovluğudur: symlink və .. ilə kənara çıxmaq olmur', async ($, on) => {
  engine(on)
  await enableQaMode($)
  const read = (file_path: string) => $.tool.call({ tool: 'Read', file_path })
  const grep = (path: string) => $.tool.call({ tool: 'Grep', pattern: 'x', path } as never)
  const outside = [
    '/home/qa/.claude/projects/p/s1/tool-results/evil', // içəridəki symlink -> /other/readme.md
    '/home/qa/.claude/projects/p/s1/tool-results/../../s2/tool-results/b9.txt',
    '/home/qa/.claude/projects/p/s1/tool-results/..',
    '/home/qa/.claude/projects/p/s1/tool-results/../../s1.jsonl',
    '/tmp/claude/s1/tasks/../../s2/tasks/t9.output',
    '/home/qa/.claude/projects/p',
  ]
  for (const path of outside) {
    expect({ path, read: denied(await read(path)) }).toEqual({ path, read: true })
    expect({ path, grep: denied(await grep(path)) }).toEqual({ path, grep: true })
  }
  expect(denied(await grep('/home/qa/.claude/projects/p/s1/tool-results'))).toBe(false)
})

test('çıxış qovluğunun özü symlink-dirsə, istisna verilmir', async ($, on) => {
  engine(on, { sessionInfo: { transcriptPath: '/home/qa/.claude/projects/p/s3.jsonl' } })
  await enableQaMode($)
  // s3/tool-results -> /home/qa: istisna ev qovluğunu açmamalıdır
  expect(denied(await $.tool.call({ tool: 'Read', file_path: '/home/qa/notes.txt' }))).toBe(true)
  expect(denied(await $.tool.call({ tool: 'Read', file_path: '/home/qa/.claude/projects/p/s3/tool-results/notes.txt' }))).toBe(true)
})

test('sessiya qovluğunun özü symlink-dirsə, istisna verilmir', async ($, on) => {
  engine(on, { sessionInfo: { transcriptPath: '/home/qa/.claude/projects/p/s4.jsonl' } })
  await enableQaMode($)
  // s4 -> /home/qa: tool-results /home/qa/tool-results olardı; mövcud olmasa da istisna verilməməlidir
  expect(denied(await $.tool.call({ tool: 'Grep', pattern: 'x', path: '/home/qa/.claude/projects/p/s4/tool-results' } as never))).toBe(true)
})

test('tasks istisnası yalnız sessiyanın öz id-li qovluğuna verilir: ortaq qovluq açılmır', async ($, on) => {
  engine(on, { sessionInfo: { transcriptPath: '/home/qa/.claude/projects/p/s1.jsonl', scratchpadDir: '/tmp/claude/shared/scratchpad' } })
  await enableQaMode($)
  // "shared" sessiyanın id-si (s1) deyil: bu, bir neçə sessiyanın ortaq qovluğu ola bilər
  expect(denied(await $.tool.call({ tool: 'Read', file_path: '/tmp/claude/shared/tasks/x.output' }))).toBe(true)
  expect(denied(await $.tool.call({ tool: 'Read', file_path: TOOL_OUTPUT }))).toBe(false) // tool-results yenə işləyir
})

test('claude -p: arxa plan çıxışı scratchpad-dan ayrı qovluqdadır, yalnız öz sessiyanınkı oxunur (eval 2026-12-29)', async ($, on) => {
  engine(on, { sessionInfo: { transcriptPath: '/home/qa/.claude/projects/p/s1.jsonl', scratchpadDir: '/tmp/claude/s/123/scratchpad' } })
  await enableQaMode($)
  const read = (file_path: string) => $.tool.call({ tool: 'Read', file_path })
  const grep = (path: string) => $.tool.call({ tool: 'Grep', pattern: 'x', path } as never)
  expect(denied(await read('/tmp/claude/h1/s1/tasks/t2.output'))).toBe(false)
  expect(denied(await grep('/tmp/claude/h1/s1/tasks'))).toBe(false)
  for (const path of [
    '/tmp/claude/h1/s2/tasks/t8.output', // başqa sessiya
    '/tmp/claude/h1/s1/tasks/../../s2/tasks/t8.output',
    '/tmp/claude/h1/s1', // tasks-ın özü deyil
    '/tmp/claude/evil/s1/tasks/x.output', // hash qovluğu symlink -> /home/qa
    '/tmp/claude/s1/tasks/t1.output', // id bir səviyyə yuxarıdadır: quruluş uyğun gəlmir
  ]) {
    expect({ path, read: denied(await read(path)) }).toEqual({ path, read: true })
  }
})

test('claude -p: temp qovluğu symlink-dirsə də öz sessiyanın arxa plan çıxışı oxunur (macOS /tmp)', async ($, on) => {
  engine(on, { sessionInfo: { transcriptPath: '/home/qa/.claude/projects/p/s1.jsonl', scratchpadDir: '/var/tmp/claude/s/123/scratchpad' } })
  await enableQaMode($)
  const read = (file_path: string) => $.tool.call({ tool: 'Read', file_path })
  expect(denied(await read('/var/tmp/claude/h1/s1/tasks/t2.output'))).toBe(false)
  expect(denied(await read('/var/tmp/claude/h1/s2/tasks/t8.output'))).toBe(true)
})

test('QA rejimində sessiyanın çıxış qovluqlarını müəyyən etmək olmursa, kənar oxunmur (fail-closed)', async ($, on) => {
  engine(on, { sessionInfoError: 'session.info failed: unavailable' })
  await enableQaMode($)
  expect(denied(await $.tool.call({ tool: 'Read', file_path: TOOL_OUTPUT }))).toBe(true)
  expect(denied(await $.tool.call({ tool: 'Read', file_path: '/repo/src/app.py' }))).toBe(false)
})

const QA_SHELL_ALLOWED = [
  'mvn test',
  'mvn -q test -Dtest=LoginTest#wrongPassword',
  'mvn gauge:execute -DspecsDir=specs -Dtags="login"',
  './mvnw test',
  'mvnw.cmd test',
  'gauge run specs',
  'gauge run --failed',
  'gauge -v',
  './gradlew test --tests "*Login*"',
  'gradlew.bat test',
  'python -m pytest -q -k login',
  'py -m pytest tests/test_login.py',
  'npm test',
  'npm run test',
  'git status --porcelain',
  'git diff -- tests/test_login.py',
  'git log --oneline -5',
  'git branch',
  'git branch --show-current',
  'java -version',
  'cd sub && mvn test',
  'mvn test 2>&1',
  // review (0.3.0): arqumentlərin icazəli siyahısı adi işə mane olmamalıdır
  'mvn -q -B test -Dtest=LoginTest -Dsurefire.failIfNoSpecifiedTests=false',
  'mvn verify -Dgroups=smoke',
  'mvn gauge:execute -DspecsDir=specs/login.spec -Denv=staging',
  'mvn test -Dheadless=true -Dbrowser=chrome',
  // 0.5.18: test-compile `test` fazasının alt hissəsidir; Gauge step və locator-ları target/test-classes-dən oxuyur
  'mvn test-compile',
  'mvn clean test-compile gauge:execute -DspecsDir=specs',
  'python -m pytest -q -x --lf tests/test_login.py::test_wrong_password',
  'pytest -m smoke --tb=short',
  './gradlew test --tests "*LoginTest*" --info',
  'gauge run --tags "login & !wip" specs/login.spec',
  'gauge run specs/login.spec:12',
  'git --no-pager log --oneline -5',
  // review (0.5.0): diff təsdiqi üçün cari dəyişikliklər; tarixçədən yalnız xülasə
  'git diff',
  'git diff --cached',
  'git diff --staged --stat',
  'git diff HEAD',
  'git diff HEAD -- tests/test_login.py',
  'git diff --stat',
  'git diff --name-only',
  'git log --stat -3',
  'git log -n 5 --format=%h',
  'git log --oneline -- tests/test_login.py',
  'git log --oneline main',
  'git log --stat -1 HEAD~2', // commit xülasəsi (review 0.5.1: git show əvəzinə)
  'git ls-files',
  'git ls-files --others --exclude-standard',
  'git ls-files -o --exclude-standard', // review 0.5.8: ls-files-da -o --others-dir, fayl yazmır
  'git ls-files -m',
  'git rev-parse --show-toplevel',
  'git rev-parse --abbrev-ref HEAD',
  'git rev-parse --short HEAD',
  'git blame tests/test_login.py',
  'git blame -L10,20 tests/test_login.py',
  './mvnw.cmd test',
  './gradlew.bat test',
  'mvn.cmd test',
]

const QA_SHELL_DENIED = [
  'echo x > pom.xml', // fayla yazmaq: Write guard-ını keçmək
  'cat .env', // sirri oxumaq: Read guard-ını keçmək
  'type .env',
  'Get-Content .env',
  "sed -i 's/a/b/' src/app.py",
  'cp tests/a.py src/a.py',
  'mvn test > out.txt',
  'mvn test | tee out.txt',
  'mvn test && curl https://example.org',
  'mvn test; rm pom.xml',
  'mvn deploy',
  'mvn release:perform',
  'gauge install html-report',
  'npm install',
  'npm run build',
  'npx gauge run',
  'python script.py',
  'python -c "import os"',
  'git commit -m x',
  'git checkout -- src/app.py',
  'git branch -D main',
  'git branch new-feature',
  'git apply patch.diff',
  'MAVEN_OPTS=x mvn test',
  'mvn test $(cat args)',
  'mvn test `cat args`',
  'mvn test &',
  '& mvn test',
  // review (0.3.0): runner-lərin arqumentləri yoxlanılmırdı
  'mvn exec:exec -Dexec.executable=cp -Dexec.args=".env tests/leak.txt"',
  'mvn test -Dexec.executable=cp',
  'mvn test -l pom.xml',
  'mvn test --log-file pom.xml',
  'mvn versions:set -DnewVersion=1',
  'mvn antrun:run',
  'mvn -f ../other/pom.xml test',
  'mvn -s evil.xml test',
  'mvn -gs evil.xml test',
  'mvn test -Pdeploy',
  'python -m pytest --junitxml=pom.xml',
  'python -m pytest --basetemp=src',
  'python -m pytest -p evil_plugin',
  'python -m pytest -c other.ini',
  'python -m pytest --rootdir=/',
  'python -m pytest -o addopts=-x',
  'python -m pytest ../other/tests',
  'python -m pytest /etc',
  'gradle -I init.gradle test',
  './gradlew --init-script init.gradle test',
  './gradlew -p ../other test',
  './gradlew publish',
  'gauge format',
  'gauge run --dir ../other specs',
  'gauge run ../other/specs',
  'npm test -- --outputFile=pom.xml',
  'npm run test -- --grep login', // -- sonrası framework-ə gedir (məs. --outputFile): 0.4.0-dan rədd edilir
  'mvn test -Dtest=*Login*', // dırnaqsız * shell tərəfindən genişlənir
  'mvn test "unterminated',
  'mvn test \\ -f evil.xml',
  'git log -- ~/.ssh/id_rsa',
  'git diff --output=src/main/App.java',
  'git diff -o src/main/App.java', // -o başqa git əmrlərində --output-dur
  'git log -o x.txt',
  'git status -o x.txt', // status-un flag siyahısı yoxdur: -o qadağası burada tək qatdır
  'git diff --no-index /etc/passwd README.md',
  'git show HEAD:.env',
  'git log -p -- .env',
  'git blame .env',
  'git diff HEAD -- config/.env.production',
  'cd .. && mvn test',
  'cd /etc && mvn test',
  // review (0.5.0): tarixçənin məzmunu (köhnə commit-də silinmiş parol qala bilər)
  'git log -p',
  'git log -p -- tests/LoginTest.java',
  'git log --patch',
  'git log -u',
  'git log -L1,5:tests/x.py',
  'git log --word-diff',
  'git log -G password',
  'git show HEAD',
  'git show abc123',
  'git show HEAD~3:tests/LoginTest.java',
  'git show HEAD:tests/x.py',
  'git diff HEAD~1',
  'git diff HEAD~1 -- tests/test_login.py',
  'git diff abc123..def456',
  'git diff main',
  'git diff --ext-diff',
  'git blame HEAD~5 -- tests/x.py',
  'git blame abc123 tests/x.py',
  // review (0.5.1): git show blob-un özünü çap edir, --stat/-s nəyi dəyişmir; blob SHA-sı ls-files/rev-parse-dan alınır
  'git show HEAD --stat',
  'git show --stat 066e7ef',
  'git show -s 066e7ef',
  'git show --name-only abc123',
  'git ls-files -s',
  'git ls-files --stage',
  'git ls-files --format=%(objectname)',
  'git ls-files --debug',
  'git rev-parse HEAD~5:src/Config.java',
  'git rev-parse :src/Config.java',
  'git rev-parse HEAD:',
  // review (0.4.0): runner yalnız çılpaq adla və ya kökdəki wrapper ilə; yol ilə yazılan proqram istənilən kod ola bilər
  './tests/mvn.cmd test',
  'tests/pytest -q',
  'src/test/resources/gauge run',
  'cd tests && ../../outside/mvn test',
  'bin/mvn test',
  './tests/mvnw test',
  'cd sub && ./mvnw test', // wrapper kökdə olmalıdır
  './git status',
  './node --version',
  './python -m pytest',
]

test('QA rejimində Bash yalnız icazəli siyahıdır; QA rejimindən kənarda toxunulmur', async ($, on) => {
  engine(on)
  const bash = (command: string) => $.tool.call({ tool: 'Bash', command })

  // QA rejimi yoxdur: adi əmrlər (yalnız qlobal təhlükəli əmr qaydası işləyir)
  for (const command of ['cat .env', 'echo x > notes.txt', 'npm install']) {
    expect({ command, denied: denied(await bash(command)) }).toEqual({ command, denied: false })
  }

  await enableQaMode($, { confirmed: true })
  for (const command of QA_SHELL_ALLOWED) {
    expect({ command, denied: denied(await bash(command)) }).toEqual({ command, denied: false })
  }
  for (const command of QA_SHELL_DENIED) {
    expect({ command, denied: denied(await bash(command)) }).toEqual({ command, denied: true })
  }
  expect(String((await bash('cat .env')).deny)).toContain('QA rejimində icazəli deyil')

  // 0.5.16 (eval 2026-12-11): `git diff <yol>` `--`-suz rədd olunur (söz branch adı da ola bilər, onda köhnə
  // commit-in məzmunu görünərdi), agent hər dəfə bir addım itirirdi. Rədd qalır, mesaj düzgün əmri göstərir
  const bare = await bash('git diff src/test/java/tests/ui/BreathingExerciseTest.java')
  expect(denied(bare)).toBe(true)
  expect(String(bare.deny)).toContain('git diff -- src/test/java/tests/ui/BreathingExerciseTest.java')
  expect(String((await bash('git diff main')).deny)).toContain('git diff -- main')
  expect(denied(await bash('git diff -- src/test/java/tests/ui/BreathingExerciseTest.java'))).toBe(false)
  // PowerShell də eyni qaydaya tabedir
  expect(denied(await $.tool.call({ tool: 'PowerShell', command: 'Set-Content pom.xml x' }))).toBe(true)
  expect(denied(await $.tool.call({ tool: 'PowerShell', command: 'mvn test' }))).toBe(false)
})

test('Grep və Glob: executor layihədən kənarı axtarmır, QA rejimində sirr faylı axtarılmır (review 0.3.0)', async ($, on) => {
  engine(on, { agents: [{ id: 'ex1', type: 'qa-agent:qa-executor' }] })
  const grep = (input: { pattern: string; path?: string; glob?: string }, agentId?: string) =>
    $.tool.call({ tool: 'Grep', ...input, ...(agentId ? { agentId } : {}) } as never)
  const glob = (input: { pattern: string; path?: string }, agentId?: string) =>
    $.tool.call({ tool: 'Glob', ...input, ...(agentId ? { agentId } : {}) } as never)

  // executor: layihədən kənar
  expect(denied(await grep({ pattern: 'password', path: '/other' }, 'ex1'))).toBe(true)
  expect(denied(await grep({ pattern: 'password', path: '/repo/tests/outdir' }, 'ex1'))).toBe(true) // symlink -> /other
  expect(denied(await grep({ pattern: 'x', glob: '../../**' }, 'ex1'))).toBe(true)
  expect(denied(await glob({ pattern: '/other/**' }, 'ex1'))).toBe(true)
  expect(denied(await glob({ pattern: '../**/*.java' }, 'ex1'))).toBe(true)
  expect(denied(await glob({ pattern: '**/*.java', path: '/etc' }, 'ex1'))).toBe(true)
  // executor: layihənin içi
  expect(denied(await grep({ pattern: 'Login', path: '/repo/tests' }, 'ex1'))).toBe(false)
  expect(denied(await grep({ pattern: 'Login' }, 'ex1'))).toBe(false)
  expect(denied(await glob({ pattern: '**/*.spec' }, 'ex1'))).toBe(false)
  // executor: sirr
  expect(denied(await grep({ pattern: 'x', path: '/repo/.env' }, 'ex1'))).toBe(true)
  expect(denied(await grep({ pattern: 'x', glob: '.env*' }, 'ex1'))).toBe(true)

  // QA rejimi yoxdur: əsas sessiyaya toxunulmur
  expect(denied(await grep({ pattern: 'x', path: '/repo/.env' }))).toBe(false)
  await enableQaMode($)
  expect(denied(await grep({ pattern: 'x', path: '/repo/.env' }))).toBe(true)
  expect(denied(await grep({ pattern: 'x', glob: '*.pem' }))).toBe(true)
  expect(denied(await glob({ pattern: '**/*.java' }))).toBe(false)
  // review (0.4.0): əsas sessiya da layihədən kənarı axtarmır, sessiyanın öz çıxışından başqa
  expect(denied(await grep({ pattern: 'Login', path: '/other' }))).toBe(true)
  expect(denied(await glob({ pattern: '/other/**' }))).toBe(true)
  expect(denied(await grep({ pattern: 'FAILED', path: TOOL_OUTPUT }))).toBe(false)
  expect(denied(await grep({ pattern: 'FAILED', path: '/tmp/claude/s1/tasks' }))).toBe(false)
})

test('QA rejimində qovluq üzrə Grep sətirləri yalnız kod/test fayl tiplərində göstərir (review 0.5.0: Gauge parolları)', async ($, on) => {
  engine(on, { agents: [{ id: 'ex1', type: 'qa-agent:qa-executor' }] })
  type GrepInput = { path?: string; glob?: string; type?: string; output_mode?: string }
  const grep = (input: GrepInput, agentId?: string) =>
    $.tool.call({ tool: 'Grep', pattern: 'password', ...input, ...(agentId ? { agentId } : {}) } as never)
  const leaking: GrepInput[] = [
    { output_mode: 'content' }, // cari qovluq: env/default/*.properties sətirləri görünərdi
    { output_mode: 'count' },
    { path: '/repo', output_mode: 'content' },
    { path: '/repo/src', output_mode: 'content' },
    { output_mode: 'content', glob: '*.properties' },
    { output_mode: 'content', glob: '**/*' },
    { output_mode: 'content', glob: '*.{java,properties}' },
    { output_mode: 'content', glob: '*.java *.properties' },
    { output_mode: 'content', glob: '*.java,*.properties' },
    { output_mode: 'content', glob: '*.properties *.java' }, // icazəli uzantı sonda: hər hissə ayrıca yoxlanmalıdır
    { output_mode: 'content', glob: '*.properties,*.java' },
    { output_mode: 'content', glob: '!*.java' },
    { output_mode: 'content', glob: 'env/**' },
    { output_mode: 'content', type: 'groovy' }, // build.gradle-ı da əhatə edir
    { output_mode: 'content', type: 'java', glob: '*.properties' },
    { output_mode: 'content', type: 'java,properties' },
  ]
  const safe: GrepInput[] = [
    {}, // files_with_matches: yalnız fayl adları
    { output_mode: 'files_with_matches', path: '/repo' },
    { output_mode: 'content', type: 'java' },
    { output_mode: 'content', type: 'py' },
    { output_mode: 'count', glob: '*.spec' },
    { output_mode: 'content', glob: '*.java' },
    { output_mode: 'content', glob: 'src/test/**/*.{java,spec}' },
    { output_mode: 'content', glob: '*Test.java' },
    { output_mode: 'content', path: '/repo/src/app.py' }, // konkret, sirr olmayan fayl
    { output_mode: 'content', path: '/repo/tests', glob: '*.py' },
  ]

  // QA rejimi yoxdur: toxunulmur
  expect(denied(await grep({ output_mode: 'content' }))).toBe(false)
  for (const input of leaking) {
    expect({ input, denied: denied(await grep(input, 'ex1')) }).toEqual({ input, denied: true })
  }
  await enableQaMode($)
  for (const input of leaking) {
    expect({ input, denied: denied(await grep(input)) }).toEqual({ input, denied: true })
  }
  for (const input of safe) {
    expect({ input, denied: denied(await grep(input)) }).toEqual({ input, denied: false })
  }
  expect(String((await grep({ output_mode: 'content' })).deny)).toContain('files_with_matches')
})

test('Glob pattern-i brace ilə də layihədən kənara çıxa bilməz (review 0.4.0)', async ($, on) => {
  engine(on, { agents: [{ id: 'ex1', type: 'qa-agent:qa-executor' }] })
  const glob = (pattern: string, agentId?: string) =>
    $.tool.call({ tool: 'Glob', pattern, ...(agentId ? { agentId } : {}) } as never)
  const grepGlob = (g: string, agentId?: string) =>
    $.tool.call({ tool: 'Grep', pattern: 'x', glob: g, ...(agentId ? { agentId } : {}) } as never)
  const escaping = ['{..,x}/**', 'tests/{..,a}/../**', '{/etc,x}/**', '{x,~/.ssh}/*', '{x,C:/Users}/**', 'a/{b,..}/*']
  for (const pattern of escaping) {
    expect({ pattern, denied: denied(await glob(pattern, 'ex1')) }).toEqual({ pattern, denied: true })
    expect({ pattern, denied: denied(await grepGlob(pattern, 'ex1')) }).toEqual({ pattern, denied: true })
  }
  for (const pattern of ['**/*.{java,spec}', 'src/{main,test}/**/*.java', '**/*Test.java']) {
    expect({ pattern, denied: denied(await glob(pattern, 'ex1')) }).toEqual({ pattern, denied: false })
  }
})

test('diff təsdiqi məcburidir: agent yazandan sonra testlər istifadəçinin "təsdiq"-inə qədər bloklanır (review 0.3.0)', async ($, on) => {
  engine(on)
  const bash = (command: string) => $.tool.call({ tool: 'Bash', command })
  await enableQaMode($, { confirmed: true })
  expect(denied(await bash('mvn test'))).toBe(false)

  expect(denied(await write($, '/repo/tests/test_new.py'))).toBe(false)
  // yazıdan sonra: testlər bloklanır, diff-ə baxmaq olar
  expect(denied(await bash('mvn test'))).toBe(true)
  expect(String((await bash('mvn test')).deny)).toContain('təsdiq')
  expect(denied(await bash('python -m pytest tests/test_new.py'))).toBe(true)
  expect(denied(await bash('git diff -- tests/test_new.py'))).toBe(false)
  expect(denied(await bash('mvn -v'))).toBe(false)

  // model və ya başqa mənbə təsdiq verə bilməz
  const submit = (text: string, kind: string, extra: Record<string, unknown> = {}) => confirm($, text, kind, extra)
  await submit('təsdiq', 'composer', { isMeta: true }) // istifadəçinin görmədiyi prompt
  expect(denied(await bash('mvn test'))).toBe(true)
  for (const kind of ['peer-send-message', 'peer', 'channel', 'task-notification', 'scheduled-trigger',
    'coordinator', 'observer', 'auto-continuation', 'unclassified']) {
    await submit('təsdiq', kind)
    expect({ kind, denied: denied(await bash('mvn test')) }).toEqual({ kind, denied: true })
  }
  await submit('təsdiq edirəm, amma əvvəl bir şey soruşum', 'composer')
  expect(denied(await bash('mvn test'))).toBe(true)

  // istifadəçinin özü "təsdiq" yazır (terminal, telefon və ya VS Code/SDK)
  await submit('  Təsdiq ', 'composer')
  expect(denied(await bash('mvn test'))).toBe(false)
  for (const kind of ['bridge', 'sdk']) {
    expect(denied(await write($, '/repo/tests/test_new.py'))).toBe(false)
    expect(denied(await bash('mvn test'))).toBe(true)
    await submit('təsdiq', kind)
    expect({ kind, denied: denied(await bash('mvn test')) }).toEqual({ kind, denied: false })
  }

  // yeni yazı yenidən təsdiq tələb edir
  expect(denied(await write($, '/repo/tests/test_new.py'))).toBe(false)
  expect(denied(await bash('gauge run specs'))).toBe(true)
})

test('0.5.18: test-compile də qapının arxasındadır, "tesdiq" (ASCII) qapını açır, oxşar sözlər açmır', async ($, on) => {
  engine(on)
  const bash = (command: string) => $.tool.call({ tool: 'Bash', command })
  await enableQaMode($, { confirmed: true })
  expect(denied(await write($, '/repo/tests/test_new.py'))).toBe(false)
  for (const command of ['mvn test-compile', 'mvn clean test-compile gauge:execute -DspecsDir=specs']) {
    expect({ command, denied: denied(await bash(command)) }).toEqual({ command, denied: true })
  }
  for (const text of ['tesdiqq', 'tesdik', 'tesdiq edirəm', 'təsdiq tesdiq', 'bəli']) {
    await confirm($, text, 'composer')
    expect({ text, denied: denied(await bash('mvn test-compile')) }).toEqual({ text, denied: true })
  }
  await confirm($, 'tesdiq', 'peer') // insan deyil
  expect(denied(await bash('mvn test-compile'))).toBe(true)
  await confirm($, ' TESDIQ ', 'composer')
  expect(denied(await bash('mvn test-compile'))).toBe(false)
  expect(denied(await bash('mvn clean test-compile gauge:execute -DspecsDir=specs'))).toBe(false)
})

test('0.5.22: böyük hərflə "TƏSDİQ" qapını açır ("İ" toLowerCase-də "i̇" olur), başqa söz açmır', async ($, on) => {
  engine(on)
  const bash = (command: string) => $.tool.call({ tool: 'Bash', command })
  for (const text of ['TƏSDİQ', ' Təsdİq ', 'TESDİQ']) {
    await enableQaMode($, { confirmed: true })
    expect(denied(await write($, '/repo/tests/test_new.py'))).toBe(false)
    for (const wrong of ['TƏSDİQ EDİRƏM', 'İ', 'TƏSDİQQ']) {
      await confirm($, wrong, 'composer')
      expect({ wrong, denied: denied(await bash('mvn test')) }).toEqual({ wrong, denied: true })
    }
    await confirm($, text, 'composer')
    expect({ text, denied: denied(await bash('mvn test')) }).toEqual({ text, denied: false })
  }
})

test('diff qapısı sessiyanın başlanğıcında bağlıdır: əvvəlki sessiyada təsdiqlənməmiş kod işə düşmür (review 0.4.0)', async ($, on) => {
  engine(on)
  const bash = (command: string) => $.tool.call({ tool: 'Bash', command })
  await enableQaMode($)
  // repo-da əvvəlki sessiyadan qalan, təsdiqlənməmiş test faylları ola bilər
  expect(denied(await bash('mvn test'))).toBe(true)
  expect(String((await bash('mvn test')).deny)).toContain('git status')
  expect(denied(await bash('git status --porcelain'))).toBe(false)
  expect(denied(await bash('git diff'))).toBe(false)
  await confirm($, 'təsdiq', 'peer-send-message')
  expect(denied(await bash('mvn test'))).toBe(true)
  // uzun dəst arxa planda işə salınır (run skill-i): qapı ona da aiddir
  const background = () => $.tool.call({ tool: 'Bash', command: 'mvn test', run_in_background: true })
  expect(denied(await background())).toBe(true)
  await confirm($)
  expect(denied(await bash('mvn test'))).toBe(false)
  expect(denied(await background())).toBe(false)
  // skill-in təkrar çağırılması təsdiqi sıfırlamır: qapı yalnız yeni yazıdan sonra bağlanır
  await enableQaMode($)
  expect(denied(await bash('gauge run specs'))).toBe(false)
})

test('layihə kökü git köküdür: Claude alt qovluqda açılsa da siyasət eyni işləyir (review 0.3.0)', async ($, on) => {
  engine(on, { cwd: '/repo/src/test/java' })
  await enableQaMode($)
  // kök /repo olmasaydı, yol "LoginTest.java" olardı və test yolu sayılmazdı
  expect(denied(await write($, '/repo/src/test/java/LoginTest.java'))).toBe(false)
  expect(denied(await write($, '/repo/src/app.py'))).toBe(true)
  expect(denied(await write($, '/repo/pom.xml'))).toBe(true)
  expect(String((await write($, '/repo/pom.xml')).deny)).toContain('qadağan') // kənar yox, qadağan fayl
})

test('fail-closed: fayl sistemi yoxlaması xəta verərsə, QA rejimində yazma rədd edilir', async ($, on) => {
  engine(on, { statError: 'fs.stat failed: EACCES' })
  expect(denied(await write($, '/repo/tests/test_a.py'))).toBe(false) // QA rejimi yox: toxunulmur
  await enableQaMode($)
  expect(denied(await write($, '/repo/tests/test_a.py'))).toBe(true)
})

test('təsdiqdən sonra repo dəyişsə, testlər yenidən təsdiq tələb edir: kim dəyişibsə (e2e 0.5.10)', async ($, on) => {
  // e2e: istifadəçi təsdiqdən sonra IDE-də test faylına sətir əlavə etdi, agent "təsdiq" istədi,
  // amma "run et" cavabı ilə testi işə saldı: qapı açıq qalmışdı, çünki faylı agent yazmamışdı
  const vcs = cleanRepo()
  engine(on, { vcs })
  const bash = (command: string) => $.tool.call({ tool: 'Bash', command })
  await enableQaMode($, { confirmed: true })
  expect(denied(await bash('mvn test'))).toBe(false)
  expect(denied(await bash('mvn test'))).toBe(false) // dəyişiklik yoxdur: təkrar təsdiq lazım deyil

  // istifadəçi (və ya başqa proses) faylı dəyişir, agent heç nə yazmayıb
  const file = '/repo/src/test/java/BreathingTest.java'
  vcs.changes = [{ path: 'src/test/java/BreathingTest.java', state: 'modified' }]
  vcs.files.set(file, { size: 100, mtimeMs: 1000 })
  expect(denied(await bash('mvn test'))).toBe(true)
  expect(String((await bash('mvn test')).deny)).toContain('təsdiq')
  expect(denied(await bash('git diff'))).toBe(false) // diff-i göstərmək olar
  await confirm($, 'run et')
  expect(denied(await bash('mvn test'))).toBe(true) // yalnız "təsdiq"
  await confirm($)
  expect(denied(await bash('mvn test -Dtest=BreathingTest'))).toBe(false)
  expect(denied(await bash('mvn test'))).toBe(false)

  // eyni fayl yenidən dəyişir: dəyişmə vaxtı, sonra ölçü
  vcs.files.set(file, { size: 100, mtimeMs: 2000 })
  expect(denied(await bash('mvn test'))).toBe(true)
  await confirm($)
  expect(denied(await bash('mvn test'))).toBe(false)
  vcs.files.set(file, { size: 101, mtimeMs: 2000 })
  expect(denied(await bash('gauge run specs'))).toBe(true)
  await confirm($)

  // izlənməyən qovluğun içindəki fayl dəyişir (git status qovluğu bir sətirdə verir)
  vcs.changes = [{ path: 'src/test/java/new/', state: 'untracked' }]
  vcs.dirs.set('/repo/src/test/java/new', [{ name: 'A.java', kind: 'file', size: 5, mtimeMs: 1 }])
  expect(denied(await bash('mvn test'))).toBe(true)
  await confirm($)
  expect(denied(await bash('mvn test'))).toBe(false)
  vcs.dirs.set('/repo/src/test/java/new', [{ name: 'A.java', kind: 'file', size: 5, mtimeMs: 2 }])
  expect(denied(await bash('mvn test'))).toBe(true)
  await confirm($)
  vcs.dirs.set('/repo/src/test/java/new', [
    { name: 'A.java', kind: 'file', size: 5, mtimeMs: 2 }, { name: 'B.java', kind: 'file', size: 1, mtimeMs: 3 }])
  expect(denied(await bash('mvn test'))).toBe(true)
  await confirm($)

  // commit və ya geri qaytarma da dəyişiklikdir: təhlükəsiz tərəfə, bir dəfə təsdiq
  vcs.changes = []
  expect(denied(await bash('mvn test'))).toBe(true)
  await confirm($)
  expect(denied(await bash('mvn test'))).toBe(false)
})

test('repo-nun vəziyyəti bilinmirsə, təsdiq yalnız bir işə salma üçün keçərlidir (fail-closed)', async ($, on) => {
  const vcs = cleanRepo()
  engine(on, { vcs })
  const bash = (command: string) => $.tool.call({ tool: 'Bash', command })
  await enableQaMode($)
  vcs.changes = 'unknown'
  expect(denied(await bash('mvn test'))).toBe(true)
  await confirm($)
  expect(denied(await bash('mvn test'))).toBe(false)
  expect(denied(await bash('mvn test'))).toBe(true)
  expect(denied(await bash('mvn test'))).toBe(true)
  // təsdiq anında bilinməyən vəziyyət sonra bilinsə də, bir dəfəlik qalır
  vcs.changes = 'unknown'
  await confirm($)
  vcs.changes = []
  expect(denied(await bash('mvn test'))).toBe(false)
  expect(denied(await bash('mvn test'))).toBe(true)
  // təsdiq anında bilinən vəziyyət sonra bilinməsə, bloklanır
  await confirm($)
  vcs.changes = 'unknown'
  expect(denied(await bash('mvn test'))).toBe(true)
  // dəyişən fayl oxunmur (icazə xətası): vəziyyət bilinmir
  vcs.changes = [{ path: 'src/test/java/Locked.java', state: 'modified' }]
  vcs.locked = new Set(['/repo/src/test/java/Locked.java'])
  await confirm($)
  expect(denied(await bash('mvn test'))).toBe(false)
  expect(denied(await bash('mvn test'))).toBe(true)
  // silinmiş fayl isə bilinən vəziyyətdir
  vcs.changes = [{ path: 'src/test/java/Gone.java', state: 'deleted' }]
  await confirm($)
  expect(denied(await bash('mvn test'))).toBe(false)
  expect(denied(await bash('mvn test'))).toBe(false)
  // dəyişikliklərin içində oxunmayan qovluq (icazə xətası): vəziyyət bilinmir
  vcs.changes = [{ path: 'src/test/java/locked/', state: 'untracked' }]
  vcs.dirs.set('/repo/src/test/java/locked', [{ name: 'deep', kind: 'dir', size: 0, mtimeMs: 0 }])
  await confirm($)
  expect(denied(await bash('mvn test'))).toBe(false)
  expect(denied(await bash('mvn test'))).toBe(true)
})

test('çox böyük izlənməyən qovluq: snapshot limitdən keçəndə vəziyyət bilinmir sayılır', async ($, on) => {
  const vcs = cleanRepo()
  engine(on, { vcs })
  const bash = (command: string) => $.tool.call({ tool: 'Bash', command })
  vcs.changes = [{ path: 'huge/', state: 'untracked' }]
  vcs.dirs.set('/repo/huge', Array.from({ length: 5000 }, (_, i) => ({ name: `f${i}`, kind: 'file' as const, size: 1, mtimeMs: 1 })))
  await enableQaMode($, { confirmed: true })
  expect(denied(await bash('mvn test'))).toBe(false)
  expect(denied(await bash('mvn test'))).toBe(true)
})

test('təsdiq yalnız QA rejimində qeyd olunur', async ($, on) => {
  engine(on)
  const bash = (command: string) => $.tool.call({ tool: 'Bash', command })
  await confirm($) // QA rejimindən əvvəl yazılmış "təsdiq" sonrakı QA sessiyasında qapını açmır
  await enableQaMode($)
  expect(denied(await bash('mvn test'))).toBe(true)
})

test('təmiz repo-da commit, pull və branch dəyişikliyi də yeni təsdiq tələb edir (review 0.5.10)', async ($, on) => {
  // snapshot yalnız commit olunmamış faylları saxlayırdı: təmiz repo-da HEAD dəyişəndə də boş qalırdı
  const vcs = cleanRepo()
  engine(on, { vcs })
  const bash = (command: string) => $.tool.call({ tool: 'Bash', command })
  await enableQaMode($, { confirmed: true })
  expect(denied(await bash('mvn test'))).toBe(false)
  for (const revision of ['c1-pull', 'c2-switch', 'c3-commit']) {
    vcs.revision = revision // repo yenə təmizdir, HEAD dəyişib
    expect({ revision, denied: denied(await bash('mvn test')) }).toEqual({ revision, denied: true })
    await confirm($)
    expect({ revision, denied: denied(await bash('mvn test')) }).toEqual({ revision, denied: false })
  }
  // HEAD bilinmirsə, vəziyyət bilinmir: təsdiq bir dəfəlikdir
  vcs.revision = undefined
  await confirm($)
  expect(denied(await bash('mvn test'))).toBe(false)
  expect(denied(await bash('mvn test'))).toBe(true)
})

// Review (2026-12-11): QA rejimində yalnız 8 alət yoxlanırdı. MCP (Jira ilə ticket, Gmail ilə məktub),
// WebFetch (prompt injection ilə məlumatı kənara göndərmək), Cron/RemoteTrigger və shell-i yan keçən
// Monitor heç yoxlanmırdı. Auto/bypass rejimində Claude Code soruşmur: qoruma yalnız hook-dur.
const call = ($: Engine, tool: string, extra: Record<string, unknown> = {}) =>
  $.tool.call({ tool, ...extra } as never)
const check = ($: Engine, tool: string, extra: Record<string, unknown> = {}) =>
  $.tool.check({ tool, input: {}, ...extra } as never)
const refused = (r: { decision?: string }) => r.decision === 'deny'

// Real sessiyalarda görülən adlar (CLI 2.1.341: `-p` init siyahısı və interaktiv sessiya)
const QA_ALLOWED = ['Skill', 'ToolSearch', 'Task', 'Agent', 'AskUserQuestion', 'TaskStop', 'EnterPlanMode',
  'ExitPlanMode', 'mcp__qa-agent__qa_detect']
const QA_BLOCKED = ['WebFetch', 'WebSearch', 'Monitor', 'CronCreate', 'CronDelete', 'RemoteTrigger', 'SendMessage',
  'PushNotification', 'ScheduleWakeup', 'EnterWorktree', 'Artifact', 'DesignSync', 'SendToProject',
  'GələcəkAlət', 'read', 'bash']

test('QA rejimində yalnız icazəli alətlər işləyir: xarici sistem, şəbəkə və naməlum alət bloklanır', async ($, on) => {
  engine(on)
  for (const tool of [...QA_BLOCKED, 'mcp__jira__createIssue']) {
    expect({ tool, denied: denied(await call($, tool)) }).toEqual({ tool, denied: false }) // QA rejimi yox
  }
  await enableQaMode($)
  for (const tool of QA_ALLOWED) {
    expect({ tool, denied: denied(await call($, tool)) }).toEqual({ tool, denied: false })
  }
  for (const tool of QA_BLOCKED) {
    expect({ tool, denied: denied(await call($, tool)) }).toEqual({ tool, denied: true })
  }
  // öz qoruması olan alətlər əvvəlki kimi işləyir
  expect(denied(await write($, '/repo/tests/test_new.py'))).toBe(false)
  expect(denied(await $.tool.call({ tool: 'Read', file_path: '/repo/src/app.py' }))).toBe(false)
  expect(String((await call($, 'WebFetch', { url: 'https://example.test' })).deny)).toContain('QA rejimində')
})

test('QA rejimində alət qadağası subagent-ə də aiddir', async ($, on) => {
  engine(on, { agents: [{ id: 'wf1', type: 'web-fetch' }] })
  await enableQaMode($)
  expect(denied(await call($, 'WebFetch', { agentId: 'wf1' }))).toBe(true)
  expect(refused(await check($, 'mcp__gmail__send', { agentId: 'wf1' }))).toBe(true)
})

test('QA rejimində MCP: yalnız oxuma aləti (readOnlyHint) işləyir, yazan alət rədd olunur', async ($, on) => {
  engine(on)
  expect(refused(await check($, 'mcp__jira__createIssue'))).toBe(false) // QA rejimi yox
  await enableQaMode($)
  // tool.call MCP-ni buraxır: oxuma/yazma qərarı tool.check-dədir (isReadOnly yalnız orada var)
  expect(denied(await call($, 'mcp__jira__getIssue'))).toBe(false)
  expect(refused(await check($, 'mcp__jira__getIssue', { isReadOnly: true }))).toBe(false)
  for (const tool of ['mcp__jira__createIssue', 'mcp__gmail__send', 'mcp__jira__getIssue']) {
    expect({ tool, refused: refused(await check($, tool)) }).toEqual({ tool, refused: true }) // isReadOnly yoxdur
  }
  expect(refused(await check($, 'mcp__qa-agent__qa_detect'))).toBe(false) // plugin-in öz aləti
  expect(refused(await check($, 'Read'))).toBe(false) // MCP olmayanlara tool.check-də toxunulmur
  const reason = String((await check($, 'mcp__jira__createIssue') as { reason?: string }).reason)
  expect(reason).toContain('oxuma')
})

test('fail-closed: alət yoxlaması xəta verərsə, QA rejimindən asılı olmayaraq rədd edilir', async ($, on) => {
  engine(on, { agentListError: 'agent.list failed: EIO' })
  // subagent-in çağırışı: QA əhatəsini müəyyən etmək olmur
  expect(denied(await call($, 'WebFetch', { agentId: 'x1' }))).toBe(true)
  expect(refused(await check($, 'mcp__jira__createIssue', { agentId: 'x1' }))).toBe(true)
})

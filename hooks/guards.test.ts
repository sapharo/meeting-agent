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
  '/', '/repo', '/repo/tests', '/repo/tests/test_old.py', '/repo/src', '/repo/src/app.py',
  '/repo/pom.xml', '/repo/.env', '/repo/specs', '/other', '/other/readme.md', '/etc', '/etc/passwd',
])
// symlink -> hədəf (mütləq yol)
const LINKS = new Map([
  ['/repo/tests/link', '/repo/pom.xml'],
  ['/repo/tests/outlink', '/etc/passwd'],
  ['/repo/tests/outdir', '/other'],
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

type Options = { agents?: { id: string; type: string }[]; statError?: string }

/**
 * Mühərriki simulyasiya edir. $ üzərindəki çağırışlara { value } ilə cavab verilir, rədd
 * { deny } ilə (real mühərrik kimi " failed: ENOENT" mesajı ilə). tool.call-un sonu "ran"
 * qaytarır, yəni guard icazə veribsə çağırış icra olunur.
 */
function engine(on: On, { agents = [], statError }: Options = {}) {
  on('session.cwd', () => ({ value: ROOT }))
  on('agent.list', () => ({ value: agents.map(a => ({ ...a, description: '', status: 'running' })) }) as never)
  on('fs.stat', (_$, e) => {
    if (statError !== undefined) return { deny: statError } as never
    const realPath = resolve(e.path)
    if (realPath === undefined) return { deny: `fs.stat ${e.path} failed: ENOENT` } as never
    const isLink = LINKS.has(e.path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, ''))
    return { value: { kind: 'file', size: 0, mtimeMs: 0, isLink, realPath } } as never
  })
  on('skill.prompt', (_$, e) => ({ text: e.text }))
  on('ui.status', () => ({ value: undefined }) as never)
  on('tool.call', () => ({ result: 'ran' }) as never)
}

async function enableQaMode($: Engine) {
  await $.skill.prompt({ skill: 'qa-agent:meeting', text: 'x', source: 'plugin', pluginName: 'qa-agent' })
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
  expect(denied(await read('/repo/tests/outlink'))).toBe(false) // /etc/passwd sirr siyahısında deyil
  expect(denied(await read('/repo/src/app.py'))).toBe(false)
  expect(denied(await read('/other/readme.md'))).toBe(false) // əsas sessiya layihədən kənarı oxuya bilər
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
  'npm run test -- --grep login',
  'git status --porcelain',
  'git diff -- tests/test_login.py',
  'git log --oneline -5',
  'git branch',
  'git branch --show-current',
  'java -version',
  'cd sub && mvn test',
  'mvn test 2>&1',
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
]

test('QA rejimində Bash yalnız icazəli siyahıdır; QA rejimindən kənarda toxunulmur', async ($, on) => {
  engine(on)
  const bash = (command: string) => $.tool.call({ tool: 'Bash', command })

  // QA rejimi yoxdur: adi əmrlər (yalnız qlobal təhlükəli əmr qaydası işləyir)
  for (const command of ['cat .env', 'echo x > notes.txt', 'npm install']) {
    expect({ command, denied: denied(await bash(command)) }).toEqual({ command, denied: false })
  }

  await enableQaMode($)
  for (const command of QA_SHELL_ALLOWED) {
    expect({ command, denied: denied(await bash(command)) }).toEqual({ command, denied: false })
  }
  for (const command of QA_SHELL_DENIED) {
    expect({ command, denied: denied(await bash(command)) }).toEqual({ command, denied: true })
  }
  expect(String((await bash('cat .env')).deny)).toContain('QA rejimində icazəli deyil')
  // PowerShell də eyni qaydaya tabedir
  expect(denied(await $.tool.call({ tool: 'PowerShell', command: 'Set-Content pom.xml x' }))).toBe(true)
  expect(denied(await $.tool.call({ tool: 'PowerShell', command: 'mvn test' }))).toBe(false)
})

test('fail-closed: fayl sistemi yoxlaması xəta verərsə, QA rejimində yazma rədd edilir', async ($, on) => {
  engine(on, { statError: 'fs.stat failed: EACCES' })
  expect(denied(await write($, '/repo/tests/test_a.py'))).toBe(false) // QA rejimi yox: toxunulmur
  await enableQaMode($)
  expect(denied(await write($, '/repo/tests/test_a.py'))).toBe(true)
})

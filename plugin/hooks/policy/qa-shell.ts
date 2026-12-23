// QA rejimində Bash/PowerShell üçün icazəli siyahı. Saf funksiyalar: $-dan asılı deyil, test olunur.
//
// Niyə: QA rejimində fayl guard-ı Write/Edit-i yoxlayır, amma shell ilə fayla yazmaq, sirri
// oxumaq və ya istənilən proqramı işə salmaq olar. Skill-lərə shell yalnız testləri işə salmaq
// və git vəziyyətinə baxmaq üçün lazımdır.
//
// Prinsiplər:
// - Qadağanlar yox, İCAZƏ siyahısı: həm əmr adı, həm də HƏR arqument icazəli olmalıdır.
//   Runner-in adı kifayət etmir: `mvn exec:exec` istənilən proqramı, `pytest --junitxml=pom.xml`
//   qadağan fayla yazır.
// - Shell sintaksisi dırnaqlar nəzərə alınaraq təhlil olunur. Shell-in yazılışı ilə bizim
//   təhlilimiz fərqlənə biləcək hər yerdə rədd edilir: `$`, backtick, `\`, dırnaqsız `* ? [ ] { } ~`,
//   bağlanmamış dırnaq.
// - Yollar layihənin içində qalmalıdır: mütləq yol, `..` və `~` rədd edilir.
// - Proqram PATH-dəki çılpaq adla (`mvn`, `gauge`) və ya layihə kökündəki wrapper ilə (`./mvnw`)
//   işə salınır. Yol ilə yazılan proqram (`tests/mvn.cmd`) adı runner-ə oxşasa da istənilən kod ola bilər.

import { isSecret } from './paths'

type Parsed = { commands: string[][] } | { error: string }

// Dırnaqsız yazılanda shell-in genişləndirdiyi simvollar
const UNQUOTED_FORBIDDEN = new Set(['*', '?', '[', ']', '{', '}', '(', ')'])
// Yalnız sözün əvvəlində xüsusidir: `~` ev qovluğu, `#` şərh. Ortada (HEAD~1, Test#method) adi simvoldur
const WORD_START_FORBIDDEN = new Set(['~', '#'])

/** Dırnaqları nəzərə alan sadə shell təhlili; ayırıcılar: ; && || yeni sətir. */
export function parseShell(command: string): Parsed {
  if (/[`$\\]/.test(command)) return { error: 'dəyişən, əmr daxilində əmr və ya escape (`$`, backtick, `\\`)' }
  const commands: string[][] = []
  let words: string[] = []
  let word: string | undefined
  let quote: '"' | "'" | undefined
  const endWord = () => {
    if (word !== undefined) words.push(word)
    word = undefined
  }
  const endCommand = () => {
    endWord()
    if (words.length > 0) commands.push(words)
    words = []
  }
  for (let i = 0; i < command.length; i++) {
    const ch = command[i] ?? ''
    const next = command[i + 1]
    if (quote !== undefined) {
      if (ch === quote) quote = undefined
      else word = (word ?? '') + ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      word = word ?? ''
    } else if (ch === ' ' || ch === '\t') {
      endWord()
    } else if (ch === ';' || ch === '\n' || ch === '\r') {
      endCommand()
    } else if (ch === '&' && next === '&') {
      endCommand()
      i++
    } else if (ch === '|' && next === '|') {
      endCommand()
      i++
    } else if (ch === '2' && word === undefined && command.startsWith('2>&1', i) &&
      /[\s;]|$/.test(command[i + 4] ?? '')) {
      i += 3 // stderr-i stdout-a birləşdirmək: fayla yazmır
    } else if (ch === '&') {
      return { error: 'arxa planda icra (&)' }
    } else if (ch === '|') {
      return { error: 'pipe' }
    } else if (ch === '>' || ch === '<') {
      return { error: 'yönləndirmə (fayla yazmaq və ya fayldan oxumaq)' }
    } else if (UNQUOTED_FORBIDDEN.has(ch) || (word === undefined && WORD_START_FORBIDDEN.has(ch))) {
      return { error: `dırnaqsız "${ch}" (shell onu genişləndirir)` }
    } else {
      word = (word ?? '') + ch
    }
  }
  if (quote !== undefined) return { error: 'bağlanmamış dırnaq' }
  endCommand()
  return { commands }
}

/** Layihənin içində qalan nisbi yol: mütləq yol, sürücü, şəbəkə yolu, `..` və `~` yoxdur. */
export function isSafeRelativePath(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.startsWith('~') || /^[A-Za-z]:/.test(path)) return false
  return !path.split('/').some(part => part === '..')
}

// ---------- runner-lər ----------

// -D ilə ötürülə bilən açarlar (Maven və Gradle). Dəyərlər layihədən kənara aparmamalıdır.
const SYSTEM_PROPERTIES = new Set([
  'test', 'groups', 'excludedGroups', 'tags', 'specsDir', 'env', 'browser', 'headless',
  'surefire.failIfNoSpecifiedTests', 'failIfNoTests', 'maven.test.failure.ignore',
])

function systemPropertyReason(arg: string): string | undefined {
  const m = /^-D([^=]+)=(.*)$/.exec(arg)
  if (m === null) return `"${arg}" (-D yalnız açar=dəyər formasında)`
  const [, key = '', value = ''] = m
  if (!SYSTEM_PROPERTIES.has(key)) return `-D${key} icazəli açar deyil`
  if (!value.split(/[,:;]/).every(v => v === '' || !v.includes('..'))) return `-D${key}: layihədən kənar yol`
  if (/^(\/|[A-Za-z]:)/.test(value)) return `-D${key}: mütləq yol`
  return undefined
}

// test-compile `test` fazasının alt hissəsidir: testləri işə salmır, amma compile fazasına bağlı
// pom.xml plugin-ləri işləyir. runsTests() onu da test runner sayır: diff təsdiqi qapısının arxasındadır.
const MAVEN_GOALS = new Set(['test', 'test-compile', 'verify', 'clean', 'gauge:execute'])
const MAVEN_FLAGS = new Set([
  '-q', '--quiet', '-B', '--batch-mode', '-e', '--errors', '-X', '--debug', '-o', '--offline',
  '-U', '--update-snapshots', '-fae', '--fail-at-end', '-ff', '--fail-fast', '-ntp',
  '--no-transfer-progress', '-V', '--show-version',
])
const VERSION_FLAGS = new Set(['-v', '--version', '-version', 'version'])

function mavenReason(args: string[]): string | undefined {
  if (args.length === 1 && VERSION_FLAGS.has(args[0] ?? '')) return undefined
  let goals = 0
  for (const arg of args) {
    if (arg.startsWith('-D')) {
      const reason = systemPropertyReason(arg)
      if (reason) return `mvn ${reason}`
    } else if (arg.startsWith('-')) {
      if (!MAVEN_FLAGS.has(arg)) return `mvn ${arg} icazəli parametr deyil`
    } else if (MAVEN_GOALS.has(arg)) {
      goals++
    } else {
      return `mvn ${arg}: yalnız test, test-compile, verify, clean və gauge:execute`
    }
  }
  return goals > 0 ? undefined : 'mvn: test fazası göstərilməyib'
}

const GRADLE_TASKS = new Set(['test', 'cleanTest', 'clean', 'check'])
const GRADLE_FLAGS = new Set(['-q', '--quiet', '-i', '--info', '--offline', '--continue', '--rerun-tasks', '--console=plain'])

function gradleReason(args: string[]): string | undefined {
  if (args.length === 1 && VERSION_FLAGS.has(args[0] ?? '')) return undefined
  let tasks = 0
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '--tests') {
      if (args[i + 1] === undefined) return 'gradle --tests: dəyər yoxdur'
      i++
    } else if (arg.startsWith('--tests=')) {
      continue
    } else if (arg.startsWith('-D')) {
      const reason = systemPropertyReason(arg)
      if (reason) return `gradle ${reason}`
    } else if (arg.startsWith('-')) {
      if (!GRADLE_FLAGS.has(arg)) return `gradle ${arg} icazəli parametr deyil`
    } else if (GRADLE_TASKS.has(arg)) {
      tasks++
    } else {
      return `gradle ${arg}: yalnız test, check, cleanTest, clean`
    }
  }
  return tasks > 0 ? undefined : 'gradle: test tapşırığı göstərilməyib'
}

const PYTEST_FLAGS = new Set([
  '-q', '-v', '-vv', '-x', '--exitfirst', '--lf', '--last-failed', '--ff', '--failed-first',
  '-s', '--co', '--collect-only', '--no-header', '-l', '--showlocals',
])
const PYTEST_WITH_VALUE = new Set(['-k', '-m', '--tb', '--maxfail', '--durations'])

function pytestReason(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    const [flag = '', inline] = arg.split(/=(.*)/s, 2)
    if (PYTEST_WITH_VALUE.has(flag)) {
      if (inline === undefined) {
        if (args[i + 1] === undefined) return `pytest ${flag}: dəyər yoxdur`
        i++
      }
    } else if (/^-r[a-zA-Z]+$/.test(arg) || PYTEST_FLAGS.has(arg)) {
      continue
    } else if (arg.startsWith('-')) {
      return `pytest ${flag} icazəli parametr deyil`
    } else if (!isSafeRelativePath(arg.split('::')[0] ?? '')) {
      return `pytest ${arg}: layihədən kənar yol`
    }
  }
  return undefined
}

const GAUGE_FLAGS = new Set(['--failed', '--verbose', '-v', '--simple-console', '--hide-suggestion', '-p', '--parallel'])
const GAUGE_WITH_VALUE = new Set(['--tags', '--env', '-n', '--max-retries-count'])

function gaugeReason(args: string[]): string | undefined {
  const [sub, ...rest] = args
  if (sub !== undefined && VERSION_FLAGS.has(sub) && rest.length === 0) return undefined
  if (sub !== 'run') return `gauge ${sub ?? ''}: yalnız "gauge run"`.trim()
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] ?? ''
    const [flag = '', inline] = arg.split(/=(.*)/s, 2)
    if (GAUGE_WITH_VALUE.has(flag)) {
      if (inline === undefined) {
        if (rest[i + 1] === undefined) return `gauge ${flag}: dəyər yoxdur`
        i++
      }
    } else if (GAUGE_FLAGS.has(arg)) {
      continue
    } else if (arg.startsWith('-')) {
      return `gauge ${flag} icazəli parametr deyil`
    } else if (!isSafeRelativePath(arg.replace(/:\d+$/, ''))) {
      return `gauge ${arg}: layihədən kənar yol`
    }
  }
  return undefined
}

// ---------- git (yalnız oxumaq) ----------

// `show` yoxdur: `git show <blob-sha>` faylın məzmununu (köhnə versiyasını da) çap edir və --stat/-s
// bunu dəyişmir. Commit xülasəsi üçün `git log --stat -1 <rev>` kifayətdir: log blob üçün heç nə çap etmir.
const READ_ONLY_GIT = new Set(['status', 'diff', 'log', 'ls-files', 'rev-parse', 'blame', 'branch'])
const GIT_GLOBAL_OK = new Set(['--no-pager', '-P', '--no-optional-locks'])
const GIT_FORBIDDEN_ARG = /^(--output|-o|--no-index|--exec|--upload-pack|--receive-pack)(=|$)/
const GIT_BRANCH_OK = /^(-a|--all|-r|--remotes|-v|-vv|--verbose|--show-current|--list|-l|--contains|--merged|--no-merged|--sort=.*|--format=.*|--color.*|--no-color)$/

/** git arqumentinin işarə etdiyi yol(lar): `HEAD:.env` -> `.env`, `--contents=.env` -> `.env`. */
function gitPaths(arg: string): string[] {
  const value = arg.startsWith('-') ? (arg.split(/=(.*)/s, 2)[1] ?? '') : arg
  if (value === '') return []
  const afterRev = value.includes(':') ? value.slice(value.lastIndexOf(':') + 1) : value
  return [value, afterRev]
}

// Tarixçənin MƏZMUNU göstərilmir: köhnə commit-də sonradan silinmiş parol qala bilər, hətta adi
// test faylında. Diff təsdiqi üçün yalnız cari dəyişikliklər lazımdır (git status, git diff).
// Ona görə log/show/diff/blame üçün parametrlərin icazəli siyahısı var:
// - log: commit siyahısı və xülasə (-p, -u, -L, --word-diff, -G/-S yoxdur);
// - ls-files: yalnız fayl adları (-s/--stage/--format blob SHA-sını verir);
// - rev-parse: `rev:yol` olmaz (köhnə faylın blob SHA-sı);
// - diff: işçi qovluq, --cached və ya HEAD ilə; köhnə commit olmaz;
// - blame: yalnız cari fayl, revizyasız.
const SUMMARY_FLAGS = /^(--stat|--shortstat|--numstat|--name-only|--name-status|--summary|-s|--no-patch)$/
const DISPLAY_FLAGS = /^(--oneline|--format=.*|--pretty=.*|--abbrev-commit|--no-color|--color(=.*)?|--decorate(=.*)?|--no-decorate|--date=.*)$/
const LOG_FLAGS = /^(-n|-\d+|--max-count=\d+|--graph|--all|--no-merges|--merges|--reverse|--follow|--since=.*|--until=.*|--after=.*|--before=.*|--author=.*|--grep=.*)$/
const DIFF_FLAGS = /^(--cached|--staged|-w|--ignore-all-space|-b|--ignore-space-change|--diff-filter=.*|-U\d+|--unified=\d+|--minimal|--patience|--histogram|--no-ext-diff)$/
const BLAME_FLAGS = /^(-L\d+,\d+|-w|-s|-e|--date=.*)$/
const LS_FILES_FLAGS = /^(-c|--cached|-m|--modified|-o|--others|-d|--deleted|--exclude-standard|--directory|--full-name)$/

const HISTORY = 'tarixçənin məzmunu göstərilmir; cari dəyişikliklər üçün git diff, tarixçə üçün --stat/--oneline'

/** `--`-dan əvvəlki parametrlər və sözlər (revizyalar); `--`-dan sonrakılar yollardır. */
function splitPathspec(args: string[]): { options: string[]; revisions: string[] } {
  const cut = args.indexOf('--')
  const before = cut === -1 ? args : args.slice(0, cut)
  return { options: before.filter(a => a.startsWith('-')), revisions: before.filter(a => !a.startsWith('-')) }
}

function historyReason(sub: string, args: string[]): string | undefined {
  const { options, revisions } = splitPathspec(args)
  const unknown = (allowed: RegExp[]) => options.find(o => !allowed.some(re => re.test(o)))
  switch (sub) {
    case 'log': {
      const bad = unknown([SUMMARY_FLAGS, DISPLAY_FLAGS, LOG_FLAGS])
      return bad === undefined ? undefined : `git log ${bad}: ${HISTORY}`
    }
    case 'ls-files': {
      const bad = unknown([LS_FILES_FLAGS])
      return bad === undefined ? undefined : `git ls-files ${bad}: yalnız fayl adları (blob SHA-sı olmadan)`
    }
    case 'rev-parse': {
      const withPath = args.find(a => a.includes(':'))
      return withPath === undefined ? undefined : `git rev-parse ${withPath}: ${HISTORY}`
    }
    case 'diff': {
      const bad = unknown([SUMMARY_FLAGS, DISPLAY_FLAGS, DIFF_FLAGS])
      if (bad !== undefined) return `git diff ${bad} icazəli parametr deyil`
      const old = revisions.find(r => r !== 'HEAD')
      // `--`-suz söz branch adı da ola bilər: rədd qalır, fayl üçün düzgün yazılış göstərilir
      return old === undefined ? undefined : `git diff ${old}: ${HISTORY}. Fayl üçün yolu \`--\`-dan sonra yaz: git diff -- ${old}`
    }
    case 'blame': {
      const bad = unknown([BLAME_FLAGS])
      if (bad !== undefined) return `git blame ${bad} icazəli parametr deyil`
      const hasPathspec = args.includes('--')
      return (hasPathspec ? revisions.length === 0 : revisions.length <= 1) ? undefined : `git blame: ${HISTORY}`
    }
  }
  return undefined
}

function gitReason(args: string[]): string | undefined {
  let i = 0
  while (i < args.length && GIT_GLOBAL_OK.has(args[i] ?? '')) i++
  const sub = args[i]
  const rest = args.slice(i + 1)
  if (sub === '--version' && rest.length === 0) return undefined
  if (sub === undefined || !READ_ONLY_GIT.has(sub)) return `git ${sub ?? ''}: yalnız oxuyan əmrlər`.trim()
  for (const arg of rest) {
    // ls-files-da -o --others-dir (izlənməyən fayl adları); başqa əmrlərdə -o --output-dur və fayl yazır
    const lsFilesOthers = sub === 'ls-files' && arg === '-o'
    if (!lsFilesOthers && GIT_FORBIDDEN_ARG.test(arg)) return `git ${sub} ${arg}`
    if (gitPaths(arg).some(p => isSecret(p))) return `git ${sub}: sirr faylı (${arg})`
    if (sub === 'branch' && !GIT_BRANCH_OK.test(arg)) return 'git branch yalnız siyahı üçün'
  }
  return historyReason(sub, rest)
}

// ---------- əmrlər ----------

const baseName = (w: string) => w.replace(/^.*[\\/]/, '').replace(/\.(exe|cmd|bat)$/i, '').toLowerCase()
const PYTHONS = new Set(['python', 'python3', 'py'])
// Layihə kökündəki Maven/Gradle wrapper-ləri. Onları yazmaq qadağandır (policy.json: mvnw*, gradlew*).
const ROOT_WRAPPERS = new Set(['./mvnw', './mvnw.cmd', './gradlew', './gradlew.bat'])

/** Proqramın yazılışı: çılpaq ad və ya kökdəki wrapper (əvvəl `cd` olmayıbsa); deyilsə rədd səbəbi. */
function programReason(first: string, changedDir: boolean): string | undefined {
  if (!first.includes('/')) return undefined
  if (ROOT_WRAPPERS.has(first.toLowerCase())) {
    return changedDir ? `'${first}': wrapper yalnız layihə kökündən, cd-siz` : undefined
  }
  return `'${first}': proqram yalnız adı ilə (mvn, gauge...) və ya kökdəki ./mvnw, ./gradlew ilə işə salınır`
}

function qaCommandReason(words: string[], changedDir: boolean): string | undefined {
  const [first, ...args] = words
  if (first === undefined) return undefined
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) return 'mühit dəyişəni ilə əmr'
  const programIssue = programReason(first, changedDir)
  if (programIssue !== undefined) return programIssue
  const name = baseName(first)
  switch (name) {
    case 'cd':
      return args.length === 1 && isSafeRelativePath(args[0] ?? '') ? undefined : 'cd yalnız layihənin içində'
    case 'mvn':
    case 'mvnw':
      return mavenReason(args)
    case 'gradle':
    case 'gradlew':
      return gradleReason(args)
    case 'gauge':
      return gaugeReason(args)
    case 'pytest':
      return pytestReason(args)
    case 'npm':
      return (args.length === 1 && (args[0] === 'test' || args[0] === 't')) ||
        (args.length === 2 && args[0] === 'run' && args[1] === 'test')
        ? undefined : 'npm yalnız "npm test", əlavə arqumentsiz'
    case 'git':
      return gitReason(args)
    case 'java':
    case 'javac':
    case 'node':
      return args.length === 1 && VERSION_FLAGS.has(args[0] ?? '') ? undefined : `${name} yalnız versiya yoxlaması`
  }
  if (PYTHONS.has(name)) {
    if (args.length === 1 && VERSION_FLAGS.has(args[0] ?? '')) return undefined
    return args[0] === '-m' && args[1] === 'pytest' ? pytestReason(args.slice(2)) : `${name} yalnız "-m pytest" ilə`
  }
  return `'${first}'`
}

const TEST_RUNNERS = new Set(['mvn', 'mvnw', 'gradle', 'gradlew', 'gauge', 'pytest', 'npm'])

/**
 * Əmr testləri (yəni repo-dakı kodu) işə salırmı. Versiya yoxlaması saymır. Təhlil
 * alınmasa, ehtiyatla true: diff təsdiqi qapısı ondan keçməlidir.
 */
export function runsTests(command: string): boolean {
  const parsed = parseShell(command)
  if ('error' in parsed) return true
  return parsed.commands.some(([first, ...args]) => {
    if (first === undefined) return false
    const name = baseName(first)
    const versionOnly = args.length === 1 && VERSION_FLAGS.has(args[0] ?? '')
    if (PYTHONS.has(name)) return args[0] === '-m' && args[1] === 'pytest'
    return TEST_RUNNERS.has(name) && !versionOnly
  })
}

/**
 * QA rejimində əmr icazəli siyahıdan kənardadırsa səbəbini, deyilsə undefined qaytarır.
 * İcazəlidir: test runner-ləri icazəli arqumentlərlə (mvn, gauge, gradle, pytest, npm test),
 * yalnız-oxuyan git (sirr yolları olmadan), versiya yoxlamaları, layihə içində cd.
 */
export function qaModeCommandReason(command: string): string | undefined {
  const parsed = parseShell(command)
  if ('error' in parsed) return parsed.error
  let changedDir = false
  for (const words of parsed.commands) {
    const reason = qaCommandReason(words, changedDir)
    if (reason !== undefined) return reason
    changedDir ||= words[0] !== undefined && baseName(words[0]) === 'cd'
  }
  return undefined
}

// Təhlükəli Bash/PowerShell əmrlərinin siyasəti. Saf funksiyalar: $-dan asılı deyil, test olunur.
//
// Bu, əlavə qoruma qatıdır, təhlükəsizlik sərhədi deyil: shell-in hər yazılış formasını tutmaq
// mümkün deyil (alias, dəyişən, base64 və s.). Əsas qoruma executor-da Bash-in olmaması,
// fayl yolu siyasəti, worktree və insan təsdiqidir.

type Rule = [RegExp, string]

// Əmrin bütün mətninə tətbiq olunur, hər yerdə bloklanır (əsas söhbətdə də, subagent-də də)
const ALWAYS: Rule[] = [
  [/\b(drop|truncate)\s+(table|database|schema)\b/i, 'verilənlər bazasında silmə'],
  [/\b(terraform\s+(apply|destroy)|kubectl\s+(delete|apply)|helm\s+(upgrade|uninstall))\b/i, 'infrastruktur dəyişikliyi'],
  // prod, prod-db, prodda, production; "product", "produce" kimi sözlər yox
  [/\bprod(?:uction\b|(?:a|da|dan|u|un)\b|[^a-z]|$)/i, 'prod mühitinə toxunma'],
]

// Yalnız subagent daxilində bloklanır (QA executor push/merge/deploy etməməlidir)
const IN_SUBAGENT: Rule[] = [[/\bdeploy\b/i, 'deploy']]
const SUBAGENT_GIT = new Set(['push', 'merge', 'rebase', 'commit'])

// git-in subkomandadan əvvəl dəyər alan qlobal parametrləri: git -C <yol> push ...
const GIT_OPTS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env'])

// rm/Remove-Item və alias-ları
const DELETE_COMMANDS = new Set(['rm', 'remove-item', 'ri', 'del', 'erase', 'rd', 'rmdir'])

/** Əmri seqmentlərə (; && || | & ( ) ` { } və yeni sətir ilə) və sözlərə bölür.
 *  Dırnaqlar boşluq sayılır, ona görə `bash -c "git push -f"` kimi iç-içə əmrlər də yoxlanılır. */
function segments(command: string): string[][] {
  return command
    .split(/[;&|\n\r()`{}]/)
    .map(s => s.replace(/["']/g, ' ').trim().split(/\s+/).filter(Boolean))
    .filter(words => words.length > 0)
}

/** "/usr/bin/git", "C:\\...\\git.exe" -> "git" */
const baseName = (word: string) => word.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase()

function gitReason(words: string[], at: number, inSubagent: boolean): string | undefined {
  let i = at + 1
  for (let w = words[i]; w !== undefined && w.startsWith('-'); w = words[i]) {
    if (GIT_OPTS_WITH_VALUE.has(w)) i++
    i++
  }
  const subcommand = words[i]
  if (subcommand === undefined) return undefined
  const sub = subcommand.toLowerCase()
  const args = words.slice(i + 1)
  const has = (re: RegExp) => args.some(a => re.test(a))

  if (sub === 'push' && (
    has(/^--(force|force-with-lease|force-if-includes|mirror|delete)(=|$)/) ||
    has(/^-[a-zA-Z]*[fd][a-zA-Z]*$/) || // -f, -d, -fu
    has(/^[+:]/) // +main (force), :main (silmə)
  )) return 'force push və ya remote branch-ın silinməsi'
  if (sub === 'reset' && has(/^--hard$/)) return 'dəyişiklikləri geri qaytarılmaz silmə'
  if (sub === 'clean' && has(/^(--force|-[a-zA-Z]*f[a-zA-Z]*)$/)) return 'dəyişiklikləri geri qaytarılmaz silmə'
  if (inSubagent && SUBAGENT_GIT.has(sub)) return 'git tarixçəsinin dəyişməsi'
  return undefined
}

const isRecursiveFlag = (arg: string) =>
  /^--recursive$/i.test(arg) ||
  /^-[dfivIR]*[rR][dfivIR]*$/.test(arg) || // rm -r, -rf, -fr, -R
  /^-rec(u(r(s(e)?)?)?)?$/i.test(arg) || // PowerShell: -Recurse və qısaltmaları
  /^\/s$/i.test(arg) // cmd: rd /s, del /s

// ---------- QA rejimi: Bash/PowerShell üçün icazəli siyahı ----------
//
// QA rejimində fayl guard-ı yalnız Write/Edit-i yoxlayır; Bash ilə isə istənilən fayla yazmaq
// (`echo > pom.xml`) və sirri oxumaq (`cat .env`) olar. Skill-lərə Bash yalnız testləri işə salmaq
// və git vəziyyətinə baxmaq üçün lazımdır, ona görə QA rejimində yalnız bunlara icazə verilir.
// Qadağanlar siyahısı yox, icazə siyahısıdır: tanınmayan hər şey rədd edilir.

const RUNNERS = new Set(['mvn', 'mvnw', 'gauge', 'gradle', 'gradlew', 'pytest'])
const RUNNER_FORBIDDEN_ARGS = /^(deploy|release:.*|install|uninstall|update|site-deploy)$/i
const READ_ONLY_GIT = new Set(['status', 'diff', 'log', 'show', 'ls-files', 'rev-parse', 'blame', 'branch'])
const GIT_BRANCH_WRITES = /^(-[dDmMcC]|--delete|--move|--copy|--force|-f|--set-upstream-to|-u|--unset-upstream|--edit-description)$/
const VERSION_ARGS = new Set(['-v', '--version', '-version', 'version'])
const PYTHONS = new Set(['python', 'python3', 'py'])

const word = (w: string) => w.replace(/^["']|["']$/g, '')

function qaCommandReason(words: string[]): string | undefined {
  const [first, ...args] = words.map(word)
  if (first === undefined) return undefined
  const name = baseName(first).replace(/\.(cmd|bat)$/i, '')
  const sub = args[0]

  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) return 'mühit dəyişəni ilə əmr'
  if (name === 'cd') return undefined
  if (RUNNERS.has(name)) {
    const bad = args.find(a => RUNNER_FORBIDDEN_ARGS.test(a))
    return bad === undefined ? undefined : `${name} ${bad}`
  }
  if (PYTHONS.has(name)) {
    if (args.length === 1 && sub !== undefined && VERSION_ARGS.has(sub)) return undefined
    return sub === '-m' && args[1] === 'pytest' ? undefined : `${name} yalnız "-m pytest" ilə`
  }
  if (name === 'npm') {
    const isTest = sub === 'test' || sub === 't' || (sub === 'run' && args[1] === 'test')
    return isTest ? undefined : 'npm yalnız "npm test" ilə'
  }
  if (name === 'git') {
    if (sub === '--version') return undefined
    if (sub === undefined || !READ_ONLY_GIT.has(sub)) return `git ${sub ?? ''}`.trim()
    if (sub === 'branch' && args.slice(1).some(a => GIT_BRANCH_WRITES.test(a) || !a.startsWith('-'))) {
      return 'git branch yalnız siyahı üçün'
    }
    return undefined
  }
  if ((name === 'java' || name === 'node' || name === 'javac') && args.length === 1 &&
    sub !== undefined && VERSION_ARGS.has(sub)) return undefined
  return `'${first}'`
}

/**
 * QA rejimində əmr icazəli siyahıdan kənardadırsa səbəbini, deyilsə undefined qaytarır.
 * İcazəlidir: test runner-ləri (mvn, gauge, gradle, pytest, npm test), yalnız-oxuyan git,
 * versiya yoxlamaları, cd; && və ; ilə birləşdirilə bilər. Yönləndirmə (2>&1-dən başqa),
 * pipe və əmr daxilində əmr qadağandır.
 */
export function qaModeCommandReason(command: string): string | undefined {
  if (/`|\$\(|<\(|>\(/.test(command)) return 'əmr daxilində əmr'
  const withoutMerge = command.replace(/\s2>&1\b/g, ' ')
  if (/[<>]/.test(withoutMerge)) return 'yönləndirmə (fayla yazmaq və ya fayldan oxumaq)'
  if (/(^|[^|])\|([^|]|$)/.test(withoutMerge)) return 'pipe'
  if (/(^|[^&])&([^&]|$)/.test(withoutMerge)) return 'arxa planda icra (&)'
  for (const part of withoutMerge.split(/&&|\|\||;|\r?\n/)) {
    const words = part.trim().split(/\s+/).filter(Boolean)
    const reason = qaCommandReason(words)
    if (reason !== undefined) return reason
  }
  return undefined
}

/** Əmr təhlükəlidirsə səbəbini, deyilsə undefined qaytarır. */
export function commandReason(command: string, inSubagent: boolean): string | undefined {
  const rules = inSubagent ? [...ALWAYS, ...IN_SUBAGENT] : ALWAYS
  const hit = rules.find(([re]) => re.test(command))
  if (hit) return hit[1]

  // Hər seqmentdə hər mövqe yoxlanılır: sudo, env, xargs, bash -c, & kimi prefikslər də tutulur
  for (const words of segments(command)) {
    for (const [i, word] of words.entries()) {
      const name = baseName(word)
      const reason =
        name === 'git' ? gitReason(words, i, inSubagent)
        : DELETE_COMMANDS.has(name) && words.slice(i + 1).some(isRecursiveFlag) ? 'rekursiv silmə'
        : undefined
      if (reason) return reason
    }
  }
  return undefined
}

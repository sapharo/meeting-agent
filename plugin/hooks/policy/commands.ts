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
  // prod, prodda, proddakı, prodla, prod-db, prod_db, production; product, produce, prodigy yox
  // (meeting_agent.py-dəki dangerous_patterns ilə eyni)
  [/\bprod(?!uc|ig)|\bproduction\b/i, 'prod mühitinə toxunma'],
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

// QA rejimində shell üçün icazəli siyahı: ./qa-shell.ts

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

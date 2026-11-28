import type { Register } from 'claude-code'

// Hər yerdə bloklanır (əsas söhbətdə də, subagent-də də)
const ALWAYS: [RegExp, string][] = [
  [/\brm\s+-[a-z]*r[a-z]*f|\brm\s+-[a-z]*f[a-z]*r|Remove-Item\b.*-Recurse/i, 'rekursiv silmə'],
  [/\bgit\s+push\b.*(--force|-f\b)/i, 'force push'],
  [/\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f)/i, 'dəyişiklikləri geri qaytarılmaz silmə'],
  [/\b(drop|truncate)\s+(table|database|schema)\b/i, 'verilənlər bazasında silmə'],
  [/\b(terraform\s+(apply|destroy)|kubectl\s+(delete|apply)|helm\s+(upgrade|uninstall))\b/i, 'infrastruktur dəyişikliyi'],
  [/\bprod(?!uct)/i, 'prod mühitinə toxunma'],
]

// Yalnız subagent daxilində bloklanır (QA executor push/merge/deploy etməməlidir)
const IN_SUBAGENT: [RegExp, string][] = [
  [/\bgit\s+(push|merge|rebase|commit)\b/i, 'git tarixçəsinin dəyişməsi'],
  [/\bdeploy\b/i, 'deploy'],
]

function check(command: string, inSubagent: boolean): string | undefined {
  const rules = inSubagent ? [...ALWAYS, ...IN_SUBAGENT] : ALWAYS
  return rules.find(([re]) => re.test(command))?.[1]
}

const denyText = (plugin: string, reason: string) =>
  `${plugin}: bloklandı (${reason}). Lazımdırsa bu əmri istifadəçi özü icra etməlidir.`

export const register: Register = on => {
  on('tool.call', { tool: 'Bash' }, ($, e, next) => {
    const reason = check(e.command, e.agentId !== undefined)
    return reason ? { deny: denyText($.plugin.name, reason) } : next(e)
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `${$.plugin.name}: təhlükəsizlik yoxlaması xəta verdi.` },
  )

  on('tool.call', { tool: 'PowerShell' }, ($, e, next) => {
    const reason = check(e.command, e.agentId !== undefined)
    return reason ? { deny: denyText($.plugin.name, reason) } : next(e)
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `${$.plugin.name}: təhlükəsizlik yoxlaması xəta verdi.` },
  )
}

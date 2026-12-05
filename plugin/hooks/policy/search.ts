// QA rejimində Grep-in sətir göstərən rejimləri üçün qayda. Saf funksiyalar: $-dan asılı deyil, test olunur.
//
// Niyə: sirr siyahısı faylın özündə axtarmağı bloklayır, amma qovluq üzrə adi axtarış ("password"
// sözünü layihədə axtarmaq) content rejimində env/default/*.properties kimi faylların parol
// sətirlərini göstərir. Bu, hücum deyil, adi iş axınıdır.
//
// Qayda: qovluq üzrə axtarışda `content` və `count` yalnız kod/test fayl tiplərinə məhdudlaşdırılanda
// icazəlidir: `type` (ripgrep tipi) və ya `glob` (hər hissəsi icazəli uzantı ilə bitməlidir).
// `files_with_matches` (default) yalnız fayl adlarını qaytarır və məhdudlaşdırılmır.

// Sətirləri göstərilə bilən uzantılar: kod, test və Gauge faylları. Konfiqurasiya (.properties,
// .yaml, .xml, .json, .gradle, .kts) qəsdən yoxdur: orada parol və token ola bilər.
const CONTENT_EXTENSIONS = new Set([
  'java', 'kt', 'groovy', 'scala', 'py', 'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'cs', 'rb', 'go',
  'spec', 'cpt', 'feature', 'md',
])

// ripgrep tipləri, hansılar ki yalnız kod faylları ilə uyğunlaşır. groovy (*.gradle), kotlin (*.kts),
// scala (*.sbt), ruby (Gemfile) build/konfiqurasiya fayllarını da əhatə etdiyi üçün yoxdur.
const CONTENT_TYPES = new Set(['java', 'py', 'js', 'ts', 'csharp', 'go'])

const LINE_MODES = new Set(['content', 'count'])

/** ripgrep-ə gedən glob hissələri: boşluq və vergül brace-dən kənarda ayırıcıdır. */
function splitGlobs(glob: string): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (const ch of glob) {
    if (ch === '{') depth++
    else if (ch === '}') depth = Math.max(0, depth - 1)
    if (depth === 0 && (ch === ',' || /\s/.test(ch))) {
      if (current !== '') parts.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  if (current !== '') parts.push(current)
  return parts
}

const GLOB_SUFFIX = /\.(?:\{([A-Za-z0-9,]+)\}|([A-Za-z0-9]+))$/

/** Glob-un HƏR hissəsi icazəli uzantı ilə bitirmi (`*.java`, `src/test/**\/*.{java,spec}`). İnkar (`!`) olmaz. */
export function isContentGlob(glob: string): boolean {
  const parts = splitGlobs(glob)
  return parts.length > 0 && parts.every(part => {
    if (part.startsWith('!')) return false
    const m = GLOB_SUFFIX.exec(part)
    const extensions = (m?.[1] ?? m?.[2] ?? '').split(',')
    return m !== null && extensions.every(ext => CONTENT_EXTENSIONS.has(ext.toLowerCase()))
  })
}

export type LineSearch = { output_mode?: string; glob?: string; type?: string }

/**
 * Qovluq üzrə Grep sətir göstərə bilərmi: icazə yoxdursa səbəbi, varsa undefined.
 * Konkret faylda axtarış buraya düşmür: onu Read-in qaydası (sirr siyahısı) idarə edir.
 */
export function lineSearchReason({ output_mode, glob, type }: LineSearch): string | undefined {
  if (!LINE_MODES.has(output_mode ?? 'files_with_matches')) return undefined
  const allowed = 'type (java, py, js, ts, csharp, go) və ya glob (*.java, *.spec...)'
  if (glob === undefined && type === undefined) {
    return `qovluq üzrə ${output_mode} rejimi yalnız ${allowed} ilə; fayl adları üçün files_with_matches işlət`
  }
  if (glob !== undefined && !isContentGlob(glob)) return `${glob}: ${output_mode} rejimi yalnız ${allowed} ilə`
  if (type !== undefined && !CONTENT_TYPES.has(type)) return `type ${type}: ${output_mode} rejimi yalnız ${allowed} ilə`
  return undefined
}

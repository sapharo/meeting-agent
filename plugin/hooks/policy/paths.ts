// Fayl yolu siyasəti. Saf funksiyalar: $-dan asılı deyil, test olunur.
//
// Glob semantikası meeting_agent.py-dəki glob_regex ilə EYNİDİR: policy/cases.json-dakı
// nümunələri həm Python, həm TS testləri işlədir. Birini dəyişsəniz, o birini də dəyişin.

import { ALLOWED_PATHS_DEFAULT, FORBIDDEN_PATHS, SECRET_READ_PATHS } from './generated'

// 'u' bayrağı ilə yalnız regex sintaksis simvolları escape oluna bilər
const escapeChar = (ch: string) => (/[.*+?^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch)

/** Repo-nisbi yol üçün glob: `**` istənilən sayda qovluq, `*` və `?` isə `/`-dan keçmir. */
export function globRegex(pattern: string): RegExp {
  // Array.from: kod nöqtələri üzrə (surrogate cütləri bölünmür)
  const p = Array.from(pattern.replace(/\\/g, '/'))
  let out = ''
  let i = 0
  while (i < p.length) {
    const ch = p[i] ?? ''
    if (ch === '*' && p[i + 1] === '*' && p[i + 2] === '/') {
      out += '(?:.*/)?'
      i += 3
    } else if (ch === '*' && p[i + 1] === '*') {
      out += '.*'
      i += 2
    } else if (ch === '*') {
      out += '[^/]*'
      i += 1
    } else if (ch === '?') {
      out += '[^/]'
      i += 1
    } else {
      out += escapeChar(ch)
      i += 1
    }
  }
  return new RegExp(`^(?:${out})$`, 'iu')
}

export const pathMatches = (path: string, patterns: readonly string[]) =>
  patterns.some(p => globRegex(p).test(path))

export type WriteVerdict = 'ok' | 'forbidden' | 'not_allowed'

export const isSecret = (path: string) => pathMatches(path, SECRET_READ_PATHS)

/**
 * Python-dakı write_verdict ilə eyni: əvvəl qadağan siyahı və sirlər, sonra icazəli siyahı.
 * Sirr faylı icazəli test qovluğunda olsa da yazılmır (məs. tests/env/qa/user.properties).
 */
export function checkWrite(relPath: string, allowed: readonly string[] = ALLOWED_PATHS_DEFAULT): WriteVerdict {
  if (pathMatches(relPath, FORBIDDEN_PATHS) || isSecret(relPath)) return 'forbidden'
  return pathMatches(relPath, allowed) ? 'ok' : 'not_allowed'
}

/** Yolu müqayisə üçün normallaşdırır: `/` ayırıcısı, sonda `/` yoxdur. */
export const normalize = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '')

const isWindowsPath = (path: string) => /^[A-Za-z]:\//.test(path) || path.startsWith('//')

/**
 * `real` `root`-un içindədirsə, root-a nisbətən yolu qaytarır; deyilsə undefined.
 * İkisi də artıq həll olunmuş (realPath) olmalıdır. Windows yollarında hərf ölçüsü
 * nəzərə alınmır (fayl sistemi kimi).
 */
export function relativeInside(real: string, root: string): string | undefined {
  const r = normalize(real)
  const base = normalize(root)
  if (base === '') return undefined
  const fold = isWindowsPath(base) ? (s: string) => s.toLowerCase() : (s: string) => s
  if (!fold(r).startsWith(`${fold(base)}/`)) return undefined
  const rel = r.slice(base.length + 1)
  return rel === '' ? undefined : rel
}

/**
 * Yolun adı fayl sistemi sorğusu olmadan yerləşdirilə bilərmi: sürücüyə nisbi `D:x`,
 * `\\` və ya `//` şəbəkə/cihaz yolu, boş, `.`, `..` və ya özü `C:...` olan ad rədd edilir.
 * (Claude Code-un plugin sənədindəki təhlükəsiz guard nümunəsi ilə eyni qayda.)
 */
export function isPlaceableSpelling(path: string): boolean {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  const name = path.slice(cut + 1)
  return !/^[A-Za-z]:(?![\\/])/.test(path) && !/^[\\/][\\/]/.test(path) &&
    !/^[A-Za-z]:/.test(name) && name !== '' && name !== '.' && name !== '..'
}

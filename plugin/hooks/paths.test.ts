import { expect, test } from 'claude-code/testing'

import { READ_CASES, WRITE_CASES } from './policy/cases.generated'
import { checkWrite, globRegex, isPlaceableSpelling, isSecret, relativeInside } from './policy/paths'

// policy/cases.json: Python testləri (tests/test_policy.py) EYNİ nümunələri işlədir,
// ona görə iki tətbiq bir-birindən ayrıla bilməz.
test('ortaq yazma nümunələri (Python ilə eyni nəticə)', () => {
  for (const [path, expected] of WRITE_CASES) {
    expect({ path, verdict: checkWrite(path) }).toEqual({ path, verdict: expected })
  }
})

test('ortaq oxuma nümunələri (Python ilə eyni nəticə)', () => {
  for (const [path, expected] of READ_CASES) {
    expect({ path, verdict: isSecret(path) ? 'secret' : 'ok' }).toEqual({ path, verdict: expected })
  }
})

test('sirr faylları test qovluğunda olsa da yazılmır (review 0.5.0)', () => {
  const secrets = READ_CASES.filter(([, verdict]) => verdict === 'secret').map(([path]) => path)
  expect(secrets.length > 0).toBe(true)
  for (const path of secrets.flatMap(p => [p, `tests/${p}`])) {
    expect({ path, verdict: checkWrite(path) }).toEqual({ path, verdict: 'forbidden' })
  }
})

test('glob: ** qovluqlardan keçir, * və ? keçmir, nöqtə hərfi mənadadır', () => {
  const cases: [string, string, boolean][] = [
    ['tests/**', 'tests/a/b/c.py', true],
    ['tests/**', 'src/tests/a.py', false],
    ['**/tests/**', 'src/tests/a.py', true],
    ['*.py', 'a/b.py', false],
    ['a?c.py', 'abc.py', true],
    ['a?c.py', 'a/c.py', false],
    ['a.b', 'axb', false],
    ['tests\\**', 'tests/a.py', true],
    ['**/Tests/**', 'tests/a.py', true],
    ['**/ə*', 'qovluq/əlavə.txt', true],
    ['(a)+[b]', '(a)+[b]', true],
  ]
  for (const [pattern, path, expected] of cases) {
    expect({ pattern, path, hit: globRegex(pattern).test(path) }).toEqual({ pattern, path, hit: expected })
  }
})

test('relativeInside: yalnız kökün içi, prefiks oyunu yox, Windows-da hərf ölçüsü fərq etmir', () => {
  const cases: [string, string, string | undefined][] = [
    ['/repo/tests/a.py', '/repo', 'tests/a.py'],
    ['/repo/tests/a.py', '/repo/', 'tests/a.py'],
    ['/repo', '/repo', undefined],
    ['/repo-evil/a.py', '/repo', undefined], // prefiks, amma başqa qovluq
    ['/etc/passwd', '/repo', undefined],
    ['/Repo/a.py', '/repo', undefined], // POSIX: hərf ölçüsü fərqlidir
    ['C:\\Repo\\Tests\\a.py', 'c:/repo', 'Tests/a.py'],
    ['C:/Repo2/a.py', 'C:/Repo', undefined],
    ['/repo/a.py', '', undefined],
  ]
  for (const [real, root, expected] of cases) {
    expect({ real, root, rel: relativeInside(real, root) }).toEqual({ real, root, rel: expected })
  }
})

test('isPlaceableSpelling: şəbəkə, cihaz və sürücüyə nisbi yollar rədd edilir', () => {
  const cases: [string, boolean][] = [
    ['/repo/tests/a.py', true],
    ['C:\\repo\\a.py', true],
    ['C:/repo/a.py', true],
    ['D:a.py', false],
    ['\\\\server\\share\\a.py', false],
    ['//server/share/a.py', false],
    ['\\\\?\\C:\\a.py', false],
    ['/repo/tests/', false],
    ['/repo/tests/..', false],
    ['/repo/tests/.', false],
    ['/repo/C:evil', false],
  ]
  for (const [path, expected] of cases) {
    expect({ path, ok: isPlaceableSpelling(path) }).toEqual({ path, ok: expected })
  }
})

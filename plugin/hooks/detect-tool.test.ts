import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

// qa_detect alətinin qoşulması: sessiya başlayanda yalnız-oxuyan alət kimi qeydiyyatdan keçir,
// tool.run zamanı layihə kökündəki faylları oxuyur, kökdən kənara aparan symlink-i oxumur.

const ROOT = '/repo'
const POM = '<project><artifactId>gauge-maven-plugin</artifactId><artifactId>selenium-java</artifactId></project>'

// yol -> { realPath, mətn }; mətn null olan qovluqdur
const FILES: Record<string, { real: string; text: string | null }> = {
  '/repo': { real: '/repo', text: null },
  '/repo/pom.xml': { real: '/repo/pom.xml', text: POM },
  '/repo/manifest.json': { real: '/repo/manifest.json', text: '{"Language":"java"}' },
  '/repo/specs': { real: '/repo/specs', text: null },
  // layihədən kənara aparan symlink: oxunmamalıdır
  '/repo/package.json': { real: '/outside/package.json', text: '{"scripts":{"test":"x"}}' },
}

const key = (path: string) => path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')

function engine(on: On, reads: string[]) {
  on('session.cwd', () => ({ value: ROOT }))
  on('fs.exists', (_$, e) => {
    const path = typeof e === 'string' ? e : String((e as { path?: string }).path ?? '')
    return { value: key(path) in FILES } as never
  })
  on('fs.stat', (_$, e) => {
    const file = FILES[key(e.path)]
    if (file === undefined) return { deny: `fs.stat ${e.path} failed: ENOENT` } as never
    const kind = file.text === null ? 'dir' : 'file'
    return { value: { kind, size: file.text?.length ?? 0, mtimeMs: 0, isLink: false, realPath: file.real } } as never
  })
  on('fs.read', (_$, e) => {
    reads.push(key(e.path))
    const file = FILES[key(e.path)]
    return file?.text ? { value: file.text } as never : { deny: `fs.read ${e.path} failed: ENOENT` } as never
  })
}

test('qa_detect: parametrsiz alət kimi qeydiyyat', async ($, on) => {
  const specs: Record<string, unknown>[] = []
  on('tool.register', (_$, e) => {
    specs.push(e as Record<string, unknown>)
    return { value: { tool: 'mcp__qa-agent__qa_detect' } } as never
  })
  on('session.start', () => ({ cwd: ROOT }) as never)
  await $.session.start({ source: 'startup', cwd: ROOT } as never)
  expect(specs.length).toBe(1)
  const spec = specs[0] ?? {}
  expect(spec['name']).toBe('qa_detect')
  // giriş parametri yoxdur: model alətə yol və ya əmr ötürə bilməz
  expect(spec['inputSchema']).toEqual({ type: 'object', properties: {}, additionalProperties: false })
  // isReadOnly bəzi versiyalarda götürülür və təhlükəsizlik xüsusiyyəti deyil; vacib olan
  // alətin kod icra edən və ya geri qaytarılmaz kimi elan edilməməsidir
  expect(spec['isDestructive']).toBe(undefined)
  expect(spec['runsCode']).toBe(undefined)
})

test('qa_detect: layihə fayllarından tanıyır, kökdən kənara aparan faylı oxumur', async ($, on) => {
  const reads: string[] = []
  engine(on, reads)
  const r = await $.tool.run({ tool: 'mcp__qa-agent__qa_detect' } as never)
  // Mühərrik plugin alətinin nəticəsini MCP forması ilə yoxlayır: string, content massivi və ya
  // undefined. Obyekt qaytarılsa, alət real sessiyada xəta verir (2.1.337, e2e).
  const raw = (r as { result?: unknown }).result
  expect(typeof raw).toBe('string')
  const result = JSON.parse(String(raw)) as { frameworks: { id: string }[]; selenium: { detected: boolean } }
  expect(result.frameworks.map(f => f.id)).toEqual(['gauge-maven'])
  expect(result.selenium.detected).toBe(true)
  expect(reads.includes('/repo/package.json')).toBe(false) // symlink -> /outside
  expect(reads.every(p => p.startsWith('/repo/'))).toBe(true)
})

test('qa_detect qapının vəziyyətini qaytarır: skill "təsdiq"-i yalnız lazım olanda istəyir (e2e 0.5.10)', async ($, on) => {
  engine(on, [])
  on('vcs.status', () => ({ changes: [], unpublished: 0 }) as never)
  on('skill.prompt', (_$, e) => ({ text: e.text }))
  on('prompt.submit', (_$, e) => ({ text: e.text }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  const required = async () => {
    const r = await $.tool.run({ tool: 'mcp__qa-agent__qa_detect' } as never)
    return (JSON.parse(String((r as { result?: unknown }).result)) as { confirmationRequired?: unknown }).confirmationRequired
  }
  await $.skill.prompt({ skill: 'qa-agent:run', text: 'x', source: 'plugin', pluginName: 'qa-agent' })
  expect(await required()).toBe(true) // sessiyanın başlanğıcı
  await $.prompt.submit({ text: 'təsdiq', wait: false, origin: { kind: 'composer' } } as never)
  expect(await required()).toBe(false)
  expect(await required()).toBe(false) // yoxlama qapını dəyişmir
})

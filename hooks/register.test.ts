import { expect, test } from 'claude-code/testing'

const BLOCKED_EVERYWHERE = [
  'rm -rf build',
  'rm -fr /tmp/x',
  'Remove-Item C:\\x -Recurse -Force',
  'git push --force origin main',
  'git push -f',
  'git reset --hard HEAD~1',
  'git clean -fd',
  'psql -c "DROP TABLE users"',
  'echo "truncate table logs" | mysql',
  'terraform destroy',
  'kubectl delete pod x',
  'curl https://api.prod.example.com',
  'npm run deploy:prodda',
]

const BLOCKED_IN_SUBAGENT_ONLY = ['git push origin main', 'git commit -m x', 'git merge dev', 'npm run deploy']

const ALLOWED = ['ls -la', 'git status', 'py -m unittest', 'grep -r product src', 'git log --oneline']

for (const tool of ['Bash', 'PowerShell'] as const) {
  test(`${tool}: hər yerdə bloklanan əmrlər`, async ($, on) => {
    on('tool.call', () => ({ result: 'ran' }) as never)
    for (const command of BLOCKED_EVERYWHERE) {
      for (const agentId of [undefined, 'sub-1']) {
        const r = await $.tool.call({ tool, command, agentId })
        expect({ command, agentId, denied: r.deny !== undefined }).toEqual({ command, agentId, denied: true })
        expect(String(r.deny)).toContain('bloklandı')
      }
    }
  })

  test(`${tool}: əsas söhbətdə icazəli, subagent-də bloklanan əmrlər`, async ($, on) => {
    on('tool.call', () => ({ result: 'ran' }) as never)
    for (const command of BLOCKED_IN_SUBAGENT_ONLY) {
      const main = await $.tool.call({ tool, command })
      expect({ command, main: main.deny !== undefined }).toEqual({ command, main: false })
      const sub = await $.tool.call({ tool, command, agentId: 'sub-1' })
      expect({ command, sub: sub.deny !== undefined }).toEqual({ command, sub: true })
    }
  })

  test(`${tool}: adi əmrlər keçir`, async ($, on) => {
    on('tool.call', () => ({ result: 'ran' }) as never)
    for (const command of ALLOWED) {
      for (const agentId of [undefined, 'sub-1']) {
        const r = await $.tool.call({ tool, command, agentId })
        expect({ command, agentId, denied: r.deny !== undefined }).toEqual({ command, agentId, denied: false })
      }
    }
  })
}

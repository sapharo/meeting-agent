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
  'psql -h proddakı-db',
  'echo prodla müqayisə',
  'psql -h prod_db',
  'psql -h prod-db',
  'curl https://api.production.example.com',
  'ssh prod',
  // köhnə regex-lərin buraxdığı yazılışlar
  'git -C . push -f',
  'git -c core.x=y push --force',
  'git push origin +main',
  'git push --force-with-lease',
  'git push --force-with-lease=main origin main',
  'git push -fu origin main',
  'git push origin --delete feature',
  'git push origin :feature',
  'git push --mirror backup',
  'sudo git push --force',
  'bash -c "git push -f"',
  '& git.exe push -f',
  '/usr/bin/git push -f',
  'cd repo && git reset --hard',
  'git -C repo reset --hard origin/main',
  'git clean -f -d',
  'git clean --force',
  'rm -r -f build',
  'rm -R build',
  'rm -r build',
  'rm --recursive build',
  'xargs rm -rf',
  'rm -Recurse build',
  'Remove-Item -Rec C:\\x',
  'ri build -Recurse',
  'rd /s /q build',
]

const BLOCKED_IN_SUBAGENT_ONLY = [
  'git push origin main',
  'git commit -m x',
  'git merge dev',
  'npm run deploy',
  'git -C . commit -m x',
  'git -c user.name=x commit -m y',
  'cd x; git push origin main',
  'git rebase main',
]

const ALLOWED = [
  'ls -la',
  'git status',
  'py -m unittest',
  'grep -r product src',
  'grep -r rm src',
  'grep -r produce src',
  'grep Products src',
  'npm run reproduce',
  'grep -r productivity src',
  'npm install prodigy',
  'git log --oneline',
  'git -C repo status',
  'rm file.txt',
  'rm -f file.txt',
  'Remove-Item file.txt -Force',
  'git clean -n',
  'git reset --soft HEAD~1',
  'git fetch -f origin',
  'echo "-rf"',
]

for (const tool of ['Bash', 'PowerShell'] as const) {
  test(`${tool}: hər yerdə bloklanan əmrlər`, async ($, on) => {
    on('agent.list', () => ({ value: [] }) as never) // sub-1 adi (qa-executor olmayan) subagent-dir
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
    on('agent.list', () => ({ value: [] }) as never) // sub-1 adi (qa-executor olmayan) subagent-dir
    on('tool.call', () => ({ result: 'ran' }) as never)
    for (const command of BLOCKED_IN_SUBAGENT_ONLY) {
      const main = await $.tool.call({ tool, command })
      expect({ command, main: main.deny !== undefined }).toEqual({ command, main: false })
      const sub = await $.tool.call({ tool, command, agentId: 'sub-1' })
      expect({ command, sub: sub.deny !== undefined }).toEqual({ command, sub: true })
    }
  })

  test(`${tool}: adi əmrlər keçir`, async ($, on) => {
    on('agent.list', () => ({ value: [] }) as never) // sub-1 adi (qa-executor olmayan) subagent-dir
    on('tool.call', () => ({ result: 'ran' }) as never)
    for (const command of ALLOWED) {
      for (const agentId of [undefined, 'sub-1']) {
        const r = await $.tool.call({ tool, command, agentId })
        expect({ command, agentId, denied: r.deny !== undefined }).toEqual({ command, agentId, denied: false })
      }
    }
  })
}

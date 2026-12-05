import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { closeWorktree, openWorktree } from './pencere.mjs'
import { createEnv, handleHook, loadKural, PHRASE } from './sinerji-kilidi.mjs'

const kural = await loadKural()

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(__dirname, 'sinerji-kilidi.mjs')
const PROJECT = 'C:/claude/yatırım_takip'
const WORKTREE = 'C:/claude/gemini-pencereler/yatırım_takip/test-is'
const ITM_ROOT = 'C:/claude/itm-master'
const ITM_WORKTREE = 'C:/claude/gemini-pencereler/itm-master/agents-md'

function makeEnv(cwd = PROJECT) {
  return createEnv({
    normalizePath: kural.normalizePath,
    exists: () => false,
    cwd,
    workspacePaths: [PROJECT],
    artifactDirectoryPath: 'C:/Users/sy dell/.gemini/antigravity/brain/conv-1',
    gitKind: (dir) => {
      if (dir === 'c:/claude/yatırım_takip' || dir === 'c:/claude/itm-master') return 'root'
      if (
        dir === 'c:/claude/gemini-pencereler/yatırım_takip/test-is' ||
        dir === 'c:/claude/gemini-pencereler/itm-master/agents-md'
      ) {
        return 'worktree'
      }
      return null
    },
  })
}

async function preTool(lastUserInput, name, args, opts = {}) {
  const stateDir = opts.stateDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'sinerji-test-'))
  return handleHook(
    {
      hookEventName: 'PreToolUse',
      conversationId: opts.conversationId ?? 'conv-test',
      cwd: opts.cwd ?? PROJECT,
      workspacePaths: [PROJECT],
      lastUserInput,
      toolCall: { id: 't1', name, args },
    },
    { stateDir, env: opts.env ?? makeEnv(opts.cwd ?? PROJECT) },
  )
}

test('PHRASE matches Turkish dotted/dotless i and spacing variants', async () => {
  assert.equal(PHRASE.test('sinerji bitti'), true)
  assert.equal(PHRASE.test('SİNERJİ   BİTTİ'), true)
  assert.equal(PHRASE.test('tamam, sinerji bitti yapalım'), true)
  assert.equal(PHRASE.test('evet yapabiliriz'), false)
  assert.equal(PHRASE.test('tamam ok'), false)
})

test('Talk mode blocks file edits inside project, worktree, and any git repo', async () => {
  assert.equal((await preTool('evet yapalım', 'edit_file', { Path: 'C:\\claude\\yatırım_takip\\app.js' })).decision, 'deny')
  assert.equal((await preTool('tamam', 'write_file', { Path: `${WORKTREE}/app.js` })).decision, 'deny')
  assert.equal((await preTool('tamam', 'write_file', { Path: 'C:\\claude\\itm-master\\foo.txt' })).decision, 'deny')
  assert.equal((await preTool('tamam', 'write_file', { Path: 'C:\\claude\\northstar yedek\\note.txt' })).decision, 'allow')
  assert.equal(
    (await preTool('tamam', 'write_file', { Path: 'C:\\Users\\sy dell\\.gemini\\antigravity\\brain\\conv-1\\plan.md' })).decision,
    'allow',
  )
})

test('Talk mode blocks git write, deploy, SQL write, send_mail.py, board_yorum.py, and file mutations', async () => {
  const blocked = [
    'git commit -m "x"',
    'git -C "C:\\claude\\yatırım_takip" commit -m "x"',
    'git push origin main',
    'git add app.js',
    'npx wrangler deploy',
    'npx wrangler d1 execute northstar2 --remote --command "DELETE FROM transactions"',
    'npx wrangler d1 execute northstar2 --remote --file wipe.sql',
    'python scripts/send_mail.py --to mib@itm.com.ru',
    'python scripts/board_yorum.py 252 msg.txt',
    'Set-Content app.js "hi"',
    'echo hi > app.js',
    'Set-Location "C:\\claude\\yatırım_takip"\nRemove-Item app.js',
  ]
  for (const cmd of blocked) {
    const res = await preTool('onu yapabiliriz', 'run_command', { CommandLine: cmd })
    assert.equal(res.decision, 'deny', `Expected deny for: ${cmd}`)
  }
})

test('Talk mode allows reads, SELECT queries, git status/pull --ff-only, and external DB backups', async () => {
  const allowed = [
    'git -C "C:\\claude\\yatırım_takip" status -sb',
    'git -C "C:\\claude\\yatırım_takip" log -n 5 --oneline',
    'git pull --ff-only',
    'npx wrangler whoami',
    'npx wrangler d1 execute northstar2 --remote --command "SELECT COUNT(*) FROM users"',
    'npx wrangler d1 export northstar2 --remote --output "C:\\claude\\northstar yedek\\backup.sql"',
    'New-Item -ItemType Directory -Force -Path "C:\\claude\\northstar yedek"',
    'node --test tests/lot-matching.test.js',
  ]
  for (const cmd of allowed) {
    const res = await preTool('bakalım', 'run_command', { CommandLine: cmd })
    assert.equal(res.decision, 'allow', `Expected allow for: ${cmd} (got: ${res.reason})`)
  }
})

test('Talk mode blocks mutating MCP tools and schedule/workflow, allows read MCP tools', async () => {
  assert.equal((await preTool('bak', 'call_mcp_tool', { ServerName: 'cloudflare', ToolName: 'docs' })).decision, 'allow')
  assert.equal((await preTool('bak', 'call_mcp_tool', { ServerName: 'cloudflare', ToolName: 'whoami' })).decision, 'allow')
  assert.equal((await preTool('bak', 'call_mcp_tool', { ServerName: 'cloudflare', ToolName: 'execute' })).decision, 'deny')
  assert.equal((await preTool('bak', 'schedule', { DurationSeconds: 60, Prompt: 'x' })).decision, 'deny')
  assert.equal((await preTool('bak', 'run_workflow', { Script: 'pass' })).decision, 'deny')
})

test('Work mode («sinerji bitti») blocks direct edits and git writes in repo root, allows worktree', async () => {
  // Root is blocked
  assert.equal((await preTool('sinerji bitti', 'edit_file', { Path: `${PROJECT}/app.js` })).decision, 'deny')
  assert.equal((await preTool('sinerji bitti', 'write_file', { Path: `${ITM_ROOT}/AGENTS.md` })).decision, 'deny')
  assert.equal((await preTool('sinerji bitti', 'run_command', { CommandLine: 'git add app.js' })).decision, 'deny')
  assert.equal(
    (await preTool('sinerji bitti', 'run_command', { CommandLine: `git -C "${ITM_ROOT}" commit -m "x"` })).decision,
    'deny',
  )

  // Root read/worktree/ff-only sync commands are allowed
  assert.equal(
    (await preTool('sinerji bitti', 'run_command', { CommandLine: `git -C "${ITM_ROOT}" worktree list` })).decision,
    'allow',
  )
  assert.equal(
    (await preTool('sinerji bitti', 'run_command', { CommandLine: `git -C "${PROJECT}" pull --ff-only` })).decision,
    'allow',
  )
  assert.equal(
    (await preTool('sinerji bitti', 'run_command', { CommandLine: `git -C "${PROJECT}" merge -q --ff-only origin/main` }))
      .decision,
    'allow',
  )
  assert.equal((await preTool('sinerji bitti', 'run_command', { CommandLine: 'git stash list' })).decision, 'allow')

  // Worktree edits and git writes are allowed
  assert.equal((await preTool('sinerji bitti', 'edit_file', { Path: `${WORKTREE}/app.js` })).decision, 'allow')
  assert.equal((await preTool('sinerji bitti', 'write_file', { Path: `${ITM_WORKTREE}/AGENTS.md` })).decision, 'allow')
  assert.equal(
    (await preTool('sinerji bitti', 'run_command', {
      CommandLine: `git -C "${WORKTREE}" add app.js; git -C "${WORKTREE}" commit -m "ok"; git -C "${WORKTREE}" push origin HEAD:main`,
    })).decision,
    'allow',
  )
  assert.equal(
    (await preTool(
      'sinerji bitti',
      'run_command',
      { CommandLine: 'git add app.js; git commit -m "ok"; git push origin HEAD:main' },
      { cwd: WORKTREE },
    )).decision,
    'allow',
  )
  assert.equal(
    (await preTool('sinerji bitti', 'run_command', { CommandLine: `Set-Location "${WORKTREE}"\ngit add app.js` })).decision,
    'allow',
  )

  // Sweep commands remain blocked even in worktree
  assert.equal((await preTool('sinerji bitti', 'run_command', { CommandLine: 'git add -A' }, { cwd: WORKTREE })).decision, 'deny')
  assert.equal((await preTool('sinerji bitti', 'run_command', { CommandLine: 'git add .' }, { cwd: WORKTREE })).decision, 'deny')
  assert.equal(
    (await preTool('sinerji bitti', 'run_command', { CommandLine: 'git commit -am "all"' }, { cwd: WORKTREE })).decision,
    'deny',
  )
})

test('Mode re-locks immediately on next user message without «sinerji bitti»', async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinerji-cycle-'))
  const env = makeEnv(WORKTREE)
  assert.equal(
    (await preTool('sinerji bitti', 'edit_file', { Path: `${WORKTREE}/app.js` }, { stateDir, env, cwd: WORKTREE })).decision,
    'allow',
  )
  assert.equal(
    (await preTool('güzel oldu şimdi şuna bakalım', 'edit_file', { Path: `${WORKTREE}/app.js` }, { stateDir, env, cwd: WORKTREE }))
      .decision,
    'deny',
  )
})

test('CLI stdin/stdout end-to-end execution works via node sinerji-kilidi.mjs', async () => {
  const input = JSON.stringify({
    hookEventName: 'PreToolUse',
    conversationId: 'e2e-cli-test',
    cwd: PROJECT,
    workspacePaths: [PROJECT],
    lastUserInput: 'bunu değiştirelim mi?',
    toolCall: { id: 'c1', name: 'edit_file', args: { Path: 'C:\\claude\\yatırım_takip\\app.js' } },
  })
  const out = execFileSync(process.execPath, [SCRIPT], { input, encoding: 'utf8' })
  const parsed = JSON.parse(out)
  assert.equal(parsed.decision, 'deny')
  assert.match(parsed.reason, /sinerji bitti/)
})

test('pencere.mjs opens worktree outside repo, pushes, closes cleanly, and fast-forwards root', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pencere-test-'))
  const remoteDir = path.join(tmp, 'remote.git')
  const repoDir = path.join(tmp, 'demo-proje')
  const pencerelerDir = path.join(tmp, 'gemini-pencereler')
  const prevEnv = process.env.GEMINI_PENCERELER_DIR
  process.env.GEMINI_PENCERELER_DIR = pencerelerDir
  try {
    execFileSync('git', ['init', '--bare', remoteDir], { stdio: 'ignore' })
    execFileSync('git', ['clone', remoteDir, repoDir], { stdio: 'ignore' })
    execFileSync('git', ['-C', repoDir, 'checkout', '-b', 'main'], { stdio: 'ignore' })
    execFileSync('git', ['-C', repoDir, 'config', 'user.name', 'Test'], { stdio: 'ignore' })
    execFileSync('git', ['-C', repoDir, 'config', 'user.email', 'test@example.com'], { stdio: 'ignore' })
    fs.writeFileSync(path.join(repoDir, 'a.txt'), 'v1\n')
    execFileSync('git', ['-C', repoDir, 'add', 'a.txt'], { stdio: 'ignore' })
    execFileSync('git', ['-C', repoDir, 'commit', '-m', 'init'], { stdio: 'ignore' })
    execFileSync('git', ['-C', repoDir, 'push', '-u', 'origin', 'main'], { stdio: 'ignore' })

    const opened = openWorktree(repoDir, 'gorev-1')
    assert.equal(fs.existsSync(opened.wtPath), true)
    assert.equal(fs.statSync(path.join(opened.wtPath, '.git')).isFile(), true)
    assert.equal(fs.statSync(path.join(repoDir, '.git')).isDirectory(), true)

    fs.writeFileSync(path.join(opened.wtPath, 'a.txt'), 'v2\n')
    execFileSync('git', ['-C', opened.wtPath, 'add', 'a.txt'], { stdio: 'ignore' })
    execFileSync('git', ['-C', opened.wtPath, 'commit', '-m', 'v2'], { stdio: 'ignore' })
    execFileSync('git', ['-C', opened.wtPath, 'push', 'origin', 'HEAD:main'], { stdio: 'ignore' })

    closeWorktree(repoDir, 'gorev-1')
    assert.equal(fs.existsSync(opened.wtPath), false)
    assert.equal(fs.readFileSync(path.join(repoDir, 'a.txt'), 'utf8').trim(), 'v2')
  } finally {
    if (prevEnv === undefined) delete process.env.GEMINI_PENCERELER_DIR
    else process.env.GEMINI_PENCERELER_DIR = prevEnv
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('Work mode: deploy.ps1 olan depoda doğrudan git push reddedilir', async () => {
  const env = createEnv({
    normalizePath: kural.normalizePath,
    cwd: ITM_WORKTREE,
    workspacePaths: [PROJECT],
    gitKind: (dir) => (dir === 'c:/claude/gemini-pencereler/itm-master/agents-md' ? 'worktree' : null),
    exists: (p) => p === 'c:/claude/gemini-pencereler/itm-master/agents-md/deploy.ps1',
  })
  const push = await preTool('sinerji bitti', 'run_command', { CommandLine: 'git push origin HEAD:main' }, { env, cwd: ITM_WORKTREE })
  assert.equal(push.decision, 'deny')
  assert.match(push.reason, /deploy\.ps1/)
  const deploy = await preTool('sinerji bitti', 'run_command', { CommandLine: '.\deploy.ps1' }, { env, cwd: ITM_WORKTREE })
  assert.equal(deploy.decision, 'allow')
})

test('CLI: çekirdek yüklenemezse araç çağrısı reddedilir', () => {
  const input = JSON.stringify({
    hookEventName: 'PreToolUse',
    conversationId: 'e2e-no-core',
    cwd: PROJECT,
    workspacePaths: [PROJECT],
    lastUserInput: 'sinerji bitti',
    toolCall: { id: 'c1', name: 'run_command', args: { CommandLine: 'git status' } },
  })
  const out = execFileSync(process.execPath, [SCRIPT], {
    input,
    encoding: 'utf8',
    env: { ...process.env, SINERJI_KURAL: 'C:/yok/kural.mjs' },
  })
  const parsed = JSON.parse(out)
  assert.equal(parsed.decision, 'deny')
  assert.match(parsed.reason, /C:\/yok\/kural\.mjs/)
})

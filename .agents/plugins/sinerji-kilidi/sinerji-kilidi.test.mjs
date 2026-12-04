import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createEnv, handleHook, PHRASE } from './sinerji-kilidi.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(__dirname, 'sinerji-kilidi.mjs')
const PROJECT = 'C:/claude/yatırım_takip'

function makeEnv(cwd = PROJECT) {
  return createEnv({
    cwd,
    workspacePaths: [PROJECT],
    artifactDirectoryPath: 'C:/Users/sy dell/.gemini/antigravity/brain/conv-1',
    hasGit: (dir) => dir === 'c:/claude/yatırım_takip' || dir === 'c:/claude/itm-master',
  })
}

function preTool(lastUserInput, name, args, opts = {}) {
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

test('PHRASE matches Turkish dotted/dotless i and spacing variants', () => {
  assert.equal(PHRASE.test('sinerji bitti'), true)
  assert.equal(PHRASE.test('SİNERJİ   BİTTİ'), true)
  assert.equal(PHRASE.test('tamam, sinerji bitti yapalım'), true)
  assert.equal(PHRASE.test('evet yapabiliriz'), false)
  assert.equal(PHRASE.test('tamam ok'), false)
})

test('Talk mode blocks file edits inside project and any git repo', () => {
  assert.equal(preTool('evet yapalım', 'edit_file', { Path: 'C:\\claude\\yatırım_takip\\app.js' }).decision, 'deny')
  assert.equal(preTool('tamam', 'write_file', { Path: 'C:\\claude\\itm-master\\foo.txt' }).decision, 'deny')
  assert.equal(preTool('tamam', 'write_file', { Path: 'C:\\claude\\northstar yedek\\note.txt' }).decision, 'allow')
  assert.equal(
    preTool('tamam', 'write_file', { Path: 'C:\\Users\\sy dell\\.gemini\\antigravity\\brain\\conv-1\\plan.md' }).decision,
    'allow',
  )
})

test('Talk mode blocks git write, deploy, SQL write, and project file mutations', () => {
  const blocked = [
    'git commit -m "x"',
    'git -C "C:\\claude\\yatırım_takip" commit -m "x"',
    'git push origin main',
    'git add app.js',
    'npx wrangler deploy',
    'npx wrangler d1 execute northstar2 --remote --command "DELETE FROM transactions"',
    'npx wrangler d1 execute northstar2 --remote --file wipe.sql',
    'Set-Content app.js "hi"',
    'echo hi > app.js',
    'Set-Location "C:\\claude\\yatırım_takip"\nRemove-Item app.js',
  ]
  for (const cmd of blocked) {
    const res = preTool('onu yapabiliriz', 'run_command', { CommandLine: cmd })
    assert.equal(res.decision, 'deny', `Expected deny for: ${cmd}`)
  }
})

test('Talk mode allows reads, SELECT queries, git status/pull --ff-only, and external DB backups', () => {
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
    const res = preTool('bakalım', 'run_command', { CommandLine: cmd })
    assert.equal(res.decision, 'allow', `Expected allow for: ${cmd} (got: ${res.reason})`)
  }
})

test('Talk mode blocks mutating MCP tools and schedule/workflow, allows read MCP tools', () => {
  assert.equal(preTool('bak', 'call_mcp_tool', { ServerName: 'cloudflare', ToolName: 'docs' }).decision, 'allow')
  assert.equal(preTool('bak', 'call_mcp_tool', { ServerName: 'cloudflare', ToolName: 'whoami' }).decision, 'allow')
  assert.equal(preTool('bak', 'call_mcp_tool', { ServerName: 'cloudflare', ToolName: 'execute' }).decision, 'deny')
  assert.equal(preTool('bak', 'schedule', { DurationSeconds: 60, Prompt: 'x' }).decision, 'deny')
  assert.equal(preTool('bak', 'run_workflow', { Script: 'pass' }).decision, 'deny')
})

test('Work mode («sinerji bitti») allows writes/commit/push/deploy, still blocks git add -A / . / commit -a', () => {
  assert.equal(preTool('sinerji bitti', 'edit_file', { Path: 'C:\\claude\\yatırım_takip\\app.js' }).decision, 'allow')
  assert.equal(preTool('sinerji bitti', 'run_command', { CommandLine: 'git add app.js && git commit -m "ok" && git push' }).decision, 'allow')
  assert.equal(preTool('sinerji bitti', 'run_command', { CommandLine: 'npx wrangler deploy' }).decision, 'allow')
  assert.equal(preTool('sinerji bitti', 'run_command', { CommandLine: 'git add -A' }).decision, 'deny')
  assert.equal(preTool('sinerji bitti', 'run_command', { CommandLine: 'git add .' }).decision, 'deny')
  assert.equal(preTool('sinerji bitti', 'run_command', { CommandLine: 'git commit -am "all"' }).decision, 'deny')
})

test('Mode re-locks immediately on next user message without «sinerji bitti»', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinerji-cycle-'))
  const env = makeEnv()
  assert.equal(
    preTool('sinerji bitti', 'edit_file', { Path: 'C:\\claude\\yatırım_takip\\app.js' }, { stateDir, env }).decision,
    'allow',
  )
  assert.equal(
    preTool('güzel oldu şimdi şuna bakalım', 'edit_file', { Path: 'C:\\claude\\yatırım_takip\\app.js' }, { stateDir, env }).decision,
    'deny',
  )
})

test('CLI stdin/stdout end-to-end execution works via node sinerji-kilidi.mjs', () => {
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

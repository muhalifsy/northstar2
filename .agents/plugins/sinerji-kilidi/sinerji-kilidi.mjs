import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Default talk mode: writes, git mutations, deploys, and DB mutations are
// blocked unless the user's latest message contains «sinerji bitti».
// Pure reads and backups outside project/git folders are always allowed.

export const PHRASE = /s[iıİI]nerj[iıİI]\s+b[iıİI]tt[iıİI]/i

const TALK_NOTE =
  '[sinerji-kilidi] Konuşma modu aktif (son mesajda «sinerji bitti» yok). ' +
  'Proje dosyalarını değiştirme, git yazma, deploy ve DB yazma teknik olarak engelli; ' +
  'okuma, inceleme, DB SELECT ve proje dışına yedek alma serbesttir. ' +
  '«evet», «tamam», «yapabiliriz» izin değildir.'

const WORK_NOTE =
  '[sinerji-kilidi] Uygulama modu açık («sinerji bitti»): bu mesajın işi için yazma, commit, push ve deploy izni var. ' +
  'Ana kök klasöre doğrudan yazma teknik olarak engellidir; ' +
  'node C:/claude/yatırım_takip/.agents/plugins/sinerji-kilidi/pencere.mjs ac <proje-yolu> <ad> ile ' +
  'C:/claude/gemini-pencereler/<proje>/<ad> worktree açıp orada çalış, bitince push/deploy et ve pencere.mjs kapat ile kapat. ' +
  'git add -A / . / commit -a yasak; yalnızca değiştirilen dosyaları tek tek ekle.'

const FILE_WRITE_TOOLS = new Set([
  'edit_file',
  'write_file',
  'replace_file_content',
  'multi_replace_file_content',
  'write_to_file',
  'Edit',
  'Write',
  'MultiEdit',
  'NotebookEdit',
])

const ALWAYS_BLOCKED_IN_TALK = new Set(['schedule', 'run_workflow'])

const MCP_READ_EXACT = new Set(['docs', 'search', 'whoami', 'ping', 'health'])
const MCP_READ_PREFIX = /^(get|list|read|query|describe|inspect|fetch|view|check|status|find|lookup|show|search)[_-]?/i

const PULL_NOT_FF = String.raw`pull(?!\s+--ff-only(?:\s+[\w.][\w./-]*){0,2}\s*(?:$|[;&|\n]))`

const SHELL_RULES = [
  [
    new RegExp(
      String.raw`\bgit\s+(?:-C\s+\S+\s+)*(commit|push|merge|rebase|reset|revert|tag|cherry-pick|add|rm|mv|restore|checkout|switch|${PULL_NOT_FF}|apply|am|clean)\b`,
      'i',
    ),
    'git yazma komutu',
  ],
  [/\bgit\s+(?:-C\s+\S+\s+)*stash(?!\s+(list|show))\b/i, 'git stash'],
  [/\bgit\s+(?:-C\s+\S+\s+)*branch\s+-[dDmM]\b/i, 'git branch silme/taşıma'],
  [/\bdeploy\.ps1\b(?![^;&|\n]*-DryRun)/i, 'deploy'],
  [
    /\bwrangler\s+(deploy|publish|delete|rollback|secret|versions\s+deploy|d1\s+(create|delete|import|migrations\s+apply|time-travel\s+restore)|kv\S*\s+(put|delete)|r2\s+object\s+(put|delete))\b(?![^;&|\n]*--dry-run)/i,
    'wrangler yazma/deploy',
  ],
  [/\bwrangler\s+d1\s+execute\b[^;&|\n]*--file\b/i, 'wrangler d1 execute --file'],
  [/\bcf\s+(deploy|delete|publish|rollback|d1\s+(create|delete|import))\b(?![^;&|\n]*--dry-run)/i, 'cf yazma/deploy'],
  [
    /\b(npm|pnpm|yarn|bun)\s+(publish|unpublish|version|install|i|add|uninstall|remove|update|upgrade)\b/i,
    'paket kurulumu/yayını',
  ],
  [/\b(apt|apt-get)\s+(install|remove|purge|upgrade|dist-upgrade)\b/i, 'sunucuda paket değişikliği'],
  [
    /\bgh\s+(pr\s+(create|merge|close|comment|edit|review)|issue\s+(create|close|comment|edit)|release\s+(create|delete|upload|edit)|repo\s+(create|delete|edit|rename))\b/i,
    'GitHub yazma komutu',
  ],
  [/\bgh\s+api\b[^;&|\n]*(-X|--method)\s*(POST|PUT|PATCH|DELETE)\b/i, 'GitHub API yazma'],
  [
    /\bcurl\b[^;&|\n]*(\s(-X|--request)\s*(POST|PUT|PATCH|DELETE)\b|\s(-d|--data\S*|-F|--form|-T|--upload-file)(\s|=))/i,
    'curl ile veri gönderme',
  ],
  [/\b(Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b[^;&|\n]*-Method\s+(Post|Put|Patch|Delete)\b/i, 'web isteğiyle veri gönderme'],
  [/\bsend_mail\.py\b/i, 'mail gönderme'],
  [/\bboard_yorum\.py\b/i, 'Board yorum yazma'],
  [/\b(systemctl|service)\s+(\S+\s+)?(start|stop|restart|reload|enable|disable|mask|unmask)\b/i, 'servis değişikliği'],
  [/\bcrontab\s+(-r|-e|\S+\.\S+)/i, 'cron değişikliği'],
  [/\b(docker|docker-compose|kubectl)\s+(run|rm|stop|start|restart|up|down|apply|delete|exec|compose\s+(up|down))\b/i, 'konteyner değişikliği'],
  [/\b(reboot|shutdown)\b/i, 'yeniden başlatma'],
]

const GIT_SWEEP = [
  /\bgit\s+(?:-C\s+\S+\s+)*add\b[^;&|\n]*(?:\s)(-A|--all|\.)(?=\s|$|[;&|\n])/i,
  /\bgit\s+(?:-C\s+\S+\s+)*commit\b[^;&|\n]*\s-(?!-)[a-zA-Z]*a[a-zA-Z]*(?=\s|$|[;&|\n])/,
]

const MERGE_NOT_FF = String.raw`merge(?!\s+(?:-q\s+|--quiet\s+)*--ff-only\b)`
const GIT_ROOT_WRITE = new RegExp(
  String.raw`\bgit\s+(?:-C\s+(\S+)\s+)*(commit|push|${MERGE_NOT_FF}|rebase|reset|revert|cherry-pick|add|rm|mv|restore|checkout|switch|apply|am|clean|stash(?!\s+(?:list|show)\b)|${PULL_NOT_FF})\b`,
  'gi',
)

const SQL_WRITE =
  /\b(INSERT\s+(OR\s+\w+\s+)?INTO|UPDATE\s+\w+\s+SET|DELETE\s+(\w+\s+)?FROM|DROP\s+(TABLE|INDEX|VIEW|DATABASE|TRIGGER|PROCEDURE)|ALTER\s+TABLE|(?<!SHOW\s+)CREATE\s+(TABLE|INDEX|VIEW|TRIGGER|PROCEDURE|DATABASE)|TRUNCATE\s+TABLE|REPLACE\s+INTO|SET\s+(GLOBAL|PERSIST)\b)/i

const SCRIPT_WRITE =
  /\bopen\(|writeFileSync\(|writeFile\(|appendFile(?:Sync)?\(|\.write_text\(|\.write_bytes\(|\.to_csv\(|\.to_excel\(|\.save\(|shutil\.(?:copy\w*|move|rmtree)\(|os\.(?:remove|rename|replace|makedirs|mkdir|unlink)\(/g
const LAST_LITERAL = /shutil\.(copy|move)|os\.(rename|replace)/

const LAUNCHER = /\b(bash\s+-c|sh\s+-c|cmd(\.exe)?\s+\/c|-Command|eval|powershell(\.exe)?|pwsh)\b/i

const CMD_POS = String.raw`(?:^|[;&(\n]|(?<!\\)\||\b(?:then|do|else|xargs|nohup|time|sudo(?:\s+-u\s+\S+)?)\s)\s*`
const FILE_CMD = new RegExp(
  CMD_POS + String.raw`(rm|rmdir|mv|cp|mkdir|touch|tee|truncate|ln|chmod|chown|dd|unzip|install|tar|sed)\b`,
  'g',
)
const COPY_CMD = new RegExp(CMD_POS + String.raw`(scp|rsync)\b`, 'g')

const PS_CMDLET =
  /\b(Set-Content|Add-Content|Out-File|Clear-Content|Remove-Item|New-Item|Move-Item|Copy-Item|Rename-Item|Expand-Archive|Compress-Archive|Set-ItemProperty|New-ItemProperty|Remove-ItemProperty|Invoke-WebRequest|iwr|Start-BitsTransfer)\b/gi
const PS_PATH_FLAGS = new Set(['path', 'literalpath', 'destination', 'destinationpath', 'filepath', 'outfile'])
const PS_VALUE_FLAGS = new Set([
  'itemtype', 'value', 'encoding', 'filter', 'include', 'exclude', 'newname', 'name', 'inputobject',
  'width', 'stream', 'type', 'propertytype', 'uri', 'method', 'headers', 'body', 'contenttype', 'credential',
  'compressionlevel', 'delimiter', 'erroraction', 'source', 'useragent', 'timeoutsec',
])

// --- path helpers -----------------------------------------------------------

function unquoteToken(t) {
  return t.replace(/^['"]+|['"]+$/g, '')
}

export function normalizePath(p) {
  if (!p) return ''
  let s = String(p).normalize('NFC').replace(/\\/g, '/')
  const drive = s.match(/^\/([a-z])(\/|$)/i)
  if (drive) s = `${drive[1]}:/${s.slice(3)}`
  const parts = s.split('/')
  const out = [parts[0] ?? '']
  for (const seg of parts.slice(1)) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (out.length > 1) out.pop()
      continue
    }
    out.push(seg)
  }
  const joined = out.length === 1 ? `${out[0]}/` : out.join('/')
  return joined.replace(/\/+$/, '').toLowerCase()
}

export function resolvePath(raw, cwd) {
  let p = unquoteToken(String(raw || '').trim()).normalize('NFC').replace(/\\/g, '/')
  if (!p) return null
  const envMatch = p.match(/^(?:\$\{(\w+)\}|\$env:(\w+)|%(\w+)%|\$(\w+))/i)
  if (envMatch) {
    const name = (envMatch[1] ?? envMatch[2] ?? envMatch[3] ?? envMatch[4] ?? '').toUpperCase()
    if (name !== 'PWD' && name !== 'CD') return null
    p = `${cwd}${p.slice(envMatch[0].length)}`
  } else if (p.startsWith('~')) {
    return null
  }
  const drive = p.match(/^\/([a-z])(\/|$)/i)
  if (drive) p = `${drive[1]}:/${p.slice(3)}`
  else if (!/^[a-z]:\//i.test(p) && !p.startsWith('/')) {
    if (!cwd) return null
    p = `${cwd}/${p}`
  }
  return normalizePath(p)
}

export function createEnv({ cwd = '', workspacePaths = [], artifactDirectoryPath = '', hasGit, gitKind } = {}) {
  const normCwd = normalizePath(cwd)
  const roots = workspacePaths.map(normalizePath).filter(Boolean)
  const artifactDir = normalizePath(artifactDirectoryPath)
  const tempDir = normalizePath(os.tmpdir())
  const detectGitKindAt =
    gitKind ??
    (hasGit
      ? (dir) => (hasGit(dir) ? 'root' : null)
      : (dir) => {
          try {
            const st = fs.statSync(path.join(dir, '.git'))
            return st.isDirectory() ? 'root' : st.isFile() ? 'worktree' : null
          } catch {
            return null
          }
        })

  function walkGitKind(absNormPath) {
    if (!absNormPath) return null
    let dir = absNormPath
    for (let i = 0; i < 40 && dir.includes('/'); i++) {
      const kind = detectGitKindAt(dir)
      if (kind) return kind
      const idx = dir.lastIndexOf('/')
      if (idx <= 0) break
      dir = dir.slice(0, idx)
    }
    return null
  }

  return {
    cwd: normCwd,
    roots,
    artifactDir,
    tempDir,
    gitKind: walkGitKind,
    isScratch(absNormPath) {
      if (!absNormPath) return false
      if (artifactDir && (absNormPath === artifactDir || absNormPath.startsWith(`${artifactDir}/`))) return true
      if (tempDir && (absNormPath === tempDir || absNormPath.startsWith(`${tempDir}/`))) return true
      return (
        absNormPath === '/dev/null' ||
        absNormPath === '$null' ||
        absNormPath.startsWith('/tmp/') ||
        absNormPath.includes('/temp/') ||
        absNormPath.includes('/scratchpad/')
      )
    },
    isProject(absNormPath) {
      if (!absNormPath) return false
      if (artifactDir && (absNormPath === artifactDir || absNormPath.startsWith(`${artifactDir}/`))) {
        return false
      }
      for (const r of roots) {
        if (absNormPath === r || absNormPath.startsWith(`${r}/`)) return true
      }
      return walkGitKind(absNormPath) !== null
    },
  }
}

function isProjectRaw(raw, env) {
  const p = resolvePath(raw, env.cwd)
  return p !== null && env.isProject(p)
}

function remoteFree(raw) {
  const p = unquoteToken(String(raw || '').trim())
  return /^\/(tmp|var\/tmp)(\/|$)/.test(p) || p === '/dev/null'
}

function targetBlocked(raw, remote, env) {
  return remote ? !remoteFree(raw) : isProjectRaw(raw, env)
}

// --- shell parsing ----------------------------------------------------------

function stripHeredocs(command) {
  return command.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, ' ')
}

function quotedParts(text) {
  const out = []
  for (const m of text.matchAll(/'[^']*'|"(?:\\.|[^"\\])*"/g)) {
    const s = m[0]
    const inner = s.slice(1, -1)
    out.push({
      start: m.index ?? 0,
      end: (m.index ?? 0) + s.length,
      content: s[0] === '"' ? inner.replace(/\\(["\\$`])/g, '$1') : inner,
    })
  }
  return out
}

// Replace quoted ranges with '_' of identical length so character indices and
// flag argument token counts (e.g. `git -C "path with spaces" commit`) stay intact.
function maskQuotes(text, quotes) {
  let out = text
  for (const q of quotes) {
    out = out.slice(0, q.start) + '_'.repeat(q.end - q.start) + out.slice(q.end)
  }
  return out
}

function segmentEnd(plain, i) {
  const m = plain.slice(i).search(/[;&|()\n]/)
  return m < 0 ? plain.length : i + m
}

function tokens(s) {
  return (s.match(/'[^']*'|"(?:\\.|[^"\\])*"|\S+/g) ?? []).filter(
    (t) => !/^\d?[<>]/.test(t) && !/^[<>]/.test(t),
  )
}

function fileTargets(cmd, args) {
  const words = args.filter((a) => !a.startsWith('-'))
  const flagVal = (flag) => {
    const i = args.findIndex((a) => flag.test(a))
    return i >= 0 ? args[i + 1] : undefined
  }
  switch (cmd) {
    case 'cp':
    case 'mv':
    case 'ln':
    case 'install': {
      const t = flagVal(/^(-t|--target-directory)$/)
      if (t) return [t]
      return cmd === 'mv' ? words : words.slice(-1)
    }
    case 'chmod':
    case 'chown':
      return words.slice(1)
    case 'dd':
      return args.filter((a) => a.startsWith('of=')).map((a) => a.slice(3))
    case 'unzip':
      return [flagVal(/^-d$/) ?? '.']
    case 'tar': {
      const first = args[0] ?? ''
      const extract = /^-?[a-zA-Z]*x/.test(first) || args.includes('--extract')
      const create = /^-?[a-zA-Z]*c/.test(first) || args.includes('--create')
      if (extract) return [flagVal(/^(-C|--directory)$/) ?? '.']
      if (create) {
        const f = flagVal(/^-?[a-zA-Z]*f$/)
        return f ? [f] : []
      }
      return []
    }
    case 'sed':
      return args.some((a) => /^(-[a-zA-Z]*i|--in-place)/.test(a)) ? words.slice(-1) : []
    case 'mkdir':
    case 'truncate': {
      const skip = new Set()
      args.forEach((a, i) => {
        if (a === '-m' || a === '-s') skip.add(i + 1)
      })
      return args.filter((a, i) => !a.startsWith('-') && !skip.has(i))
    }
    default:
      return words
  }
}

function psTargets(cmdlet, args) {
  const named = {}
  const positional = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? ''
    if (/^-\w/.test(a)) {
      const [flag = '', inline] = a.slice(1).toLowerCase().split(':', 2)
      if (PS_PATH_FLAGS.has(flag)) {
        const v = inline || args[++i]
        if (v) (named[flag] ??= []).push(v)
      } else if (PS_VALUE_FLAGS.has(flag) && inline === undefined) {
        i++
      }
      continue
    }
    positional.push(a)
  }
  const pick = (...keys) => keys.flatMap((k) => named[k] ?? [])
  const src = pick('path', 'literalpath', 'filepath')
  const dest = pick('destination', 'destinationpath', 'outfile')
  const c = cmdlet.toLowerCase()
  if (c === 'invoke-webrequest' || c === 'iwr') return pick('outfile')
  if (['copy-item', 'move-item', 'compress-archive', 'expand-archive', 'start-bitstransfer'].includes(c)) {
    const moved = c === 'move-item' ? (src.length ? src : positional.slice(0, 1)) : []
    if (dest.length) return [...moved, ...dest]
    const pos = src.length ? positional : positional.slice(1)
    if (pos.length) return [...moved, ...pos.slice(-1)]
    return c === 'compress-archive' ? moved : [...moved, '.']
  }
  if (src.length) return src.slice(0, 1)
  return dest.length ? dest : positional.slice(0, 1)
}

function updateEffectiveEnv(command, env) {
  let effectiveCwd = env.cwd
  const lines = command.split(/\r?\n/)
  for (const line of lines) {
    const m = line.match(
      /^\s*(?:\w+=\S*\s*;\s*)*(?:cd|Set-Location|sl)\s+(?:-(?:Literal)?Path\s+)?('[^']*'|"[^"]*"|[^\s;&|]+)\s*(?:$|&&|;)/i,
    )
    if (m) {
      const dir = resolvePath(m[1], effectiveCwd)
      effectiveCwd = dir ?? '/__proje-disi__'
    }
  }
  return effectiveCwd === env.cwd ? env : { ...env, cwd: effectiveCwd }
}

export function shellBlock(command, env, remote = false, depth = 0) {
  const body = stripHeredocs(command)
  const quotes = quotedParts(body)
  const plain = maskQuotes(body, quotes)
  const where = remote ? 'sunucuda ' : ''

  for (const [pattern, label] of SHELL_RULES) {
    if (pattern.test(plain)) return label
  }

  for (const m of plain.matchAll(FILE_CMD)) {
    const cmd = m[1] ?? ''
    const start = (m.index ?? 0) + m[0].length
    const args = tokens(body.slice(start, segmentEnd(plain, start)))
    const targets = fileTargets(cmd, args)
    if (!targets.length && ['rm', 'rmdir', 'mv', 'tee', 'touch', 'mkdir'].includes(cmd)) {
      return `${where}${cmd} (hedef görünmüyor)`
    }
    for (const t of targets) {
      if (targetBlocked(t, remote, env)) return `${where}${cmd} ${unquoteToken(t)}`
    }
  }

  for (const m of plain.matchAll(COPY_CMD)) {
    const start = (m.index ?? 0) + m[0].length
    const args = tokens(body.slice(start, segmentEnd(plain, start)))
    const words = []
    for (let i = 0; i < args.length; i++) {
      const a = args[i] ?? ''
      if (/^-[iPoFeS]$/.test(a)) {
        i++
        continue
      }
      if (!a.startsWith('-')) words.push(a)
    }
    const dest = unquoteToken(words[words.length - 1] ?? '')
    const host = dest.match(/^(?:[^/\\:\s]+@)?[^/\\:\s]{2,}:(.*)$/)
    if (host) {
      if (!remoteFree(host[1] || '/')) return `sunucuya dosya gönderme (${dest})`
    } else if (dest && targetBlocked(dest, remote, env)) {
      return `${where}${m[1]} → ${dest}`
    }
  }

  for (const m of plain.matchAll(PS_CMDLET)) {
    const start = (m.index ?? 0) + m[0].length
    const args = tokens(body.slice(start, segmentEnd(plain, start)))
    const targets = psTargets(m[1] ?? '', args)
    if (!targets.length && !/^(invoke-webrequest|iwr)$/i.test(m[1] ?? '')) {
      return `${m[1]} (hedef görünmüyor)`
    }
    for (const t of targets) {
      if (targetBlocked(t, remote, env)) return `${m[1]} ${unquoteToken(t)}`
    }
  }

  for (const m of plain.matchAll(/(?:^|[^0-9&<>=-])\d?>>?(?!=)/g)) {
    const at = (m.index ?? 0) + m[0].length
    const t = (body.slice(at).match(/^\s*('[^']*'|"(?:\\.|[^"\\])*"|[^\s|&;<>()]+)/) ?? [])[1] ?? ''
    if (!t || t.startsWith('&')) continue
    if (targetBlocked(t, remote, env)) return `${where}dosyaya yazma (> ${unquoteToken(t)})`
  }

  for (const m of plain.matchAll(/\b(?:curl|wget)\b[^;&|\n]*?\s(?:-o|-O|--output|--output-document)(?=[\s=])/g)) {
    const at = (m.index ?? 0) + m[0].length
    const t = (body.slice(at).match(/^[\s=]*('[^']*'|"(?:\\.|[^"\\])*"|\S+)/) ?? [])[1] ?? ''
    if (t && targetBlocked(t, remote, env)) return `${where}indirme proje klasörüne (${unquoteToken(t)})`
  }

  if (depth < 3) {
    const ssh = plain.search(/\bssh\b/)
    const launcher = LAUNCHER.test(plain)
    if (ssh >= 0 || launcher) {
      for (const q of quotes) {
        const toRemote = remote || (ssh >= 0 && q.start > ssh)
        if (!toRemote && !launcher) continue
        const hit = shellBlock(q.content, env, toRemote, depth + 1)
        if (hit) return hit
      }
    }
  }

  return null
}

function scriptBlock(command, env) {
  if (SQL_WRITE.test(command)) return 'veritabanı değişikliği'
  const viaSsh = /\bssh\b/.test(command)
  for (const m of command.matchAll(SCRIPT_WRITE)) {
    const at = m.index ?? 0
    const args = command.slice(at + m[0].length, at + m[0].length + 400).split(/\)\s*(?:[:\n;]|as\b|\.)/)[0] ?? ''
    if (m[0] === 'open(' && !/,\s*(?:mode\s*=\s*)?['"][rwaxbt+]*[wax][rwaxbt+]*['"]/.test(args)) continue
    let lits = [...args.matchAll(/(?:[rbf]?)('[^'\n]*'|"[^"\n]*")/g)].map((x) => (x[1] ?? '').slice(1, -1))
    if (/write_(text|bytes)/.test(m[0])) {
      const recv = command.slice(Math.max(0, at - 200), at).match(/Path\(\s*[rbf]?('[^'\n]*'|"[^"\n]*")\s*\)$/)
      lits = recv ? [(recv[1] ?? '').slice(1, -1)] : []
    }
    const firstArg = (args.split(',')[0] ?? '').trim()
    const firstIsLiteral = /^[rbf]?('[^'\n]*'|"[^"\n]*")$/.test(firstArg)
    let target = LAST_LITERAL.test(m[0]) ? lits[lits.length - 1] : firstIsLiteral ? lits[0] : undefined
    if (target !== undefined && /[{}]/.test(target)) target = undefined
    if (target === undefined) {
      const text = command.normalize('NFC').replace(/\\/g, '/').toLowerCase()
      for (const r of env.roots) {
        if (r && (text.includes(r) || text.includes(r.replace(/^([a-z]):/, '/$1')))) {
          return `betikle proje klasörüne yazma (${m[0]})`
        }
      }
      if (env.cwd && env.isProject(env.cwd)) return `betikle proje klasörüne yazma (${m[0]})`
      continue
    }
    if (target.startsWith('/') && !/^\/[a-z]\//i.test(target)) {
      if (viaSsh && !remoteFree(target)) return `sunucuda betikle dosya yazma (${target})`
      continue
    }
    if (isProjectRaw(target, env)) return `betikle proje klasörüne yazma (${target})`
  }
  return null
}

export function blockedInTalk(toolName, toolArgs, env) {
  if (FILE_WRITE_TOOLS.has(toolName)) {
    const filePath = String(
      toolArgs?.Path ?? toolArgs?.TargetFile ?? toolArgs?.file_path ?? toolArgs?.notebook_path ?? '',
    )
    if (!filePath) return `${toolName} (hedef yol yok)`
    return isProjectRaw(filePath, env) ? `${toolName} ${filePath} (proje dosyası)` : null
  }
  if (toolName === 'run_command') {
    const command = String(toolArgs?.CommandLine ?? toolArgs?.command ?? '')
    const effEnv = updateEffectiveEnv(command, env)
    const hit = shellBlock(command, effEnv) ?? scriptBlock(command, effEnv)
    return hit ? `run_command: ${hit}` : null
  }
  if (ALWAYS_BLOCKED_IN_TALK.has(toolName)) return toolName
  if (toolName === 'call_mcp_tool') {
    const mcpTool = String(toolArgs?.ToolName ?? toolArgs?.toolName ?? '')
    if (!mcpTool) return 'call_mcp_tool (bilinmeyen araç)'
    const lower = mcpTool.toLowerCase()
    if (MCP_READ_EXACT.has(lower) || MCP_READ_PREFIX.test(lower)) return null
    return `call_mcp_tool (${mcpTool})`
  }
  return null
}

export function blockedInWork(toolName, toolArgs, env) {
  if (FILE_WRITE_TOOLS.has(toolName)) {
    const filePath = String(
      toolArgs?.Path ?? toolArgs?.TargetFile ?? toolArgs?.file_path ?? toolArgs?.notebook_path ?? '',
    )
    if (!filePath || !env) return null
    const resolved = resolvePath(filePath, env.cwd)
    if (!resolved || env.isScratch(resolved)) return null
    if (env.gitKind(resolved) === 'root') {
      return (
        `ana kök klasöre yazma engellendi (${filePath}) — ` +
        'önce pencere.mjs ac <proje-yolu> <ad> ile C:/claude/gemini-pencereler/<proje>/<ad> worktree aç'
      )
    }
    return null
  }
  if (toolName !== 'run_command') return null
  const command = String(toolArgs?.CommandLine ?? toolArgs?.command ?? '')
  const body = stripHeredocs(command)
  const quotes = quotedParts(body)
  const plain = maskQuotes(body, quotes)
  if (GIT_SWEEP.some((p) => p.test(plain))) {
    return 'git add -A / . veya git commit -a yasak (yalnızca değiştirilen dosyaları tek tek ekle)'
  }
  if (!env) return null
  const effEnv = updateEffectiveEnv(command, env)
  for (const m of plain.matchAll(GIT_ROOT_WRITE)) {
    const start = m.index ?? 0
    const rawSeg = body.slice(start, start + m[0].length)
    const cMatches = [...rawSeg.matchAll(/-C\s+('[^']*'|"[^"]*"|\S+)/g)]
    const lastC = cMatches.length ? cMatches[cMatches.length - 1][1] : null
    const targetDir = lastC ? resolvePath(lastC, effEnv.cwd) : effEnv.cwd
    if (targetDir && effEnv.gitKind(targetDir) === 'root') {
      return (
        `ana kök klasörde git yazma komutu engellendi (${m[2]}) — ` +
        'önce pencere.mjs ac <proje-yolu> <ad> ile C:/claude/gemini-pencereler/<proje>/<ad> worktree aç'
      )
    }
  }
  return null
}

// --- per-conversation state -------------------------------------------------

function statePathFor(conversationId, stateDir) {
  const dir = stateDir || path.join(os.tmpdir(), 'agy-sinerji-kilidi')
  const safe = String(conversationId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_')
  return path.join(dir, `${safe}.json`)
}

function readState(conversationId, stateDir) {
  try {
    const raw = fs.readFileSync(statePathFor(conversationId, stateDir), 'utf8')
    const parsed = JSON.parse(raw)
    return {
      writeAllowed: Boolean(parsed?.writeAllowed),
      lastPrompt: typeof parsed?.lastPrompt === 'string' ? parsed.lastPrompt : '',
    }
  } catch {
    return { writeAllowed: false, lastPrompt: '' }
  }
}

function writeState(conversationId, state, stateDir) {
  try {
    const file = statePathFor(conversationId, stateDir)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(state), 'utf8')
  } catch {
    // Non-fatal: live lastUserInput is still checked directly on each hook call.
  }
}

export function handleHook(payload, opts = {}) {
  const event = String(payload?.hookEventName ?? '')
  const conversationId = String(payload?.conversationId ?? 'default')
  const prev = readState(conversationId, opts.stateDir)
  const hasInput = typeof payload?.lastUserInput === 'string' && payload.lastUserInput.trim().length > 0
  const allowed = hasInput ? PHRASE.test(payload.lastUserInput) : prev.writeAllowed

  if (event === 'PreInvocation') {
    const promptChanged = hasInput && payload.lastUserInput !== prev.lastPrompt
    if (hasInput) {
      writeState(conversationId, { writeAllowed: allowed, lastPrompt: payload.lastUserInput }, opts.stateDir)
    }
    if (promptChanged || payload?.invocationNum === 1) {
      return {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: allowed ? WORK_NOTE : TALK_NOTE,
            },
          },
        ],
      }
    }
    return {}
  }

  if (event === 'PreToolUse') {
    if (hasInput && (allowed !== prev.writeAllowed || payload.lastUserInput !== prev.lastPrompt)) {
      writeState(conversationId, { writeAllowed: allowed, lastPrompt: payload.lastUserInput }, opts.stateDir)
    }
    const toolName = String(payload?.toolCall?.name ?? '')
    const toolArgs = payload?.toolCall?.args ?? {}

    const env =
      opts.env ??
      createEnv({
        cwd: payload?.cwd ?? '',
        workspacePaths: Array.isArray(payload?.workspacePaths) ? payload.workspacePaths : [],
        artifactDirectoryPath: payload?.artifactDirectoryPath ?? '',
      })

    if (allowed) {
      const workReason = blockedInWork(toolName, toolArgs, env)
      if (workReason) {
        return {
          decision: 'deny',
          reason: `[sinerji-kilidi] ${workReason}`,
        }
      }
      return { decision: 'allow' }
    }

    const reason = blockedInTalk(toolName, toolArgs, env)
    if (reason) {
      return {
        decision: 'deny',
        reason:
          `[sinerji-kilidi] Konuşma modundayız (son mesajda «sinerji bitti» yok): ${reason} engellendi. ` +
          'Değişiklik/commit/push/deploy için kullanıcının «sinerji bitti» onayını bekle.',
      }
    }
    return { decision: 'allow' }
  }

  return {}
}

// --- CLI entrypoint ---------------------------------------------------------

function main() {
  let raw = ''
  try {
    raw = fs.readFileSync(0, 'utf8')
    const payload = raw.trim() ? JSON.parse(raw) : {}
    const result = handleHook(payload)
    process.stdout.write(JSON.stringify(result))
  } catch (err) {
    // Fail-closed for PreToolUse so an error never silently bypasses the write lock.
    const isPreTool = raw.includes('PreToolUse')
    const out = isPreTool
      ? { decision: 'deny', reason: `[sinerji-kilidi] Kilit betiği hatası: ${err?.message || err}` }
      : {}
    process.stdout.write(JSON.stringify(out))
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isDirectRun) {
  main()
}

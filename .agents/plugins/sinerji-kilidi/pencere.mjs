import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_BASE = 'C:/claude/gemini-pencereler'
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,40}$/

function baseDir() {
  return path.resolve(process.env.GEMINI_PENCERELER_DIR || DEFAULT_BASE)
}

function runGit(cwd, args, { allowFail = false } = {}) {
  try {
    return {
      ok: true,
      out: execFileSync('git', ['-C', cwd, ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim(),
    }
  } catch (err) {
    if (allowFail) {
      return {
        ok: false,
        out: String(err?.stdout || ''),
        err: String(err?.stderr || err?.message || ''),
      }
    }
    const msg = String(err?.stderr || err?.message || err).trim()
    throw new Error(`git ${args.join(' ')} başarısız: ${msg}`)
  }
}

export function findRepoRoot(targetPath) {
  const res = runGit(path.resolve(targetPath), ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  return path.dirname(res.out)
}

function normSlash(p) {
  return path.resolve(p).replace(/\\/g, '/').toLowerCase()
}

function registeredWorktrees(repoRoot) {
  const { out } = runGit(repoRoot, ['worktree', 'list', '--porcelain'])
  const paths = new Set()
  const branches = new Set()
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) paths.add(normSlash(line.slice(9).trim()))
    else if (line.startsWith('branch refs/heads/')) branches.add(line.slice(18).trim())
  }
  return { paths, branches }
}

function hasRef(repoRoot, ref) {
  return runGit(repoRoot, ['rev-parse', '--verify', '--quiet', ref], { allowFail: true }).ok
}

function baseRef(repoRoot) {
  if (hasRef(repoRoot, 'origin/main')) return 'origin/main'
  if (hasRef(repoRoot, 'main')) return 'main'
  return 'HEAD'
}

function fetchMain(repoRoot) {
  if (runGit(repoRoot, ['remote', 'get-url', 'origin'], { allowFail: true }).ok) {
    runGit(repoRoot, ['fetch', '-q', 'origin', 'main'])
  }
}

function supur(repoRoot, projDir) {
  runGit(repoRoot, ['worktree', 'prune'], { allowFail: true })
  const reg = registeredWorktrees(repoRoot)
  if (fs.existsSync(projDir)) {
    for (const entry of fs.readdirSync(projDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const full = path.join(projDir, entry.name)
      if (reg.paths.has(normSlash(full))) continue
      const inside = fs.readdirSync(full)
      if (inside.length === 0) {
        try {
          fs.rmdirSync(full)
          console.log(`   süpürüldü: boş klasör ${entry.name}`)
        } catch {}
      }
    }
  }
  const ref = baseRef(repoRoot)
  const list = runGit(repoRoot, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/pencere/'], {
    allowFail: true,
  })
  for (const branch of list.out.split(/\r?\n/).filter(Boolean)) {
    if (reg.branches.has(branch)) continue
    if (runGit(repoRoot, ['merge-base', '--is-ancestor', branch, ref], { allowFail: true }).ok) {
      runGit(repoRoot, ['branch', '-D', branch], { allowFail: true })
      console.log(`   süpürüldü: dal ${branch} (${ref} içinde)`)
    }
  }
}

function autoName() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `p${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

export function openWorktree(repoPath, name) {
  const repoRoot = findRepoRoot(repoPath)
  const projName = path.basename(repoRoot)
  const ad = name || autoName()
  if (!NAME_RE.test(ad)) throw new Error(`pencere adı yalnız küçük harf, rakam ve tire olmalı: ${ad}`)
  const projDir = path.join(baseDir(), projName)
  const wtPath = path.join(projDir, ad)
  const branch = `pencere/${ad}`
  if (fs.existsSync(wtPath)) throw new Error(`zaten var: ${wtPath}`)

  fetchMain(repoRoot)
  supur(repoRoot, projDir)
  fs.mkdirSync(projDir, { recursive: true })
  const ref = baseRef(repoRoot)
  runGit(repoRoot, ['worktree', 'add', '-q', '--no-track', '-b', branch, wtPath, ref])
  const sha = runGit(wtPath, ['rev-parse', '--short', 'HEAD']).out
  console.log(`   ok: ${wtPath} (dal ${branch}, ${ref} ${sha})`)
  return { repoRoot, wtPath, branch, sha }
}

export function closeWorktree(repoPath, name, { force = false } = {}) {
  if (!name) throw new Error('kapatılacak pencerenin adı gerekli')
  const repoRoot = findRepoRoot(repoPath)
  const projName = path.basename(repoRoot)
  const projDir = path.join(baseDir(), projName)
  const wtPath = path.join(projDir, name)
  const branch = `pencere/${name}`
  if (!fs.existsSync(wtPath)) throw new Error(`yok: ${wtPath}`)

  const dirty = runGit(wtPath, ['status', '--porcelain']).out
  if (dirty && !force) {
    throw new Error(`commit edilmemiş değişiklik var (--zorla ile atılabilir):\n${dirty}`)
  }
  fetchMain(repoRoot)
  const ref = baseRef(repoRoot)
  const merged = runGit(wtPath, ['merge-base', '--is-ancestor', 'HEAD', ref], { allowFail: true }).ok
  if (!merged && !force) {
    const ahead = runGit(wtPath, ['log', '--oneline', `${ref}..HEAD`], { allowFail: true }).out
    throw new Error(`dalda ${ref} içine girmemiş commit var (--zorla ile atılabilir):\n${ahead}`)
  }

  const removeArgs = force ? ['worktree', 'remove', '--force', wtPath] : ['worktree', 'remove', wtPath]
  runGit(repoRoot, removeArgs, { allowFail: true })
  if (registeredWorktrees(repoRoot).paths.has(normSlash(wtPath))) {
    throw new Error(`git worktree remove başarısız (kayıt duruyor): ${wtPath}`)
  }
  runGit(repoRoot, ['branch', '-D', branch], { allowFail: true })
  supur(repoRoot, projDir)

  // Ana klasör temiz ve main dalındaysa ileri sar
  const rootBranch = runGit(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true }).out
  const rootDirty = runGit(repoRoot, ['status', '--porcelain'], { allowFail: true }).out
  if (rootBranch === 'main' && !rootDirty && hasRef(repoRoot, 'origin/main')) {
    const ff = runGit(repoRoot, ['merge', '-q', '--ff-only', 'origin/main'], { allowFail: true })
    if (ff.ok) console.log(`   ok: ana klasör güncel (${repoRoot})`)
    else console.log(`   uyarı: ana klasör ileri sarılamadı (${repoRoot})`)
  }
  console.log(`   ok: ${name} kapandı (${branch} silindi)`)
  return { repoRoot, wtPath, branch }
}

export function listWorktrees(repoPath) {
  const repoRoot = findRepoRoot(repoPath)
  const { out } = runGit(repoRoot, ['worktree', 'list'])
  console.log(out)
  return out
}

function main(argv) {
  const [cmd = 'liste', repo = process.cwd(), name, ...rest] = argv
  const force = rest.includes('--zorla') || rest.includes('--force') || name === '--zorla'
  if (cmd === 'ac') openWorktree(repo, name)
  else if (cmd === 'kapat') closeWorktree(repo, name, { force })
  else if (cmd === 'liste') listWorktrees(repo)
  else throw new Error('kullanım: node pencere.mjs <ac|kapat|liste> <proje-yolu> [ad] [--zorla]')
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isDirect) {
  try {
    main(process.argv.slice(2))
  } catch (err) {
    console.error(`   HATA: ${err?.message || err}`)
    process.exit(1)
  }
}

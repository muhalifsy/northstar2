import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Gemini/Antigravity bağlayıcısı. Karar ortak çekirdekte:
// C:/claude/itm-master/tools/sinerji-modu/hooks/kural.mjs (Claude eklentisiyle aynı dosya,
// 2026-12-05; itm CLAUDE_ALL «Eklentiler: ortak kural çekirdeği»). Yol SINERJI_KURAL ile ezilir.
// Çekirdek yüklenemezse ya da hata verirse araç çağrısı reddedilir (fail-closed).
//
// Burada kalanlar: Antigravity kanca biçimi, konuşma başına durum dosyası, dosya
// sistemi ortamı (createEnv) ve pencere.mjs.

export const PHRASE = /s[iıİI]nerj[iıİI]\s+b[iıİI]tt[iıİI]/i

export const KURAL_YOLU = process.env.SINERJI_KURAL || 'C:/claude/itm-master/tools/sinerji-modu/hooks/kural.mjs'
const PENCERE =
  'node C:/claude/yatırım_takip/.agents/plugins/sinerji-kilidi/pencere.mjs ac <proje-yolu> <ad> ' +
  '(C:/claude/gemini-pencereler/<proje>/<ad>; bitince pencere.mjs kapat)'

let kuralPromise = null
export function loadKural(yol = KURAL_YOLU) {
  if (!kuralPromise) kuralPromise = import(pathToFileURL(yol).href)
  return kuralPromise
}

export function createEnv({ normalizePath, cwd = '', workspacePaths = [], artifactDirectoryPath = '', gitKind, exists } = {}) {
  const roots = workspacePaths.map(normalizePath).filter(Boolean)
  const artifactDir = normalizePath(artifactDirectoryPath)
  const tempDir = normalizePath(os.tmpdir())
  const under = (p, d) => d && (p === d || p.startsWith(`${d}/`))
  return {
    cwd: normalizePath(cwd),
    roots,
    isScratch(p) {
      if (!p) return false
      if (under(p, artifactDir) || under(p, tempDir)) return true
      return p === '/dev/null' || p === '$null' || p.startsWith('/tmp/') || p.includes('/temp/') || p.includes('/scratchpad/')
    },
    gitKind:
      gitKind ??
      ((dir) => {
        try {
          const st = fs.statSync(path.join(dir, '.git'))
          return st.isDirectory() ? 'root' : st.isFile() ? 'worktree' : null
        } catch {
          return null
        }
      }),
    exists: exists ?? ((p) => fs.existsSync(p)),
  }
}

// --- konuşma başına durum -----------------------------------------------------

function statePathFor(conversationId, stateDir) {
  const dir = stateDir || path.join(os.tmpdir(), 'agy-sinerji-kilidi')
  const safe = String(conversationId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_')
  return path.join(dir, `${safe}.json`)
}

function readState(conversationId, stateDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(statePathFor(conversationId, stateDir), 'utf8'))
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
    // Sorun değil: son kullanıcı mesajı her çağrıda yeniden okunur.
  }
}

export async function handleHook(payload, opts = {}) {
  const event = String(payload?.hookEventName ?? '')
  const conversationId = String(payload?.conversationId ?? 'default')
  const prev = readState(conversationId, opts.stateDir)
  const hasInput = typeof payload?.lastUserInput === 'string' && payload.lastUserInput.trim().length > 0
  const allowed = hasInput ? PHRASE.test(payload.lastUserInput) : prev.writeAllowed

  if (event === 'PreInvocation') {
    const promptChanged = hasInput && payload.lastUserInput !== prev.lastPrompt
    if (hasInput) writeState(conversationId, { writeAllowed: allowed, lastPrompt: payload.lastUserInput }, opts.stateDir)
    if (!promptChanged && payload?.invocationNum !== 1) return {}
    const k = opts.kural ?? (await loadKural())
    return { injectSteps: [{ systemMessage: { systemMessage: allowed ? k.workNote(PENCERE) : k.TALK_NOTE } }] }
  }

  if (event !== 'PreToolUse') return {}

  if (hasInput && (allowed !== prev.writeAllowed || payload.lastUserInput !== prev.lastPrompt)) {
    writeState(conversationId, { writeAllowed: allowed, lastPrompt: payload.lastUserInput }, opts.stateDir)
  }
  const k = opts.kural ?? (await loadKural())
  const env =
    opts.env ??
    createEnv({
      normalizePath: k.normalizePath,
      cwd: payload?.cwd ?? '',
      workspacePaths: Array.isArray(payload?.workspacePaths) ? payload.workspacePaths : [],
      artifactDirectoryPath: payload?.artifactDirectoryPath ?? '',
    })
  const action = k.fromGemini(String(payload?.toolCall?.name ?? ''), payload?.toolCall?.args ?? {})

  if (allowed) {
    const why = await k.blockedInWork(action, env, PENCERE)
    return why ? { decision: 'deny', reason: `[sinerji] ${why} engellendi.` } : { decision: 'allow' }
  }
  const why = await k.blockedInTalk(action, env)
  if (!why) return { decision: 'allow' }
  return {
    decision: 'deny',
    reason:
      `[sinerji] Konuşma modundayız (son mesajda «sinerji bitti» yok): ${why} engellendi. ` +
      'Değişiklik/commit/push/deploy için kullanıcının «sinerji bitti» onayını bekle.',
  }
}

// --- komut satırı -----------------------------------------------------------------

async function main() {
  let raw = ''
  try {
    raw = fs.readFileSync(0, 'utf8')
    const payload = raw.trim() ? JSON.parse(raw) : {}
    process.stdout.write(JSON.stringify(await handleHook(payload)))
  } catch (err) {
    // PreToolUse'da hata kilidi asla sessizce açmaz.
    const out = raw.includes('PreToolUse')
      ? { decision: 'deny', reason: `[sinerji] Kilit hatası (çekirdek ${KURAL_YOLU}): ${err?.message || err}` }
      : {}
    process.stdout.write(JSON.stringify(out))
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isDirectRun) main()

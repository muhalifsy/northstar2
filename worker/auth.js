import { nowIso, randomHex } from "./util.js";
import { parseBody, json } from "./http.js";
import { ensureDb, ensureLoginAttemptsDb } from "./db.js";

export async function handleRegister(request, env) {
  ensureDb(env);

  const body = await parseBody(request);
  const username = body.username;
  const password = body.password;

  if (!username || !password) {
    return json(request, { error: "Username and password are required." }, 400);
  }

  if (username.length < 2 || username.length > 64) {
    return json(request, { error: "Username must be between 2 and 64 characters." }, 400);
  }

  if (password.length < 6) {
    return json(request, { error: "Password must be at least 6 characters." }, 400);
  }

  const registerKeys = registerAttemptKeys(request);
  if (registerKeys.length) {
    const waitMinutes = await blockedMinutes(env, registerKeys, REGISTER_MAX_ATTEMPTS, REGISTER_WINDOW_MINUTES);
    if (waitMinutes) {
      return json(request, { error: `Too many registration attempts. Try again in ${waitMinutes} minute${waitMinutes === 1 ? "" : "s"}.` }, 429);
    }
  }

  const existing = await env.DB.prepare(
    "SELECT id FROM users WHERE username = ?"
  ).bind(username).first();

  if (existing) {
    if (registerKeys.length) await recordAttempt(env, registerKeys, REGISTER_WINDOW_MINUTES);
    return json(request, { error: "That username is already taken." }, 409);
  }

  const salt = randomHex(16);
  const passwordHash = await hashPassword(password, salt);
  const userId = crypto.randomUUID();

  await env.DB.prepare(
    "INSERT INTO users (id, username, password_hash, salt, created_at, status, is_admin) VALUES (?, ?, ?, ?, ?, 'pending', 0)"
  ).bind(userId, username, passwordHash, salt, nowIso()).run();

  if (registerKeys.length) await recordAttempt(env, registerKeys, REGISTER_WINDOW_MINUTES);

  return json(request, {
    ok: true,
    pending: true,
    message: "Your registration was received. Your account becomes active once an admin approves it.",
  });
}

export async function handleLogin(request, env) {
  ensureDb(env);

  const body = await parseBody(request);
  const username = body.username;
  const password = body.password;

  if (!username || !password) {
    return json(request, { error: "Username and password are required." }, 400);
  }

  const attemptKeys = loginAttemptKeys(request, username);
  const waitMinutes = await blockedMinutes(env, attemptKeys, LOGIN_MAX_FAILURES, LOGIN_WINDOW_MINUTES);
  if (waitMinutes) {
    return json(request, { error: `Too many failed sign-ins. Try again in ${waitMinutes} minute${waitMinutes === 1 ? "" : "s"}.` }, 429);
  }

  const user = await env.DB.prepare(
    "SELECT id, username, password_hash, salt, status, is_admin FROM users WHERE username = ?"
  ).bind(username).first();

  if (!user) {
    await recordAttempt(env, attemptKeys, LOGIN_WINDOW_MINUTES);
    return json(request, { error: "Incorrect username or password." }, 401);
  }

  const passwordHash = await hashPassword(password, user.salt);
  if (!constantTimeEqual(passwordHash, user.password_hash)) {
    await recordAttempt(env, attemptKeys, LOGIN_WINDOW_MINUTES);
    return json(request, { error: "Incorrect username or password." }, 401);
  }
  await clearLoginFailures(env, attemptKeys);

  if (user.status !== "approved") {
    const msg = user.status === "rejected"
      ? "Your account was rejected. Please contact the admin."
      : "Your account is not approved yet. It is waiting for the admin.";
    return json(request, { error: msg }, 403);
  }

  const session = await createSession(env, user.id);
  return json(request, {
    ok: true,
    user: { id: user.id, username: user.username, isAdmin: !!user.is_admin },
    token: session.token,
  });
}

// Password guessing and registration spam: attempts are counted in
// login_attempts per username / IP; once the limit within the window is
// reached, further requests wait until the window passes.
const LOGIN_MAX_FAILURES = 5;
const LOGIN_WINDOW_MINUTES = 15;
const REGISTER_MAX_ATTEMPTS = 5;
const REGISTER_WINDOW_MINUTES = 60;

function loginAttemptKeys(request, username) {
  const keys = [`user:${String(username).trim().toLowerCase()}`];
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) keys.push(`ip:${ip}`);
  return keys;
}

function registerAttemptKeys(request) {
  const ip = request.headers.get("CF-Connecting-IP");
  return ip ? [`reg-ip:${ip}`] : [];
}

function windowStartIso(windowMinutes) {
  return new Date(Date.now() - windowMinutes * 60000).toISOString();
}

async function blockedMinutes(env, keys, maxAttempts, windowMinutes) {
  await ensureLoginAttemptsDb(env);
  const results = await env.DB.batch(keys.map((key) => env.DB.prepare(
    "SELECT failures, first_at FROM login_attempts WHERE key = ?"
  ).bind(key)));
  const windowStart = windowStartIso(windowMinutes);
  let wait = 0;
  for (const result of results) {
    const row = result.results?.[0];
    if (!row || row.failures < maxAttempts || row.first_at < windowStart) continue;
    const endsAt = Date.parse(row.first_at) + windowMinutes * 60000;
    wait = Math.max(wait, Math.ceil((endsAt - Date.now()) / 60000));
  }
  return wait;
}

async function recordAttempt(env, keys, windowMinutes) {
  await ensureLoginAttemptsDb(env);
  const now = nowIso();
  const windowStart = windowStartIso(windowMinutes);
  await env.DB.batch(keys.map((key) => env.DB.prepare(
    `INSERT INTO login_attempts (key, failures, first_at) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET
       failures = CASE WHEN first_at < ? THEN 1 ELSE failures + 1 END,
       first_at = CASE WHEN first_at < ? THEN excluded.first_at ELSE first_at END`
  ).bind(key, now, windowStart, windowStart)));
}

export function constantTimeEqual(a, b) {
  const left = String(a ?? "");
  const right = String(b ?? "");
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    diff |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return diff === 0;
}

async function clearLoginFailures(env, keys) {
  await env.DB.batch(keys.map((key) => env.DB.prepare("DELETE FROM login_attempts WHERE key = ?").bind(key)));
}

export async function handleLogout(request, env) {
  ensureDb(env);

  const token = getSessionToken(request);
  if (token) {
    await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(token).run();
  }

  return json(request, { ok: true });
}

export async function handleSession(request, env) {
  ensureDb(env);

  const user = await requireUser(request, env);
  if (!user) return json(request, { user: null });
  return json(request, { user: { id: user.id, username: user.username, isAdmin: user.isAdmin } });
}

export async function handleAdminListUsers(request, env) {
  ensureDb(env);
  const user = await requireUser(request, env);
  if (!user) return json(request, { error: "Unauthorized." }, 401);
  if (!user.isAdmin) return json(request, { error: "Forbidden." }, 403);

  const result = await env.DB.prepare(
    "SELECT id, username, status, is_admin AS isAdmin, created_at AS createdAt FROM users ORDER BY (status = 'pending') DESC, created_at DESC"
  ).all();

  const users = (result.results ?? []).map((u) => ({ ...u, isAdmin: !!u.isAdmin }));
  const pendingCount = users.filter((u) => u.status === "pending").length;
  return json(request, { users, pendingCount });
}

export async function handleAdminSetUserStatus(request, env, status) {
  ensureDb(env);
  const user = await requireUser(request, env);
  if (!user) return json(request, { error: "Unauthorized." }, 401);
  if (!user.isAdmin) return json(request, { error: "Forbidden." }, 403);

  const body = await request.json().catch(() => ({}));
  const targetId = (body?.userId || "").trim();
  if (!targetId) return json(request, { error: "userId is required." }, 400);

  const target = await env.DB.prepare(
    "SELECT id, is_admin FROM users WHERE id = ?"
  ).bind(targetId).first();
  if (!target) return json(request, { error: "User not found." }, 404);
  if (target.is_admin) return json(request, { error: "An admin account's status cannot be changed." }, 400);

  await env.DB.prepare("UPDATE users SET status = ? WHERE id = ?").bind(status, targetId).run();
  if (status === "rejected") {
    await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(targetId).run();
  }

  return json(request, { ok: true, status });
}

export async function requireUser(request, env) {
  const token = getSessionToken(request);
  if (!token) return null;

  const session = await env.DB.prepare(
    `SELECT sessions.id, sessions.user_id, sessions.expires_at, users.username, users.is_admin, users.status
     FROM sessions
     INNER JOIN users ON users.id = sessions.user_id
     WHERE sessions.id = ?`
  ).bind(token).first();

  if (!session) return null;

  if (session.status !== "approved") {
    return null;
  }

  if (new Date(session.expires_at).getTime() <= Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(token).run();
    return null;
  }

  return { id: session.user_id, username: session.username, isAdmin: !!session.is_admin };
}

async function createSession(env, userId) {
  const token = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();

  await env.DB.prepare(
    "INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)"
  ).bind(token, userId, expiresAt, nowIso()).run();

  return { token, expiresAt };
}

function getSessionToken(request) {
  const auth = request.headers.get("Authorization") || "";
  const bearer = auth.match(/^Bearer\s+(.+)$/i);
  return bearer?.[1] || "";
}

async function hashPassword(password, salt) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: encoder.encode(salt),
      iterations: 100000,
      hash: "SHA-256",
    },
    key,
    256
  );

  return [...new Uint8Array(bits)]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

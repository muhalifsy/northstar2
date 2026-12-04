// Run: node --test tests/worker-security.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedOrigin, corsHeaders } from "../worker/http.js";
import { constantTimeEqual, handleRegister, requireUser } from "../worker/auth.js";
import { handlePutSettings } from "../worker/portfolio.js";

// Minimal in-memory D1 double covering the queries used by auth/settings handlers.
function createMockDb({ users = [], sessions = [], loginAttempts = new Map(), userSettings = new Map() } = {}) {
  const prepare = (sql) => {
    const query = {
      sql: sql.replace(/\s+/g, " ").trim(),
      args: [],
      bind(...args) {
        query.args = args;
        return query;
      },
      async first() {
        const s = query.sql;
        if (s.startsWith("SELECT id FROM users WHERE username = ?")) {
          return users.find((u) => u.username === query.args[0]) || null;
        }
        if (s.startsWith("SELECT sessions.id, sessions.user_id")) {
          const ses = sessions.find((item) => item.id === query.args[0]);
          if (!ses) return null;
          const user = users.find((u) => u.id === ses.user_id);
          if (!user) return null;
          return {
            id: ses.id,
            user_id: ses.user_id,
            expires_at: ses.expires_at,
            username: user.username,
            is_admin: user.is_admin,
            status: user.status,
          };
        }
        if (s.startsWith("SELECT failures, first_at FROM login_attempts WHERE key = ?")) {
          return loginAttempts.get(query.args[0]) || null;
        }
        return null;
      },
      async run() {
        const s = query.sql;
        if (s.startsWith("CREATE TABLE") || s.startsWith("CREATE INDEX")) {
          return { success: true };
        }
        if (s.startsWith("INSERT INTO users")) {
          const [id, username, password_hash, salt, created_at] = query.args;
          users.push({ id, username, password_hash, salt, created_at, status: "pending", is_admin: 0 });
          return { success: true };
        }
        if (s.startsWith("INSERT INTO login_attempts")) {
          const [key, now, windowStart] = query.args;
          const existing = loginAttempts.get(key);
          if (!existing || existing.first_at < windowStart) {
            loginAttempts.set(key, { key, failures: 1, first_at: now });
          } else {
            existing.failures += 1;
          }
          return { success: true };
        }
        if (s.startsWith("DELETE FROM sessions WHERE id = ?")) {
          const idx = sessions.findIndex((item) => item.id === query.args[0]);
          if (idx >= 0) sessions.splice(idx, 1);
          return { success: true };
        }
        if (s.startsWith("INSERT OR REPLACE INTO user_settings")) {
          const [userId, key, value, updatedAt] = query.args;
          userSettings.set(`${userId}:${key}`, { value, updatedAt });
          return { success: true };
        }
        return { success: true };
      },
      async all() {
        const row = await query.first();
        return { results: row ? [row] : [] };
      },
    };
    return query;
  };

  return {
    prepare,
    async batch(statements) {
      const results = [];
      for (const stmt of statements) {
        if (stmt.sql.startsWith("SELECT")) {
          results.push(await stmt.all());
        } else {
          results.push(await stmt.run());
        }
      }
      return results;
    },
    state: { users, sessions, loginAttempts, userSettings },
  };
}

// ---- CORS ----

test("isAllowedOrigin permits production, same-origin preview, and localhost only", () => {
  assert.equal(isAllowedOrigin("https://northstar2.suleymannet.workers.dev"), true);
  assert.equal(isAllowedOrigin("http://localhost:8787"), true);
  assert.equal(isAllowedOrigin("http://127.0.0.1:8787"), true);
  assert.equal(
    isAllowedOrigin("https://abc123-northstar2.suleymannet.workers.dev", "https://abc123-northstar2.suleymannet.workers.dev/api/session"),
    true
  );
  assert.equal(isAllowedOrigin("https://evil.example", "https://northstar2.suleymannet.workers.dev/api/session"), false);
  assert.equal(isAllowedOrigin("https://codexabdyeni2.suleymannet.workers.dev", "https://northstar2.suleymannet.workers.dev/api/session"), false);
  assert.equal(isAllowedOrigin(""), false);
});

test("corsHeaders omits Access-Control-Allow-Origin for untrusted origins", () => {
  const badReq = new Request("https://northstar2.suleymannet.workers.dev/api/session", {
    headers: { Origin: "https://evil.example" },
  });
  const badHeaders = corsHeaders(badReq);
  assert.equal(badHeaders["Access-Control-Allow-Origin"], undefined);
  assert.equal(badHeaders.Vary, "Origin");

  const goodReq = new Request("https://northstar2.suleymannet.workers.dev/api/session", {
    headers: { Origin: "https://northstar2.suleymannet.workers.dev" },
  });
  const goodHeaders = corsHeaders(goodReq);
  assert.equal(goodHeaders["Access-Control-Allow-Origin"], "https://northstar2.suleymannet.workers.dev");
});

// ---- Auth ----

test("constantTimeEqual compares strings accurately across lengths", () => {
  assert.equal(constantTimeEqual("abc123", "abc123"), true);
  assert.equal(constantTimeEqual("abc123", "abc124"), false);
  assert.equal(constantTimeEqual("abc", "abcd"), false);
  assert.equal(constantTimeEqual("", ""), true);
});

test("requireUser rejects sessions whose user is no longer approved", async () => {
  const future = new Date(Date.now() + 3600_000).toISOString();
  const db = createMockDb({
    users: [
      { id: "u1", username: "alice", is_admin: 0, status: "approved" },
      { id: "u2", username: "bob", is_admin: 0, status: "rejected" },
      { id: "u3", username: "carol", is_admin: 0, status: "pending" },
    ],
    sessions: [
      { id: "tok-ok", user_id: "u1", expires_at: future },
      { id: "tok-rej", user_id: "u2", expires_at: future },
      { id: "tok-pend", user_id: "u3", expires_at: future },
    ],
  });
  const makeReq = (token) => new Request("https://northstar2.suleymannet.workers.dev/api/portfolio", {
    headers: { Authorization: `Bearer ${token}` },
  });

  const okUser = await requireUser(makeReq("tok-ok"), { DB: db });
  assert.equal(okUser?.username, "alice");
  assert.equal(await requireUser(makeReq("tok-rej"), { DB: db }), null);
  assert.equal(await requireUser(makeReq("tok-pend"), { DB: db }), null);
});

test("handleRegister enforces username length and IP rate limit", async () => {
  const db = createMockDb();
  const makeReg = (username, password = "secret123", ip = "203.0.113.10") => new Request(
    "https://northstar2.suleymannet.workers.dev/api/auth/register",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
      body: JSON.stringify({ username, password }),
    }
  );

  // Too short username rejected before rate limit
  const shortRes = await handleRegister(makeReg("a"), { DB: db });
  assert.equal(shortRes.status, 400);

  // 5 registrations from same IP succeed, 6th gets 429
  for (let i = 1; i <= 5; i += 1) {
    const res = await handleRegister(makeReg(`user${i}`), { DB: db });
    assert.equal(res.status, 200);
  }
  const throttled = await handleRegister(makeReg("user6"), { DB: db });
  assert.equal(throttled.status, 429);
});

// ---- Settings key allowlist ----

test("handlePutSettings allows taxRates/rebuyMonths/manualPortfolio and rejects internal keys", async () => {
  const future = new Date(Date.now() + 3600_000).toISOString();
  const db = createMockDb({
    users: [{ id: "u1", username: "alice", is_admin: 0, status: "approved" }],
    sessions: [{ id: "tok-ok", user_id: "u1", expires_at: future }],
  });
  const putSettings = (settings) => handlePutSettings(
    new Request("https://northstar2.suleymannet.workers.dev/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-ok" },
      body: JSON.stringify({ settings }),
    }),
    { DB: db }
  );

  const okRes = await putSettings({ taxRates: { tr: 0, usa: 20, crypto: 0 }, rebuyMonths: 6 });
  assert.equal(okRes.status, 200);
  assert.ok(db.state.userSettings.has("u1:taxRates"));
  assert.ok(db.state.userSettings.has("u1:rebuyMonths"));

  const revRes = await putSettings({ "revision:abd": "forged" });
  assert.equal(revRes.status, 400);
  assert.equal(db.state.userSettings.has("u1:revision:abd"), false);

  const levelsRes = await putSettings({ levels: { tickers: [] } });
  assert.equal(levelsRes.status, 400);
  assert.equal(db.state.userSettings.has("u1:levels"), false);
});

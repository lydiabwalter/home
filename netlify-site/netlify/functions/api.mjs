// Galley Draft API: accounts (username + password) and saved designs.
// Runs as a Netlify Function; data lives in Netlify Blobs.
//
// Required environment variable (Netlify > Project configuration > Environment variables):
//   SESSION_SECRET  a long random string (32+ characters) used to sign login cookies
// Optional:
//   SIGNUP_CODE     if set, people need this invite code to create an account
//   SIGNUP_DISABLED set to "1" to stop new sign-ups entirely

import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

const COOKIE = "gd_session";
const SESSION_DAYS = 30;
const MAX_DESIGN_BYTES = 2_000_000;
const MAX_DESIGNS = 500;
const LOCK_AFTER = 5;               // failed logins before a pause
const LOCK_MINUTES = 10;
const USER_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

const users = () => getStore({ name: "galley-users", consistency: "strong" });
const designs = () => getStore({ name: "galley-designs", consistency: "strong" });
// share links: "t/<token>" -> {u, id}; "by/<user>/<id>" -> token
const shares = () => getStore({ name: "galley-shares", consistency: "strong" });
const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
async function dropShare(u, id) {
  const st = shares(), tok = await st.get(`by/${u}/${id}`);
  if (tok) { await st.delete("t/" + tok); await st.delete(`by/${u}/${id}`); }
}

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
const fail = (status, code, error, headers) => json(status, { code, error }, headers);

const secret = () => process.env.SESSION_SECRET || "";
const b64u = (buf) => Buffer.from(buf).toString("base64url");

function scryptAsync(pw, salt) {
  return new Promise((res, rej) =>
    crypto.scrypt(pw.normalize("NFKC"), salt, 64, SCRYPT, (e, k) => (e ? rej(e) : res(k))));
}
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scryptAsync(pw, salt);
  return { salt: salt.toString("base64"), hash: key.toString("base64") };
}
async function checkPassword(pw, rec) {
  const key = await scryptAsync(pw, Buffer.from(rec.salt, "base64"));
  const want = Buffer.from(rec.hash, "base64");
  return want.length === key.length && crypto.timingSafeEqual(want, key);
}
const sameText = (a, b) => {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

function sign(payload) {
  const body = b64u(JSON.stringify(payload));
  const mac = b64u(crypto.createHmac("sha256", secret()).update(body).digest());
  return body + "." + mac;
}
function verify(token) {
  if (!token || token.indexOf(".") < 0) return null;
  const [body, mac] = token.split(".");
  const want = b64u(crypto.createHmac("sha256", secret()).update(body).digest());
  if (mac.length !== want.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(want))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}
function readCookie(req, name) {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
function sessionCookie(url, rec) {
  const tok = sign({ u: rec.username, v: rec.v, exp: Date.now() + SESSION_DAYS * 864e5 });
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}
const clearCookie = (url) =>
  `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${url.protocol === "https:" ? "; Secure" : ""}`;

async function currentUser(req) {
  const p = verify(readCookie(req, COOKIE));
  if (!p) return null;
  const rec = await users().get("u/" + p.u, { type: "json" });
  return rec && rec.v === p.v ? rec : null;
}
async function readBody(req, limit = 10_000) {
  const text = await req.text();
  if (text.length > limit) { const e = new Error("too big"); e.tooBig = true; throw e; }
  try { const v = JSON.parse(text || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}
const normUser = (s) => String(s || "").trim().toLowerCase();
const passwordProblem = (pw) =>
  typeof pw !== "string" || pw.length < 8 ? "Use a password of at least 8 characters."
  : pw.length > 200 ? "That password is too long." : null;

export default async (req) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, "").replace(/\/+$/, "") || "/";
  const method = req.method;

  if (secret().length < 32)
    return fail(500, "not_configured", "This site isn’t set up yet: the owner needs to add SESSION_SECRET (32+ characters) in Netlify, then redeploy.");
  // Every write comes from the app's own scripts; this header can't be sent by a plain cross-site form.
  if (method !== "GET" && req.headers.get("x-galley") !== "1")
    return fail(403, "bad_request", "Request refused.");

  try {
    if (path === "/config" && method === "GET")
      return json(200, { signupOpen: process.env.SIGNUP_DISABLED !== "1", needsCode: !!process.env.SIGNUP_CODE });

    if (path === "/signup" && method === "POST") {
      if (process.env.SIGNUP_DISABLED === "1") return fail(403, "signup_closed", "New accounts are turned off on this site.");
      const b = await readBody(req);
      const u = normUser(b.username);
      if (!USER_RE.test(u)) return fail(400, "bad_username", "Usernames are 3–32 characters: letters, numbers, dots, dashes or underscores.");
      const pp = passwordProblem(b.password); if (pp) return fail(400, "bad_password", pp);
      if (process.env.SIGNUP_CODE && !sameText(String(b.code || "").trim(), process.env.SIGNUP_CODE.trim()))
        return fail(403, "bad_code", "That invite code isn’t right. Ask whoever shared this site with you.");
      const rec = { username: u, display: String(b.username).trim(), ...(await hashPassword(b.password)), v: 1, created: Date.now(), fails: 0, lockUntil: 0 };
      const w = await users().setJSON("u/" + u, rec, { onlyIfNew: true });
      if (w && w.modified === false) return fail(409, "taken", "That username is taken. Try another.");
      return json(200, { username: rec.display }, { "set-cookie": sessionCookie(url, rec) });
    }

    if (path === "/login" && method === "POST") {
      const b = await readBody(req);
      const u = normUser(b.username), pw = String(b.password || "");
      const store = users();
      const rec = USER_RE.test(u) ? await store.get("u/" + u, { type: "json" }) : null;
      if (!rec) { await hashPassword(pw || "x"); return fail(401, "bad_login", "Wrong username or password."); }
      const now = Date.now();
      if (rec.lockUntil > now)
        return fail(429, "locked", `Too many tries. Wait ${Math.ceil((rec.lockUntil - now) / 60000)} minute(s) and try again.`);
      if (!(await checkPassword(pw, rec))) {
        rec.fails = (rec.fails || 0) + 1;
        if (rec.fails >= LOCK_AFTER) { rec.fails = 0; rec.lockUntil = now + LOCK_MINUTES * 60000; }
        await store.setJSON("u/" + u, rec);
        return fail(401, "bad_login", "Wrong username or password.");
      }
      if (rec.fails || rec.lockUntil) { rec.fails = 0; rec.lockUntil = 0; await store.setJSON("u/" + u, rec); }
      return json(200, { username: rec.display || rec.username }, { "set-cookie": sessionCookie(url, rec) });
    }

    // a shared design: read-only, no sign-in needed
    const sh = path.match(/^\/shared\/([^/]+)$/);
    if (sh && method === "GET") {
      const tok = decodeURIComponent(sh[1]);
      if (!TOKEN_RE.test(tok)) return fail(404, "not_found", "This share link isn’t valid.");
      const ref = await shares().get("t/" + tok, { type: "json" });
      const r = ref && await designs().getWithMetadata(ref.u + "/" + ref.id, { type: "text" });
      if (!r) return fail(404, "not_found", "This link has been turned off, or the design was deleted.");
      return json(200, { name: r.metadata?.name || "Untitled", updated: r.metadata?.updated || 0, json: r.data });
    }

    if (path === "/logout" && method === "POST")
      return json(200, { ok: true }, { "set-cookie": clearCookie(url) });

    // ---- everything below needs a signed-in user ----
    const me = await currentUser(req);
    if (!me) return fail(401, "signed_out", "Please sign in again.", { "set-cookie": clearCookie(url) });

    if (path === "/me" && method === "GET")
      return json(200, { username: me.display || me.username });

    if (path === "/password" && method === "POST") {
      const b = await readBody(req);
      if (!(await checkPassword(String(b.current || ""), me))) return fail(400, "bad_login", "Your current password isn’t right.");
      const pp = passwordProblem(b.next); if (pp) return fail(400, "bad_password", pp);
      Object.assign(me, await hashPassword(b.next), { v: (me.v || 1) + 1 });   // signs out other devices
      await users().setJSON("u/" + me.username, me);
      return json(200, { ok: true }, { "set-cookie": sessionCookie(url, me) });
    }

    const prefix = me.username + "/";
    if (path === "/designs" && method === "GET") {
      const store = designs();
      const { blobs } = await store.list({ prefix });
      const rows = await Promise.all(blobs.map(async (bl) => {
        const id = bl.key.slice(prefix.length), [m, tok] = await Promise.all([store.getMetadata(bl.key), shares().get(`by/${me.username}/${id}`)]);
        return m ? { id, name: m.metadata?.name || "Untitled", updated: m.metadata?.updated || 0, shared: !!tok } : null;
      }));
      return json(200, { designs: rows.filter(Boolean).sort((a, b) => b.updated - a.updated) });
    }

    const ds = path.match(/^\/designs\/([^/]+)\/share$/);
    if (ds) {
      const id = decodeURIComponent(ds[1]);
      if (!ID_RE.test(id)) return fail(400, "bad_id", "Bad design id.");
      const st = shares(), byKey = `by/${me.username}/${id}`;
      if (method === "GET") return json(200, { token: (await st.get(byKey)) || null });
      if (method === "POST") {
        if (!(await designs().getMetadata(prefix + id))) return fail(404, "not_found", "Save the design first, then share it.");
        let tok = await st.get(byKey);
        if (!tok) { tok = crypto.randomBytes(18).toString("base64url"); await st.setJSON("t/" + tok, { u: me.username, id }); await st.set(byKey, tok); }
        return json(200, { token: tok });
      }
      if (method === "DELETE") { await dropShare(me.username, id); return json(200, { ok: true }); }
    }

    const dm = path.match(/^\/designs\/([^/]+)$/);
    if (dm) {
      const id = decodeURIComponent(dm[1]);
      if (!ID_RE.test(id)) return fail(400, "bad_id", "Bad design id.");
      const store = designs(), key = prefix + id;
      if (method === "GET") {
        const r = await store.getWithMetadata(key, { type: "text" });
        if (!r) return fail(404, "not_found", "That design doesn’t exist any more.");
        return json(200, { name: r.metadata?.name || "Untitled", updated: r.metadata?.updated || 0, json: r.data });
      }
      if (method === "PUT") {
        const b = await readBody(req, MAX_DESIGN_BYTES + 4000);
        if (typeof b.json !== "string" || b.json.length > MAX_DESIGN_BYTES) return fail(413, "too_large", "This design is too large to save online.");
        try { const d = JSON.parse(b.json); if (!d || typeof d !== "object" || !Array.isArray(d.walls)) throw 0; }
        catch { return fail(400, "bad_design", "That isn’t a Galley Draft design."); }
        if (!(await store.getMetadata(key))) {
          const { blobs } = await store.list({ prefix });
          if (blobs.length >= MAX_DESIGNS) return fail(409, "quota_exceeded", `You have ${MAX_DESIGNS} saved designs. Delete some to make room.`);
        }
        const name = String(b.name || "Untitled").slice(0, 120);
        const updated = Number.isFinite(b.updated) ? b.updated : Date.now();
        await store.set(key, b.json, { metadata: { name, updated } });
        return json(200, { ok: true, updated });
      }
      if (method === "DELETE") { await dropShare(me.username, id); await store.delete(key); return json(200, { ok: true }); }
    }
    return fail(404, "not_found", "Not found.");
  } catch (e) {
    if (e && e.tooBig) return fail(413, "too_large", "That request is too large.");
    console.error(e);
    return fail(500, "server_error", "Something went wrong on the server. Try again in a moment.");
  }
};

export const config = { path: "/api/*" };

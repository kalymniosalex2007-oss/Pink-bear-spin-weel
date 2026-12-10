// Pink Bear Spin & Win – Cloudflare Worker + D1 (κάρτες μιας χρήσης, το δώρο κληρώνεται στον server)
import { PRIZES } from "./prizes.js";
const ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const enc = new TextEncoder();
class Resp { constructor(status, error) { this.status = status; this.body = { error }; } }
const rnd = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return a; };
const newCode = () => { let s = ""; for (const b of rnd(8)) s += ALPHA[b % 31]; return `SW-${s.slice(0,4)}-${s.slice(4)}`; };
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function hmac(secret, data) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}
const same = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
const clean = (v, max) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const normCode = c => clean(c, 20).toUpperCase();
function athensDayStart() { // αρχή τρέχουσας ημέρας (Europe/Athens) σε ms
  const d = new Date(), s = d.toLocaleString("sv-SE", { timeZone: "Europe/Athens" });
  const off = Math.round((Date.parse(s.replace(" ", "T") + "Z") - d.getTime()) / 1000) * 1000;
  return Date.parse(s.slice(0, 10) + "T00:00:00Z") - off;
}

export default {
  async fetch(req, env) {
    const cors = { "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN, "Access-Control-Allow-Headers": "Content-Type,Authorization", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Vary": "Origin" };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
    try { return json(await route(req, env)); }
    catch (e) { if (e instanceof Resp) return json(e.body, e.status); console.error(e); return json({ error: "Σφάλμα διακομιστή" }, 500); }
  }
};
async function audit(env, ip, action, target, detail) {
  await env.DB.prepare("INSERT INTO audit(ts,action,target,detail,ip) VALUES(?,?,?,?,?)").bind(Date.now(), action, target || null, detail ? String(detail).slice(0, 300) : null, ip).run();
}
async function limit(env, ip, kind, max, windowMs, record = true) {
  const r = await env.DB.prepare("SELECT COUNT(*) c FROM attempts WHERE ip=? AND kind=? AND ts>?").bind(ip, kind, Date.now() - windowMs).first();
  if (r.c >= max) throw new Resp(429, "Πολλές προσπάθειες. Δοκίμασε αργότερα.");
  if (record) await env.DB.prepare("INSERT INTO attempts(ip,kind,ts) VALUES(?,?,?)").bind(ip, kind, Date.now()).run();
}
async function requireAdmin(req, env) {
  const [exp, sig] = (req.headers.get("Authorization") || "").replace(/^Bearer /, "").split(".");
  if (!exp || !sig || Number(exp) < Date.now() || !same(sig, await hmac(env.SESSION_SECRET, "admin." + exp))) throw new Resp(401, "Απαιτείται σύνδεση");
}
async function drawPrize(env) {
  const { results } = await env.DB.prepare("SELECT prize_idx i, COUNT(*) c FROM cards WHERE spun_at>=? GROUP BY prize_idx").bind(athensDayStart()).all();
  const used = {}; for (const r of results) used[r.i] = r.c;
  const ok = PRIZES.map((p, i) => (p.weight > 0 && !(p.daily_max && (used[i] || 0) >= p.daily_max)) ? p.weight : 0);
  const total = ok.reduce((a, b) => a + b, 0);
  if (!total) { const f = PRIZES.findIndex(p => p.weight > 0); return f < 0 ? 0 : f; }
  const u = new Uint32Array(1); crypto.getRandomValues(u);
  let x = u[0] / 4294967296 * total;
  for (let i = 0; i < ok.length; i++) { x -= ok[i]; if (x < 0) return i; }
  return ok.length - 1;
}

async function route(req, env) {
  const url = new URL(req.url), p = url.pathname.replace(/\/+$/, ""), m = req.method;
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";
  const body = async () => { try { return await req.json(); } catch { throw new Resp(400, "Μη έγκυρο αίτημα"); } };
  let x;

  // ---------- ΔΗΜΟΣΙΑ ----------
  if (m === "GET" && p === "/api/prizes") return PRIZES.map(({ label, win }) => ({ label, win }));
  if (m === "GET" && (x = p.match(/^\/api\/card\/([\w-]{5,20})$/))) {
    await limit(env, ip, "badcode", 20, 3600e3, false);
    const c = await env.DB.prepare("SELECT status,prize_label,win,spun_at,claimed_at FROM cards WHERE code=?").bind(normCode(x[1])).first();
    if (!c) { await limit(env, ip, "badcode", 99, 3600e3); throw new Resp(404, "Η κάρτα δεν βρέθηκε. Έλεγξε τον κωδικό."); }
    return { status: c.status, prize_label: c.prize_label, win: !!c.win, spun_at: c.spun_at, claimed: !!c.claimed_at };
  }
  if (m === "POST" && p === "/api/spin") {
    await limit(env, ip, "badcode", 20, 3600e3, false); // μετράμε μόνο ΛΑΘΟΣ κωδικούς (το Wi-Fi του μαγαζιού μοιράζεται ίδια IP)
    const code = normCode((await body()).code);
    const c = await env.DB.prepare("SELECT status FROM cards WHERE code=?").bind(code).first();
    if (!c) { await limit(env, ip, "badcode", 99, 3600e3); throw new Resp(404, "Η κάρτα δεν βρέθηκε. Έλεγξε τον κωδικό."); }
    if (c.status !== "new") throw new Resp(409, c.status === "void" ? "Η κάρτα έχει ακυρωθεί." : "Η κάρτα έχει ήδη χρησιμοποιηθεί.");
    const i = await drawPrize(env), pr = PRIZES[i], now = Date.now();
    // Ατομικό UPDATE: μόνο ένα αίτημα μπορεί να περάσει από 'new' → μία κάρτα = ένας γύρος
    const r = await env.DB.prepare("UPDATE cards SET status='spun',prize_idx=?,prize_label=?,win=?,spun_at=? WHERE code=? AND status='new'").bind(i, pr.label, pr.win ? 1 : 0, now, code).run();
    if (r.meta.changes !== 1) throw new Resp(409, "Η κάρτα έχει ήδη χρησιμοποιηθεί.");
    await audit(env, ip, "card_spun", code, pr.label);
    return { index: i, label: pr.label, win: pr.win, spun_at: now };
  }

  // ---------- ΔΙΑΧΕΙΡΙΣΤΗΣ ----------
  if (m === "POST" && p === "/api/admin/login") {
    await limit(env, ip, "login", 6, 900e3, false);
    const b = await body();
    const ok = same(await hmac(env.SESSION_SECRET, "pw." + clean(b.password, 200)), await hmac(env.SESSION_SECRET, "pw." + env.ADMIN_PASSWORD));
    if (!ok) { await env.DB.prepare("INSERT INTO attempts(ip,kind,ts) VALUES(?,?,?)").bind(ip, "login", Date.now()).run(); await audit(env, ip, "login_failed"); throw new Resp(401, "Λάθος κωδικός"); }
    const exp = Date.now() + 12 * 3600e3;
    await audit(env, ip, "login_ok");
    return { token: `${exp}.${await hmac(env.SESSION_SECRET, "admin." + exp)}` };
  }
  if (p.startsWith("/api/admin/")) {
    await requireAdmin(req, env);
    const q = (sql, ...a) => env.DB.prepare(sql).bind(...a);
    if (m === "POST" && p === "/api/admin/cards") {
      const n = Math.round(Number((await body()).count));
      if (!(n >= 1 && n <= 50)) throw new Resp(400, "Από 1 έως 50 κάρτες τη φορά");
      for (let attempt = 0; attempt < 3; attempt++) {
        const codes = Array.from({ length: n }, newCode), now = Date.now();
        try { await env.DB.batch(codes.map(c => q("INSERT INTO cards(code,created_at) VALUES(?,?)", c, now))); await audit(env, ip, "cards_created", null, `${n} κάρτες`); return { codes }; } catch (e) {}
      }
      throw new Resp(500, "Δοκίμασε ξανά");
    }
    if (m === "GET" && p === "/api/admin/cards") {
      const s = clean(url.searchParams.get("status"), 10), t = clean(url.searchParams.get("q"), 20).toUpperCase().replace(/[%_]/g, "");
      const ok = ["new", "spun", "void"].includes(s);
      return (await q(`SELECT * FROM cards WHERE (?=0 OR status=?) AND (?='' OR code LIKE ?) ORDER BY COALESCE(spun_at,created_at) DESC LIMIT 200`, ok ? 1 : 0, s, t, `%${t}%`).all()).results;
    }
    if (m === "POST" && (x = p.match(/^\/api\/admin\/cards\/([\w-]{5,20})\/(claim|void)$/))) {
      const code = normCode(x[1]), now = Date.now();
      if (!(await q("SELECT 1 FROM cards WHERE code=?", code).first())) throw new Resp(404, "Η κάρτα δεν βρέθηκε");
      if (x[2] === "claim") {
        const r = await q("UPDATE cards SET claimed_at=? WHERE code=? AND status='spun' AND win=1 AND claimed_at IS NULL", now, code).run();
        if (r.meta.changes !== 1) throw new Resp(409, "Το δώρο δεν είναι διαθέσιμο για παράδοση (δεν έχει κληρωθεί ή έχει ήδη παραδοθεί)");
        await audit(env, ip, "prize_claimed", code);
      } else {
        const r = await q("UPDATE cards SET status='void' WHERE code=? AND status='new'", code).run();
        if (r.meta.changes !== 1) throw new Resp(409, "Μόνο κάρτες που δεν έχουν παιχτεί ακυρώνονται");
        await audit(env, ip, "card_voided", code);
      }
      return { ok: true };
    }
    if (m === "GET" && p === "/api/admin/log") return (await q("SELECT ts,action,target,detail,ip FROM audit ORDER BY id DESC LIMIT 200").all()).results;
  }
  throw new Resp(404, "Δεν βρέθηκε");
}

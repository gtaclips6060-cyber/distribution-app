'use strict';
// Distribution App — zero-dependency Node.js (>=22.5) + built-in SQLite.
// Run: node server.js   (PORT and DB_PATH env vars optional)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.sqlite');
const db = new DatabaseSync(DB_PATH);
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, login_id TEXT UNIQUE NOT NULL, name TEXT NOT NULL, pass_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('admin','worker')), active INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TEXT DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS companies(id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE, name TEXT NOT NULL, rate REAL NOT NULL DEFAULT 0, stock REAL NOT NULL DEFAULT 0, low_stock REAL NOT NULL DEFAULT 5, created_at TEXT DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS shops(id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT DEFAULT '', address TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS bookings(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id), user_id INTEGER REFERENCES users(id), total REAL NOT NULL DEFAULT 0, created_at TEXT DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS booking_items(id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE, product_id INTEGER, product_name TEXT NOT NULL, qty REAL NOT NULL, rate REAL NOT NULL);
CREATE TABLE IF NOT EXISTS invoices(id INTEGER PRIMARY KEY, booking_id INTEGER UNIQUE NOT NULL REFERENCES bookings(id) ON DELETE CASCADE, number TEXT UNIQUE NOT NULL, discount REAL NOT NULL DEFAULT 0, note TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id), user_id INTEGER REFERENCES users(id), amount REAL NOT NULL, note TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS stock_moves(id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE, user_id INTEGER REFERENCES users(id), change_qty REAL NOT NULL, note TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
`);

const hashPass = p => { const s = crypto.randomBytes(16).toString('hex'); return s + ':' + crypto.scryptSync(p, s, 64).toString('hex'); };
const checkPass = (p, stored) => { const [s, h] = String(stored).split(':'); if (!s || !h) return false; const c = crypto.scryptSync(p, s, 64); const b = Buffer.from(h, 'hex'); return c.length === b.length && crypto.timingSafeEqual(c, b); };
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const money = n => Math.round(n * 100) / 100;

function shopBalance(shopId) {
  const b = db.prepare(`SELECT COALESCE(SUM(bk.total - COALESCE(i.discount,0)),0) s FROM bookings bk LEFT JOIN invoices i ON i.booking_id=bk.id WHERE bk.shop_id=?`).get(shopId).s;
  const p = db.prepare(`SELECT COALESCE(SUM(amount),0) s FROM payments WHERE shop_id=?`).get(shopId).s;
  return money(b - p);
}
function bookingView(id) {
  const bk = db.prepare(`SELECT bk.*, s.name shop_name, s.phone shop_phone, s.address shop_address, u.name worker_name FROM bookings bk JOIN shops s ON s.id=bk.shop_id LEFT JOIN users u ON u.id=bk.user_id WHERE bk.id=?`).get(id);
  if (!bk) return null;
  bk.items = db.prepare(`SELECT * FROM booking_items WHERE booking_id=?`).all(id);
  bk.invoice = db.prepare(`SELECT * FROM invoices WHERE booking_id=?`).get(id) || null;
  bk.grand_total = money(bk.total - (bk.invoice ? bk.invoice.discount : 0));
  bk.shop_balance = shopBalance(bk.shop_id);
  return bk;
}
function nextInvoiceNumber() {
  const row = db.prepare(`SELECT value FROM settings WHERE key='invoice_seq'`).get();
  const seq = (row ? parseInt(row.value, 10) : 0) + 1;
  db.prepare(`INSERT INTO settings(key,value) VALUES('invoice_seq',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(String(seq));
  return 'INV-' + String(seq).padStart(4, '0');
}

function send(res, code, obj, headers = {}) {
  const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': typeof obj === 'string' ? 'text/html; charset=utf-8' : 'application/json', ...headers });
  res.end(body);
}
const readBody = req => new Promise(r => { let d = ''; req.on('data', c => { d += c; if (d.length > 1e6) req.destroy(); }); req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch { r({}); } }); });
function currentUser(req) {
  const m = /(?:^|;\s*)session=([a-f0-9]+)/.exec(req.headers.cookie || '');
  if (!m) return null;
  return db.prepare(`SELECT u.id,u.login_id,u.name,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND u.active=1`).get(m[1]) || null;
}

const routes = [];
const route = (method, pattern, fn, opts = {}) => routes.push({ method, parts: pattern.split('/').filter(Boolean), fn, ...opts });

route('GET', '/api/status', (req, res) => {
  const hasAdmin = !!db.prepare(`SELECT id FROM users WHERE role='admin'`).get();
  send(res, 200, { setup_needed: !hasAdmin, user: currentUser(req) });
}, { public: true });

route('POST', '/api/setup', async (req, res) => {
  if (db.prepare(`SELECT id FROM users WHERE role='admin'`).get()) return send(res, 400, { error: 'Admin pehle se bana hua hai.' });
  const b = await readBody(req);
  if (!b.login_id || !b.name || !b.password || String(b.password).length < 4) return send(res, 400, { error: 'Naam, Login ID aur kam az kam 4 harf ka PIN/password lazmi hai.' });
  const id = db.prepare(`INSERT INTO users(login_id,name,pass_hash,role) VALUES(?,?,?,'admin')`).run(String(b.login_id).trim(), String(b.name).trim(), hashPass(String(b.password))).lastInsertRowid;
  login(res, id);
}, { public: true });

function login(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare(`INSERT INTO sessions(token,user_id) VALUES(?,?)`).run(token, userId);
  const u = db.prepare(`SELECT id,login_id,name,role FROM users WHERE id=?`).get(userId);
  send(res, 200, { user: u }, { 'Set-Cookie': `session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}` });
}
route('POST', '/api/login', async (req, res) => {
  const b = await readBody(req);
  const u = db.prepare(`SELECT * FROM users WHERE login_id=? AND active=1`).get(String(b.login_id || '').trim());
  if (!u || !checkPass(String(b.password || ''), u.pass_hash)) return send(res, 401, { error: 'Login ID ya PIN ghalat hai.' });
  login(res, u.id);
}, { public: true });
route('POST', '/api/logout', (req, res) => {
  const m = /(?:^|;\s*)session=([a-f0-9]+)/.exec(req.headers.cookie || '');
  if (m) db.prepare(`DELETE FROM sessions WHERE token=?`).run(m[1]);
  send(res, 200, { ok: true }, { 'Set-Cookie': 'session=; HttpOnly; Path=/; Max-Age=0' });
});

route('GET', '/api/dashboard', (req, res) => {
  const today = db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(total),0) s FROM bookings WHERE date(created_at)=date('now','localtime')`).get();
  const low = db.prepare(`SELECT p.*, c.name company_name FROM products p JOIN companies c ON c.id=p.company_id WHERE p.stock<=p.low_stock ORDER BY p.stock`).all();
  const counts = {
    companies: db.prepare(`SELECT COUNT(*) c FROM companies`).get().c,
    products: db.prepare(`SELECT COUNT(*) c FROM products`).get().c,
    shops: db.prepare(`SELECT COUNT(*) c FROM shops`).get().c,
    workers: db.prepare(`SELECT COUNT(*) c FROM users WHERE role='worker' AND active=1`).get().c,
  };
  const totalBalance = db.prepare(`SELECT id FROM shops`).all().reduce((a, s) => a + shopBalance(s.id), 0);
  send(res, 200, { today_bookings: today.c, today_sales: money(today.s), low_stock: low, counts, total_outstanding: money(totalBalance) });
});

// Companies
route('GET', '/api/companies', (req, res) => send(res, 200, db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.company_id=c.id) product_count FROM companies c ORDER BY c.name`).all()));
route('POST', '/api/companies', async (req, res) => { const b = await readBody(req); if (!b.name) return send(res, 400, { error: 'Company ka naam likhein.' }); const id = db.prepare(`INSERT INTO companies(name) VALUES(?)`).run(String(b.name).trim()).lastInsertRowid; send(res, 200, { id }); });
route('DELETE', '/api/companies/:id', (req, res, p) => { db.prepare(`DELETE FROM companies WHERE id=?`).run(p.id); send(res, 200, { ok: true }); }, { admin: true });

// Products / inventory
route('GET', '/api/products', (req, res) => send(res, 200, db.prepare(`SELECT p.*, c.name company_name FROM products p JOIN companies c ON c.id=p.company_id ORDER BY c.name,p.name`).all()));
route('POST', '/api/products', async (req, res) => {
  const b = await readBody(req);
  if (!b.company_id || !b.name) return send(res, 400, { error: 'Company aur product ka naam lazmi hai.' });
  const id = db.prepare(`INSERT INTO products(company_id,name,rate,stock,low_stock) VALUES(?,?,?,?,?)`).run(b.company_id, String(b.name).trim(), num(b.rate), num(b.stock), b.low_stock === undefined ? 5 : num(b.low_stock)).lastInsertRowid;
  send(res, 200, { id });
});
route('PUT', '/api/products/:id', async (req, res, p) => { const b = await readBody(req); db.prepare(`UPDATE products SET name=?,rate=?,low_stock=? WHERE id=?`).run(String(b.name || '').trim(), num(b.rate), num(b.low_stock), p.id); send(res, 200, { ok: true }); });
route('DELETE', '/api/products/:id', (req, res, p) => { db.prepare(`DELETE FROM products WHERE id=?`).run(p.id); send(res, 200, { ok: true }); }, { admin: true });
route('POST', '/api/products/:id/stock', async (req, res, p, user) => {
  const b = await readBody(req); const change = num(b.change);
  if (!change) return send(res, 400, { error: 'Quantity likhein (stock barhane ke liye +, kam karne ke liye -).' });
  db.exec('BEGIN'); try {
    db.prepare(`UPDATE products SET stock=stock+? WHERE id=?`).run(change, p.id);
    db.prepare(`INSERT INTO stock_moves(product_id,user_id,change_qty,note) VALUES(?,?,?,?)`).run(p.id, user.id, change, String(b.note || ''));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  send(res, 200, db.prepare(`SELECT * FROM products WHERE id=?`).get(p.id));
});

// Shops
route('GET', '/api/shops', (req, res) => send(res, 200, db.prepare(`SELECT * FROM shops ORDER BY name`).all().map(s => ({ ...s, balance: shopBalance(s.id) }))));
route('POST', '/api/shops', async (req, res) => { const b = await readBody(req); if (!b.name) return send(res, 400, { error: 'Shop ka naam likhein.' }); const id = db.prepare(`INSERT INTO shops(name,phone,address) VALUES(?,?,?)`).run(String(b.name).trim(), String(b.phone || ''), String(b.address || '')).lastInsertRowid; send(res, 200, { id }); });
route('PUT', '/api/shops/:id', async (req, res, p) => { const b = await readBody(req); db.prepare(`UPDATE shops SET name=?,phone=?,address=? WHERE id=?`).run(String(b.name || '').trim(), String(b.phone || ''), String(b.address || ''), p.id); send(res, 200, { ok: true }); });
route('DELETE', '/api/shops/:id', (req, res, p) => {
  const used = db.prepare(`SELECT (SELECT COUNT(*) FROM bookings WHERE shop_id=?) + (SELECT COUNT(*) FROM payments WHERE shop_id=?) c`).get(p.id, p.id).c;
  if (used) return send(res, 400, { error: 'Is shop ki booking/payment mojood hai, is liye delete nahi ho sakti. Pehle wo record delete karein.' });
  db.prepare(`DELETE FROM shops WHERE id=?`).run(p.id); send(res, 200, { ok: true });
}, { admin: true });

// Workers (admin only)
route('GET', '/api/workers', (req, res) => send(res, 200, db.prepare(`SELECT id,login_id,name,role,active,created_at FROM users ORDER BY role,name`).all()), { admin: true });
route('POST', '/api/workers', async (req, res) => {
  const b = await readBody(req);
  if (!b.login_id || !b.name || !b.password || String(b.password).length < 4) return send(res, 400, { error: 'Worker ka naam, Login ID aur kam az kam 4 harf ka PIN lazmi hai.' });
  try { const id = db.prepare(`INSERT INTO users(login_id,name,pass_hash,role) VALUES(?,?,?,'worker')`).run(String(b.login_id).trim(), String(b.name).trim(), hashPass(String(b.password))).lastInsertRowid; send(res, 200, { id }); }
  catch { send(res, 400, { error: 'Ye Login ID pehle se mojood hai, doosri ID dein.' }); }
}, { admin: true });
route('PUT', '/api/workers/:id', async (req, res, p) => {
  const b = await readBody(req);
  if (b.password) db.prepare(`UPDATE users SET pass_hash=? WHERE id=?`).run(hashPass(String(b.password)), p.id);
  if (b.active !== undefined) db.prepare(`UPDATE users SET active=? WHERE id=? AND role='worker'`).run(b.active ? 1 : 0, p.id);
  send(res, 200, { ok: true });
}, { admin: true });
route('DELETE', '/api/workers/:id', (req, res, p) => { db.prepare(`DELETE FROM users WHERE id=? AND role='worker'`).run(p.id); send(res, 200, { ok: true }); }, { admin: true });

// Bookings + invoice
route('GET', '/api/bookings', (req, res) => {
  const rows = db.prepare(`SELECT bk.id FROM bookings bk ORDER BY bk.id DESC LIMIT 200`).all();
  send(res, 200, rows.map(r => bookingView(r.id)));
});
route('POST', '/api/bookings', async (req, res, p, user) => {
  const b = await readBody(req);
  if (!b.shop_id || !Array.isArray(b.items) || !b.items.length) return send(res, 400, { error: 'Shop aur kam az kam ek product select karein.' });
  db.exec('BEGIN');
  try {
    let total = 0; const lines = [];
    for (const it of b.items) {
      const prod = db.prepare(`SELECT * FROM products WHERE id=?`).get(it.product_id);
      if (!prod) throw new Error('Product nahi mila.');
      const qty = num(it.qty), rate = it.rate === undefined ? prod.rate : num(it.rate);
      if (qty <= 0) throw new Error('Quantity 0 se zyada honi chahiye.');
      if (prod.stock < qty) throw new Error(`"${prod.name}" ka stock kam hai (mojood: ${prod.stock}).`);
      total += qty * rate; lines.push({ prod, qty, rate });
    }
    const bid = db.prepare(`INSERT INTO bookings(shop_id,user_id,total) VALUES(?,?,?)`).run(b.shop_id, user.id, money(total)).lastInsertRowid;
    for (const l of lines) {
      db.prepare(`INSERT INTO booking_items(booking_id,product_id,product_name,qty,rate) VALUES(?,?,?,?,?)`).run(bid, l.prod.id, l.prod.name, l.qty, l.rate);
      db.prepare(`UPDATE products SET stock=stock-? WHERE id=?`).run(l.qty, l.prod.id);
      db.prepare(`INSERT INTO stock_moves(product_id,user_id,change_qty,note) VALUES(?,?,?,?)`).run(l.prod.id, user.id, -l.qty, 'Booking #' + bid);
    }
    if (b.make_invoice) {
      db.prepare(`INSERT INTO invoices(booking_id,number,discount,note) VALUES(?,?,?,?)`).run(bid, nextInvoiceNumber(), Math.min(num(b.discount), money(total)), String(b.note || ''));
    }
    db.exec('COMMIT');
    send(res, 200, bookingView(bid));
  } catch (e) { db.exec('ROLLBACK'); send(res, 400, { error: e.message }); }
});
route('DELETE', '/api/bookings/:id', (req, res, p) => {
  const bk = bookingView(p.id); if (!bk) return send(res, 404, { error: 'Booking nahi mili.' });
  db.exec('BEGIN'); try {
    for (const it of bk.items) if (it.product_id) db.prepare(`UPDATE products SET stock=stock+? WHERE id=?`).run(it.qty, it.product_id);
    db.prepare(`DELETE FROM bookings WHERE id=?`).run(p.id); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  send(res, 200, { ok: true });
}, { admin: true });
route('POST', '/api/bookings/:id/invoice', async (req, res, p) => {
  const bk = bookingView(p.id); if (!bk) return send(res, 404, { error: 'Booking nahi mili.' });
  if (bk.invoice) return send(res, 400, { error: 'Is booking ki invoice pehle se bani hui hai: ' + bk.invoice.number });
  const b = await readBody(req);
  db.prepare(`INSERT INTO invoices(booking_id,number,discount,note) VALUES(?,?,?,?)`).run(p.id, nextInvoiceNumber(), Math.min(num(b.discount), bk.total), String(b.note || ''));
  send(res, 200, bookingView(p.id));
});
route('PUT', '/api/invoices/:id', async (req, res, p) => {
  const inv = db.prepare(`SELECT i.*, bk.total FROM invoices i JOIN bookings bk ON bk.id=i.booking_id WHERE i.id=?`).get(p.id);
  if (!inv) return send(res, 404, { error: 'Invoice nahi mili.' });
  const b = await readBody(req);
  db.prepare(`UPDATE invoices SET discount=?, note=? WHERE id=?`).run(Math.min(num(b.discount), inv.total), String(b.note || ''), p.id);
  send(res, 200, bookingView(inv.booking_id));
});
route('DELETE', '/api/invoices/:id', (req, res, p) => { db.prepare(`DELETE FROM invoices WHERE id=?`).run(p.id); send(res, 200, { ok: true }); }, { admin: true });
route('GET', '/api/invoices', (req, res) => {
  const rows = db.prepare(`SELECT booking_id FROM invoices ORDER BY id DESC LIMIT 200`).all();
  send(res, 200, rows.map(r => bookingView(r.booking_id)));
});

// Payments
route('GET', '/api/payments', (req, res) => send(res, 200, db.prepare(`SELECT py.*, s.name shop_name, u.name worker_name FROM payments py JOIN shops s ON s.id=py.shop_id LEFT JOIN users u ON u.id=py.user_id ORDER BY py.id DESC LIMIT 200`).all()));
route('POST', '/api/payments', async (req, res, p, user) => {
  const b = await readBody(req);
  if (!b.shop_id || num(b.amount) <= 0) return send(res, 400, { error: 'Shop aur sahi amount likhein.' });
  const id = db.prepare(`INSERT INTO payments(shop_id,user_id,amount,note) VALUES(?,?,?,?)`).run(b.shop_id, user.id, num(b.amount), String(b.note || '')).lastInsertRowid;
  send(res, 200, { id, shop_balance: shopBalance(b.shop_id) });
});
route('DELETE', '/api/payments/:id', (req, res, p) => { db.prepare(`DELETE FROM payments WHERE id=?`).run(p.id); send(res, 200, { ok: true }); }, { admin: true });

const INDEX = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
const STATIC = {
  '/manifest.webmanifest': ['public/manifest.webmanifest', 'application/manifest+json'],
  '/sw.js': ['public/sw.js', 'text/javascript'],
  '/icons/icon-192.png': ['public/icons/icon-192.png', 'image/png'],
  '/icons/icon-512.png': ['public/icons/icon-512.png', 'image/png'],
};
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/' || url.pathname === '/index.html') return send(res, 200, INDEX);
    if (STATIC[url.pathname]) { const [f, type] = STATIC[url.pathname]; res.writeHead(200, { 'Content-Type': type, 'Cache-Control': url.pathname === '/sw.js' ? 'no-cache' : 'public, max-age=86400' }); return res.end(fs.readFileSync(path.join(__dirname, f))); }
    const parts = url.pathname.split('/').filter(Boolean);
    for (const r of routes) {
      if (r.method !== req.method || r.parts.length !== parts.length) continue;
      const params = {}; let ok = true;
      r.parts.forEach((seg, i) => { if (seg.startsWith(':')) params[seg.slice(1)] = parts[i]; else if (seg !== parts[i]) ok = false; });
      if (!ok) continue;
      const user = currentUser(req);
      if (!r.public && !user) return send(res, 401, { error: 'Pehle login karein.' });
      if (r.admin && user.role !== 'admin') return send(res, 403, { error: 'Ye kaam sirf admin kar sakta hai.' });
      return await r.fn(req, res, params, user);
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) { console.error(e); send(res, 500, { error: 'Server error: ' + e.message }); }
});
server.listen(PORT, () => console.log(`Distribution App chal rahi hai: http://localhost:${PORT}`));

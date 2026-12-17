// Backend REST API ระบบยืม-คืนหนังสือ (ไม่พึ่งแพ็กเกจภายนอก)
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const { openDb, hashPassword, verifyPassword } = require('./db');

const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------- โทเคนเข้าสู่ระบบ (HMAC-SHA256) ----------
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}
function verifyToken(token) {
  const [body, sig] = (token || '').split('.');
  if (!body || !sig) return null;
  const exp = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(exp);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw new HttpError(400, 'รูปแบบข้อมูลไม่ถูกต้อง'); }
}

const isBlank = (v) => typeof v !== 'string' || v.trim() === '';
const isUnique = (e) => /UNIQUE/i.test(String(e.message));


// ---------- ส่งหน้าเว็บ Flutter (โฟลเดอร์ public) ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

function serveStatic(publicDir, pathname, res) {
  try {
    if (!fs.existsSync(publicDir)) return false;
    let file = path.normalize(path.join(publicDir, decodeURIComponent(pathname)));
    if (file !== publicDir && !file.startsWith(publicDir + path.sep)) return false; // กัน ../
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(publicDir, 'index.html');
    if (!fs.existsSync(file)) return false;
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
    return true;
  } catch { return false; }
}

function createServer(db, opts = {}) {
  const publicDir = path.resolve(opts.publicDir || process.env.PUBLIC_DIR || path.join(__dirname, '..', 'frontend'));
  const q = {
    userByEmail: db.prepare('SELECT * FROM members WHERE email=? AND role=?'),
    insertMember: db.prepare("INSERT INTO members(name,email,password,role) VALUES (?,?,?, 'member')"),
    booksAll: db.prepare(`
      SELECT b.id, b.title, b.author, b.isbn,
             l.id AS loan_id, l.borrow_date, m.name AS borrower
      FROM books b
      LEFT JOIN loans l ON l.book_id=b.id AND l.return_date IS NULL
      LEFT JOIN members m ON m.id=l.member_id
      ORDER BY b.title`),
    insertBook: db.prepare('INSERT INTO books(title,author,isbn) VALUES (?,?,?)'),
    bookById: db.prepare('SELECT id FROM books WHERE id=?'),
    insertLoan: db.prepare('INSERT INTO loans(member_id,book_id,borrow_date) VALUES (?,?,?)'),
    loanOwn: db.prepare('SELECT * FROM loans WHERE id=? AND member_id=?'),
    doReturn: db.prepare('UPDATE loans SET return_date=? WHERE id=? AND return_date IS NULL'),
    myActive: db.prepare(`
      SELECT l.id, l.book_id, l.borrow_date, b.title, b.author
      FROM loans l JOIN books b ON b.id=l.book_id
      WHERE l.member_id=? AND l.return_date IS NULL ORDER BY l.borrow_date DESC`),
    myHistory: db.prepare(`
      SELECT l.id, l.book_id, l.borrow_date, l.return_date, b.title
      FROM loans l JOIN books b ON b.id=l.book_id
      WHERE l.member_id=? ORDER BY l.borrow_date DESC, l.id DESC`),
    members: db.prepare("SELECT id,name,email FROM members WHERE role='member' ORDER BY id"),
  };

  // [method, pattern, roles (null = ไม่ต้องล็อกอิน), handler]
  const routes = [
    ['POST', /^\/api\/register$/, null, async (req, _p, body) => {
      if (isBlank(body.name)) throw new HttpError(400, 'กรุณากรอกชื่อ');
      if (isBlank(body.email) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.email.trim()))
        throw new HttpError(400, 'รูปแบบอีเมลไม่ถูกต้อง');
      if (typeof body.password !== 'string' || body.password.length < 6)
        throw new HttpError(400, 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร');
      try {
        q.insertMember.run(body.name.trim(), body.email.trim().toLowerCase(), hashPassword(body.password));
      } catch (e) {
        if (isUnique(e)) throw new HttpError(409, 'อีเมลนี้ถูกใช้งานแล้ว');
        throw e;
      }
      return [201, { message: 'สมัครสมาชิกสำเร็จ' }];
    }],

    ['POST', /^\/api\/login$/, null, async (req, _p, body) => {
      const role = body.role === 'admin' ? 'admin' : 'member';
      if (isBlank(body.email) || isBlank(body.password))
        throw new HttpError(400, 'กรุณากรอกอีเมลและรหัสผ่าน');
      const u = q.userByEmail.get(body.email.trim().toLowerCase(), role);
      if (!u || !verifyPassword(body.password, u.password))
        throw new HttpError(401, 'อีเมลหรือรหัสผ่านไม่ถูกต้อง');
      const token = sign({ id: u.id, role: u.role, exp: Date.now() + TOKEN_TTL_MS });
      return [200, { token, user: { id: u.id, name: u.name, email: u.email, role: u.role } }];
    }],

    // รายการหนังสือ + สถานะ (ผู้ดูแลจะเห็นชื่อผู้ยืมด้วย)
    ['GET', /^\/api\/books$/, ['member', 'admin'], async (req) => {
      const admin = req.user.role === 'admin';
      const rows = q.booksAll.all().map((r) => {
        const o = { id: r.id, title: r.title, author: r.author, isbn: r.isbn, borrowed: r.loan_id !== null };
        if (admin && o.borrowed) { o.borrower = r.borrower; o.borrow_date = r.borrow_date; }
        return o;
      });
      return [200, rows];
    }],

    ['POST', /^\/api\/books$/, ['admin'], async (req, _p, body) => {
      if (isBlank(body.title)) throw new HttpError(400, 'กรุณากรอกชื่อหนังสือ');
      if (isBlank(body.author)) throw new HttpError(400, 'กรุณากรอกผู้แต่ง');
      if (isBlank(body.isbn)) throw new HttpError(400, 'กรุณากรอก ISBN');
      try {
        const r = q.insertBook.run(body.title.trim(), body.author.trim(), body.isbn.trim());
        return [201, { id: Number(r.lastInsertRowid), message: 'เพิ่มหนังสือสำเร็จ' }];
      } catch (e) {
        if (isUnique(e)) throw new HttpError(409, 'ISBN นี้มีอยู่ในระบบแล้ว');
        throw e;
      }
    }],

    // ยืมหนังสือ: ยืมได้เฉพาะเล่มที่ว่าง
    ['POST', /^\/api\/loans$/, ['member'], async (req, _p, body) => {
      const bookId = Number(body.book_id);
      if (!Number.isInteger(bookId)) throw new HttpError(400, 'ข้อมูลหนังสือไม่ถูกต้อง');
      if (!q.bookById.get(bookId)) throw new HttpError(404, 'ไม่พบหนังสือเล่มนี้');
      try {
        const r = q.insertLoan.run(req.user.id, bookId, new Date().toISOString());
        return [201, { id: Number(r.lastInsertRowid), message: 'ยืมหนังสือสำเร็จ' }];
      } catch (e) {
        if (isUnique(e)) throw new HttpError(409, 'หนังสือเล่มนี้ถูกยืมไปแล้ว');
        throw e;
      }
    }],

    ['POST', /^\/api\/loans\/(\d+)\/return$/, ['member'], async (req, p) => {
      const loan = q.loanOwn.get(Number(p[1]), req.user.id);
      if (!loan) throw new HttpError(404, 'ไม่พบรายการยืมนี้');
      if (loan.return_date) throw new HttpError(409, 'รายการนี้ถูกคืนไปแล้ว');
      q.doReturn.run(new Date().toISOString(), loan.id);
      return [200, { message: 'คืนหนังสือสำเร็จ' }];
    }],

    ['GET', /^\/api\/loans\/me\/active$/, ['member'], async (req) => [200, q.myActive.all(req.user.id)]],
    ['GET', /^\/api\/loans\/me\/history$/, ['member'], async (req) => [200, q.myHistory.all(req.user.id)]],
    ['GET', /^\/api\/admin\/members$/, ['admin'], async () => [200, q.members.all()]],
  ];

  return http.createServer(async (req, res) => {
    const send = (status, data) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      });
      res.end(JSON.stringify(data));
    };
    try {
      if (req.method === 'OPTIONS') return send(204, {});
      const pathname = new URL(req.url, 'http://x').pathname;
      if (req.method === 'GET' && !pathname.startsWith('/api/') && serveStatic(publicDir, pathname, res)) return;
      let matched = false;
      for (const [method, re, roles, handler] of routes) {
        const m = pathname.match(re);
        if (!m) continue;
        matched = true;
        if (method !== req.method) continue;
        if (roles) {
          const h = req.headers.authorization || '';
          const user = verifyToken(h.startsWith('Bearer ') ? h.slice(7) : '');
          if (!user) throw new HttpError(401, 'กรุณาเข้าสู่ระบบใหม่');
          if (!roles.includes(user.role)) throw new HttpError(403, 'ไม่มีสิทธิ์ใช้งานส่วนนี้');
          req.user = user;
        }
        const body = method === 'GET' ? {} : await readJson(req);
        const [status, data] = await handler(req, m, body);
        return send(status, data);
      }
      throw matched ? new HttpError(405, 'ไม่รองรับวิธีเรียกนี้') : new HttpError(404, 'ไม่พบเส้นทางนี้');
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { error: e.message });
      console.error(e);
      send(500, { error: 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' });
    }
  });
}

if (require.main === module) {
  const db = openDb(process.env.DB_PATH || path.join(__dirname, 'library.db'));
  const port = Number(process.env.PORT) || 3000;
  createServer(db).listen(port, '0.0.0.0', () =>
    console.log(`Library API พร้อมใช้งานที่ http://localhost:${port}`));
}

module.exports = { createServer };

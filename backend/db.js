// ชั้นฐานข้อมูล: SQLite (โมดูล node:sqlite ในตัว Node.js)
const { DatabaseSync } = require('node:sqlite');
const crypto = require('crypto');

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `${salt}:${h}`;
}

function verifyPassword(pw, stored) {
  const [salt, h] = stored.split(':');
  const calc = crypto.scryptSync(pw, salt, 64);
  return crypto.timingSafeEqual(calc, Buffer.from(h, 'hex'));
}

function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS members(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('member','admin'))
    );
    CREATE TABLE IF NOT EXISTS books(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      isbn TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS loans(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER NOT NULL REFERENCES members(id),
      book_id INTEGER NOT NULL REFERENCES books(id),
      borrow_date TEXT NOT NULL,
      return_date TEXT
    );
    -- หนังสือ 1 เล่มมีรายการยืมที่ยังไม่คืนได้ไม่เกิน 1 รายการ (กันยืมซ้ำที่ระดับฐานข้อมูล)
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_loan
      ON loans(book_id) WHERE return_date IS NULL;
  `);

  if (db.prepare('SELECT COUNT(*) AS c FROM members').get().c === 0) {
    db.prepare('INSERT INTO members(name,email,password,role) VALUES (?,?,?,?)')
      .run('ผู้ดูแลระบบ', 'admin@library.com', hashPassword('admin1234'), 'admin');
  }
  if (db.prepare('SELECT COUNT(*) AS c FROM books').get().c === 0) {
    const ins = db.prepare('INSERT INTO books(title,author,isbn) VALUES (?,?,?)');
    ins.run('การเขียนโปรแกรม Flutter', 'สมชาย ใจดี', '9786160000001');
    ins.run('ฐานข้อมูลเบื้องต้น', 'สมหญิง เรียนดี', '9786160000002');
    ins.run('พื้นฐาน Dart', 'ประเสริฐ ศรีสุข', '9786160000003');
  }
  return db;
}

module.exports = { openDb, hashPassword, verifyPassword };


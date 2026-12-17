const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { openDb } = require('../db');
const { createServer } = require('../server');

let server, base;
before(async () => {
  server = createServer(openDb(':memory:'));
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}/api`;
});
after(() => server.close());

async function call(method, path, body, token) {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const login = async (email, password, role = 'member') =>
  (await call('POST', '/login', { email, password, role })).data;

test('T01-T04 สมัครสมาชิก', async () => {
  let r = await call('POST', '/register', { name: 'สมชาย', email: 'a@test.com', password: '123456' });
  assert.equal(r.status, 201);
  r = await call('POST', '/register', { name: '', email: 'b@test.com', password: '123456' });
  assert.equal(r.status, 400);
  r = await call('POST', '/register', { name: 'x', email: 'a@test.com', password: '123456' });
  assert.equal(r.status, 409);
  r = await call('POST', '/register', { name: 'x', email: 'bad', password: '123456' });
  assert.equal(r.status, 400);
  r = await call('POST', '/register', { name: 'x', email: 'c@test.com', password: '123' });
  assert.equal(r.status, 400);
});

test('T05-T07 เข้าสู่ระบบ', async () => {
  assert.ok((await login('a@test.com', '123456')).token);
  assert.equal((await call('POST', '/login', { email: 'a@test.com', password: 'wrong' })).status, 401);
  assert.equal((await call('POST', '/login', { email: 'admin@library.com', password: 'admin1234' })).status, 401); // admin ล็อกอินช่องสมาชิกไม่ได้
  assert.equal((await call('POST', '/login', { email: 'a@test.com', password: '123456', role: 'admin' })).status, 401);
  assert.ok((await login('admin@library.com', 'admin1234', 'admin')).token);
});

test('ต้องล็อกอินก่อนเรียก API', async () => {
  assert.equal((await call('GET', '/books')).status, 401);
  assert.equal((await call('GET', '/books', null, 'fake.token')).status, 401);
});

test('T08-T13 รายการ/ยืม/คืน/ประวัติ', async () => {
  const u = (await login('a@test.com', '123456')).token;
  await call('POST', '/register', { name: 'สมหญิง', email: 'b@test.com', password: '123456' });
  const u2 = (await login('b@test.com', '123456')).token;

  let books = (await call('GET', '/books', null, u)).data;
  assert.equal(books.length, 3);
  assert.ok(books.every((b) => b.borrowed === false));
  const id = books[0].id;

  let r = await call('POST', '/loans', { book_id: id }, u);
  assert.equal(r.status, 201);
  const loanId = r.data.id;

  books = (await call('GET', '/books', null, u2)).data;
  assert.equal(books.find((b) => b.id === id).borrowed, true);
  assert.equal(books.find((b) => b.id === id).borrower, undefined); // สมาชิกไม่เห็นชื่อผู้ยืม

  // ยืมเล่มที่ถูกยืมไปแล้ว
  r = await call('POST', '/loans', { book_id: id }, u2);
  assert.equal(r.status, 409);
  // ยืมเล่มที่ไม่มีอยู่
  assert.equal((await call('POST', '/loans', { book_id: 9999 }, u)).status, 404);
  assert.equal((await call('POST', '/loans', {}, u)).status, 400);

  assert.equal((await call('GET', '/loans/me/active', null, u)).data.length, 1);
  // คนอื่นคืนแทนไม่ได้
  assert.equal((await call('POST', `/loans/${loanId}/return`, null, u2)).status, 404);
  assert.equal((await call('POST', `/loans/${loanId}/return`, null, u)).status, 200);
  // คืนซ้ำ
  assert.equal((await call('POST', `/loans/${loanId}/return`, null, u)).status, 409);
  assert.equal((await call('GET', '/loans/me/active', null, u)).data.length, 0);

  const h = (await call('GET', '/loans/me/history', null, u)).data;
  assert.equal(h.length, 1);
  assert.ok(h[0].return_date);
  // คืนแล้วคนอื่นยืมต่อได้
  assert.equal((await call('POST', '/loans', { book_id: id }, u2)).status, 201);
});

test('T14-T18 ผู้ดูแลระบบ', async () => {
  const a = (await login('admin@library.com', 'admin1234', 'admin')).token;
  const u = (await login('a@test.com', '123456')).token;

  const mem = await call('GET', '/admin/members', null, a);
  assert.equal(mem.status, 200);
  assert.ok(mem.data.length >= 2);
  assert.equal((await call('GET', '/admin/members', null, u)).status, 403);

  let r = await call('POST', '/books', { title: 'หนังสือใหม่', author: 'ผู้แต่ง', isbn: '111' }, a);
  assert.equal(r.status, 201);
  assert.equal((await call('POST', '/books', { title: 'x', author: 'y', isbn: '111' }, a)).status, 409);
  assert.equal((await call('POST', '/books', { title: '', author: 'y', isbn: '2' }, a)).status, 400);
  assert.equal((await call('POST', '/books', { title: 'x', author: 'y', isbn: '3' }, u)).status, 403);

  const books = (await call('GET', '/books', null, a)).data;
  assert.equal(books.length, 4);
  const taken = books.filter((b) => b.borrowed);
  assert.equal(taken.length, 1);
  assert.equal(taken[0].borrower, 'สมหญิง'); // ผู้ดูแลเห็นชื่อผู้ยืม
  // ผู้ดูแลยืมหนังสือไม่ได้
  assert.equal((await call('POST', '/loans', { book_id: books[0].id }, a)).status, 403);
});

test('ส่งหน้าเว็บจากโฟลเดอร์ public', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pub-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<h1>หน้าเว็บ</h1>');
  fs.writeFileSync(path.join(dir, 'main.dart.js'), 'console.log(1)');
  const s = createServer(openDb(':memory:'), { publicDir: dir });
  await new Promise((r) => s.listen(0, r));
  const root = `http://localhost:${s.address().port}`;
  let r = await fetch(root + '/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.match(await r.text(), /หน้าเว็บ/);
  r = await fetch(root + '/main.dart.js');
  assert.match(r.headers.get('content-type'), /javascript/);
  r = await fetch(root + '/..%2f..%2fetc%2fpasswd'); // ต้องไม่หลุดออกนอก public
  assert.doesNotMatch(await r.text(), /root:/);
  r = await fetch(root + '/api/nothing'); // API ที่ไม่มี ต้องตอบ JSON 404 ไม่ใช่หน้าเว็บ
  assert.equal(r.status, 404);
  s.close();
});


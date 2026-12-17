// ระบบยืม-คืนหนังสือ - Frontend (HTML/CSS/JavaScript ล้วน) เรียก Backend ผ่าน /api
'use strict';

const state = {
  token: sessionStorage.getItem('token'),
  user: JSON.parse(sessionStorage.getItem('user') || 'null'),
};
const app = document.getElementById('app');
const topbar = document.getElementById('topbar');

// ---------- ตัวช่วย ----------
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
const d10 = (s) => (s ? String(s).slice(0, 10) : '-');

let toastTimer;
function toast(msg, error = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'show' + (error ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), 3500);
}

function setSession(token, user) {
  state.token = token; state.user = user;
  if (token) {
    sessionStorage.setItem('token', token);
    sessionStorage.setItem('user', JSON.stringify(user));
  } else {
    sessionStorage.removeItem('token');
    sessionStorage.removeItem('user');
  }
}
function logout() { setSession(null, null); location.hash = '#/'; }

async function api(method, path, body) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 60000);
  let res;
  try {
    res = await fetch('/api' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
  } catch {
    throw new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบว่า backend ทำงานอยู่');
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch { /* ไม่มีเนื้อหา */ }
  if (!res.ok) {
    if (res.status === 401 && state.token) { // token หมดอายุ
      setSession(null, null);
      location.hash = '#/';
      throw new Error('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
    }
    throw new Error((data && data.error) || `เกิดข้อผิดพลาด (${res.status})`);
  }
  return data;
}

function field(id, label, type = 'text', extra = {}) {
  return [h('label', { for: id }, label), h('input', { id, name: id, type, ...extra })];
}
const val = (id) => document.getElementById(id).value;

function renderTopbar() {
  topbar.replaceChildren(
    h('span', { class: 'brand', onclick: () => (location.hash = state.user ? (state.user.role === 'admin' ? '#/admin/status' : '#/home') : '#/') }, '📚 ระบบยืม-คืนหนังสือ'),
    h('span', { class: 'spacer' }),
    state.user ? h('span', {}, `${state.user.name}`) : null,
    state.user ? h('button', { class: 'btn light small', onclick: logout }, 'ออกจากระบบ') : null,
  );
}

function loading() { app.replaceChildren(h('p', { class: 'center muted' }, 'กำลังโหลด...')); }
function showError(e, retry) {
  app.replaceChildren(h('div', { class: 'card center' },
    h('p', {}, e.message),
    retry ? h('button', { class: 'btn small', onclick: retry }, 'ลองใหม่') : null));
}

// ---------- หน้าจอ ----------
// หน้าหลัก (Home Page) - 2.2.3
function viewWelcome() {
  app.replaceChildren(h('div', { class: 'card narrow center' },
    h('div', { style: 'font-size:72px' }, '📚'),
    h('h1', {}, 'ระบบยืม-คืนหนังสือ'),
    h('a', { class: 'btn block', href: '#/login' }, 'เข้าสู่ระบบสมาชิก'),
    h('a', { class: 'btn outline block', href: '#/register' }, 'สมัครสมาชิก'),
    h('p', {}, h('a', { href: '#/admin-login' }, 'เข้าสู่ระบบผู้ดูแลระบบ')),
  ));
}

// เข้าสู่ระบบสมาชิก (2.2.5) / ผู้ดูแลระบบ (2.2.11)
function viewLogin(role) {
  const admin = role === 'admin';
  const err = h('div', { class: 'err' });
  const btn = h('button', { class: 'btn block', type: 'submit' }, 'เข้าสู่ระบบ');
  const form = h('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const email = val('email').trim(), password = val('password');
    if (!email) return (err.textContent = 'กรุณากรอกอีเมล');
    if (!password) return (err.textContent = 'กรุณากรอกรหัสผ่าน');
    err.textContent = '';
    btn.disabled = true; btn.textContent = 'กำลังเข้าสู่ระบบ...';
    try {
      const d = await api('POST', '/login', { email, password, role });
      setSession(d.token, d.user);
      location.hash = admin ? '#/admin/status' : '#/home';
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      btn.disabled = false; btn.textContent = 'เข้าสู่ระบบ';
    }
  } },
    field('email', 'อีเมล', 'email', { autocomplete: 'username' }),
    field('password', 'รหัสผ่าน', 'password', { autocomplete: 'current-password' }),
    err, btn);
  app.replaceChildren(h('div', { class: 'card narrow' },
    h('h2', {}, admin ? 'ผู้ดูแลระบบ - เข้าสู่ระบบ' : 'สมาชิก - เข้าสู่ระบบ'),
    form,
    admin ? h('p', { class: 'muted center' }, 'ทดสอบ: admin@library.com / admin1234') : null,
    h('p', { class: 'center' }, h('a', { href: '#/' }, '← กลับหน้าแรก'))));
}

// สมัครสมาชิก (2.2.4)
function viewRegister() {
  const err = h('div', { class: 'err' });
  const btn = h('button', { class: 'btn block', type: 'submit' }, 'สมัครสมาชิก');
  const form = h('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const name = val('name').trim(), email = val('email').trim();
    const password = val('password'), password2 = val('password2');
    if (!name) return (err.textContent = 'กรุณากรอกชื่อ');
    if (!email) return (err.textContent = 'กรุณากรอกอีเมล');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return (err.textContent = 'รูปแบบอีเมลไม่ถูกต้อง');
    if (password.length < 6) return (err.textContent = 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร');
    if (password !== password2) return (err.textContent = 'รหัสผ่านไม่ตรงกัน');
    err.textContent = '';
    btn.disabled = true; btn.textContent = 'กำลังสมัคร...';
    try {
      await api('POST', '/register', { name, email, password });
      toast('สมัครสมาชิกสำเร็จ กรุณาเข้าสู่ระบบ');
      location.hash = '#/login';
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      btn.disabled = false; btn.textContent = 'สมัครสมาชิก';
    }
  } },
    field('name', 'ชื่อ-นามสกุล'),
    field('email', 'อีเมล', 'email'),
    field('password', 'รหัสผ่าน (อย่างน้อย 6 ตัว)', 'password', { autocomplete: 'new-password' }),
    field('password2', 'ยืนยันรหัสผ่าน', 'password', { autocomplete: 'new-password' }),
    err, btn);
  app.replaceChildren(h('div', { class: 'card narrow' },
    h('h2', {}, 'สมัครสมาชิก'), form,
    h('p', { class: 'center' }, h('a', { href: '#/' }, '← กลับหน้าแรก'))));
}

function viewHome() {
  const item = (href, icon, text) =>
    h('a', { href }, h('div', { class: 'card' }, h('div', { class: 'icon' }, icon), h('div', {}, text)));
  app.replaceChildren(
    h('h2', {}, `สวัสดี ${state.user.name}`),
    h('div', { class: 'menu' },
      item('#/books', '📖', 'รายการหนังสือ / ยืม'),
      item('#/return', '↩️', 'คืนหนังสือ'),
      item('#/history', '🕘', 'ประวัติยืม-คืน')));
}

function backLink() { return h('p', {}, h('a', { href: '#/home' }, '← กลับหน้าหลัก')); }

// รายการหนังสือ + สถานะ + ปุ่มยืม (2.2.6 - 2.2.8)
async function viewBooks() {
  loading();
  try {
    const books = await api('GET', '/books');
    const rows = books.map((b) => h('tr', {},
      h('td', {}, b.title),
      h('td', {}, b.author),
      h('td', {}, b.isbn),
      h('td', {}, h('span', { class: 'badge ' + (b.borrowed ? 'bad' : 'ok') }, b.borrowed ? 'ถูกยืมแล้ว' : 'ว่าง')),
      h('td', {}, b.borrowed ? null : h('button', { class: 'btn small', onclick: async (e) => {
        e.target.disabled = true;
        try { await api('POST', '/loans', { book_id: b.id }); toast(`ยืม "${b.title}" สำเร็จ`); }
        catch (ex) { toast(ex.message, true); }
        viewBooks(); // รีเฟรชสถานะล่าสุด
      } }, 'ยืม'))));
    app.replaceChildren(backLink(), h('div', { class: 'card table-wrap' },
      h('h2', {}, 'รายการหนังสือ'),
      books.length ? h('table', {},
        h('thead', {}, h('tr', {}, ...['ชื่อหนังสือ', 'ผู้แต่ง', 'ISBN', 'สถานะ', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, rows)) : h('p', { class: 'muted' }, 'ยังไม่มีหนังสือ')));
  } catch (e) { showError(e, viewBooks); }
}

// คืนหนังสือ (2.2.9)
async function viewReturn() {
  loading();
  try {
    const loans = await api('GET', '/loans/me/active');
    const rows = loans.map((l) => h('tr', {},
      h('td', {}, l.title), h('td', {}, d10(l.borrow_date)),
      h('td', {}, h('button', { class: 'btn small', onclick: async (e) => {
        e.target.disabled = true;
        try { await api('POST', `/loans/${l.id}/return`); toast(`คืน "${l.title}" สำเร็จ`); }
        catch (ex) { toast(ex.message, true); }
        viewReturn();
      } }, 'คืน'))));
    app.replaceChildren(backLink(), h('div', { class: 'card table-wrap' },
      h('h2', {}, 'คืนหนังสือ'),
      loans.length ? h('table', {},
        h('thead', {}, h('tr', {}, ...['ชื่อหนังสือ', 'วันที่ยืม', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, rows)) : h('p', { class: 'muted' }, 'ไม่มีหนังสือที่ต้องคืน')));
  } catch (e) { showError(e, viewReturn); }
}

// ประวัติ (2.2.10)
async function viewHistory() {
  loading();
  try {
    const hs = await api('GET', '/loans/me/history');
    const rows = hs.map((l) => h('tr', {},
      h('td', {}, l.title), h('td', {}, d10(l.borrow_date)),
      h('td', {}, l.return_date ? d10(l.return_date) : h('span', { class: 'badge bad' }, 'ยังไม่คืน'))));
    app.replaceChildren(backLink(), h('div', { class: 'card table-wrap' },
      h('h2', {}, 'ประวัติยืม-คืน'),
      hs.length ? h('table', {},
        h('thead', {}, h('tr', {}, ...['ชื่อหนังสือ', 'วันที่ยืม', 'วันที่คืน'].map((t) => h('th', {}, t)))),
        h('tbody', {}, rows)) : h('p', { class: 'muted' }, 'ยังไม่มีประวัติ')));
  } catch (e) { showError(e, viewHistory); }
}

// ---------- ผู้ดูแลระบบ ----------
function adminTabs(active) {
  const t = (key, text) => h('a', { href: '#/admin/' + key, class: active === key ? 'active' : '' }, text);
  return h('div', { class: 'tabs' }, t('status', 'สถานะหนังสือ'), t('members', 'สมาชิก'), t('add', 'เพิ่มหนังสือ'));
}

async function viewAdminMembers() {
  loading();
  try {
    const ms = await api('GET', '/admin/members');
    app.replaceChildren(adminTabs('members'), h('div', { class: 'card table-wrap' },
      h('h2', {}, `สมาชิกทั้งหมด (${ms.length})`),
      ms.length ? h('table', {},
        h('thead', {}, h('tr', {}, ...['#', 'ชื่อ', 'อีเมล'].map((t) => h('th', {}, t)))),
        h('tbody', {}, ms.map((m) => h('tr', {}, h('td', {}, m.id), h('td', {}, m.name), h('td', {}, m.email)))))
        : h('p', { class: 'muted' }, 'ยังไม่มีสมาชิก')));
  } catch (e) { showError(e, viewAdminMembers); }
}

function viewAdminAdd() {
  const err = h('div', { class: 'err' });
  const btn = h('button', { class: 'btn block', type: 'submit' }, 'บันทึก');
  const form = h('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const title = val('title').trim(), author = val('author').trim(), isbn = val('isbn').trim();
    if (!title) return (err.textContent = 'กรุณากรอกชื่อหนังสือ');
    if (!author) return (err.textContent = 'กรุณากรอกผู้แต่ง');
    if (!isbn) return (err.textContent = 'กรุณากรอก ISBN');
    err.textContent = '';
    btn.disabled = true;
    try {
      await api('POST', '/books', { title, author, isbn });
      toast('เพิ่มหนังสือสำเร็จ');
      form.reset();
    } catch (ex) {
      err.textContent = ex.message;
    } finally { btn.disabled = false; }
  } },
    field('title', 'ชื่อหนังสือ'), field('author', 'ผู้แต่ง'), field('isbn', 'ISBN'), err, btn);
  app.replaceChildren(adminTabs('add'), h('div', { class: 'card narrow', style: 'margin-top:0' }, h('h2', {}, 'เพิ่มหนังสือ'), form));
}

async function viewAdminStatus() {
  loading();
  try {
    const books = await api('GET', '/books');
    const taken = books.filter((b) => b.borrowed).length;
    app.replaceChildren(adminTabs('status'), h('div', { class: 'card table-wrap' },
      h('h2', {}, 'สถานะหนังสือ'),
      h('p', {}, h('b', {}, `ทั้งหมด ${books.length} เล่ม | ว่าง ${books.length - taken} | ถูกยืม ${taken}`),
        ' ', h('button', { class: 'btn small outline', onclick: viewAdminStatus }, 'รีเฟรช')),
      books.length ? h('table', {},
        h('thead', {}, h('tr', {}, ...['ชื่อหนังสือ', 'ผู้แต่ง', 'สถานะ', 'ผู้ยืม', 'วันที่ยืม'].map((t) => h('th', {}, t)))),
        h('tbody', {}, books.map((b) => h('tr', {},
          h('td', {}, b.title), h('td', {}, b.author),
          h('td', {}, h('span', { class: 'badge ' + (b.borrowed ? 'bad' : 'ok') }, b.borrowed ? 'ถูกยืมแล้ว' : 'ว่าง')),
          h('td', {}, b.borrowed ? b.borrower : '-'),
          h('td', {}, b.borrowed ? d10(b.borrow_date) : '-')))))
        : h('p', { class: 'muted' }, 'ยังไม่มีหนังสือ')));
  } catch (e) { showError(e, viewAdminStatus); }
}

// ---------- ตัวจัดเส้นทาง (hash router) ----------
const routes = {
  '#/': { view: viewWelcome },
  '#/login': { view: () => viewLogin('member') },
  '#/admin-login': { view: () => viewLogin('admin') },
  '#/register': { view: viewRegister },
  '#/home': { view: viewHome, role: 'member' },
  '#/books': { view: viewBooks, role: 'member' },
  '#/return': { view: viewReturn, role: 'member' },
  '#/history': { view: viewHistory, role: 'member' },
  '#/admin/status': { view: viewAdminStatus, role: 'admin' },
  '#/admin/members': { view: viewAdminMembers, role: 'admin' },
  '#/admin/add': { view: viewAdminAdd, role: 'admin' },
};

function route() {
  const hash = location.hash || '#/';
  const r = routes[hash] || routes['#/'];
  renderTopbar();
  if (r.role && (!state.user || state.user.role !== r.role)) {
    // ยังไม่ได้ล็อกอิน หรือสิทธิ์ไม่ตรง
    location.hash = state.user ? (state.user.role === 'admin' ? '#/admin/status' : '#/home')
                               : (r.role === 'admin' ? '#/admin-login' : '#/login');
    return;
  }
  if (!r.role && state.user && (hash === '#/' || hash === '#/login' || hash === '#/admin-login')) {
    location.hash = state.user.role === 'admin' ? '#/admin/status' : '#/home';
    return;
  }
  r.view();
}
window.addEventListener('hashchange', route);
route();

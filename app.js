
// ==========================================
// 1. SUPABASE CONFIGURATION
// ==========================================

const URL_ = "https://dehbbcamnosmarzeqoqj.supabase.co";
const KEY = "sb_publishable_hU45KMo8m3KW-2jRtpjYLA_2t8rO_7S";

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const date = d => d ? new Date(d).toLocaleString('th-TH') : '-';

let db, me, cat = '', stat = '', sort = 'new', timer;

const CATS = ['ความรู้', 'นิยาย', 'การ์ตูน', 'ให้กำลังใจ/ข้อคิด'];

const opts = sel => CATS.map(c =>
    `<option ${c === sel ? 'selected' : ''}>${c}</option>`
).join('');

const has = c => c === 'นิยาย' || c === 'การ์ตูน';

const status = b => has(b.category)
    ? (b.finished
        ? '<b style="color:var(--green)">● จบแล้ว</b>'
        : '<b style="color:var(--red)">● ยังไม่จบ</b>')
    : '';

const edited = b => new Date(b.updated_at || b.created_at);

const SORTS = {
    new: ['แก้ไขล่าสุด', (a,b) => edited(b) - edited(a)],
    old: ['แก้ไขเก่าสุด', (a,b) => edited(a) - edited(b)],
    az: ['ตามตัวอักษร', (a,b) => a.title.localeCompare(b.title, 'th')]
};

const pick = (key, sel, items) =>
    `<select data-view="${key}">
        ${items.map(([v,t]) =>
            `<option value="${v}" ${v === sel ? 'selected' : ''}>${t}</option>`
        ).join('')}
    </select>`;

const stOpts = f =>
    `<option value="false">ยังไม่จบ</option>
     <option value="true" ${f ? 'selected' : ''}>จบแล้ว</option>`;

const back = x =>
    x.returned_at ||
    (new Date(x.due_at) <= new Date() ? x.due_at : null);

const say = t => $('#msg').textContent = t;

const run = async q => {
    const {data, error} = await q;
    if (error) throw error;
    return data;
};


// ==========================================
// 2. LOADING SYSTEM
// ==========================================

let jobs = 0;

const busy = n => {
    jobs += n;
    $('#busy').hidden = !jobs;

    document.querySelector('header').inert =
        document.querySelector('main').inert = !!jobs;
};

const safe = fn => async (...a) => {
    const lock = me?.role === 'admin';

    if (lock) busy(1);

    say('');

    try {
        await fn(...a);
    } catch (e) {
        say('ทำรายการไม่สำเร็จ: ' + e.message);
    } finally {
        if (lock) busy(-1);
    }
};


// ==========================================
// 3. IMAGE AND COMIC SYSTEM
// ==========================================

const cover = p =>
    p ? db.storage.from('covers').getPublicUrl(p).data.publicUrl : '';

let pg;

const ACCEPT = 'image/jpeg,image/png,image/webp';

const sign = async paths =>
    paths.length
        ? run(db.storage.from('comics').createSignedUrls(paths, 600))
        : [];

async function uploadPages(list) {
    const files = [...list].sort((a,b) =>
        a.name.localeCompare(b.name, 'th', {numeric:true})
    );

    if (files.some(f => f.size > 2e6)) {
        throw new Error('มีภาพใหญ่เกิน 2 MB');
    }

    const paths = [];

    try {
        for (const f of files) {
            const path = crypto.randomUUID() + '.' + f.type.split('/')[1];

            await run(db.storage.from('comics').upload(path, f));
            paths.push(path);
        }
    } catch (e) {
        if (paths.length) {
            await db.storage.from('comics').remove(paths);
        }

        throw e;
    }

    return paths;
}

async function pagesView(id) {
    const b = await run(
        db.from('books').select().eq('id', id).single()
    );

    const c = await run(
        db.from('book_contents').select().eq('book_id', id).single()
    );

    pg = {id, pages:c.pages};

    const urls = await sign(c.pages);

    $('#app').innerHTML = `
        <p><button data-go="admin">กลับ</button></p>

        <h2>หน้าภาพ: ${esc(b.title)}</h2>

        <label>
            เพิ่มภาพต่อท้าย
            <input id="more" type="file" multiple accept="${ACCEPT}">
        </label>

        ${urls.map((u,i) => `
            <div>
                <p>
                    หน้า ${i+1}

                    ${i
                        ? `<button data-up="${i}">เลื่อนขึ้น</button>`
                        : ''
                    }

                    <button class="del" data-rm="${i}">
                        ลบภาพ
                    </button>
                </p>

                <img
                    src="${esc(u.signedUrl)}"
                    alt="หน้า ${i+1}"
                    style="max-width:160px"
                >
            </div>
        `).join('')}
    `;
}

const strip = srcs =>
    `<div class="comic">
        ${srcs.map(u => `<img src="${esc(u)}" alt="">`).join('')}
    </div>`;

async function peekView(id) {
    const b = await run(
        db.from('books').select().eq('id', id).single()
    );

    const c = await run(
        db.from('book_contents').select().eq('book_id', id).single()
    );

    const urls = await sign(c.pages);

    $('#app').innerHTML = `
        <p><button data-go="admin">กลับ</button></p>

        <h2>มุมมองผู้อ่าน: ${esc(b.title)}</h2>

        ${urls.length
            ? strip(urls.map(u => u.signedUrl))
            : '<p>ยังไม่มีภาพ</p>'
        }
    `;
}

const savePages = pages =>
    run(db.rpc('set_pages', {
        p_book:pg.id,
        p_pages:pages
    }));


// ==========================================
// 4. LOGIN AND USER SYSTEM
// ==========================================

const load = safe(async () => {
    const {data:{session}} = await db.auth.getSession();

    if (!session) return authView();

    me = await run(
        db.from('profiles')
            .select()
            .eq('id', session.user.id)
            .single()
    );

    const items = me.role === 'admin'
        ? [
            ['home','หนังสือทั้งหมด'],
            ['records','ประวัติยืมคืนสมาชิก'],
            ['admin','แก้ไขหนังสือ'],
            ['profile','โปรไฟล์ผู้ดูแล'],
            ['out','ออกจากระบบ']
        ]
        : [
            ['home','หนังสือ'],
            ['mine','📖 กำลังยืม'],
            ['history','ประวัติของฉัน'],
            ['profile','โปรไฟล์'],
            ['settings','ตั้งค่า'],
            ['out','ออกจากระบบ']
        ];

    $('#who').innerHTML = `
        <button data-go="profile">
            👤 ${esc(me.full_name || me.email)}
        </button>
    `;

    $('#nav').innerHTML = items.map(([k,t]) =>
        `<button data-go="${k}">${t}</button>`
    ).join(' ');

    await home();
});


// ==========================================
// 5. STUDENT REGISTRATION
// ==========================================

const noTitle = n =>
    n.trim().replace(/^(นางสาว|น\.\s?ส\.|(นาย|นาง)(?=\s))\s*/, '');

function parseStudent(line) {
    const t = line.replace(/รายชื่อนักเรียน\s*$/, '').trim();

    let m = t.match(/(?:^|[\s,])(\d{8,})[\s,]+(\D+)$/);

    if (m) {
        return {
            code:m[1],
            name:noTitle(m[2]).replace(/[\s,]+/g, ' ')
        };
    }

    m = t.match(/^(\D+?)[\s,]+(\d{8,})$/);

    return m && {
        code:m[2],
        name:noTitle(m[1]).replace(/[\s,]+/g, ' ')
    };
}

async function studentEmail(name) {
    const key = noTitle(name.normalize('NFC'))
        .replace(/[\s\u200b]+/g, '')
        .toLowerCase();

    const hash = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(key)
    );

    return 's-' +
        [...new Uint8Array(hash)]
            .slice(0,16)
            .map(x => x.toString(16).padStart(2,'0'))
            .join('') +
        '@student.local';
}

const field = (label, name, type = 'text', extra = '') =>
    `<label>${label}
        <input name="${name}" type="${type}" required ${extra}>
    </label>`;

function authForm(title, body, button, work) {
    $('#nav').innerHTML = $('#who').innerHTML = '';

    $('#app').innerHTML = `
        <p>
            ${[
                ['student','นักศึกษาในวิทยาลัย'],
                ['email','เข้าด้วยอีเมล'],
                ['register','บุคคลภายนอกสมัครสมาชิก']
            ].map(([k,t]) =>
                `<button data-mode="${k}">${t}</button>`
            ).join(' ')}
        </p>

        <h2>${title}</h2>

        <form id="auth" class="narrow">
            ${body}
            <button>${button}</button>
        </form>
    `;

    $('#auth').onsubmit = safe(async e => {
        e.preventDefault();

        const btn = e.target.querySelector('button');
        btn.disabled = true;

        try {
            await work(e.target.elements);
        } finally {
            btn.disabled = false;
        }
    });
}

function authView(mode = 'student') {

    if (mode === 'student') {
        authForm(
            'นักศึกษาเข้าสู่ระบบ',

            field('ชื่อ-นามสกุล (ไม่ใส่คำนำหน้า)','n') +
            field('รหัสผ่าน (เลขประจำตัว)','pw','password'),

            'เข้าสู่ระบบ',

            async f => {
                await run(db.auth.signInWithPassword({
                    email: await studentEmail(f.n.value),
                    password:f.pw.value
                }));

                await load();
            }
        );
    }

    else if (mode === 'email') {
        authForm(
            'เข้าสู่ระบบด้วยอีเมล',

            field('อีเมล','em','email') +
            field('รหัสผ่าน','pw','password'),

            'เข้าสู่ระบบ',

            async f => {
                await run(db.auth.signInWithPassword({
                    email:f.em.value,
                    password:f.pw.value
                }));

                await load();
            }
        );
    }

    else {
        authForm(
            '1. กรอกอีเมล',
            field('อีเมล','em','email'),
            'ส่งรหัสยืนยัน',

            async f => {
                const email = f.em.value;

                await run(db.auth.signInWithOtp({email}));

                authForm(
                    '2. ยืนยันอีเมล',

                    field(
                        'รหัสยืนยันจากอีเมล',
                        'otp',
                        'text',
                        'inputmode="numeric" autocomplete="one-time-code"'
                    ),

                    'ยืนยัน',

                    async g => {
                        await run(db.auth.verifyOtp({
                            email,
                            token:g.otp.value.trim(),
                            type:'email'
                        }));

                        authForm(
                            '3. ตั้งรหัสผ่าน',

                            field('ชื่อ-นามสกุล','n') +
                            field(
                                'รหัสผ่าน (อย่างน้อย 6 ตัว)',
                                'pw',
                                'password',
                                'minlength="6"'
                            ),

                            'บันทึกและเข้าใช้งาน',

                            async h => {
                                await run(db.auth.updateUser({
                                    password:h.pw.value
                                }));

                                await run(db.rpc('set_my_name', {
                                    p_name:h.n.value
                                }));

                                await load();
                            }
                        );
                    }
                );
            }
        );
    }
}


// ==========================================
// 6. BORROWING SYSTEM
// ==========================================

async function badge() {
    if (me.role === 'admin') return [];

    const l = await run(
        db.from('loans')
            .select()
            .eq('user_id', me.id)
            .is('returned_at', null)
            .gt('due_at', new Date().toISOString())
            .order('due_at')
    );

    const btn = $('[data-go=mine]');

    if (btn) {
        btn.textContent = `📖 กำลังยืม (${l.length} เล่ม)`;
    }

    return l;
}

async function mine() {
    const loans = await badge();

    const books = loans.length
        ? await run(
            db.from('books')
                .select()
                .in('id', loans.map(x => x.book_id))
        )
        : [];

    const byId = Object.fromEntries(
        books.map(b => [b.id, b])
    );

    $('#app').innerHTML = `
        <h2>หนังสือที่กำลังยืม ${loans.length} เล่ม</h2>

        ${
            loans.length
                ? `<div class="grid">
                    ${loans
                        .filter(x => byId[x.book_id])
                        .map(x => `
                            <button class="book" data-read="${x.book_id}">
                                <img
                                    src="${esc(cover(byId[x.book_id].cover_path))}"
                                    alt=""
                                >

                                <h3>${esc(x.book_title)}</h3>

                                <small>
                                    คืนอัตโนมัติ ${date(x.due_at)}
                                </small>

                                <b>อ่านเลย ›</b>
                            </button>
                        `).join('')}
                </div>`
                : '<p>ยังไม่มีหนังสือที่กำลังยืม <button data-go="home">เลือกหนังสือ</button></p>'
        }
    `;
}


// ==========================================
// 7. BOOK LIST
// ==========================================

async function home() {
    await badge();

    const books = await run(
        db.from('books')
            .select()
            .order('created_at', {ascending:false})
    );

    const list = books.filter(b =>
        (!cat || b.category === cat) &&
        (!stat || (has(b.category) && String(b.finished) === stat))
    ).sort(SORTS[sort][1]);

    const mine = new Set(
        (await run(
            db.from('loans').select('book_id').eq('user_id', me.id)
        )).map(x => x.book_id)
    );

    const seen = Object.fromEntries(
        (await run(
            db.from('book_seen').select().eq('user_id', me.id)
        )).map(x => [x.book_id, x.seen_at])
    );

    const news = books.filter(b =>
        b.chapter_at &&
        mine.has(b.id) &&
        !(new Date(seen[b.id]) >= new Date(b.chapter_at))
    );

    $('#app').innerHTML =
        news.map(b => `
            <p role="alert">
                🔔 “${esc(b.title)}” มีการต่อบทแล้ว
                <button data-book="${b.id}">เปิดดู</button>
            </p>
        `).join('') +

        `<p class="cats">
            ${['', ...CATS].map(c => `
                <button
                    data-cat="${c}"
                    aria-pressed="${c === cat}"
                >
                    ${c === cat ? '✓ ' : ''}
                    ${c || 'ทั้งหมด'}
                </button>
            `).join(' ')}
        </p>

        <p style="display:flex;flex-wrap:wrap;justify-content:flex-end;gap:16px">

            ${has(cat) ? `
                <label>
                    สถานะเรื่อง
                    ${pick('stat', stat, [
                        ['','ทั้งหมด'],
                        ['true','จบแล้ว'],
                        ['false','ยังไม่จบ']
                    ])}
                </label>
            ` : ''}

            <label>
                เรียงตาม
                ${pick(
                    'sort',
                    sort,
                    Object.entries(SORTS).map(([k,v]) => [k, v[0]])
                )}
            </label>

        </p>` +

        (
            list.length
                ? `<div class="grid">
                    ${list.map(b => `
                        <button class="book" data-book="${b.id}">
                            <img
                                src="${esc(cover(b.cover_path))}"
                                alt=""
                            >

                            <h3>${esc(b.title)}</h3>

                            ${esc(b.author)}

                            <br>

                            <small>${status(b)}</small>
                        </button>
                    `).join('')}
                </div>`
                : '<p>ไม่พบหนังสือตามตัวกรองนี้</p>'
        );
}


// ==========================================
// 8. BOOK DETAILS AND READING
// ==========================================

async function detail(id) {
    await badge();

    const b = await run(
        db.from('books').select().eq('id', id).single()
    );

    const loan = await run(
        db.from('loans')
            .select()
            .eq('book_id', id)
            .eq('user_id', me.id)
            .is('returned_at', null)
            .gt('due_at', new Date().toISOString())
            .maybeSingle()
    );

    const staff = me.role === 'admin';

    const c = (loan || staff) &&
        await run(
            db.from('book_contents')
                .select()
                .eq('book_id', id)
                .maybeSingle()
        );

    const urls = b.category === 'การ์ตูน' && c
        ? await sign(c.pages)
        : [];

    if (b.chapter_at) {
        await run(db.rpc('mark_seen', {p_book:id}));
    }

    $('#app').innerHTML = `
        <img
            src="${esc(cover(b.cover_path))}"
            alt=""
            style="max-width:200px"
        >

        <h2>${esc(b.title)}</h2>

        <p>
            ผู้แต่ง: ${esc(b.author)}<br>
            หมวดหมู่: ${esc(b.category)}
            ${status(b) && '<br>สถานะ: ' + status(b)}
        </p>

        <h3>เรื่องย่อ</h3>

        <p style="white-space:pre-wrap">
            ${esc(b.synopsis)}
        </p>

        ${
            loan || staff
                ? `
                    ${loan ? `
                        <p class="stamp">
                            คืนอัตโนมัติ ${date(loan.due_at)}
                        </p>

                        <p>
                            <button data-return="${b.id}">
                                คืนหนังสือ
                            </button>
                        </p>
                    ` : ''}

                    <h3 id="read">เนื้อหาฉบับเต็ม</h3>

                    ${c?.content
                        ? `<div class="text">${esc(c.content)}</div>`
                        : ''
                    }

                    <div class="comic">
                        ${urls.map((u,i) => `
                            <img
                                src="${esc(u.signedUrl)}"
                                alt="หน้า ${i+1}"
                            >
                        `).join('')}
                    </div>
                `
                : `
                    <button data-borrow="${b.id}">
                        ยืมหนังสือ 3 วัน
                    </button>

                    <p>ยืมหนังสือเพื่ออ่านฉบับเต็ม</p>
                `
        }
    `;

    if (loan) {
        timer = setTimeout(
            safe(() => detail(id)),
            Math.max(new Date(loan.due_at) - Date.now(), 0) + 1000
        );
    }
}


// ==========================================
// 9. TABLE AND HISTORY
// ==========================================

const table = (head, rows) => `
    <div class="scroll">
        <table>
            <tr>
                ${head.map(h => `<th>${h}</th>`).join('')}
            </tr>

            ${
                rows.map(r =>
                    `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`
                ).join('') ||
                '<tr><td>ยังไม่มีรายการ</td></tr>'
            }
        </table>
    </div>
`;

async function all(name, order) {
    let out = [], part;

    do {
        part = await run(
            db.from(name)
                .select()
                .order(order, {ascending:false})
                .order('id')
                .range(out.length, out.length + 999)
        );

        out.push(...part);
    }
    while (part.length === 1000);

    return out;
}

async function history() {
    await badge();

    const l = await run(
        db.from('loans')
            .select()
            .eq('user_id', me.id)
            .order('borrowed_at', {ascending:false})
    );

    $('#app').innerHTML =
        '<h2>ประวัติของฉัน</h2>' +
        table(
            ['หนังสือ','ยืม','ครบกำหนด','คืน'],

            l.map(x => [
                esc(x.book_title),
                date(x.borrowed_at),
                date(x.due_at),

                back(x)
                    ? date(back(x))
                    : `<button data-return="${x.book_id}" data-list="1">คืนหนังสือ</button>`
            ])
        );
}


// ==========================================
// 10. ADMIN BOOK MANAGEMENT
// ==========================================

async function admin() {
    const books = await all('books','created_at');

    $('#app').innerHTML = `
        <h2>เพิ่มหนังสือ</h2>

        <form id="add">

            <label>
                ชื่อหนังสือ
                <input name="t" required>
            </label>

            <label>
                ผู้แต่ง
                <input name="a" required>
            </label>

            <label>
                หมวดหมู่<br>
                <select name="cat">${opts()}</select>
            </label>

            <br>

            <label class="fin" hidden>
                สถานะเรื่อง<br>
                <select name="fin">${stOpts()}</select>
                <br>
            </label>

            <label>
                รูปภาพ (ไม่เกิน 2 MB)
                <input
                    name="img"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    required
                >
            </label>

            <label>
                เรื่องย่อ
                <textarea name="s" rows="3" required></textarea>
            </label>

            <label class="txt">
                เนื้อหาฉบับเต็ม
                <textarea name="c" rows="10" required></textarea>
            </label>

            <label class="pic" hidden>
                ภาพการ์ตูนตามลำดับ (เลือกได้หลายภาพ)
                <input name="pages" type="file" multiple accept="${ACCEPT}">
            </label>

            <div id="peek"></div>

            <button>เพิ่มหนังสือ</button>

        </form>

        <h2>หนังสือทั้งหมด</h2>

        ${table(
            ['ชื่อ','หมวดหมู่','สถานะเรื่อง',''],

            books.map(b => [
                esc(b.title),

                `<select aria-label="หมวดหมู่" data-setcat="${b.id}">
                    ${opts(b.category)}
                </select>`,

                has(b.category)
                    ? `<select aria-label="สถานะ" data-setfin="${b.id}">
                        ${stOpts(b.finished)}
                    </select>`
                    : '-',

                `
                    <button data-edit="${b.id}">แก้ไข</button>

                    ${
                        b.category === 'การ์ตูน'
                            ? `
                                <button data-peek="${b.id}">ดูมุมมองผู้อ่าน</button>
                                <button data-pages="${b.id}">จัดการหน้าภาพ</button>
                            `
                            : ''
                    }

                    ${
                        has(b.category) && !b.finished
                            ? `<button data-${b.category === 'นิยาย' ? 'chap' : 'ep'}="${b.id}">เพิ่มเนื้อหาใหม่</button>`
                            : ''
                    }

                    <button
                        class="del"
                        data-del="${b.id}"
                        data-img="${esc(b.cover_path)}"
                    >
                        ลบหนังสือ
                    </button>
                `
            ])
        )}
    `;

    $('#add').onsubmit = safe(async e => {
        e.preventDefault();

        const f = e.target;
        const file = f.img.files[0];
        const btn = f.querySelector('button');

        if (file.size > 2e6) {
            return say('รูปใหญ่เกิน 2 MB');
        }

        btn.disabled = true;

        try {
            const path = crypto.randomUUID() + '.' + file.type.split('/')[1];

            await run(db.storage.from('covers').upload(path, file));

            let pages = [];

            try {
                const base = {
                    p_title:f.elements.t.value,
                    p_author:f.a.value,
                    p_synopsis:f.s.value,
                    p_cover:path
                };

                if (f.elements.cat.value === 'การ์ตูน') {
                    if (!f.pages.files.length) {
                        throw new Error('กรุณาเลือกภาพการ์ตูน');
                    }

                    pages = await uploadPages(f.pages.files);

                    await run(db.rpc('add_comic', {
                        ...base,
                        p_pages:pages,
                        p_finished:f.elements.fin.value === 'true'
                    }));

                } else {
                    await run(db.rpc('add_book', {
                        ...base,
                        p_content:f.c.value,
                        p_category:f.elements.cat.value,
                        p_finished:f.elements.fin.value === 'true'
                    }));
                }

            } catch (error) {
                await db.storage.from('covers').remove([path]);

                if (pages.length) {
                    await db.storage.from('comics').remove(pages);
                }

                throw error;
            }

            await admin();
            say('เพิ่มหนังสือแล้ว');

        } finally {
            btn.disabled = false;
        }
    });
}


// ==========================================
// 11. ADMIN MEMBER RECORDS
// ==========================================

async function records() {
    let users = [], part;

    do {
        part = await run(
            db.rpc('list_members')
                .range(users.length, users.length + 999)
        );

        users.push(...part);

    } while (part.length === 1000);

    const loans = await all('loans','borrowed_at');

    const who = Object.fromEntries(
        users.map(u => [u.id, esc(u.full_name || u.email)])
    );

    const members = users.filter(u => u.role === 'member');

    $('#app').innerHTML = `
        <h2>เพิ่มบัญชีนักศึกษา</h2>

        <form id="imp">
            <label>
                วางรายชื่อ หนึ่งคนต่อบรรทัด:
                ลำดับ รหัสประจำตัว ชื่อ-นามสกุล
                (คัดลอกจาก Excel ได้)

                <textarea name="list" rows="5" required></textarea>
            </label>

            <button>เพิ่มนักศึกษา</button>
        </form>

        <h2>ประวัติยืมคืน</h2>

        ${table(
            ['สมาชิก','หนังสือ','ยืม','ครบกำหนด','คืน',''],

            loans.map(x => [
                who[x.user_id] || '-',
                esc(x.book_title),
                date(x.borrowed_at),
                date(x.due_at),
                back(x) ? date(back(x)) : 'กำลังยืม',

                `<button class="del" data-delloan="${x.id}">ลบ</button>`
            ])
        )}

        <h2>สมาชิก (${members.length} คน)</h2>

        ${table(
            ['ชื่อ','อีเมล','สมัครเมื่อ',''],

            members.map(u => [
                esc(u.full_name),

                u.email.endsWith('@student.local')
                    ? 'นักศึกษา'
                    : esc(u.email),

                date(u.created_at),

                `
                    <button data-reset="${u.id}">ตั้งรหัสใหม่</button>
                    <button class="del" data-deluser="${u.id}">ลบสมาชิก</button>
                `
            ])
        )}
    `;

    $('#imp').onsubmit = safe(async e => {
        e.preventDefault();

        let added = 0;
        const bad = [];

        for (const line of e.target.elements.list.value
            .split('\n')
            .filter(x => /\d{8,}/.test(x))) {

            const st = parseStudent(line);

            if (!st) {
                bad.push(line + ' (รูปแบบผิด)');
                continue;
            }

            const {name, code} = st;

            const {data, error} = await db.rpc('import_student', {
                p_email: await studentEmail(name),
                p_name:name,
                p_code:code
            });

            if (data) {
                added++;
            } else {
                bad.push(name + (error
                    ? ` (${error.message})`
                    : ' (ชื่อนี้มีบัญชีแล้ว)'
                ));
            }
        }

        await records();

        say(
            `เพิ่มแล้ว ${added} คน` +
            (bad.length ? ' | ไม่ได้เพิ่ม: ' + bad.join(', ') : '')
        );
    });
}


// ==========================================
// 12. PROFILE SYSTEM
// ==========================================

const avatarPath = id => `${id}/avatar`;

async function profile() {
    const staff = me.role === 'admin';
    const student = me.email.endsWith('@student.local');

    const loans = staff
        ? []
        : await run(
            db.from('loans').select().eq('user_id', me.id)
        );

    const {data:pic} = await db.storage
        .from('avatars')
        .createSignedUrl(avatarPath(me.id), 600);

    $('#app').innerHTML = `
        <h2>โปรไฟล์ของฉัน</h2>

        <div class="resume">

            ${
                pic
                    ? `<img class="avatar" src="${esc(pic.signedUrl)}" alt="รูปโปรไฟล์">`
                    : '<div class="avatar">👤</div>'
            }

            <div>
                <h2>${esc(me.full_name || '-')}</h2>

                <p>
                    ประเภท:
                    ${
                        staff
                            ? 'ผู้ดูแลระบบ'
                            : student
                                ? 'นักศึกษาในวิทยาลัย'
                                : 'บุคคลภายนอก'
                    }
                    <br>

                    อีเมล:
                    ${
                        student
                            ? 'ไม่ได้ใช้อีเมล (เข้าด้วยชื่อ-นามสกุล)'
                            : esc(me.email)
                    }
                    <br>

                    สมาชิกตั้งแต่: ${date(me.created_at)}

                    ${
                        staff
                            ? ''
                            : `<br>ยืมแล้ว ${loans.length} ครั้ง · กำลังยืม ${loans.filter(x => !back(x)).length} เล่ม`
                    }
                </p>
            </div>

        </div>

        <p>
            <label>
                ตั้งรูปโปรไฟล์ (ไม่เกิน 2 MB)
                <input id="avatar" type="file" accept="${ACCEPT}">
            </label>
        </p>

        ${
            staff
                ? `
                    <form id="prof" class="narrow">

                        <label>
                            ชื่อ
                            <input name="n" value="${esc(me.full_name)}" required>
                        </label>

                        <label>
                            รหัสผ่านใหม่ (เว้นว่างได้)
                            <input
                                name="pw"
                                type="password"
                                minlength="6"
                                autocomplete="new-password"
                            >
                        </label>

                        <button>บันทึก</button>

                    </form>
                `
                : ''
        }
    `;

    if (staff) {
        $('#prof').onsubmit = safe(async e => {
            e.preventDefault();

            const name = e.target.elements.n.value;
            const password = e.target.elements.pw.value;

            await run(db.rpc('set_my_name', {p_name:name}));

            me.full_name = name;

            if (password) {
                await run(db.auth.updateUser({password}));
            }

            $('#who button').textContent = '👤 ' + name;

            await profile();
            say('บันทึกแล้ว');
        });
    }
}


// ==========================================
// 13. SETTINGS AND PASSWORD
// ==========================================

async function settings() {
    $('#app').innerHTML = `
        <h2>ตั้งค่า: เปลี่ยนรหัสผ่าน</h2>

        <form id="pwf" class="narrow">
            ${field('รหัสผ่านเดิม','old','password')}

            ${field(
                'รหัสผ่านใหม่ (อย่างน้อย 6 ตัว)',
                'pw',
                'password',
                'minlength="6"'
            )}

            ${field('ยืนยันรหัสผ่านใหม่','pw2','password')}

            <button>เปลี่ยนรหัสผ่าน</button>
        </form>

        <h2>ลบบัญชี</h2>

        <p>
            บัญชีและประวัติยืมคืนของคุณจะถูกลบถาวร
            กู้คืนไม่ได้
        </p>

        <form id="delf" class="narrow">
            ${field('ใส่รหัสผ่านเพื่อยืนยัน','pw','password')}

            <button class="del">ลบบัญชีของฉัน</button>
        </form>
    `;

    $('#delf').onsubmit = safe(async e => {
        e.preventDefault();

        const form = e.target;
        const btn = form.querySelector('button');

        if (btn.textContent !== 'กดอีกครั้งเพื่อลบถาวร') {
            return btn.textContent = 'กดอีกครั้งเพื่อลบถาวร';
        }

        const {error} = await db.auth.signInWithPassword({
            email:me.email,
            password:form.elements.pw.value
        });

        if (error) return say('รหัสผ่านไม่ถูกต้อง');

        await db.storage.from('avatars').remove([avatarPath(me.id)]);

        await run(db.rpc('delete_me'));

        await db.auth.signOut({scope:'local'});

        me = null;

        authView();
        say('ลบบัญชีแล้ว');
    });

    $('#pwf').onsubmit = safe(async e => {
        e.preventDefault();

        const form = e.target;
        const f = form.elements;

        if (f.pw.value !== f.pw2.value) {
            return say('รหัสผ่านใหม่ไม่ตรงกัน');
        }

        const {error} = await db.auth.signInWithPassword({
            email:me.email,
            password:f.old.value
        });

        if (error) return say('รหัสผ่านเดิมไม่ถูกต้อง');

        await run(db.auth.updateUser({
            password:f.pw.value
        }));

        form.reset();
        say('เปลี่ยนรหัสผ่านแล้ว');
    });
}


// ==========================================
// 14. EPISODE MANAGEMENT
// ==========================================

async function episodeView(id) {
    const b = await run(
        db.from('books').select().eq('id', id).single()
    );

    $('#app').innerHTML = `
        <p><button data-go="admin">กลับ</button></p>

        <h2>เพิ่มตอนใหม่: ${esc(b.title)}</h2>

        <form id="eps">
            <label>
                ภาพตอนใหม่ (เรียงตามชื่อไฟล์)
                <input name="f" type="file" multiple accept="${ACCEPT}" required>
            </label>

            <button>เผยแพร่ตอนใหม่</button>
        </form>
    `;

    $('#eps').onsubmit = safe(async e => {
        e.preventDefault();

        const pages = await uploadPages(e.target.elements.f.files);

        const {error} = await db.rpc('add_episode', {
            p_book:id,
            p_pages:pages
        });

        if (error) {
            await db.storage.from('comics').remove(pages);
            throw error;
        }

        await admin();
        say('เพิ่มตอนใหม่แล้ว');
    });
}


// ==========================================
// 15. EDIT BOOK AND CHAPTER
// ==========================================

async function editView(id, chapter) {
    const b = await run(
        db.from('books').select().eq('id', id).single()
    );

    const c = await run(
        db.from('book_contents').select().eq('book_id', id).single()
    );

    $('#app').innerHTML = `
        <p><button data-go="admin">กลับ</button></p>

        ${
            chapter
                ? `
                    <h2>เพิ่มเนื้อหาใหม่: ${esc(b.title)}</h2>

                    <form id="chap">
                        <label>
                            ชื่อตอน
                            <input name="t" required>
                        </label>

                        <label>
                            เนื้อเรื่อง
                            <textarea name="c" rows="10" required></textarea>
                        </label>

                        <button>เผยแพร่ตอนใหม่</button>
                    </form>
                `
                : `
                    <h2>แก้ไขหนังสือ</h2>

                    <form id="edit">

                        <label>
                            ชื่อหนังสือ
                            <input name="t" value="${esc(b.title)}" required>
                        </label>

                        <label>
                            ผู้แต่ง
                            <input name="a" value="${esc(b.author)}" required>
                        </label>

                        <label>
                            หมวดหมู่<br>
                            <select name="cat">${opts(b.category)}</select>
                        </label>

                        <br>

                        <label class="fin" ${has(b.category) ? '' : 'hidden'}>
                            สถานะเรื่อง<br>
                            <select name="fin">${stOpts(b.finished)}</select>
                            <br>
                        </label>

                        <label>
                            เปลี่ยนรูปภาพ (ไม่เลือก = ใช้รูปเดิม)
                            <input
                                name="img"
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                            >
                        </label>

                        <label>
                            เรื่องย่อ
                            <textarea name="s" rows="3" required>${esc(b.synopsis)}</textarea>
                        </label>

                        <label class="txt" ${b.category === 'การ์ตูน' ? 'hidden' : ''}>
                            เนื้อหาฉบับเต็ม
                            <textarea
                                name="c"
                                rows="14"
                                ${b.category === 'การ์ตูน' ? '' : 'required'}
                            >${esc(c.content)}</textarea>
                        </label>

                        <button>บันทึกการแก้ไข</button>

                    </form>
                `
        }
    `;

    const submit = (sel, work) => {
        const f = $(sel);

        if (f) {
            f.onsubmit = safe(async e => {
                e.preventDefault();

                const btn = f.querySelector('button');
                btn.disabled = true;

                try {
                    await work(f.elements);
                } finally {
                    btn.disabled = false;
                }
            });
        }
    };

    submit('#chap', async f => {
        await run(db.rpc('add_chapter', {
            p_book:id,
            p_title:f.t.value,
            p_text:f.c.value
        }));

        await editView(id, true);
        say('เพิ่มตอนใหม่แล้ว');
    });

    submit('#edit', async f => {
        const file = f.img.files[0];
        let path = b.cover_path;

        if (file) {
            if (file.size > 2e6) {
                return say('รูปใหญ่เกิน 2 MB');
            }

            path = crypto.randomUUID() + '.' + file.type.split('/')[1];

            await run(db.storage.from('covers').upload(path, file));
        }

        const {error} = await db.rpc('edit_book', {
            p_book:id,
            p_title:f.t.value,
            p_author:f.a.value,
            p_synopsis:f.s.value,
            p_content:f.c.value,
            p_cover:path,
            p_category:f.cat.value,
            p_finished:f.fin.value === 'true'
        });

        if (error) {
            if (file) {
                await db.storage.from('covers').remove([path]);
            }

            throw error;
        }

        if (file && b.cover_path) {
            await db.storage.from('covers').remove([b.cover_path]);
        }

        await editView(id);
        say('บันทึกแล้ว');
    });
}


// ==========================================
// 16. BUTTON EVENTS
// ==========================================

const onClick = safe(async e => {
    const b = e.target.closest('button');

    if (!b) return;

    const d = b.dataset;

    clearTimeout(timer);

    if (d.cat !== undefined) {
        cat = d.cat;

        if (!has(cat)) stat = '';

        return home();
    }

    if (d.go === 'out') {
        await run(db.auth.signOut());
        authView();
    }

    else if (d.mode) {
        authView(d.mode);
    }

    else if (d.go) {
        await ({
            home,
            mine,
            history,
            admin,
            records,
            profile,
            settings
        })[d.go]();
    }

    else if (d.book) {
        await detail(d.book);
    }

    else if (d.read) {
        await detail(d.read);
        $('#read')?.scrollIntoView();
    }

    else if (d.edit) {
        await editView(d.edit);
    }

    else if (d.pages) {
        await pagesView(d.pages);
    }

    else if (d.peek) {
        await peekView(d.peek);
    }

    else if (d.ep) {
        await episodeView(d.ep);
    }

    else if (d.reset) {
        if (b.textContent !== 'กดอีกครั้งเพื่อยืนยัน') {
            return b.textContent = 'กดอีกครั้งเพื่อยืนยัน';
        }

        const pass = String(
            crypto.getRandomValues(new Uint32Array(1))[0] % 90000000 + 10000000
        );

        await run(db.rpc('admin_set_password', {
            p_user:d.reset,
            p_pass:pass
        }));

        b.replaceWith('รหัสใหม่: ' + pass);
    }

    else if (d.delloan || d.deluser) {
        if (b.textContent !== 'กดอีกครั้งเพื่อลบ') {
            return b.textContent = 'กดอีกครั้งเพื่อลบ';
        }

        await run(
            d.delloan
                ? db.rpc('delete_loan', {p_id:d.delloan})
                : db.rpc('delete_member', {p_user:d.deluser})
        );

        if (d.deluser) {
            await db.storage.from('avatars').remove([avatarPath(d.deluser)]);
        }

        await records();
    }

    else if (d.up) {
        const list = [...pg.pages];
        const i = +d.up;

        [list[i-1], list[i]] = [list[i], list[i-1]];

        await savePages(list);
        await pagesView(pg.id);
    }

    else if (d.rm) {
        if (b.textContent !== 'กดอีกครั้งเพื่อลบ') {
            return b.textContent = 'กดอีกครั้งเพื่อลบ';
        }

        await savePages(
            pg.pages.filter((_, i) => i !== +d.rm)
        );

        await db.storage.from('comics').remove([pg.pages[+d.rm]]);

        await pagesView(pg.id);
    }

    else if (d.chap) {
        await editView(d.chap, true);
    }

    else if (d.borrow) {
        await run(db.rpc('borrow_book', {
            p_book:d.borrow
        }));

        await detail(d.borrow);
    }

    else if (d.return) {
        await run(db.rpc('return_book', {
            p_book:d.return
        }));

        d.list
            ? await history()
            : await detail(d.return);
    }

    else if (d.del) {
        if (b.textContent !== 'กดอีกครั้งเพื่อลบ') {
            return b.textContent = 'กดอีกครั้งเพื่อลบ';
        }

        const old = await run(
            db.from('book_contents')
                .select()
                .eq('book_id', d.del)
                .maybeSingle()
        );

        await run(
            db.from('books').delete().eq('id', d.del)
        );

        if (old?.pages?.length) {
            await db.storage.from('comics').remove(old.pages);
        }

        if (d.img) {
            await db.storage.from('covers').remove([d.img]);
        }

        await admin();
    }
});


// ==========================================
// 17. CHANGE EVENTS
// ==========================================

document.onchange = safe(async e => {

    if (e.target.name === 'cat') {
        const f = e.target.form;
        const comic = e.target.value === 'การ์ตูน';
        const pic = f.querySelector('.pic');

        f.querySelector('.fin').hidden = !has(e.target.value);

        f.querySelector('.txt').hidden = comic;
        f.elements.c.required = !comic;

        if (pic) {
            pic.hidden = !comic;
            f.querySelector('#peek').hidden = !comic;
        }

        return;
    }

    if (e.target.name === 'pages') {
        const files = [...e.target.files].sort((a,b) =>
            a.name.localeCompare(b.name, 'th', {numeric:true})
        );

        $('#peek').innerHTML = files.length
            ? '<h3>ตัวอย่างมุมมองผู้อ่าน</h3>' +
              strip(files.map(f => URL.createObjectURL(f)))
            : '';

        return;
    }

    if (e.target.id === 'avatar') {
        const file = e.target.files[0];

        if (!file) return;

        if (file.size > 2e6) {
            return say('รูปใหญ่เกิน 2 MB');
        }

        await run(
            db.storage.from('avatars').upload(
                avatarPath(me.id),
                file,
                {upsert:true, cacheControl:'0'}
            )
        );

        await profile();

        return say('บันทึกรูปแล้ว');
    }

    if (e.target.id === 'more') {
        say('กำลังอัปโหลด…');

        const added = await uploadPages(e.target.files);

        await savePages([...pg.pages, ...added]);
        await pagesView(pg.id);

        return say('เพิ่มภาพแล้ว');
    }

    const view = e.target.dataset.view;

    if (view) {
        view === 'stat'
            ? stat = e.target.value
            : sort = e.target.value;

        return home();
    }

    const fin = e.target.dataset.setfin;

    if (fin) {
        await run(db.rpc('set_finished', {
            p_book:fin,
            p_finished:e.target.value === 'true'
        }));

        await admin();

        return say('บันทึกสถานะแล้ว');
    }

    const id = e.target.dataset.setcat;

    if (!id) return;

    await run(db.rpc('set_category', {
        p_book:id,
        p_category:e.target.value
    }));

    await admin();

    say('บันทึกหมวดหมู่แล้ว');
});


// ==========================================
// 18. PASSWORD VISIBILITY
// ==========================================

new MutationObserver(() =>
    document.querySelectorAll('input[type=password]:not([data-pw])')
        .forEach(i => {
            i.dataset.pw = 1;

            const box = document.createElement('span');
            box.className = 'pw';

            i.replaceWith(box);

            box.innerHTML = `
                <button
                    type="button"
                    class="eye"
                    aria-label="แสดงรหัสผ่าน"
                    aria-pressed="false"
                >👁</button>
            `;

            box.prepend(i);
        })
).observe($('#app'), {
    childList:true,
    subtree:true
});

document.onclick = e => {
    const b = e.target.closest('button');

    if (b?.classList.contains('eye')) {
        const i = b.previousElementSibling;
        const show = i.type === 'password';

        i.type = show ? 'text' : 'password';

        b.setAttribute('aria-pressed', show);

        return;
    }

    if (b && Object.keys(b.dataset).length) {
        onClick(e);
    }
};


// ==========================================
// 19. INITIALIZE SYSTEM
// ==========================================

if (!KEY.startsWith('sb_publishable_')) {
    $('#app').textContent =
        'เปิดไฟล์ index.html แล้วใส่ Publishable Key ในบรรทัด const KEY';
} else {
    db = supabase.createClient(URL_, KEY);
    load();
}

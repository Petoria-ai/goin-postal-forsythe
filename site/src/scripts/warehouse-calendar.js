// @ts-nocheck
// The calendar view of the marketing warehouse (Peter, Dec 19 2026: "a calendar dashboard that is touchable where i can
// drag and drop the particular media to another day ... when i just see 21 idk if its tuesday or friday").
// A month of days with each post's picture on its day. Drag with a mouse, or press and hold with a finger; holding over
// an arrow turns the month. Posts already in Buffer are locked. The page passes in the data and does the saving.
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (s) => { const [y, m, x] = s.split('-').map(Number); return new Date(y, m - 1, x); };
const name = (s, o) => day(s).toLocaleDateString('en-US', o);
export const longDay = (s) => name(s, { weekday: 'long', month: 'long', day: 'numeric' });
const minutes = (t) => { const m = /^(\d+):(\d\d)\s*([AP])/i.exec(t); return m ? (m[1] % 12 + (/p/i.test(m[3]) ? 12 : 0)) * 60 + +m[2] : 0; };
const locked = (p) => p.stage === 'dock' || p.stage === 'posted';
const status = (p) => p.stage === 'posted' ? ['posted', 'Posted'] : p.stage === 'dock' ? ['dock', 'Scheduled'] : p.question ? ['ask', 'Question for you'] : p.stage !== 'desk' || p.change ? ['making', 'Being made'] : p.wordsOk ? ['liked', 'You like it'] : ['desk', 'Needs your look'];

export function makeCalendar({ host, data, picked, pick, picture, move }) {
  const now = new Date();
  let month = new Date(now.getFullYear(), now.getMonth(), 1), start = null, drag = null, dirty = false, drawn = '', dragged = false;

  const head = el('div', 'cal-head'), title = el('h2'), back = el('button', 'cal-arrow', '‹'), next = el('button', 'cal-arrow', '›'), today = el('button', 'btn', 'Today');
  back.setAttribute('aria-label', 'Month before'); next.setAttribute('aria-label', 'Next month'); title.setAttribute('aria-live', 'polite');
  head.append(back, title, next, today);
  const grid = el('div', 'cal-grid'), key = el('ul', 'cal-key'), toast = el('div', 'cal-toast'), note = el('span'), undo = el('button', '', 'Undo');
  for (const [c, t] of [['desk', 'Needs your look'], ['liked', 'You like it'], ['ask', 'Question for you'], ['making', 'Being made'], ['dock', 'Scheduled']]) { const li = el('li'); li.append(el('i', 's-' + c), t); key.append(li); }
  toast.setAttribute('role', 'status'); toast.append(note, undo); toast.hidden = true;
  host.append(head, el('p', 'cal-tip', 'Drag a post to another day. On a phone, press and hold it first.'), grid, key, toast);
  const turn = (n) => { month = new Date(month.getFullYear(), month.getMonth() + n, 1); draw(true); };
  back.onclick = () => turn(-1); next.onclick = () => turn(1); today.onclick = () => { const d = new Date(); month = new Date(d.getFullYear(), d.getMonth(), 1); draw(true); };

  let toastTimer;
  function tell(text, again) {
    clearTimeout(toastTimer); note.textContent = text; undo.hidden = !again; undo.onclick = again ? () => { toast.hidden = true; again(); } : null; toast.hidden = false;
    toastTimer = setTimeout(() => { toast.hidden = true; }, again ? 9000 : 5000);
  }
  async function moveTo(id, to, quiet) {
    const p = data()?.posts.find((x) => x.id === id); if (!p || p.date === to) return true;
    if (to < ymd(new Date())) { tell('That day is already over. Pick today or later.'); return false; }
    const from = p.date; p.date = to; draw(true);
    const problem = await move(id, to);
    if (problem) { const q = data().posts.find((x) => x.id === id); if (q && q.date === to) q.date = from; draw(true); tell(problem); return false; }
    tell(`Moved to ${longDay(to)}.`, quiet || from < ymd(new Date()) ? null : () => moveTo(id, from, true));
    return true;
  }

  function card(p) {
    const [s, words] = status(p), b = el('button', `cal-card s-${s}${locked(p) ? ' locked' : ''}`), pic = el('span', 'cal-pic');
    b.type = 'button'; b.dataset.id = p.id; b.setAttribute('aria-pressed', picked() === p.id); b.title = p.title;
    b.setAttribute('aria-label', `${longDay(p.date)} at ${p.time}: ${p.title}. ${words}`);
    if (p.image && data().images[p.image]) { const im = el('img'); im.alt = ''; im.draggable = false; picture(p.image).then((u) => { im.src = u; pic.append(im); }, () => {}); }
    else pic.append(el('span', 'cal-none', 'No picture yet'));
    b.append(pic, el('span', 'cal-time', p.time), el('span', 'cal-name', p.title), el('span', 'cal-state', words));
    return b;
  }
  function draw(force) {
    const state = data(); if (!state) return;
    if (drag && !force) { dirty = true; return; }
    const t = ymd(new Date()), k = JSON.stringify([+month, t, picked(), state.posts.map((p) => [p.id, p.date, p.time, p.title, status(p)[0], state.images[p.image]])]);
    if (k === drawn) return; drawn = k;
    const focus = grid.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    title.textContent = month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    // A finger's events follow the card it started on, so that card stays in the page while it is being dragged.
    if (drag) { drag.card.classList.add('cal-kept'); host.append(drag.card); }
    grid.textContent = '';
    for (let i = 0; i < 7; i++) { const d = new Date(2026, 1, 1 + i), h = el('div', 'cal-dow'); h.append(el('span', 'full', d.toLocaleDateString('en-US', { weekday: 'long' })), el('span', 'short', d.toLocaleDateString('en-US', { weekday: 'short' }))); grid.append(h); }
    const first = new Date(month); first.setDate(1 - first.getDay());
    const last = new Date(month.getFullYear(), month.getMonth() + 1, 0); last.setDate(last.getDate() + 6 - last.getDay());
    for (const d = new Date(first); d <= last; d.setDate(d.getDate() + 1)) {
      const s = ymd(d), c = el('div', 'cal-day' + (s < t ? ' past' : s === t ? ' today' : '') + (d.getMonth() !== month.getMonth() ? ' other' : ''));
      c.dataset.day = s;
      const n = el('p', 'cal-num'); n.append(el('b', '', d.getDate())); if (s === t) n.append(el('span', '', 'Today')); else if (d.getDate() === 1) n.append(el('span', '', d.toLocaleDateString('en-US', { month: 'short' })));
      c.append(n, ...state.posts.filter((p) => p.date === s).sort((a, b) => minutes(a.time) - minutes(b.time)).map(card));
      grid.append(c);
    }
    if (drag) grid.querySelector(`[data-id="${drag.id}"]`)?.classList.add('lifted');
    if (focus) grid.querySelector(`[data-id="${focus}"]`)?.focus();
  }

  // ---- Dragging, for mouse and finger alike
  function lift() {
    const { card: c, id, x, y } = start, p = data().posts.find((q) => q.id === id); start = null;
    if (!p) return;
    if (locked(p)) { dragged = true; tell(p.stage === 'posted' ? 'This one was already posted.' : 'This one is already scheduled. Ask Claude to move it.'); c.animate([{ translate: '0' }, { translate: '-5px' }, { translate: '5px' }, { translate: '0' }], { duration: 220 }); return; }
    const r = c.getBoundingClientRect(), g = el('div', 'cal-ghost'), copy = c.cloneNode(true); copy.removeAttribute('data-id'); copy.tabIndex = -1;
    g.style.width = Math.max(r.width, 84) + 'px'; g.append(copy, el('strong')); g.setAttribute('aria-hidden', 'true'); document.body.append(g);
    drag = { id, card: c, g, x, y, from: p.date, over: null, arrow: null, since: 0 };
    c.classList.add('lifted'); document.body.classList.add('cal-dragging'); navigator.vibrate?.(15);
    requestAnimationFrame(follow);
  }
  function follow(time) {
    if (!drag) return;
    const { x, y, g } = drag, edge = 70;
    if (y < edge) scrollBy(0, (y - edge) / 5); else if (y > innerHeight - edge) scrollBy(0, (y - innerHeight + edge) / 5);
    const at = document.elementFromPoint(x, y), cell = at?.closest('.cal-day'), arrow = at?.closest('.cal-arrow');
    if (arrow !== drag.arrow) { drag.arrow = arrow; drag.since = time; } else if (arrow && time - drag.since > 700) { drag.since = time; turn(arrow === next ? 1 : -1); }
    grid.querySelectorAll('.over').forEach((n) => n !== cell && n.classList.remove('over'));
    const ok = cell && !cell.classList.contains('past'); if (ok) cell.classList.add('over');
    drag.over = ok ? cell.dataset.day : null;
    g.lastChild.textContent = cell ? (ok ? name(cell.dataset.day, { weekday: 'long', month: 'short', day: 'numeric' }) : 'Already over') : 'Drop it on a day';
    g.style.transform = `translate(${Math.max(4, Math.min(innerWidth - g.offsetWidth - 4, x - g.offsetWidth / 2))}px,${y - 40}px)`;
    requestAnimationFrame(follow);
  }
  function end(drop) {
    clearTimeout(start?.timer); start = null; if (!drag) return;
    const { id, over, g, card: c } = drag; drag = null; dragged = true; setTimeout(() => { dragged = false; }, 60);
    g.remove(); document.body.classList.remove('cal-dragging'); c.classList.remove('lifted'); if (c.classList.contains('cal-kept')) c.remove();
    grid.querySelectorAll('.over,.lifted').forEach((n) => n.classList.remove('over', 'lifted'));
    if (dirty) { dirty = false; draw(); }
    if (drop && over) moveTo(id, over);
  }
  grid.addEventListener('pointerdown', (e) => {
    const c = e.target.closest('.cal-card'); if (!c || e.button || drag) return; dragged = false;
    start = { card: c, id: c.dataset.id, x: e.clientX, y: e.clientY, pointer: e.pointerId, touch: e.pointerType === 'touch' };
    if (start.touch) start.timer = setTimeout(() => start && lift(), 260);
  });
  addEventListener('pointermove', (e) => {
    if (drag) { drag.x = e.clientX; drag.y = e.clientY; return; }
    if (!start || e.pointerId !== start.pointer) return;
    const far = Math.hypot(e.clientX - start.x, e.clientY - start.y);
    if (start.touch) { if (far > 10) { clearTimeout(start.timer); start = null; } } // a swipe scrolls the page
    else if (far > 6) lift();
  });
  addEventListener('pointerup', (e) => { if (drag) { drag.x = e.clientX; drag.y = e.clientY; } end(true); });
  addEventListener('pointercancel', () => end(false));
  addEventListener('blur', () => end(false));
  addEventListener('keydown', (e) => { if (e.key === 'Escape') end(false); });
  host.addEventListener('touchmove', (e) => { if (drag && e.cancelable) e.preventDefault(); }, { passive: false });
  host.addEventListener('contextmenu', (e) => { if (e.target.closest('.cal-card')) e.preventDefault(); });
  grid.addEventListener('click', (e) => { const c = e.target.closest('.cal-card'); if (!c) return; if (dragged) { dragged = false; return; } pick(c.dataset.id); });

  return { draw, moveTo };
}

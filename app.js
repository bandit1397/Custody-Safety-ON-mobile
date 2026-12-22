/* 유치안심ON 화면 — 절차 안내 챗봇 · 출감 일정 알림 (휴대폰 앱과 PC 프로그램이 같은 파일을 씀)
   휴대폰: 서버·외부 전송 없음. 출감 일정은 이 휴대폰 브라우저(localStorage)에만 저장됩니다.
   PC 프로그램: app/static/pc.js 가 window.CSO_STORE 로 일정을 PC 프로그램 DB 에 저장합니다.
   절차 데이터(data.js)는 tools/build_mobile.py 가 rules/*.yaml 에서 만듭니다 (PC 는 /app/data.js). */
'use strict';
const D = window.CSO;
const LAWS = window.CSO_LAWS || [];   // 법령 원문 (laws.js)
const $ = s => document.querySelector(s);
const PROCS = D.procedures;
const ORDER = D.menu.flatMap(g => g.items);
const REASONS = Object.fromEntries(D.schedule_reasons.map(r => [r.key, r]));
const URGENT = new Set((D.menu.find(g => g.group === '돌발 상황') || {items: []}).items);

/* ══════════════ 절차 엔진 (서버 app/guide.py 와 같은 규칙) ══════════════ */
const str = v => String(v);
function match(cond, answers){ return Object.entries(cond || {}).every(([q, vals]) => vals.map(str).includes(str(answers[q]))); }
function manualLink(path){
  const [page, sub] = path.split('/');
  const label = page === 'sit' && sub ? D.manual.situations[sub] : (D.manual.pages[page] || path);
  return {label, url: D.manual.url + (path ? '#/' + path : '')};
}
const DUTY = {report: '유치인보호주무자 보고', log: '근무일지 기재'};
function stepIds(st){ const out = []; ['basis', 'report', 'log'].forEach(f => (st[f] || []).forEach(id => { if(!out.includes(id)) out.push(id); })); return out; }
function dutyList(st){
  const out = [];
  Object.keys(DUTY).forEach(kind => (st[kind] || []).forEach(id => { const b = D.basis[id];
    out.push({kind, label: b[kind + '_to'] || DUTY[kind], clause: b.short || b.article, law: b.title, summary: b.summary, original: b.original || null}); }));
  return out;
}
function basisList(ids){
  return (ids || []).map(id => D.basis[id]).filter(Boolean)
    .map(b => ({title: b.title, article: b.article, summary: b.summary, status: b.verified ? '검증됨' : '검증 전', ref: b.ref || null}));
}
/* 관서 매뉴얼 (PC 프로그램에서 등록한 것만 있음 — 휴대폰 앱에는 없음) */
function customList(key){
  return (D.custom || []).filter(c => c.item_key === key)
    .map(c => ({title: c.title, article: c.article || '', summary: c.summary, status: c.status}));
}
function flow(p, answers){
  const proc = PROCS[p];
  if(!proc) return {title: '알 수 없는 업무', stop: '해당 업무의 절차가 없습니다.'};
  const intro = proc.intro ? [proc.intro] : [];
  const chosen = {};
  for(const q of proc.ask || []){
    if(!match(q.when, answers)) continue;
    const opt = q.options.find(o => str(o.value) === str(answers[q.id]));
    if(!opt) return {title: proc.title, question: {id: q.id, text: q.text, options: q.options.map(o => ({value: str(o.value), label: o.label}))}};
    if(opt.stop) return {title: proc.title, stop: opt.stop, basis: basisList(opt.basis)};
    chosen[q.id] = opt; if(opt.intro) intro.push(opt.intro);
  }
  const steps = [];
  proc.sections.forEach((sec, si) => {
    if(!match(sec.when, answers)) return;
    sec.steps.forEach((st, ti) => {
      if(!match(st.when, answers)) return;
      const links = [];
      (st.links || []).forEach(ln => {
        if(ln[0] === '@'){ const o = chosen[ln.slice(1)]; if(o && o.link) links.push(manualLink(o.link)); }
        else links.push(manualLink(ln));
      });
      const goto = st.goto ? {p: st.goto.p, a: Object.fromEntries(Object.entries(st.goto.a || {}).map(([k, v]) => [k, str(v)])), label: PROCS[st.goto.p].title} : null;
      const schedule = st.schedule ? {reason: st.schedule, label: REASONS[st.schedule].label} : null;
      steps.push({group: sec.title || '', text: st.text, how: st.how || '', level: st.level || 'required', docs: st.docs || [],
        basis: basisList(stepIds(st)).concat(customList(`${p}.${si + 1}.${ti + 1}`)), duties: dutyList(st), links, goto, schedule,
        id: st.id || '', checks: st.checks || [], pick: st.pick || null, logline: st.logline || '', refs: st.refs || [], boxes: st.boxes || [], aid: st.aid || null});
    });
  });
  return {title: proc.title, intro, steps};
}
const PARTICLES = ['으로', '에서', '에게', '하면', '할때', '인데', '는데', '해야', '하나요', '인가요', '은', '는', '이', '가', '을', '를', '에', '의', '로', '와', '과', '도', '요'];
function terms(q){
  const out = new Set();
  (q.match(/[0-9A-Za-z가-힣]+/g) || []).forEach(t => {
    if(t.length < 2 && !/^\d+$/.test(t)) return;
    out.add(t); PARTICLES.forEach(p => { if(t.endsWith(p) && t.length - p.length >= 2) out.add(t.slice(0, -p.length)); });
  });
  return [...out];
}
function route(q){
  const qn = qnorm(q);   // 띄어쓰기를 안 해도 찾음
  return ORDER.map((k, i) => { const p = PROCS[k]; const s = new Set((p.keywords || []).map(kw => kw.replace(/ /g, '')).filter(kw => qn.includes(kw))).size;
    return {k, i, score: s * (p.weight || 1)}; }).filter(x => x.score).sort((a, b) => b.score - a.score || a.i - b.i).map(x => x.k);
}
function search(q, limit = 6){
  const ts = terms(q); if(!ts.length) return [];
  const docs = [];
  for(const [k, p] of Object.entries(PROCS)) for(const sec of p.sections) for(const st of sec.steps)
    docs.push({source: `${p.title} › ${sec.title || ''}`, text: st.text, how: st.how || '', docs: st.docs || [], basis: stepIds(st), extra: (st.checks || []).map(c => [c.text, ...(c.more || [])].join(' ')).join(' ')});
  for(const [id, b] of Object.entries(D.basis)) docs.push({source: `${b.layer} › ${b.title}`, text: `${b.article} — ${b.summary}`, how: '', docs: [], basis: [id]});
  for(const c of D.custom || []) docs.push({source: `${c.layer}(${c.status}) › ${c.title}`, text: `${c.article || ''} ${c.summary}`.trim(), how: c.source || '', docs: [], basis: []});
  return docs.map(d => { const hay = `${d.source} ${d.text} ${d.how} ${d.docs.join(' ')} ${d.extra || ''}`; return [ts.reduce((s, t) => s + (hay.includes(t) ? t.length : 0), 0), d]; })
    .filter(x => x[0]).sort((a, b) => b[0] - a[0]).slice(0, limit).map(x => ({...x[1], basis: basisList(x[1].basis)}));
}

/* 질문·답변 — app/qa.py 의 match·para_search 와 같은 방식 (고치면 둘 다) */
const qnorm = q => (q || '').replace(/\s+/g, '');
function qaMatch(q){
  if(!D.qa) return [];
  const qn = qnorm(q), have = new Set(D.qa.synonyms.filter(g => g.some(w => qn.includes(w))).map(g => g[0]));
  return D.qa.topics.map((t, i) => {
    const ok = t.match.filter(alt => alt.every(w => have.has(w) || qn.includes(w))).map(alt => alt.reduce((s, w) => s + w.length, 0));
    const best = ok.length ? Math.max(...ok) : 0;
    return {t, i, s: best ? t.priority * 100 + best : 0};
  }).filter(x => x.s).sort((a, b) => b.s - a.s || a.i - b.i).map(x => x.t);
}
function paraSearch(q, limit = 3){
  if(!D.qa) return [];
  const qn = qnorm(q), words = new Set(terms(q));
  D.qa.synonyms.forEach(g => { if(g.some(w => qn.includes(w))) g.forEach(w => words.add(w)); });
  return D.qa.paras.map(p => [[...words].reduce((s, w) => s + (p.text.includes(w) ? w.length : 0), 0), p])
    .filter(x => x[0] >= 4).sort((a, b) => b[0] - a[0]).slice(0, limit).map(x => x[1])
    .map(p => ({label: p.label, text: p.text, original: {paras: D.qa.paras.filter(x => x.no === p.no).map(x => x.text), hits: [p.i], source: D.qa.source, no: p.no}}));
}

/* ── 대화창 답 고르기 (rules/chat.yaml) ──
   짧은 답 → 질문·답변(qa) → 절차 첫 단계 → 앞 질문에 이어서 → 없음. 등록된 것만 답하고 지어내지 않습니다.
   위급 상황 낱말이 있으면 다른 답보다 위급 절차가 먼저 나갑니다. */
const CHAT = D.chat || {examples: [], answers: []};
const ANSWER = Object.fromEntries(CHAT.answers.map(a => [a.id, a]));
const CRISIS = new Set(['emergency', 'self_harm', 'escape', 'disturbance', 'fire', 'outage']);
const chatNorm = q => qnorm(q).replace(/만약|예약|계약|약속|약간/g, '');
function chatMatch(qn, prev){
  return CHAT.answers.map((a, i) => {
    if(a.not.some(w => qn.includes(w))) return null;
    const ok = a.match.filter(alt => alt.every(ws => ws.some(w => qn.includes(w))));
    if(!ok.length) return null;
    const near = prev && (a.after || []).some(x => x === prev.id || x === prev.p) ? 50 : 0;
    return {a, i, s: (a.priority || 1) * 100 + near};
  }).filter(Boolean).sort((x, y) => y.s - x.s || x.i - y.i).map(x => x.a)[0] || null;
}
const shortAnswer = a => ({kind: 'short', id: a.id, p: a.p || '', a});
/* prev: 바로 앞 답 {id, p} — "그럼 몇 번까지요?" 처럼 이어서 묻는 말을 앞 주제와 함께 찾음 */
function chatAnswer(q, prev){
  const qn = chatNorm(q), topics = qaMatch(q), hit = chatMatch(qn, prev), routes = route(q);
  const top = routes[0], alarm = CRISIS.has(top) && CHAT.answers.find(a => a.main && a.p === top);
  const same = D.qa && D.qa.topics.find(t => qnorm(t.q) === qnorm(q));   // 등록된 질문을 그대로 누른 경우
  if(same) return {kind: 'topic', t: same, p: (same.procs[0] || {}).key || ''};
  if(alarm && !(hit && (hit.over || hit.p === top))) return shortAnswer(alarm);
  if(hit) return shortAnswer(hit);
  if(/제?\d+조/.test(qn)) return {kind: 'law', lq: q.match(/제?\s*\d+\s*조(\s*의\s*\d+)?/)[0].replace(/\s/g, ''), p: ''};
  if(topics.length) return {kind: 'topic', t: topics[0], p: (topics[0].procs[0] || {}).key || ''};
  if(routes.length) return {kind: 'proc', p: top, others: routes.slice(1, 3)};
  if(prev && prev.p && PROCS[prev.p]){
    for(const w of PROCS[prev.p].keywords.slice(0, 2)){
      const alone = chatMatch(chatNorm(w), prev), h = chatMatch(chatNorm(w) + qn, prev);
      if(h && h !== alone && h.id !== prev.id) return {...shortAnswer(h), joined: PROCS[prev.p].title};
    }
  }
  return {kind: 'none', p: prev ? prev.p : ''};
}

const pad = n => String(n).padStart(2, '0');
const localIso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/* ── 유치인 만기 계산 — app/schedule.py 의 custody_due 와 같은 규칙 (고치면 둘 다) ──
   체포: 체포한 때부터 48시간 · 구속: 체포(구인)한 날을 1일째로 10일째 되는 날 밤 12시 · 구류: 시작한 날이 1일째 */
const ARREST_KINDS = ['flag', 'urgent', 'warrant'];
const CUSTODY_KINDS = [['flag', '현행범인 체포'], ['urgent', '긴급체포'], ['warrant', '체포영장'], ['detain', '구속영장 (체포 없이 바로 집행)'], ['sentence', '구류'], ['fine', '형집행장 (벌금 미납)']];
const CUSTODY_STAGES = [['none', '미청구'], ['claimed', '청구 (결과 대기)'], ['denied', '기각'], ['issued', '발부']];
const isoDt = v => { if(!v) return null; const d = new Date(v.length === 10 ? v + 'T00:00' : v); return isNaN(d) ? null : d; };
const dayPlus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dayGap = (a, b) => Math.round((dayPlus(b, 0) - dayPlus(a, 0)) / 86400000);
const dayEnd = d => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59);
function custodyDue(c){
  const st = c.st || 'none', start = isoDt(c.start), claim = isoDt(c.claim), arrested = ARREST_KINDS.includes(c.kind);
  const bad = error => ({error}), ok = (reason, due, more) => ({reason, due: localIso(due), ...more});
  if(!CUSTODY_KINDS.some(k => k[0] === c.kind) || !CUSTODY_STAGES.some(k => k[0] === st)) return bad('입감 근거를 고르세요.');
  if(!start) return bad('체포·시작 일시를 입력하세요.');
  if(c.kind === 'sentence'){
    const n = /^\d+$/.test(c.days || '') ? +c.days : 0; if(n < 1 || n > 29) return bad('구류 일수를 1~29일로 입력하세요.');
    const last = dayPlus(start, n - 1), at = c.time ? isoDt(`${localIso(last).slice(0, 10)}T${c.time}`) : null;
    return ok('sentence_end', at || dayEnd(last));
  }
  if(c.kind === 'fine'){ const plan = isoDt(c.plan); return plan ? ok('fine_handover', plan) : bad('석방·인계 예정 일시를 입력하세요.'); }
  const limit = new Date(start.getTime() + 48 * 3600000), base = dayPlus(start, 9), i = isoDt(c.in), o = isoDt(c.out);
  const ex = i && o && o >= i ? dayGap(i, o) + 1 : 0, hearing = dayPlus(claim || limit, 1);
  const more = {limit, base, ex, full: dayPlus(base, ex), hearing, late: c.st !== 'none' && !!claim && claim > limit};
  if(arrested && st !== 'issued'){
    if(st === 'none') return ok('deadline48', limit, more);
    if(!claim || claim < start) return {...more, error: '영장 청구 일시를 체포 일시 뒤로 입력하세요.'};
    return ok(st === 'claimed' ? 'warrant_wait' : 'release_now', dayEnd(hearing), more);
  }
  const final = isoDt(c.final); if(final && final < dayPlus(start, 0)) return {...more, error: '확인한 만료일이 체포일보다 빠릅니다.'};
  return ok('police_detention', dayEnd(final || base), {...more, final});
}
const fmtDay = d => `${d.getMonth() + 1}월 ${d.getDate()}일(${'일월화수목금토'[d.getDay()]})`;
const fmtWhen = d => d.getHours() === 23 && d.getMinutes() === 59 ? `${fmtDay(d)} 밤 12시까지` : `${fmtDay(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

/* ══════════════ 화면 — 한 화면에 한 단계, ◀ 전단계 · 🏠 홈 ══════════════
   화면 상태(NAV)를 브라우저 기록(history)에 쌓습니다.
   → ◀ 버튼·휴대폰 뒤로가기 = 바로 전 단계, 매뉴얼을 보고 돌아와도 하던 단계 그대로. */
const view = $('#view'), bar = $('#actionbar');
function el(tag, cls, text){ const e = document.createElement(tag); if(cls) e.className = cls; if(text != null) e.textContent = text; return e; }
function btn(label, cls, fn){ const b = el('button', 'btn ' + (cls || ''), label); b.type = 'button'; b.onclick = fn; return b; }
const clone = o => JSON.parse(JSON.stringify(o));
function toast(msg, red){ const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (red ? ' red' : ''); clearTimeout(toast.t); toast.t = setTimeout(() => t.className = 'toast', 3500); }
function basisLine(parent, basis){
  const b = el('div', 'bas');
  if(!basis.length){ b.appendChild(el('span', '', '근거 미등록 — 관서 매뉴얼 확인')); parent.appendChild(b); return; }
  b.appendChild(document.createTextNode('근거 '));
  basis.forEach(x => { const s = el('span'), t = `${x.title} ${x.article}` + (x.status !== '검증됨' ? ` (${x.status})` : ''); s.title = x.summary;
    if(x.ref && LAWS.length){ const a = el('button', '', t); a.type = 'button'; a.onclick = () => go({tab: 'law', ...x.ref, art: x.ref.no}); s.appendChild(a); } else s.textContent = t;
    b.appendChild(s); });
  parent.appendChild(b);
}
/* ── 질문·답변 카드 (PC guide.html 과 휴대폰 app.js 공통 — 고치면 둘 다) ── */
function origView(c){
  const w = el('div', 'orig');
  if(c.original){
    c.original.paras.forEach((p, i) => w.appendChild(el('p', c.original.hits.includes(i) ? 'hit' : '', p)));
    w.appendChild(el('div', 'src', '원문 출처: ' + c.original.source));
    lawLink(w, c.original);
    setTimeout(() => { const h = w.querySelector('.hit'); if(h){ h.scrollIntoView({block: 'center', behavior: 'smooth'}); } }, 60);
  } else {
    w.appendChild(el('p', '', `${c.law} ${c.label} — ${c.summary}`));
    w.appendChild(el('div', 'src', c.verified ? '등록된 근거 요지' : '등록된 근거 요지 (검증 전 · 원문 미등록)'));
  }
  return w;
}
/* 원문 상자 → 법령 탭에서 앞뒤 조문까지 보기 */
function lawLink(w, o){
  if(!o || !o.no || !LAWS.length) return;
  const b = el('button', 'lawlink', '📜 법령 탭에서 전체 보기 ▸'); b.type = 'button';
  b.onclick = e => { e.preventDefault(); e.stopPropagation(); go({tab: 'law', law: o.law || 'custody', art: o.no, hits: o.hits || []}); };
  w.appendChild(b);
}
function citeChips(li, cites){
  const box = el('div', 'qa-orig');
  (cites || []).forEach(c => {
    const chip = el('button', 'qa-cite', (c.law === '피의자 유치 및 호송 규칙' ? '📜 ' : '📜 ' + c.law + ' ') + c.label); chip.type = 'button';
    chip.onclick = () => { const on = !chip.classList.contains('on');
      li.querySelectorAll('.qa-cite').forEach(x => x.classList.remove('on')); box.innerHTML = '';
      if(on){ chip.classList.add('on'); box.appendChild(origView(c)); } };
    li.appendChild(chip);
  });
  return box;
}
function qaCard(m, t){
  m.classList.add('qa');
  m.appendChild(el('div', 'qa-q', '💬 ' + t.q));
  if(t.lead){ m.appendChild(el('div', 'qa-lead', t.lead)); }
  t.groups.forEach(g => {
    if(g.title){ m.appendChild(el('div', 'qa-g', g.title)); }
    const ul = el('ul', 'qa-list');
    g.items.forEach(it => {
      const li = el('li', it.kind ? 'qa-' + it.kind : '');
      if(it.kind){ li.appendChild(el('span', 'qa-ic', it.kind === 'report' ? '📘 ' : '📝 ')); }
      if(it.tag){ li.appendChild(el('b', '', it.tag + ' — ')); }
      li.appendChild(document.createTextNode(it.text + ' '));
      const box = citeChips(li, it.cites);
      if(it.places && it.places.length){ const d = el('details', 'qa-places'); d.appendChild(el('summary', '', `적용 단계 ${it.places.length}곳`));
        const pl = el('ul'); it.places.forEach(p => pl.appendChild(el('li', '', p))); d.appendChild(pl); li.appendChild(d); }
      li.appendChild(box); ul.appendChild(li);
    });
    m.appendChild(ul);
  });
  if(t.note){ m.appendChild(el('div', 'qa-note', '※ ' + t.note)); }
  m.appendChild(el('div', 'qa-foot', '등록된 근거만 인용한 답입니다. 📜 조항을 누르면 원문이 펼쳐집니다. 법적 판단은 책임자 확인을 거치세요.'));
}
function paraCard(m, p){
  const d = el('div', 'qa-para'); d.appendChild(el('b', '', '📜 ' + p.label)); d.appendChild(el('div', 'qa-ptext', p.text));
  const box = citeChips(d, [{label: '조문 전체 보기', law: '피의자 유치 및 호송 규칙', original: p.original}]);
  d.appendChild(box); m.appendChild(d);
}

function dutyBoxes(parent, duties){
  (duties || []).forEach(d => {
    const o = d.original, box = el(o ? 'details' : 'div', 'duty'), head = el(o ? 'summary' : 'div', 'duty-h');
    head.appendChild(el('b', '', `${d.kind === 'report' ? '📘' : '📝'} ${d.label}`));
    head.appendChild(el('span', 'dl', ` · ${d.law} ${d.clause}`));
    if(o){ head.appendChild(el('span', 'more', '')); }
    head.appendChild(el('small', '', d.summary)); box.appendChild(head);
    if(o){ const w = el('div', 'orig');
      o.paras.forEach((p, i) => w.appendChild(el('p', o.hits.includes(i) ? 'hit' : '', p)));
      w.appendChild(el('div', 'src', '원문 출처: ' + o.source)); lawLink(w, o); box.appendChild(w);
      box.addEventListener('toggle', () => { const h = box.open && w.querySelector('.hit'); if(h){ h.scrollIntoView({block: 'center', behavior: 'smooth'}); } }); }
    parent.appendChild(box);
  });
}
function docsList(docs){ const ul = el('ul', 'docs'); docs.forEach(x => ul.appendChild(el('li', '', '📄 ' + x))); return ul; }

const HOME = {tab: 'home', run: null, depth: 0};
let NAV;
function go(patch){
  NAV = {...NAV, prefill: '', edit: '', who: '', q: '', topic: '', law: '', art: '', hits: [], lq: '', ...patch, depth: NAV.depth + 1};
  history.pushState(NAV, ''); render();
}
function back(){ if(NAV.depth > 0) history.back(); }
window.addEventListener('popstate', e => { NAV = (e.state && e.state.tab) ? e.state : HOME; render(); });
$('#back').onclick = back;
$('#home').onclick = () => { if(NAV.tab !== 'home') go({tab: 'home'}); };
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { if(NAV.tab !== b.dataset.tab) go({tab: b.dataset.tab}); });

function startRun(p, answers, child){
  go({tab: 'chat', run: {id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), p, answers: {...answers}, picked: [], results: [], st: {}, i: -1, parent: child ? NAV.run : null}});
}
function head(title, sub){ $('#title').textContent = title; $('#sub').textContent = sub || ''; }
function setProgress(frac){ const p = $('#prog'); p.hidden = frac == null; if(frac != null) p.firstElementChild.style.width = (100 * frac) + '%'; }

function render(){
  $('#back').style.visibility = NAV.depth > 0 ? 'visible' : 'hidden';
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === NAV.tab || (b.dataset.tab === 'home' && ['chat', 'search', 'talk'].includes(NAV.tab))));
  view.innerHTML = ''; bar.innerHTML = ''; bar.hidden = true; setProgress(null);
  ({home: renderHome, chat: renderRun, talk: renderTalk, search: renderSearch, sched: renderSched, info: renderInfo, law: renderLaw}[NAV.tab] || renderHome)();
  document.body.classList.toggle('hasbar', !bar.hidden);
  $('main').scrollTop = 0;
  if(NAV.tab === 'talk') lastQuestion();
  refreshAlerts();
}

/* ── 홈 ── */
function searchBox(value){
  const f = el('form', 'search'); const i = el('input'); i.placeholder = '질문 예: 석방 전에 꼭 확인할 것'; i.value = value || ''; i.enterKeyHint = 'search';
  f.appendChild(i); f.appendChild(el('button', '', '🔍'));
  f.onsubmit = e => { e.preventDefault(); const q = i.value.trim(); if(q) go({tab: 'search', q}); };
  return f;
}
function renderHome(){
  head('유치안심ON', '업무 절차 안내');
  view.appendChild(askCard());
  const run = NAV.run;
  if(run){
    const r = flow(run.p, run.answers); const c = el('div', 'resume');
    const n = r.steps ? r.steps.length : 0;
    c.appendChild(el('div', 'small', '진행 중'));
    c.appendChild(el('b', '', `${PROCS[run.p].icon || ''} ${r.title}` + (n && run.i >= 0 ? ` · ${Math.min(run.i + 1, n)}/${n}단계` : '')));
    const row = el('div', 'row2');
    row.appendChild(btn('▶ 이어하기', 'primary', () => go({tab: 'chat'})));
    row.appendChild(btn('끝내기', '', () => go({tab: 'home', run: null})));
    c.appendChild(row); view.appendChild(c);
  }
  D.menu.forEach(g => {
    view.appendChild(el('h3', 'glabel', g.group));
    const grid = el('div', 'grid');
    g.items.forEach((k, i) => {
      const lead = g.lead && i === 0;          // 묶음의 첫 절차를 넓은 타일로 (예: 최초 입감)
      const t = el('button', 'tile' + (URGENT.has(k) ? ' urgent' : '') + (lead ? ' lead' : '')); t.type = 'button';
      t.appendChild(el('span', 'ic', PROCS[k].icon || '📋'));
      const name = PROCS[k].title.replace(/ \(.*\)$/, '').replace(/ ?(절차|시 조치 절차)$/, '');
      if(lead){ const w = el('span', 'tw'); w.appendChild(el('span', 'tt', name)); if(g.lead.sub) w.appendChild(el('span', 'ts', g.lead.sub)); t.appendChild(w); }
      else t.appendChild(el('span', 'tt', name));
      t.onclick = () => startRun(k, {});
      grid.appendChild(t);
    });
    view.appendChild(grid);
  });
  faqList('자주 묻는 질문 — 조문과 함께 답합니다');
}
function faqList(title){
  const faq = D.qa ? D.qa.topics.filter(t => t.featured) : []; if(!faq.length) return;
  view.appendChild(el('h3', 'glabel', title));
  const w = el('div', 'faq'); faq.forEach(t => w.appendChild(btn('💬 ' + t.q, '', () => go({tab: 'search', q: t.q, topic: t.id})))); view.appendChild(w);
}

/* 가능(초록)·불가(빨강)·관서 확인 전(노랑) 상자 */
const BOX = {ok: ['✅', '규칙상 가능'], no: ['⛔', '받거나 허가하지 않음'], ask: ['🟡', '관서 확인 전 — 아직 정해진 기준이 아님'], warn: ['⚠️', '주의']};
function ruleBox(b){
  const w = el('div', 'rbox ' + b.kind); w.appendChild(el('b', '', `${BOX[b.kind][0]} ${b.title || BOX[b.kind][1]}`));
  const ul = el('ul'); b.items.forEach(t => ul.appendChild(el('li', '', t))); w.appendChild(ul); return w;
}
const askItems = () => Object.entries(PROCS).map(([p, x]) => ({p, title: x.title,
  items: x.sections.flatMap(s => s.steps).flatMap(s => s.boxes || []).filter(b => b.kind === 'ask').flatMap(b => b.items)})).filter(x => x.items.length);

/* ── 절차 진행 ── */
/* 단계별 기록 — 체크(st)와 결과(results, n = 단계 번호)를 단계마다 따로 두어 어느 단계로 가도, ◀ 로 돌아가도 남음 */
const LIVE = {};
const runKey = run => run.id + JSON.stringify(run.answers);
function saveRun(run){ LIVE[runKey(run)] = {results: run.results, st: run.st}; }
function stepTo(run, i){ const nr = clone(run); nr.i = i; saveRun(nr); go({run: nr}); }
function setResult(run, x){ const nr = clone(run); nr.results = [...nr.results.filter(y => y.n !== x.n), x].sort((p, q) => p.n - q.n); nr.i = x.n + 1; saveRun(nr); go({run: nr}); }
/* 자동심장충격기(AED) 그림 사용법 — 오프라인에서도 보이게 그림을 코드로 직접 그림. 내용은 rules/guide.yaml 의 aid */
const AID_PIC = (() => {
  const S = '#f2c6a0', N = '#17315c', R = '#c5281c', O = '#e8892b', B = '#9db8d9';
  const svg = (s, w = 160, h = 100) => `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true">${s}</svg>`;
  const ln = (d, c, w) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const tx = (x, y, t, c = N, z = 12) => `<text x="${x}" y="${y}" fill="${c}" font-size="${z}" font-weight="700" text-anchor="middle">${t}</text>`;
  const lie = bare => `<rect y="90" width="160" height="3" fill="#cfd8e3"/><rect x="92" y="74" width="62" height="14" rx="7" fill="#6b7f99"/><rect x="33" y="69" width="66" height="20" rx="9" fill="${bare ? S : B}"/><circle cx="22" cy="78" r="11" fill="${S}"/>`;
  const push = ln('M84 32 L104 62 L92 87 L122 87', N, 11) + ln('M82 34 L66 66', S, 7) + `<circle cx="78" cy="17" r="10" fill="${S}"/>`;
  const box = (x, y) => `<rect x="${x}" y="${y}" width="58" height="42" rx="7" fill="${O}"/><rect x="${x + 7}" y="${y + 7}" width="26" height="16" rx="3" fill="#fff"/>`;
  const pads = '<rect x="42" y="66" width="14" height="8" rx="2" fill="#fff" stroke="#c5281c" stroke-width="2"/><rect x="74" y="74" width="14" height="9" rx="2" fill="#fff" stroke="#c5281c" stroke-width="2"/>';
  const bolt = (x, y) => `<path d="M${x} ${y} l-11 17 h8 l-4 14 l14 -19 h-8 l5 -12z" fill="#ffd21f" stroke="${R}" stroke-width="1.5"/>`;
  const away = ln('M132 40 L134 66 L126 88 M134 66 L142 88', N, 9) + ln('M130 44 L114 34 M134 44 L148 32', S, 6) + `<circle cx="131" cy="25" r="9" fill="${S}"/>`;
  const chest = `<path d="M118 62 V40 h64 v22 q50 6 62 26 l22 112 h-30 l-18 -70 v90 H82 v-90 l-18 70 H34 l22 -112 q12 -20 62 -26z" fill="${S}"/><circle cx="150" cy="24" r="27" fill="${S}"/>`
    + ln('M142 76 Q114 66 82 78 M158 76 Q186 66 218 78', '#c98f63', 3) + '<circle cx="117" cy="140" r="4" fill="#b9764c"/><circle cx="183" cy="140" r="4" fill="#b9764c"/>' + ln('M150 92 V146', '#e0a97f', 2);
  const pad = (x, y, r, n) => `<g transform="translate(${x} ${y}) rotate(${r})"><rect x="-17" y="-23" width="34" height="46" rx="7" fill="#fff" stroke="${R}" stroke-width="4"/></g>` + tx(x, y + 8, n, R, 22);
  return {
    check: svg(lie() + ln('M96 40 L114 64 L98 87 L128 87', N, 11) + ln('M92 43 L44 68', S, 7) + `<circle cx="88" cy="26" r="10" fill="${S}"/><rect x="2" y="6" width="70" height="24" rx="9" fill="#fff" stroke="${N}" stroke-width="2"/><path d="M58 29 l12 7 l-4 -11z" fill="${N}"/>` + tx(37, 22, '괜찮으세요?')),
    call: svg(`<rect x="24" y="10" width="42" height="78" rx="8" fill="${N}"/><rect x="29" y="19" width="32" height="54" rx="3" fill="#fff"/>` + tx(45, 53, '119', R, 17) + box(88, 34) + `<path d="M105 34 v-8 h24 v8" fill="none" stroke="${O}" stroke-width="5"/>` + bolt(135, 41) + tx(108, 69, 'AED', '#fff', 13)),
    push: svg(lie(true) + push + ln('M40 34 V56 M32 49 L40 58 L48 49', R, 5) + tx(40, 24, '약 5cm', R, 13)),
    power: svg(`<rect x="22" y="12" width="116" height="78" rx="12" fill="${O}"/><rect x="34" y="24" width="50" height="32" rx="4" fill="#fff"/>` + ln('M39 41 h9 l5 -9 l7 17 l5 -8 h12', N, 2.5) + `<circle cx="112" cy="42" r="17" fill="#1f8a4c" stroke="#fff" stroke-width="3"/>` + ln('M112 32 V42 M105 37 A9 9 0 1 0 119 37', '#fff', 3) + tx(80, 78, '전원 ON', '#fff', 14)),
    pads: `<svg viewBox="50 40 200 150" aria-hidden="true">${chest}${pad(102, 102, 0, '1')}${pad(210, 164, 0, '2')}</svg>`,
    scan: svg(lie(true) + pads + ln('M8 30 h22 l7 -14 l10 28 l8 -14 h28', R, 3) + away + tx(46, 58, '떨어지세요', R, 12)),
    shock: svg(lie(true) + pads + away + bolt(68, 26) + tx(38, 20, '모두 확인!', R, 12)),
    again: svg(lie(true) + push + ln('M52 36 A17 17 0 1 1 45 23 M46 13 L46 24 L35 24', R, 4) + tx(35, 41, '2분', R, 12)),
    chest: svg(chest + pad(102, 104, 0, '1') + pad(212, 168, 0, '2') + tx(28, 82, '환자의', N, 13) + tx(28, 98, '오른쪽', N, 13) + tx(272, 82, '환자의', N, 13) + tx(272, 98, '왼쪽', N, 13), 300, 222),
  };
})();
function aidBox(a, cur, keep){
  const w = el('div', 'aid'), b = el('button', 'aidb'), d = el('div', 'aidd'); b.type = 'button'; d.id = 'aidd'; b.setAttribute('aria-controls', 'aidd');
  b.appendChild(el('span', '', '⚡ ' + a.title)); const s = el('em'); b.appendChild(s);
  const show = on => { d.hidden = !on; s.textContent = on ? '접기 ▴' : '그림 보기 ▾'; b.setAttribute('aria-expanded', on); };
  b.onclick = () => { cur.op.aid = !cur.op.aid; keep(); show(!!cur.op.aid); };
  d.appendChild(el('div', 'aidlead', a.lead));
  const g = el('div', 'aidg'); a.steps.forEach((x, i) => { const c = el('div', 'aidc' + (x.stop ? ' stop' : '')), p = el('div', 'aidp'); p.innerHTML = AID_PIC[x.pic] || ''; c.appendChild(p);
    const t = el('b'); t.appendChild(el('i', '', String(i + 1))); t.appendChild(document.createTextNode(x.t)); c.appendChild(t); c.appendChild(el('span', '', x.d)); g.appendChild(c); }); d.appendChild(g);
  const f = el('div', 'aidpos'); f.appendChild(el('b', '', '패드 붙이는 곳')); const p = el('div', 'aidp'); p.innerHTML = AID_PIC.chest; f.appendChild(p);
  a.pads.forEach((t, i) => { const r = el('div', 'aidr'); r.appendChild(el('i', '', i < 2 ? String(i + 1) : '!')); r.appendChild(el('span', '', t)); f.appendChild(r); }); d.appendChild(f);
  a.more.forEach(m => { const x = el('details'), k = el('div', 'ckd'); x.appendChild(el('summary', '', m.title)); m.rows.forEach(t => { const i = t.indexOf(' — '), r = el('div'); r.appendChild(el('b', '', t.slice(0, i))); r.appendChild(el('span', '', t.slice(i + 3))); k.appendChild(r); }); x.appendChild(k); if(m.note) x.appendChild(el('div', 'small', m.note)); d.appendChild(x); });
  d.appendChild(el('div', 'small', a.src)); show(!!cur.op.aid); w.appendChild(b); w.appendChild(d); return w;
}
/* 부서별 임무 (화재·정전) — 조직도에서 칸을 누르면 바로 아래에 그 부서 할 일만 펼침. 빨강 = 가장 먼저, 노랑 = 책임자 확인 */
function teamPanel(run, box){
  const now = new Date(), st = run.st.teams = {at: now.getDay() % 6 && now.getHours() >= 9 && now.getHours() < 18 ? 'd' : 'n', sel: '', ck: {}, ...run.st.teams};
  const keep = () => { saveRun(run); NAV = {...NAV, run}; history.replaceState(NAV, ''); };
  const wrap = el('div', 'teams'), all = Object.fromEntries(box.groups.flatMap(g => g.teams).map(t => [t.id, t]));
  const team = id => ({...all[id], ...(st.at === 'n' ? all[id].night : {})});
  const parts = id => all[id].todo.map(p => p.map((x, j) => ({...x, j})).filter(x => !x.at || x.at === st.at)), key = (id, i, x) => `${id}.${i}.${x.j}`;
  const must = id => parts(id).flatMap((p, i) => p.filter(x => !x.if).map(x => key(id, i, x)));
  const redraw = focus => { keep(); const m = $('main'), y = m.scrollTop, n = teamPanel(run, box); wrap.replaceWith(n); m.scrollTop = y;
    const f = n.querySelector(focus), w = n.querySelector('.team'); if(f) f.focus({preventScroll: true});
    if(w && w.getBoundingClientRect().top > m.getBoundingClientRect().top + m.clientHeight * .55) n.querySelector(m.clientHeight < 650 && box.chart.staff.includes(st.sel) ? '.tsub' : '.torg').scrollIntoView(); };   // 할 일이 화면 밖이면 조직도(작은 화면의 1·2·3번은 그 조직도)를 맨 위로
  const seg = el('div', 'seg'); [['d', '☀️ 주간'], ['n', '🌙 야간·공휴일']].forEach(([k, t]) => { const b = btn(t, st.at === k ? 'primary' : '', () => { st.at = k; redraw(`[data-at=${k}]`); }); b.dataset.at = k; b.setAttribute('aria-pressed', st.at === k); seg.appendChild(b); });
  wrap.appendChild(seg);
  const s0 = el('div', 'tstrip'); box.rules.forEach((t, i) => s0.appendChild(el(i ? 'span' : 'b', '', t))); s0.appendChild(el('small', '', box.command[st.at].map(x => x.join(': ')).join(' / '))); wrap.appendChild(s0);
  const pick = (id, focus) => { st.sel = id; redraw(focus); };
  const ch = box.chart, care = [ch.side, ...ch.staff], inCare = care.includes(st.sel);   // 유치관리팀 칸을 누르면 1·2·3번 조직도가 따로 나옴
  const node = (id, own) => { const t = team(id), side = id === ch.side && !own, on = side ? inCare : st.sel === id, name = own ? id + '-own' : id, b = el('button', 'tnode' + (on ? ' on' : '')); b.type = 'button'; b.dataset.team = name; b.setAttribute('aria-expanded', on); b.setAttribute('aria-controls', 'teamwork');
    b.appendChild(el('b', '', t.short)); b.appendChild(el('small', '', side ? '근무자 1·2·3번' : t.note)); b.appendChild(el('em')); b.onclick = () => pick(on && !own ? (ch.staff.includes(id) ? ch.side : '') : id, `[data-team=${name}]`); return b; };
  const mark = (name, ids) => { const b = wrap.querySelector(`[data-team=${name}]`); if(!b) return; const m = ids.flatMap(must), n = m.filter(k => st.ck[k]).length; b.lastChild.textContent = n ? (n === m.length ? '✓ 완료' : `${n}/${m.length}`) : ''; b.classList.toggle('full', n === m.length); };
  const count = () => { Object.keys(all).forEach(id => mark(id, id === ch.side ? care : [id])); mark(ch.side + '-own', [ch.side]); };
  const o = el('div', 'torg'), put = (cls, ...xs) => { const d = el('div', cls); xs.forEach(x => d.appendChild(x)); return d; }, row = ids => put('trow n' + ids.length, ...ids.map(id => put('', node(id))));
  [put('c1', node(ch.top)), put('c1 tv'), put('c1', node(ch.hub)), put('c2 th'), put('c3', node(ch.side)), put('c1 tv')].forEach(x => o.appendChild(x));
  const org = put('card torgw', o, ...(ch.rest.length > 4 ? [row(ch.rest.slice(0, 3)), row(ch.rest.slice(3))] : [row(ch.rest)])); wrap.appendChild(org);   // 칸이 많으면 3개씩 두 줄
  if(inCare) wrap.appendChild(put('card torgw tsub', put('thalf', node(ch.side, true)), put('tv'), row(ch.staff)));
  count();
  if(!st.sel || !all[st.sel]) wrap.appendChild(el('div', 'card thint', '👆 조직도에서 내 부서를 누르면 할 일이 여기에 나옵니다'));
  else {
    const id = st.sel, t = team(id), c = el('div', 'team'), h = el('div', 'teamh'), w = el('span', 'tw'), body = el('div', 'teamb'); c.id = 'teamwork';
    w.appendChild(el('b', '', t.title)); w.appendChild(el('span', 'ts', t.sub || '')); h.appendChild(el('span', 'ic', t.icon)); h.appendChild(w);
    const x0 = el('button', 'tclose', '닫기 ▴'); x0.type = 'button'; x0.onclick = () => pick('', `[data-team=${id}]`); h.appendChild(x0);
    if(t.say){ const s = el('div', 'tsay'); s.appendChild(el('b', '', '📢 방송 문구')); s.appendChild(el('div', '', `“${t.say}”`)); body.appendChild(s); }
    parts(id).forEach((p, i) => { if(!p.length) return;
      const ph = el('div', 'tph'); ph.appendChild(el('i', '', String(i + 1))); ph.appendChild(document.createTextNode(box.phases[i])); body.appendChild(ph);
      p.forEach(x => { const k = key(id, i, x), r = el('button', 'ck' + (x.mark ? ' ' + x.mark : '')); r.type = 'button';
        const bx = el('span', 'bx'), tx = el('span', 'tx'), set = () => { r.classList.toggle('on', !!st.ck[k]); r.setAttribute('aria-pressed', !!st.ck[k]); bx.textContent = st.ck[k] ? '✓' : ''; };
        if(x.if) tx.appendChild(el('span', 'cond', x.if)); tx.appendChild(document.createTextNode(x.text));
        if(x.mark === 'ask') tx.appendChild(el('span', 'tg ask', t.ask || '책임자 확인')); if(x.rec) tx.appendChild(el('span', 'tg rec', '권고'));
        r.appendChild(bx); r.appendChild(tx); r.onclick = () => { st.ck[k] = !st.ck[k]; keep(); set(); count(); }; set(); body.appendChild(r); }); });
    if(t.tell){ const s = el('div', 'ttell'); s.appendChild(el('b', '', '📣 이렇게 알리기')); s.appendChild(el('div', '', t.tell)); body.appendChild(s); }
    c.appendChild(h); c.appendChild(body); wrap.appendChild(c);
  }
  const lg = el('div', 'tlegend'); [['now', '빨강', ' 가장 먼저'], ['ask', '노랑', ' 책임자 확인·결정'], ['rec', '권고', ' 관서 확인 필요']].forEach(([k, a, t]) => { lg.appendChild(el('span', 'tg ' + k, a)); lg.appendChild(document.createTextNode(t)); }); wrap.appendChild(lg);
  const pr = el('details', 'card'); pr.appendChild(el('summary', '', '🗂️ 평소에 정해 둘 것')); const pu = el('ul', 'tprep'); box.prep.forEach(t => pu.appendChild(el('li', '', t))); pr.appendChild(pu); basisLine(pr, basisList(box.basis)); wrap.appendChild(pr);
  wrap.appendChild(el('div', 'small', '체크는 이 기기에서 진행하는 동안만 남습니다. 기록은 아래 단계를 마친 뒤 근무일지 문구로 만드세요.'));
  return wrap;
}
function renderRun(){
  const run = NAV.run; if(!run){ NAV = {...NAV, tab: 'home'}; return renderHome(); }
  const live = LIVE[runKey(run)]; if(live){ run.results = clone(live.results); run.st = clone(live.st); }
  run.st = run.st || {}; run.results.forEach((x, k) => { if(x.n === undefined) x.n = k; });
  const r = flow(run.p, run.answers);
  if(run.parent) view.appendChild(el('div', 'crumb', `↪ ${flow(run.parent.p, run.parent.answers).title} 진행 중에 들어옴`));
  if(r.question){
    head(r.title, '구분 선택');
    const c = el('div', 'card');
    if(run.picked.length){ const ch = el('div', 'chips'); run.picked.forEach(x => ch.appendChild(el('span', '', x))); c.appendChild(ch); }
    c.appendChild(el('h2', 'q', r.question.text)); view.appendChild(c);
    const list = el('div', 'choices');
    r.question.options.forEach(o => list.appendChild(btn(o.label, '', () => {
      const nr = clone(run); nr.answers[r.question.id] = o.value; nr.picked.push(o.label); go({run: nr}); })));
    view.appendChild(list); return;
  }
  if(r.stop){
    head(r.title);
    const c = el('div', 'card red'); c.appendChild(el('div', 'big', '⛔ ' + r.stop)); basisLine(c, r.basis || []); view.appendChild(c);
    bar.hidden = false; bar.appendChild(btn('◀ 이전', '', back)); bar.appendChild(btn('🏠 처음으로', 'primary', () => go({tab: 'home', run: null})));
    return;
  }
  const steps = r.steps, n = steps.length;
  if(run.i < 0){                                   // 시작 전: 개요·필요 서류
    const box = PROCS[run.p].teams; head(r.title, box ? '부서별 임무 · ' + `${n}단계 기록` : `모두 ${n}단계`);
    if(box) view.appendChild(teamPanel(run, box));
    const c = el('div', 'card');
    if(run.picked.length){ const ch = el('div', 'chips'); run.picked.forEach(x => ch.appendChild(el('span', '', x))); c.appendChild(ch); }
    r.intro.forEach(t => c.appendChild(el('div', 'intro', 'ℹ️ ' + t)));
    const docs = [...new Set(steps.flatMap(s => s.docs))];
    c.appendChild(el('h2', '', docs.length ? `먼저 필요한 서류 ${docs.length}가지` : `모두 ${n}단계를 차례로 확인합니다`));
    if(docs.length) c.appendChild(docsList(docs));
    view.appendChild(c);
    const ol = el('ol', 'jump'); steps.forEach((s, k) => { const x = run.results.find(y => y.n === k), miss = x && (x.miss || []).length, li = el('li');
      const b = el('button', x ? (x.state === 'skip' || miss ? 'part' : 'done') : ''); b.type = 'button'; b.onclick = () => stepTo(run, k);
      b.appendChild(el('span', 'no', String(k + 1))); b.appendChild(el('span', 'tx', s.text));
      b.appendChild(el('span', 'sta', x ? (x.state === 'skip' ? '예외' : miss ? `미체크 ${miss}` : '✓ 확인') : '▸')); li.appendChild(b); ol.appendChild(li); });
    const det = el('details', 'card'); det.open = true; det.appendChild(el('summary', '', `전체 단계 (${n}) — 누르면 그 단계로 바로 갑니다`)); det.appendChild(ol); view.appendChild(det);
    const next = steps.findIndex((s, k) => !run.results.some(x => x.n === k));
    bar.hidden = false; bar.appendChild(btn('◀ 이전', '', back));
    bar.appendChild(btn(!run.results.length ? (box ? '▶ 단계별 기록 시작' : '▶ 시작') : next < 0 ? '🏁 결과 보기' : `▶ ${next + 1}단계부터 이어서`, 'primary wide', () => stepTo(run, next < 0 ? n : next)));
    return;
  }
  if(run.i >= n) return renderFinish(r, run);
  const s = steps[run.i];
  head(r.title, `${run.i + 1} / ${n} 단계`); setProgress((run.i + 1) / n);
  const c = el('div', 'card step');
  c.appendChild(btn('☰ 전체 단계', 'all', () => stepTo(run, -1)));
  if(s.group) c.appendChild(el('div', 'grp', s.group));
  c.appendChild(el('div', 'lv-' + s.level, s.level === 'required' ? '● 필수' : '○ 권고'));
  c.appendChild(el('h2', 'stext', s.text));
  if(s.docs.length) c.appendChild(docsList(s.docs));
  const cur = run.st[run.i] = {ck: [], op: {}, pk: '', ...run.st[run.i]};
  const keep = () => { saveRun(run); NAV = {...NAV, run}; history.replaceState(NAV, ''); };   // 체크·선택은 단계 이동 없이 기억
  if(s.pick){
    const pw = el('div', 'pick'); pw.appendChild(el('span', 'pl', s.pick.label));
    s.pick.options.forEach(o => { const b = el('button', 'pb' + (cur.pk === o ? ' on' : ''), o); b.type = 'button';
      b.onclick = () => { cur.pk = cur.pk === o ? '' : o; keep(); pw.querySelectorAll('.pb').forEach(x => x.classList.toggle('on', x.textContent === cur.pk)); };
      pw.appendChild(b); });
    c.appendChild(pw);
  }
  if(s.checks.length){
    const ul = el('div', 'checks');
    s.checks.forEach((k, j) => {
      const row = el('button', 'ck' + (cur.ck[j] ? ' on' : '') + (cur.warned && !cur.ck[j] && !k.cond ? ' miss' : '')); row.type = 'button';
      row.appendChild(el('span', 'bx', cur.ck[j] ? '✓' : ''));
      const t = el('span', 'tx'); if(k.cond) t.appendChild(el('span', 'cond', k.cond)); const h = k.hl ? k.text.indexOf(k.hl) : -1;   // 파란색으로 보일 말
      if(h < 0) t.appendChild(document.createTextNode(k.text));
      else { t.appendChild(document.createTextNode(k.text.slice(0, h))); t.appendChild(el('b', 'hl', k.hl)); t.appendChild(document.createTextNode(k.text.slice(h + k.hl.length))); }
      row.appendChild(t);
      row.onclick = () => { cur.ck[j] = !cur.ck[j]; keep(); row.classList.toggle('on', !!cur.ck[j]); row.classList.remove('miss'); row.firstChild.textContent = cur.ck[j] ? '✓' : ''; };
      if(!k.more){ ul.appendChild(row); return; }
      const w = el('div', 'ckw'), d = el('div', 'ckd'), id = 'ckd' + j, m = el('button', 'ckm'); m.type = 'button'; d.id = id;   // 세부사항 펼치기
      k.more.forEach(x => { const i = x.indexOf(' — '), p = el('div'); if(i > 0) p.appendChild(el('b', '', x.slice(0, i))); p.appendChild(el('span', '', i > 0 ? x.slice(i + 3) : x)); d.appendChild(p); });
      const show = on => { d.hidden = !on; m.textContent = on ? '▴' : '▾'; m.title = `세부사항 ${on ? '접기' : '펼치기'}`; m.setAttribute('aria-label', `${k.text} 세부사항 ${on ? '접기' : '펼치기'}`); m.setAttribute('aria-expanded', on); };
      m.setAttribute('aria-controls', id); m.onclick = () => { cur.op[j] = !cur.op[j]; keep(); show(!!cur.op[j]); }; show(!!cur.op[j]);
      const line = el('div', 'ckl'); line.appendChild(row); line.appendChild(m); w.appendChild(line); w.appendChild(d); ul.appendChild(w);
    });
    if(s.aid) ul.insertBefore(aidBox(s.aid, cur, keep), ul.children[1] || null);   // 첫 항목(심폐소생술) 바로 아래
    c.appendChild(ul);
    if(s.checks.some(k => k.cond)) c.appendChild(el('div', 'small', '회색 꼬리표는 그 경우에만 하는 일입니다.'));
  }
  s.boxes.forEach(b => c.appendChild(ruleBox(b)));
  if(s.how) c.appendChild(el('div', 'how', '💡 ' + s.how));
  dutyBoxes(c, s.duties);
  if(s.links.length || s.schedule || s.goto){
    const acts = el('div', 'acts');
    s.links.forEach(l => { const a = el('a', 'act em', '🚑 ' + l.label); a.href = l.url; acts.appendChild(a); });
    if(s.schedule) acts.appendChild(btn('⏰ 출감 일정 등록 — ' + s.schedule.label, 'act sc', () => go({tab: 'sched', prefill: s.schedule.reason})));
    if(s.goto) acts.appendChild(btn('↪ ' + s.goto.label + ' 하러 가기', 'act go', () => startRun(s.goto.p, s.goto.a, true)));
    c.appendChild(acts);
  }
  if(s.refs.length){ const rb = el('div', 'refs'); const box = el('div');
    s.refs.forEach(r => { const chip = el('button', 'ref', `📘 ${r.doc} ${r.where}${r.img ? ' · 원본' : ''}`); chip.type = 'button';
      chip.onclick = () => { const on = !chip.classList.contains('on'); rb.querySelectorAll('.ref').forEach(x => x.classList.remove('on')); box.innerHTML = '';
        if(on){ chip.classList.add('on'); const w = el('div', 'orig'); w.appendChild(el('p', '', r.text));
          if(r.img){ const a = el('a', 'page'); a.href = 'office/pages/' + r.img; a.target = '_blank'; a.rel = 'noopener'; const im = el('img'); im.src = a.href; im.alt = `${r.doc} ${r.where} 원본`; a.appendChild(im); a.appendChild(el('span', '', '🔍 원본 크게 보기·인쇄')); w.appendChild(a); }
          w.appendChild(el('div', 'src', `${r.doc} ${r.where} · 관서 자료 (이 PC 에만 있음)`)); box.appendChild(w); } };
      rb.appendChild(chip); });
    c.appendChild(rb); c.appendChild(box); }
  basisLine(c, s.basis);
  const ex = el('div', 'except'); ex.hidden = true;
  const inp = el('input'); inp.placeholder = s.level === 'required' ? '필수 단계 — 못 한 이유' : '하지 않은 이유';
  const save = () => { const v = inp.value.trim(); if(!v){ inp.focus(); return; }
    if(s.level === 'required') toast('⚠️ 필수 단계를 예외로 넘겼습니다. 책임자 보고·사유 기록', true);
    setResult(run, {n: run.i, text: s.text, state: 'skip', note: v, duties: s.duties}); };
  inp.onkeydown = e => { if(e.key === 'Enter'){ e.preventDefault(); save(); } };
  ex.appendChild(inp); ex.appendChild(btn('저장', 'warn', save)); c.appendChild(ex);
  view.appendChild(c);
  bar.hidden = false;
  bar.appendChild(btn('◀ 이전', '', back));
  bar.appendChild(btn('⏭ 예외', 'warn', () => { ex.hidden = !ex.hidden; if(!ex.hidden){ inp.focus(); ex.scrollIntoView({block: 'center'}); } }));
  bar.appendChild(btn('✅ 확인', 'primary wide', () => {
    const miss = s.checks.filter((k, j) => !k.cond && !cur.ck[j]);
    if(miss.length && !cur.warned){ cur.warned = true; keep(); c.querySelectorAll('.ck').forEach((r, j) => { if(!s.checks[j].cond && !cur.ck[j]) r.classList.add('miss'); });
      toast(`체크하지 않은 항목 ${miss.length}개 — 했으면 체크, 넘어가려면 한 번 더 누르세요`, true); return; }
    cur.warned = false;
    setResult(run, {n: run.i, text: s.text, state: 'done', duties: s.duties, pick: cur.pk, logline: s.logline ? s.logline.replace('{pick}', cur.pk || '○○') : '',
      miss: miss.map(k => k.text)}); }));
}
function summaryText(r, run){
  const lines = [`[${r.title}] ${localIso(new Date()).replace('T', ' ')}`];
  if(run.picked.length) lines.push('구분: ' + run.picked.join(' / '));
  allResults(r, run).forEach((x, i) => lines.push(`${i + 1}. [${x.state === 'done' ? '확인' : x.state === 'skip' ? '예외' : '확인 안 함'}] ${x.text}` + (x.pick ? ` (${x.pick})` : '') + (x.note ? ` — 사유: ${x.note}` : '')
    + ((x.miss || []).length ? ` — 체크 안 함: ${x.miss.join(', ')}` : '') + (x.duties || []).map(d => ` [${d.kind === 'report' ? '보고' : '기재'}: ${d.clause}]`).join('')));
  return lines.join('\n');
}
/* 아직 확인하지 않은 단계까지 순서대로 — 건너뛴 단계가 한 것처럼 보이지 않게 */
function allResults(r, run){ return r.steps.map((s, n) => run.results.find(x => x.n === n) || {n, text: s.text, state: 'none'}); }
/* 근무일지 문구 — 단계의 logline 을 차례로 (예외는 사유와 함께) */
function logText(r, run){
  return allResults(r, run).map(x => {
    if(x.state === 'none') return `[확인 필요] ${x.text} — 이 단계를 확인하지 않음`;
    if(x.state === 'skip') return `[예외] ${x.text} — 사유: ${x.note}`;
    const miss = (x.miss || []).length ? `[확인 필요] ${x.text} — 체크 안 함: ${x.miss.join(', ')}` : '';   // 안 한 일이 한 것으로 적히지 않게
    return [x.logline, miss].filter(Boolean).join('\n');
  }).filter(Boolean).join('\n');
}
function renderFinish(r, run){
  head(r.title, '완료'); setProgress(1);
  const skips = run.results.filter(x => x.state === 'skip');
  const c = el('div', 'card done');
  const left = allResults(r, run).filter(x => x.state === 'none');
  c.appendChild(el('h2', '', left.length ? `⚠️ 아직 확인하지 않은 단계 ${left.length}곳` : '🏁 안내를 마쳤습니다'));
  c.appendChild(el('div', 'big', `확인 ${run.results.length - skips.length}건` + (skips.length ? ` · 예외 ${skips.length}건` : '')));
  if(left.length){ const ol = el('ol', 'jump'); left.forEach(x => { const li = el('li'), b = el('button'); b.type = 'button'; b.onclick = () => stepTo(run, x.n);
      b.appendChild(el('span', 'no', String(x.n + 1))); b.appendChild(el('span', 'tx', x.text)); b.appendChild(el('span', 'sta', '확인하기 ▸')); li.appendChild(b); ol.appendChild(li); }); c.appendChild(ol); }
  if(skips.length){ const ul = el('ul', 'docs'); skips.forEach(x => ul.appendChild(el('li', '', `${x.text} — ${x.note}`))); c.appendChild(ul); }
  const duties = run.results.flatMap(x => x.duties || []);
  if(duties.length){ const d = el('div', 'duty'); d.appendChild(el('b', '', `규칙상 보고·기재 의무 ${duties.length}건 — 빠뜨리지 않았는지 확인`));
    const ul = el('ul', 'duty-sum'); duties.forEach(x => ul.appendChild(el('li', '', `${x.kind === 'report' ? '📘' : '📝'} ${x.label} (${x.clause})`))); d.appendChild(ul); c.appendChild(d); }
  const copyBtn = (label, cls, make) => btn(label, cls, async () => {
    const text = make();
    try { await navigator.clipboard.writeText(text); toast('📋 복사했습니다'); }
    catch(e){ const ta = el('textarea'); ta.value = text; ta.rows = 8; c.appendChild(ta); ta.select(); toast('길게 눌러 복사하세요'); } });
  const lt = logText(r, run), missed = run.results.filter(x => (x.miss || []).length);
  if(missed.length){ const d = el('div', 'duty red'); d.appendChild(el('b', '', `체크하지 않고 넘긴 단계 ${missed.length}곳`));
    const ul = el('ul', 'duty-sum'); missed.forEach(x => ul.appendChild(el('li', '', `${x.text} — ${x.miss.join(', ')}`))); d.appendChild(ul); c.appendChild(d); }
  if(lt){ c.appendChild(el('h3', 'glabel', '근무일지 문구 (○○ 는 채우고, 실제와 다른 문구는 고쳐 쓰세요)')); c.appendChild(el('div', 'logbox', lt));
    c.appendChild(copyBtn('📋 근무일지 문구 복사', 'primary block', () => lt));
    c.appendChild(copyBtn('체크 결과 복사', 'block', () => summaryText(r, run))); }
  else c.appendChild(copyBtn('📋 결과 복사 (근무일지용)', 'primary block', () => summaryText(r, run)));
  view.appendChild(c);
  c.appendChild(btn('☰ 전체 단계', 'block', () => stepTo(run, -1)));
  bar.hidden = false; bar.appendChild(btn('◀ 이전', '', back));
  if(run.parent) bar.appendChild(btn(`↩ ${flow(run.parent.p, run.parent.answers).title}(으)로`, 'go wide', () => go({run: run.parent})));
  bar.appendChild(btn('🏠 처음으로', run.parent ? '' : 'primary wide', () => go({tab: 'home', run: null})));
}

/* ── 대화창 ── 질문 문구는 이 창이 열려 있는 동안만 기억합니다 (sessionStorage). 남기기를 누른 질문만 저장합니다. */
const TALK_KEY = 'cso.talk';
let TALK = [];
try { TALK = JSON.parse(sessionStorage.getItem(TALK_KEY)) || []; } catch(e){ TALK = []; }
function keepTalk(){ TALK = TALK.slice(-30); try { sessionStorage.setItem(TALK_KEY, JSON.stringify(TALK)); } catch(e){ /* 저장 공간 없음 — 화면에는 그대로 보임 */ } }
function ask(q, id){ TALK.push(id ? {q, id} : {q}); keepTalk(); if(NAV.tab === 'talk') render(); else go({tab: 'talk'}); }
function askForm(hint){
  const f = el('form', 'askform'), i = el('input'); i.placeholder = hint; i.maxLength = 200; i.enterKeyHint = 'send'; i.setAttribute('aria-label', '질문');
  f.appendChild(i); f.appendChild(el('button', '', '질문'));
  f.onsubmit = e => { e.preventDefault(); const q = i.value.trim(); if(q) ask(q); else i.focus(); };
  return f;
}
/* 챗봇은 처음에 접혀 있고, 펼치면 이 창이 열려 있는 동안만 펼친 상태를 기억 */
let ASK_OPEN = false;
try { ASK_OPEN = sessionStorage.getItem('cso.ask') === '1'; } catch(e){ /* 기본: 접힘 */ }
function askOpen(v){ if(v !== undefined){ ASK_OPEN = v; try { sessionStorage.setItem('cso.ask', v ? '1' : '0'); } catch(e){ /* 화면에는 반영됨 */ } } return ASK_OPEN; }
function askCard(){
  const c = el('div', 'askcard'), open = askOpen();
  const t = el('button', 'asktoggle'); t.type = 'button'; t.setAttribute('aria-expanded', String(open));
  t.appendChild(el('b', '', '🤖 챗봇에게 질문하기'));
  if(!open && TALK.length) t.appendChild(el('span', 'small', `하던 대화 ${TALK.length}개`));
  t.appendChild(el('span', 'fold', open ? '접기 ▴' : '열기 ▾'));
  t.onclick = () => { askOpen(!open); const n = askCard(); c.replaceWith(n); (n.querySelector(open ? '.asktoggle' : 'input')).focus(); };
  c.appendChild(t); if(!open) return c;
  c.appendChild(askForm('예: 가족이 빵을 사 왔어요'));
  const s = el('div', 'sugs'); CHAT.examples.forEach(id => s.appendChild(chip(ANSWER[id].q, () => ask(ANSWER[id].q, id)))); c.appendChild(s);
  if(TALK.length) c.appendChild(btn('💬 하던 대화 이어보기', 'block', () => go({tab: 'talk'})));
  return c;
}
function chip(text, fn){ const b = el('button', '', text); b.type = 'button'; b.onclick = fn; return b; }
function lawName(b){ const law = b.ref && LAWS.find(x => x.key === b.ref.law); return (law ? law.short : b.title) + ' ' + (b.short || b.article.replace(/ ?\(.*$/, '')); }
function reply(r, q){
  const m = el('div', 'bot' + (r.a && r.a.urgent ? ' urgent' : '')), acts = el('div', 'botacts');
  const say = t => m.appendChild(el('div', 'say', t));
  const list = items => { if(items.length){ const o = el('ol'); items.forEach(t => o.appendChild(el('li', '', t))); m.appendChild(o); } };
  const act = (label, cls, fn) => acts.appendChild(btn(label, cls, fn));
  const start = k => act(`▶ ${PROCS[k].title.replace(/ \(.*\)$/, '')} 시작`, 'primary', () => startRun(k, {}));
  const source = ids => { const bs = [...new Set(ids)].map(i => D.basis[i]).filter(Boolean); if(!bs.length) return;
    m.appendChild(el('div', 'botsrc', '근거: ' + bs.map(b => lawName(b) + (b.verified ? '' : ' (검증 전)')).join(' · ')));
    bs.filter(b => b.ref && LAWS.length).slice(0, 2).forEach(b => act(`📜 ${lawName(b)} 원문 보기`, '', () => go({tab: 'law', ...b.ref, art: b.ref.no}))); };
  const missing = () => keepQuestion(m, q);
  if(r.joined) m.appendChild(el('div', 'botsrc', `앞 질문(${r.joined})에 이어서 답합니다.`));
  if(r.kind === 'short'){
    const a = r.a; say((a.urgent ? '🚨 ' : '') + a.say); list(a.do || []); (a.boxes || []).forEach(b => m.appendChild(ruleBox(b)));
    (a.choices || []).forEach(c => act(c.label, '', () => ask(c.label.replace(/^[^가-힣]+/, ''), c.to)));
    if(a.manual){ const l = manualLink(a.manual), x = el('a', 'btn ' + (a.urgent ? 'red' : ''), '🚑 응급 매뉴얼 — ' + l.label); x.href = l.url; acts.appendChild(x); }
    if(a.p) start(a.p);
    source(a.basis || []);
    (a.follow || []).forEach(id => act('💬 ' + ANSWER[id].q, '', () => ask(ANSWER[id].q, id)));
  } else if(r.kind === 'topic'){
    const items = r.t.groups.flatMap(g => g.items); say(r.t.q); if(r.t.lead) m.appendChild(el('div', '', r.t.lead));
    list(items.slice(0, 4).map(it => (it.tag ? it.tag + ' — ' : '') + it.text));
    act(items.length > 4 ? `📋 전체 답과 조문 보기 (${items.length}항목)` : '📋 조문과 함께 보기', '', () => go({tab: 'search', q: r.t.q, topic: r.t.id}));
    r.t.procs.slice(0, 1).forEach(p => start(p.key));
  } else if(r.kind === 'proc'){
    const s = flow(r.p, {}).steps || [];
    say(`‘${PROCS[r.p].title.replace(/ \(.*\)$/, '')}’를 따르세요.`);
    if(s[0]){ m.appendChild(el('div', '', `첫 단계는 “${s[0].text}”입니다.`)); list(s[0].checks.filter(k => !k.cond).slice(0, 4).map(k => k.text)); }
    start(r.p); r.others.forEach(k => act(`${PROCS[k].icon || ''} ${PROCS[k].title}`, '', () => startRun(k, {})));
    if(s[0]) source(stepIds(PROCS[r.p].sections[0].steps[0]).slice(0, 3));
  } else if(r.kind === 'law'){
    say(`${r.lq}를 일곱 개 법령에서 찾아 드릴까요?`); act(`📜 법령에서 ${r.lq} 찾기`, 'primary', () => go({tab: 'law', lq: r.lq}));
  } else {
    say('등록된 내용이 없어 답할 수 없습니다.');
    m.appendChild(ruleBox({kind: 'ask', title: '추측해서 답하지 않습니다', items: ['책임자나 관서 매뉴얼로 확인하세요.', '질문을 남겨 두면 나중에 답을 추가할 수 있습니다.']}));
    act('📝 답하지 못한 질문에 남기기', 'primary', missing);
    act('🔍 비슷한 절차·조문 찾아보기', '', () => go({tab: 'search', q}));
    act('📋 전체 업무 보기', '', () => go({tab: 'home'}));
  }
  m.appendChild(acts);
  if(r.kind !== 'none'){ const w = el('button', 'wrong', '원하는 답이 아니에요'); w.type = 'button'; w.onclick = missing; m.appendChild(w); }
  return m;
}
/* 남기기 전에 문구를 보여 주고 이름을 지울 기회를 줌 */
function keepQuestion(m, q){
  const old = m.querySelector('.keepq'); if(old){ old.querySelector('input').focus(); return; }
  const f = el('form', 'keepq'), i = el('input'); i.value = q; i.maxLength = 200; i.setAttribute('aria-label', '남길 질문');
  f.appendChild(el('b', '', '이렇게 남길까요?')); f.appendChild(el('div', 'small', `이름이나 사건 내용이 있으면 지우세요. ${QUESTIONS.where}에만 저장됩니다.`));
  f.appendChild(i); f.appendChild(el('button', 'btn primary', '남기기'));
  f.onsubmit = async e => { e.preventDefault(); const text = i.value.trim(); if(!text) return i.focus();
    try { await QUESTIONS.add(text); f.replaceWith(el('div', 'small', '📝 남겼습니다. 아래쪽 📚 근거 탭에서 볼 수 있습니다.')); }
    catch(err){ toast(err.message, true); } };
  m.appendChild(f); i.focus(); f.scrollIntoView({block: 'nearest'});
}
function renderTalk(){
  head('질문하기', '인터넷 없이 등록된 내용으로만 답합니다');
  const log = el('div', 'talk'); log.setAttribute('aria-live', 'polite');
  if(!TALK.length) log.appendChild(askCardIntro());
  let prev = null;
  TALK.forEach(x => {
    const r = x.id && ANSWER[x.id] ? shortAnswer(ANSWER[x.id]) : chatAnswer(x.q, prev);
    log.appendChild(el('div', 'me', x.q)); log.appendChild(el('div', 'who', '🤖 유치안심ON')); log.appendChild(reply(r, x.q));
    prev = {id: r.id || '', p: r.p};
  });
  const row = el('div', 'row2'); row.appendChild(btn('▴ 챗봇 접기', '', () => { askOpen(false); go({tab: 'home'}); }));
  if(TALK.length) row.appendChild(btn('🗑 대화 지우기', '', () => { TALK = []; keepTalk(); render(); }));
  log.appendChild(row);
  view.appendChild(log);
  bar.hidden = false; const f = askForm(TALK.length ? '이어서 질문하세요' : '질문을 입력하세요'); bar.appendChild(f);
  if(matchMedia('(hover:hover)').matches) f.querySelector('input').focus({preventScroll: true});   // PC 는 바로 이어서 입력
}
function askCardIntro(){
  const c = el('div', 'bot'); c.appendChild(el('div', 'say', '무엇을 도와드릴까요?'));
  const a = el('div', 'botacts'); CHAT.examples.forEach(id => a.appendChild(btn('💬 ' + ANSWER[id].q, '', () => ask(ANSWER[id].q, id)))); c.appendChild(a); return c;
}
function lastQuestion(){ const all = view.querySelectorAll('.me'), m = $('main'); if(all.length) m.scrollTop += all[all.length - 1].getBoundingClientRect().top - m.getBoundingClientRect().top - 8; }

/* 답하지 못한 질문 — PC 는 프로그램 DB(pc.js 의 CSO_QUESTIONS), 휴대폰은 이 브라우저 */
const QUESTIONS = window.CSO_QUESTIONS || {
  where: '이 휴대폰',
  list(){ try { return JSON.parse(localStorage.getItem('cso.questions')) || []; } catch(e){ return []; } },
  put(l){ localStorage.setItem('cso.questions', JSON.stringify(l.slice(0, 300))); },
  async sync(){},
  async add(text){ const l = this.list(); if(!l.some(x => x.text === text)) this.put([{id: Date.now().toString(36), text, at: localIso(new Date())}, ...l]); },
  async remove(id){ this.put(this.list().filter(x => x.id !== id)); },
};
function questionCard(){
  const c = el('div', 'card');
  const draw = () => { c.innerHTML = ''; const l = QUESTIONS.list();
    c.appendChild(el('h2', '', `📝 답하지 못한 질문 ${l.length}개`));
    c.appendChild(el('div', 'small', l.length ? `${QUESTIONS.where}에만 저장됩니다. 복사해 전달하면 답을 추가할 수 있습니다.` : '대화창에서 “남기기”를 누른 질문이 여기에 모입니다.'));
    l.forEach(x => { const r = el('div', 'qrow'); r.appendChild(el('span', '', x.text));
      const d = el('button', 'btn', '지우기'); d.type = 'button'; d.setAttribute('aria-label', '지우기: ' + x.text);
      d.onclick = async () => { try { await QUESTIONS.remove(x.id); draw(); } catch(e){ toast(e.message, true); } };
      r.appendChild(d); c.appendChild(r); });
    if(l.length) c.appendChild(btn('📋 질문 목록 복사', 'block', async () => { const text = l.map(x => '□ ' + x.text + ' → ').join('\n');
      try { await navigator.clipboard.writeText(text); toast('📋 복사했습니다'); }
      catch(e){ const ta = el('textarea'); ta.value = text; ta.rows = 8; c.appendChild(ta); ta.select(); toast('길게 눌러 복사하세요'); } })); };
  draw(); QUESTIONS.sync().then(draw, e => toast(e.message, true));
  return c;
}

/* ── 질문 검색 ── */
function renderSearch(){
  const q = NAV.q || ''; head('검색', q);
  view.appendChild(searchBox(q));
  const routes = route(q);
  const found = NAV.topic ? D.qa.topics.filter(t => t.id === NAV.topic) : qaMatch(q);
  if(found.length){
    const t = found[0], c = el('div', 'card'); qaCard(c, t); view.appendChild(c);
    const procs = t.procs.map(p => p.key); routes.forEach(k => { if(!procs.includes(k)) procs.push(k); });
    if(procs.length){ view.appendChild(el('h3', 'glabel', '절차 바로가기'));
      const list = el('div', 'choices'); procs.slice(0, 4).forEach(k => list.appendChild(btn(`${PROCS[k].icon || ''} ${PROCS[k].title}`, '', () => startRun(k, {})))); view.appendChild(list); }
    const rel = found.slice(1, 4);
    if(rel.length){ view.appendChild(el('h3', 'glabel', '함께 볼 질문'));
      const w = el('div', 'faq'); rel.forEach(r => w.appendChild(btn('💬 ' + r.q, '', () => go({tab: 'search', q: r.q, topic: r.id})))); view.appendChild(w); }
    return;
  }
  const hits = search(q), paras = paraSearch(q);
  if(routes.length){ view.appendChild(el('h3', 'glabel', '이 업무의 절차를 안내할까요?'));
    const list = el('div', 'choices'); routes.slice(0, 3).forEach((k, i) => list.appendChild(btn(`${PROCS[k].icon || ''} ${PROCS[k].title}`, i ? '' : 'primary', () => startRun(k, {}))));
    view.appendChild(list); }
  if(hits.length){ view.appendChild(el('h3', 'glabel', '관련 절차·근거'));
    hits.forEach(h => { const d = el('div', 'card'); d.appendChild(el('div', 'grp', h.source)); d.appendChild(el('div', '', h.text));
      if(h.docs.length) d.appendChild(el('div', 'how', '📄 ' + h.docs.join(' / '))); if(h.how) d.appendChild(el('div', 'how', '💡 ' + h.how));
      basisLine(d, h.basis); view.appendChild(d); }); }
  if(paras.length){ view.appendChild(el('h3', 'glabel', '관련 조문 원문 (피의자 유치 및 호송 규칙)'));
    const c = el('div', 'card'); paras.forEach(p => paraCard(c, p)); view.appendChild(c); }
  if(!routes.length && !hits.length && !paras.length){ const c = el('div', 'card pre'); c.textContent = '질문에 맞는 근거를 찾지 못했습니다 (근거 미등록).\n추측해서 답하지 않습니다. 관서 매뉴얼·책임자에게 확인하세요.'; view.appendChild(c);
    faqList('이런 질문은 어떠세요?'); }
}

/* ══════════════ 출감 일정 ══════════════
   저장소: 휴대폰은 이 브라우저(localStorage), PC 프로그램은 pc.js 의 CSO_STORE (프로그램 DB) */
const KEY = 'cso.schedules';
const LOCAL_STORE = {
  where: '이 휴대폰',
  list(){ try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch(e){ return []; } },
  put(list){ localStorage.setItem(KEY, JSON.stringify(list)); },
  async sync(){},
  async add(x){ const l = this.list(); l.push({id: Date.now().toString(36), status: 'planned', created: localIso(new Date()), ...x}); this.put(l); },
  async update(id, patch){ const l = this.list(); const x = l.find(y => y.id === id); if(x) Object.assign(x, patch); this.put(l); },
  async remove(id){ this.put(this.list().filter(y => y.id !== id)); },
};
const STORE = window.CSO_STORE || LOCAL_STORE;
function fmtLeft(ms){ const mins = Math.floor(Math.abs(ms) / 60000), d = Math.floor(mins / 1440), h = Math.floor(mins % 1440 / 60), m = mins % 60;
  return (d ? `${d}일 ${h}시간` : h ? `${h}시간 ${m}분` : `${m}분`) + (ms < 0 ? ' 지남' : ' 남음'); }
function evaluate(due, now, reason){
  const left = due - now, day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dd = Math.round((day(due) - day(now)) / 86400000);
  if(reason === 'release_now') return ['red', '⛔ 지금 석방 절차'];
  if(reason === 'warrant_wait') return left < 0 ? ['red', '⛔ 결과 확인 지연'] : ['amber', '결과 대기'];
  if(left < 0) return ['red', '⛔ 지남 — ' + fmtLeft(left)];
  if(left <= 2 * 3600000) return ['red', '⏰ 임박 — ' + fmtLeft(left)];
  if(reason === 'deadline48' && left <= 6 * 3600000) return ['red', '⏰ 6시간 안 — ' + fmtLeft(left)];
  if(dd === 0) return ['amber', '오늘 — ' + fmtLeft(left)];
  if(dd === 1) return ['amber', '내일 (D-1) — ' + fmtLeft(left)];
  if(dd <= 3) return ['blue', `D-${dd}`];
  return ['none', `D-${dd}`];
}
function annotated(){
  const now = new Date();
  return STORE.list().map(s => { const [level, left] = s.status === 'planned' ? evaluate(new Date(s.due), now, s.reason) : ['none', ''];
    const alert = s.status === 'planned' && (level === 'red' || level === 'amber' || (s.reason === 'police_detention' && dayGap(now, new Date(s.due)) === 2));
    return {...s, level, left, alert, label: (REASONS[s.reason] || {}).label || s.reason, kind: (REASONS[s.reason] || {}).kind || ''}; })
    .sort((a, b) => (a.status !== 'planned') - (b.status !== 'planned') || (b.reason === 'release_now') - (a.reason === 'release_now') || a.due.localeCompare(b.due));
}
/* 지금 할 일 — 맨 위 알림·일정 목록에 한 줄로 */
function todoOf(s){
  if(s.reason === 'release_now') return '재입감 없이 즉시 석방 절차 시작';
  if(s.reason === 'warrant_wait') return '담당 수사관에게 결과 확인 후 상태 변경';
  if(s.kind !== '최종 출감') return '';
  if(new Date(s.due) < new Date()) return '즉시 주무자 보고 · 담당 수사관 확인';
  if(!s.alert) return '';
  if(s.reason === 'deadline48') return '주무자 보고 · 영장 청구 여부 확인';
  if(s.reason === 'police_detention') return s.level === 'blue' ? '담당 수사관에게 만료일 확인' : '주무자 보고 · 송치 예정 확인';
  return '주무자 보고 · 석방·인계 서류 준비';
}
const alertRank = s => s.reason === 'release_now' ? 0 : s.level === 'red' ? 1 : s.level === 'amber' ? 2 : 3;
const leftOf = s => s.level === 'blue' ? '2일 전' : s.left;
/* 접어 둔 알림 — 접을 때 보이던 것만 기억. 새 알림이 생기거나 단계가 바뀌면 다시 펼쳐짐 */
const alertKey = s => `${s.id}:${s.reason}:${leftOf(s).split(' — ')[0]}:${s.due}`;
const alertFold = {
  get(){ try { return JSON.parse(sessionStorage.getItem('cso.alertfold')) || []; } catch(e){ return []; } },
  set(keys){ try { sessionStorage.setItem('cso.alertfold', JSON.stringify(keys)); } catch(e){ /* 저장 못 하면 펼친 채로 */ } },
};
let CALM_OPEN = false;   // 임박한 일정이 없을 때 '펼치기'로 다음 일정 보기
/* 맨 위 알림 — 첫 화면에서는 가장 급한 사람을 크게(접을 수 있음), 다른 화면에서는 한 줄로 */
function refreshAlerts(){
  const all = annotated().filter(s => s.status === 'planned'), items = all.filter(s => s.alert).sort((a, b) => alertRank(a) - alertRank(b));
  const bar = $('#alertBar'), cnt = $('#cnt'), home = NAV.tab === 'home', kept = alertFold.get();
  const big = home && !items.every(s => kept.includes(alertKey(s)));
  cnt.hidden = !items.length; cnt.textContent = items.length;
  document.title = items.length ? `${items[0].level === 'red' ? '⛔' : '⏰'} 출감 알림 ${items.length}건 — 유치안심ON` : '유치안심ON 절차 안내';
  bar.replaceChildren(); bar.hidden = !items.length && !home;
  if(bar.hidden) return;
  const open = (cls, who) => { const b = el('button', cls); b.type = 'button'; b.onclick = () => { if(NAV.tab !== 'sched' || (NAV.who || '') !== who) go({tab: 'sched', who}); }; return b; };
  if(!items.length){   // 첫 화면에는 항상 표시 — 일정이 없으면 등록 버튼, 있으면 접기·펼치기
    const b = open('amain', ''), more = CALM_OPEN && all.length; bar.className = 'alertbar calm ' + (more ? 'big' : 'slim');
    b.textContent = all.length ? '✅ 임박한 출감 없음' + (more ? '' : ` · 다음: ${all[0].person} ${fmtWhen(new Date(all[0].due))}`) : '✅ 등록된 출감 일정이 없습니다';
    const f = all.length ? btn(more ? '접기 ▴' : '펼치기 ▾', 'afold', () => { CALM_OPEN = !CALM_OPEN; refreshAlerts(); $('#alertBar .afold').focus(); })
      : btn('➕ 만기 등록', 'afold', () => go({tab: 'sched', prefill: 'deadline48'}));
    if(all.length){ f.setAttribute('aria-expanded', !!more); f.setAttribute('aria-label', '출감 일정 ' + (more ? '접기' : '펼치기')); }
    const h = more ? el('div', 'ahead') : bar; h.appendChild(b); h.appendChild(f); if(more) bar.appendChild(h);
    if(more){ all.slice(0, 3).forEach(x => { const r = open('arow none', x.person); r.appendChild(el('b', '', x.person)); r.appendChild(el('span', '', `${x.label.replace(/ \(.*\)$/, '')} · ${fmtWhen(new Date(x.due))} · ${x.left}`)); bar.appendChild(r); });
      if(all.length > 3){ const m = open('more', ''); m.textContent = `외 ${all.length - 3}건 — 모두 보기 ▸`; bar.appendChild(m); } }
    return; }
  const s = items[0], rest = items.length - 1, cut = leftOf(s).split(' — '), short = x => x.label.replace(/ \(.*\)$/, ''), time = x => leftOf(x).split(' — ').pop().replace('⛔ ', '');
  const main = open('amain', big || !rest ? s.person : ''), top = el('span', 'atop'); bar.className = `alertbar ${s.level} ${big ? 'big' : 'slim'}`;
  const fold = btn(big ? '접기 ▴' : '펼치기 ▾', 'afold', () => { alertFold.set(big ? items.map(alertKey) : []); refreshAlerts(); $('#alertBar .afold').focus(); });
  fold.setAttribute('aria-expanded', big); fold.setAttribute('aria-label', '출감 알림 ' + (big ? '접기' : '펼치기'));
  if(big){ const h = el('div', 'ahead'); h.appendChild(el('span', cut[1] ? 'atag' : '', cut[1] ? cut[0] : '')); h.appendChild(fold); bar.appendChild(h); }
  top.appendChild(el('b', 'awho', s.person)); top.appendChild(el('span', 'time', time(s)));
  if(!big && rest) top.appendChild(el('span', 'more', `외 ${rest}건`));
  main.appendChild(top); bar.appendChild(main);
  if(!big && home) bar.appendChild(fold);
  if(big){
    main.appendChild(el('span', 'what', s.reason === 'release_now' ? s.label : `${short(s)} · ${fmtWhen(new Date(s.due))}`));
    const t = todoOf(s); if(t) main.appendChild(el('span', 'todo', '👉 ' + t));
    items.slice(1, 3).forEach(x => { const r = open('arow ' + x.level, x.person); r.appendChild(el('b', '', x.person)); r.appendChild(el('span', '', `${short(x)} · ${time(x)}`)); bar.appendChild(r); });
    if(rest > 2){ const m = open('more', ''); m.textContent = `외 ${rest - 2}건 — 모두 보기 ▸`; bar.appendChild(m); }
  }
  notify(items);
}
function notify(items){
  if(!('Notification' in window) || Notification.permission !== 'granted') return;
  const sent = JSON.parse(localStorage.getItem('cso.notified') || '{}');
  items.forEach(s => { const k = alertKey(s); if(sent[k]) return; sent[k] = 1;
    const body = `${s.person} · ${s.label} · ${fmtWhen(new Date(s.due))} · ${leftOf(s)}`;
    navigator.serviceWorker && navigator.serviceWorker.ready.then(r => r.showNotification('유치안심ON 출감 알림', {body, tag: k, icon: 'manual/icons/icon-192.png'}))
      .catch(() => new Notification('유치안심ON 출감 알림', {body})); });
  localStorage.setItem('cso.notified', JSON.stringify(sent));
}
/* 만기 계산 결과 — 미청구·기각·발부. onFinal: 확인한 만료일을 넣는 함수 (양식에서만) */
function custodyResult(R, c, onFinal){
  const r = custodyDue(c), arr = ARREST_KINDS.includes(c.kind), detained = c.kind === 'detain' || (arr && c.st === 'issued');
  R.replaceChildren(el('h3', 'glabel', '계산 결과'));
  const box = (t, d, note, on) => { const b = el('div', 'ccase' + (on ? ' on' : '')); b.appendChild(el('span', '', t + (on ? ' · 알림 기준' : ''))); b.appendChild(el('b', '', d)); b.appendChild(el('small', '', note)); R.appendChild(b); };
  if(r.late) R.appendChild(el('div', 'cbad', '⛔ 체포 48시간이 지난 청구 — 담당 수사관에게 즉시 확인'));
  if(r.error) R.appendChild(el('div', r.base ? 'cbad' : 'small muted', r.error));
  if(!r.base && r.error) return;
  if(arr){
    box('영장 미청구', fmtWhen(r.limit), '체포부터 48시간' + (c.kind === 'urgent' ? ' · 지체 없이 청구' : '') + ' · 석방 결정 시 즉시', c.st === 'none');
    box('청구 기각', '즉시 석방', `심문 예정 ${fmtDay(r.hearing)}까지` + (c.claim ? '' : ' (48시간째 청구 기준)'), c.st === 'claimed' || c.st === 'denied'); }
  if(arr || c.kind === 'detain'){
    box('영장 발부 — 경찰 구속기간', fmtWhen(dayEnd(r.final || r.base)), r.final ? `담당 수사관 확인 · 기본 만기 ${fmtDay(r.base)}` : '체포(구인)일 포함 10일 · 제외기간 미반영', detained);
    if(onFinal && detained && r.ex && !r.final){ const y = el('div', 'cyel', `제외기간 ${r.ex}일 반영 시 ${fmtDay(r.full)}까지 — 담당 수사관 확인 후 누르세요`);
      y.appendChild(btn(`${fmtDay(r.full)}로 확인함`, 'block', () => onFinal(localIso(r.full).slice(0, 10)))); R.appendChild(y); }
    R.appendChild(el('div', 'small muted', '주말·공휴일이어도 연장 없음 · 적부심 청구 시 만기 재확인'));
    basisLine(R, basisList([...(c.kind === 'urgent' ? ['law.crpa.200-4'] : c.kind === 'detain' ? [] : ['law.crpa.200-2']), ...(c.kind === 'flag' ? ['law.crpa.213-2'] : []), 'law.crpa.201-2', 'law.crpa.202', 'law.crpa.203-2'])); }
  else if(c.kind === 'sentence') box('구류 만기', c.time ? fmtWhen(new Date(r.due)) : fmtDay(new Date(r.due)), `시작일 포함 ${c.days}일` + (c.time ? '' : ' · 석방 시각은 관서 확인'), true);
  else box('벌금 미납자', fmtWhen(new Date(r.due)), '완납 시 석방, 미납 시 공소청 인계 · 직접 입력한 일시', true);
}
/* 유치인 만기 자동 계산 — 등록·변경 양식. old: 고칠 일정 */
function custodyForm(old, act){
  const c = {kind: 'flag', st: 'none', ...((old && old.custody) || {})}, f = el('div', 'card cform');
  const m = old ? old.person.match(/^(\S+)\s+(.+)$/) : null;
  f.innerHTML = `<h2>${old ? '상태·시각 변경' : '만기 자동 계산'}</h2>
    <div id="cOffB"><label for="cOfficer">근무자</label><input id="cOfficer" maxlength="20" placeholder="이름"></div>
    <div class="row"><div><label for="cRoom">호실</label><input id="cRoom" maxlength="10" placeholder="예: 3"></div><div><label for="cName">가명 (실명 금지)</label><input id="cName" maxlength="20" placeholder="예: 김○○"></div></div>
    <label for="cKind">입감 근거</label><select id="cKind">${CUSTODY_KINDS.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
    <label for="cStart" id="cStartL"></label><input type="datetime-local" id="cStart"><div class="small muted" id="cStartS">입감 시각 아님 · 일반인이 체포했으면 경찰 인도 시각</div>
    <div id="cSen" class="row"><div><label for="cDaysN">구류 일수</label><input type="number" id="cDaysN" min="1" max="29"></div><div><label for="cTime">석방 시각 (모르면 비움)</label><input type="time" id="cTime"></div></div>
    <div id="cPlanB"><label for="cPlan">석방·인계 예정 일시</label><input type="datetime-local" id="cPlan"></div>
    <div id="cStB"><label>구속영장 상태</label><div class="seg" id="cSeg"></div></div>
    <div id="cClaimB"><label for="cClaim">영장 청구 일시</label><input type="datetime-local" id="cClaim"></div>
    <div id="cExB"><div class="row"><div><label for="cIn">법원 서류 접수일</label><input type="date" id="cIn"></div><div><label for="cOut">서류 반환일</label><input type="date" id="cOut"></div></div>
      <label for="cFinal">최종 만료일 (담당 수사관 확인 후 입력)</label><input type="date" id="cFinal"></div>
    <div id="cRes" aria-live="polite"></div>
    <label for="cMemo">메모</label><input id="cMemo" maxlength="200" placeholder="담당 수사관 부서 등">`;
  const $f = id => f.querySelector('#' + id), MAP = {cStart: 'start', cDaysN: 'days', cTime: 'time', cPlan: 'plan', cClaim: 'claim', cIn: 'in', cOut: 'out', cFinal: 'final'};
  $f('cOffB').hidden = !STORE.officer; if(STORE.officer) $f('cOfficer').value = STORE.officer();
  $f('cRoom').value = m ? m[1] : ''; $f('cName').value = m ? m[2] : old ? old.person : ''; $f('cMemo').value = old ? old.memo || '' : '';
  $f('cKind').value = c.kind; Object.entries(MAP).forEach(([id, k]) => { $f(id).value = c[k] || ''; });
  const save = btn(old ? '저장' : '등록', 'primary block', () => {
    const name = $f('cName').value.trim(), raw = $f('cRoom').value.replace(/\s/g, ''), room = /^\d+$/.test(raw) ? raw + '호실' : raw, r = custodyDue(c);
    const stop = (id, t) => { toast(t, true); $f(id).focus(); };
    if(STORE.officer && !$f('cOfficer').value.trim()) return stop('cOfficer', '근무자 이름을 입력하세요.');
    if(!room) return stop('cRoom', '호실을 입력하세요.');
    if(!name) return stop('cName', '가명을 입력하세요.');
    if(r.error) return toast(r.error, true);
    if(isoDt(c.start) > new Date()) return stop('cStart', '체포·시작 일시가 지금보다 뒤입니다. 날짜를 확인하세요.');
    const x = {person: `${room} ${name}`, reason: r.reason, due: r.due, memo: $f('cMemo').value.trim(), custody: {...c}};
    save.disabled = true;
    act((STORE.officer ? STORE.setOfficer($f('cOfficer').value.trim()) : Promise.resolve()).then(() => old ? STORE.update(old.id, x) : STORE.add(x))
      .then(() => toast(old ? '변경했습니다' : '등록했습니다'), e => { save.disabled = false; throw e; }));
  });
  const draw = () => {
    const arr = ARREST_KINDS.includes(c.kind), detained = c.kind === 'detain' || (arr && c.st === 'issued');
    $f('cStartL').textContent = arr ? '체포 일시' : c.kind === 'detain' ? '구인·집행 일시' : c.kind === 'sentence' ? '유치(집행) 시작 일시' : '입감 일시';
    $f('cStartS').hidden = !arr; $f('cSen').hidden = c.kind !== 'sentence'; $f('cPlanB').hidden = c.kind !== 'fine';
    $f('cStB').hidden = !arr; $f('cClaimB').hidden = !arr || c.st === 'none'; $f('cExB').hidden = !detained;
    $f('cSeg').replaceChildren(...CUSTODY_STAGES.map(([k, t]) => { const b = btn(t, c.st === k ? 'primary' : '', () => { c.st = k;
      if(k === 'claimed' && !c.claim){ c.claim = localIso(new Date()); $f('cClaim').value = c.claim; } draw(); }); b.setAttribute('aria-pressed', c.st === k); return b; }));
    custodyResult($f('cRes'), c, d => { c.final = d; $f('cFinal').value = d; draw(); });
  };
  $f('cKind').onchange = () => { c.kind = $f('cKind').value; c.st = 'none'; c.final = ''; $f('cFinal').value = ''; draw(); };
  Object.entries(MAP).forEach(([id, k]) => { $f(id).oninput = () => { c[k] = $f(id).value; if(k === 'start'){ c.final = ''; $f('cFinal').value = ''; } draw(); }; });
  draw(); f.appendChild(save); if(old) f.appendChild(btn('그만두기', 'block', () => go({tab: 'sched'})));
  return f;
}
const AUTO_REASONS = ['deadline48', 'police_detention', 'sentence_end', 'fine_handover'];
function renderSched(){
  head('출감 일정', '가명·호실로 등록'); const v = view;
  const rerender = () => { NAV = {...NAV, prefill: '', edit: '', who: NAV.edit ? '' : NAV.who}; history.replaceState(NAV, ''); render(); refreshAlerts(); };
  const act = p => p.then(rerender, e => toast(e.message, true));
  const list = STORE.list(), old = NAV.edit && list.find(x => x.id === NAV.edit && x.custody), auto = AUTO_REASONS.includes(NAV.prefill);
  if(old){ v.appendChild(custodyForm(old, act)); return; }
  const fold = (t, open) => { const d = el('details', 'card fold2'); d.open = open; d.appendChild(el('summary', '', t)); v.appendChild(d); return d; };
  fold('➕ 만기 자동 계산', auto || (!NAV.prefill && !list.some(x => x.status === 'planned'))).appendChild(custodyForm(null, act));
  const form = el('div'); form.innerHTML = `
    ${STORE.officer ? '<label>근무자</label><input id="sOfficer" maxlength="20" placeholder="이름">' : ''}
    <label>유치인 (가명·호실)</label><input id="sPerson" maxlength="40" placeholder="예: 3호실 김○○">
    <label>출감 사유</label><select id="sReason">${['일시출감', '최종 출감', '기타'].map(k => `<optgroup label="${k}">` +
      D.schedule_reasons.filter(r => r.kind === k).map(r => `<option value="${r.key}">${r.label}</option>`).join('') + '</optgroup>').join('')}</select>
    <div class="calc" id="cH48" hidden><b class="small">계산 — 체포(인도) 시각 + 48시간</b><input type="datetime-local" id="sArrest"></div>
    <div class="calc" id="cDays" hidden><b class="small">계산 — 시작일을 1일째로 N일째</b>
      <div class="row"><input type="date" id="sStart"><input type="number" id="sDays" min="1" max="90" placeholder="일수"><input type="time" id="sTime" value="09:00"></div></div>
    <label>출감 예정 일시</label><input type="datetime-local" id="sDue">
    <div class="small muted" id="sOut"></div>
    <label>메모</label><input id="sMemo" maxlength="200" placeholder="장소·인수 기관 등">
    <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" id="sAdd">등록</button>
      ${'Notification' in window && Notification.permission !== 'granted' ? '<button class="btn" id="sNotif">🔔 알림 허용</button>' : ''}</div>
    <div class="small muted" style="margin-top:6px">하루 전·당일·2시간 전·지남에 알림 · ${STORE.where}에만 저장</div>`;
  fold('➕ 그 밖의 출감 일정', !!NAV.prefill && !auto).appendChild(form);
  const off = $('#sOfficer'); if(off) off.value = STORE.officer();
  const reason = $('#sReason'); if(NAV.prefill){ reason.value = NAV.prefill; }
  const sync = () => { const r = REASONS[reason.value] || {}; $('#cH48').hidden = r.calc !== 'h48'; $('#cDays').hidden = r.calc !== 'days';
    if(r.default_days) $('#sDays').value = r.default_days; };
  reason.onchange = sync; sync();
  $('#sArrest').onchange = () => { const v2 = $('#sArrest').value; if(!v2) return; const d = new Date(v2); d.setHours(d.getHours() + 48);
    $('#sDue').value = localIso(d); $('#sOut').textContent = `+48시간 → ${$('#sDue').value.replace('T', ' ')} 까지 영장 청구 또는 석방`; };
  const calcDays = () => { const s = $('#sStart').value, n = parseInt($('#sDays').value, 10); if(!s || !n) return;
    const d = new Date(`${s}T${$('#sTime').value || '09:00'}`); d.setDate(d.getDate() + n - 1); $('#sDue').value = localIso(d);
    $('#sOut').textContent = `${s}을 1일째로 ${n}일째 → ${$('#sDue').value.slice(0, 10)}`; };
  ['sStart', 'sDays', 'sTime'].forEach(id => $('#' + id).onchange = calcDays);
  $('#sAdd').onclick = () => {
    const person = $('#sPerson').value.trim(), due = $('#sDue').value;
    if(!person || !due){ $('#sOut').textContent = '유치인(가명·호실)과 출감 예정 일시를 입력하세요.'; return; }
    if(off && !off.value.trim()){ $('#sOut').textContent = '근무자 이름을 입력하세요. 등록자로 남습니다.'; off.focus(); return; }
    act((off ? STORE.setOfficer(off.value.trim()) : Promise.resolve())
      .then(() => STORE.add({person, reason: reason.value, due, memo: $('#sMemo').value.trim()})).then(() => toast('등록했습니다')));
  };
  const nb = $('#sNotif'); if(nb) nb.onclick = () => Notification.requestPermission().then(rerender);

  const items = annotated(), people = [...new Set(items.map(s => s.person))].sort((x, y) => x.localeCompare(y, 'ko', {numeric: true}));
  const who = people.includes(NAV.who) ? NAV.who : '', mine = who ? items.filter(s => s.person === who) : items, live = l => l.filter(s => s.status === 'planned');
  const erase = async l => { for(const s of l){ if(s.status === 'planned') await STORE.update(s.id, {status: 'done'}); await STORE.remove(s.id); } };
  /* 지우기 전에 한 번 더 확인 (화면 안에서) */
  const confirmIn = (host, text, choices) => { const was = host.querySelector(':scope>.sure'); if(was){ was.remove(); return; }
    const c = el('div', 'sure'); c.appendChild(el('div', '', text)); const o = el('div', 'ops');
    choices.forEach(([t, cls, fn]) => o.appendChild(btn(t, cls, fn))); o.appendChild(btn('닫기', '', () => c.remove())); c.appendChild(o); host.appendChild(c); o.firstChild.focus(); };
  if(STORE.officer && !STORE.officer() && items.length){
    const c = el('div', 'card'); c.innerHTML = '<label for="qOfficer">근무자 이름 (완료·변경·삭제에 필요)</label><div class="search"><input id="qOfficer" maxlength="20" placeholder="이름"></div>';
    c.querySelector('.search').appendChild(btn('저장', 'primary', () => { const n = $('#qOfficer').value.trim(); if(n) act(STORE.setOfficer(n)); else toast('근무자 이름을 입력하세요.', true); })); v.prepend(c); }
  const box = el('div', 'card');
  if(people.length > 1 || who){ box.appendChild(el('h3', 'glabel', '피의자별')); const w = el('div', 'people');
    const chip = (t, name, l) => { const n = live(l).length, lv = live(l).sort((x, y) => alertRank(x) - alertRank(y))[0];
      const b = btn('', 'pchip ' + (who === name ? 'on ' : '') + (lv && lv.alert ? lv.level : ''), () => { NAV = {...NAV, who: name}; history.replaceState(NAV, ''); render(); });
      b.appendChild(el('span', '', t)); b.appendChild(el('small', '', n ? `${n}건` : '완료')); b.setAttribute('aria-pressed', who === name); w.appendChild(b); };
    chip('전체', '', items); people.forEach(p => chip(p, p, items.filter(s => s.person === p))); box.appendChild(w); }
  box.appendChild(el('h2', '', `${who || '일정'} ${live(mine).length}건`));
  if(!items.length) box.appendChild(el('div', 'small muted', '등록된 일정이 없습니다.'));
  if(who){
    live(mine).filter(s => s.custody).forEach(s => { const c = s.custody, r = el('div', 'cform'), d = isoDt(c.start);
      const st = ARREST_KINDS.includes(c.kind) ? ` · 영장 ${CUSTODY_STAGES.find(x => x[0] === (c.st || 'none'))[1]}` : '';
      r.appendChild(el('div', 'small', `${CUSTODY_KINDS.find(x => x[0] === c.kind)[1]} · ${fmtDay(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}${st}`));
      const R = el('div'); custodyResult(R, c); r.appendChild(R); box.appendChild(r); });
    box.appendChild(el('h3', 'glabel', '일정'));
  }
  mine.forEach(s => {
    const it = el('div', 'sitem ' + (s.status === 'planned' ? s.level : 'closed'));
    it.innerHTML = `<span class="lv ${s.status === 'planned' ? s.level : 'none'}"></span> <b></b><div class="small"></div><div class="small muted"></div><div class="ops"></div>`;
    it.querySelector('.lv').textContent = s.status === 'planned' ? s.left : (s.status === 'done' ? '완료' : '취소');
    const d = new Date(s.due); it.querySelector('b').textContent = s.person;
    it.querySelectorAll('.small')[0].textContent = s.reason === 'release_now' ? s.label : `${s.label} · ${fmtWhen(d)}`;
    it.querySelectorAll('.small')[1].textContent = [s.memo, s.by ? '등록 ' + s.by : ''].filter(Boolean).join(' · ');
    const todo = s.status === 'planned' ? todoOf(s) : ''; if(todo) it.insertBefore(el('div', 'cyel', '👉 ' + todo), it.querySelector('.ops'));
    const ops = it.querySelector('.ops');
    const btn = (label, cls, fn) => { const b = el('button', 'btn ' + cls, label); b.onclick = fn; ops.appendChild(b); };
    const g = (REASONS[s.reason] || {}).guide;
    if(g) btn('📋 절차', '', () => startRun(g.p, Object.fromEntries(Object.entries(g.a || {}).map(([k, v2]) => [k, str(v2)]))));
    const setStatus = st => act(STORE.update(s.id, {status: st}));
    if(s.status === 'planned'){
      if(s.custody) btn('✏️ 상태·시각 변경', '', () => go({tab: 'sched', edit: s.id}));
      btn(s.kind === '일시출감' || s.kind === '기타' ? '완료' : '🏁 출감 완료', 'primary', () => confirmIn(it, '완료 처리할까요? 삭제하면 되돌릴 수 없습니다.',
        [['✔ 완료', 'primary', () => setStatus('done')], ['🗑 삭제', 'danger', () => act(erase([s]))]])); btn('취소', '', () => setStatus('cancelled'));
      if(!s.custody) btn('변경', '', () => { if(it.querySelector('.chg')) return; const box = el('div', 'chg'); const di = el('input'); di.type = 'datetime-local'; di.value = s.due;
        const ok = el('button', 'btn primary', '저장'); ok.onclick = () => { if(di.value) act(STORE.update(s.id, {due: di.value})); };
        box.appendChild(di); box.appendChild(ok); it.appendChild(box); di.focus(); });
    } else {
      btn('되돌리기', '', () => setStatus('planned'));
      btn('🗑 삭제', '', () => act(STORE.remove(s.id)));
    }
    box.appendChild(it);
  });
  const closed = mine.filter(s => s.status !== 'planned');
  if(who){ const w = el('div'); w.appendChild(btn(`🗑 ${who} 일정 모두 삭제`, 'block', () => confirmIn(w, `${who} 일정 ${mine.length}건을 삭제할까요? 되돌릴 수 없습니다.`,
    [['🗑 모두 삭제', 'danger', () => act(erase(mine))]]))); box.appendChild(w); }
  else if(closed.length){ const w = el('div'); w.appendChild(btn(`🗑 지난 일정 ${closed.length}건 모두 삭제`, 'block', () => confirmIn(w, `완료·취소한 일정 ${closed.length}건을 삭제할까요? 되돌릴 수 없습니다.`,
    [['🗑 모두 삭제', 'danger', () => act(erase(closed))]]))); box.appendChild(w); }
  v.appendChild(box);
}

/* ══════════════ 법령 — 인터넷 없이 보는 조문 원문 ══════════════
   처음에는 업무 관련 조문만, 법령을 고르면 전체를 장·절 순서로, 검색은 전체 법령에서. */
const LAW_LIMIT = 40;
function lawNo(q){ const m = q.replace(/\s/g, '').match(/^제?(\d+)조?(?:의(\d+))?(?:조)?$/); return m ? m[1] + (m[2] ? '의' + m[2] : '') : ''; }
/* 검색어 → [{bk, arts}] — '제91조'는 조문 번호로, 낱말은 모두 들어 있는 조문 (제목에 있으면 먼저) */
function lawSearch(q, key){
  const no = lawNo(q), words = q.split(/\s+/).map(qnorm).filter(Boolean);
  return LAWS.filter(bk => !key || bk.key === key).map(bk => {
    const arts = bk.articles.filter(a => no ? a.no === no : words.every(w => qnorm(a.paras.join(' ')).includes(w)));
    if(!no){ const r = a => (words.every(w => qnorm(a.head).includes(w)) ? 0 : 2) + (bk.related.includes(a.no) ? 0 : 1);
      arts.sort((a, b) => r(a) - r(b)); }
    return {bk, arts};
  }).filter(x => x.arts.length);
}
function lawCard(bk, a, open, words){
  const d = el('details', 'card law'); d.id = `art-${bk.key}-${a.no}`;
  d.appendChild(el('summary', '', a.head));
  const fill = () => { if(d.dataset.full) return; d.dataset.full = 1;
    const w = el('div', 'orig'), here = NAV.art === a.no && NAV.law === bk.key;
    if(a.path) w.appendChild(el('div', 'src', a.path));
    a.paras.forEach((p, i) => w.appendChild(el('p', (here && (NAV.hits || []).includes(i)) || (words && words.some(x => qnorm(p).includes(x))) ? 'hit' : '', p)));
    w.appendChild(el('div', 'src', `${bk.title} ${bk.version} · ${bk.retrieved} 받음`));
    d.appendChild(w); };
  d.ontoggle = () => { if(d.open) fill(); };
  if(open){ fill(); d.open = true; }
  return d;
}
function renderLaw(){
  head('법령', '인터넷 없이 보는 원문');
  if(!LAWS.length){ view.appendChild(el('div', 'card', '등록된 법령 원문이 없습니다.')); return; }
  const f = el('form', 'search'), inp = el('input'); inp.placeholder = '검색 예: 접견, 보호유치실, 제91조'; inp.value = NAV.lq || '';
  f.appendChild(inp); f.appendChild(el('button', '', '🔍')); view.appendChild(f);
  const tabs = el('div', 'lawtabs'), list = el('div'); view.appendChild(tabs); view.appendChild(list);
  const pick = key => { NAV = {...NAV, law: key, art: null, hits: null, lq: inp.value}; history.replaceState(NAV, ''); draw(); };
  const draw = () => {
    const q = inp.value.trim(); list.innerHTML = ''; tabs.innerHTML = '';
    [{key: '', short: q ? '전체 법령' : '업무 관련'}, ...LAWS].forEach(x => { const b = el('button', (NAV.law || '') === x.key ? 'on' : '', x.short);
      b.type = 'button'; b.onclick = () => pick(x.key); tabs.appendChild(b); });
    if(qnorm(q).length >= 2 || lawNo(q)){
      const found = lawSearch(q, NAV.law), n = found.reduce((s, x) => s + x.arts.length, 0), words = lawNo(q) ? null : q.split(/\s+/).map(qnorm).filter(Boolean);
      if(!n) list.appendChild(el('div', 'card', '찾는 조문이 없습니다. 다른 낱말로 검색해 보세요.'));
      found.forEach(({bk, arts}) => {
        list.appendChild(el('h3', 'glabel', `${bk.title} · ${arts.length}개 조문`));
        arts.slice(0, LAW_LIMIT).forEach(a => list.appendChild(lawCard(bk, a, n <= 3, words)));
        if(arts.length > LAW_LIMIT) list.appendChild(el('div', 'small', `${arts.length - LAW_LIMIT}개 더 있음 — 낱말을 더 넣어 좁혀 보세요.`));
      });
      return;
    }
    const bk = LAWS.find(x => x.key === NAV.law);
    if(!bk){
      LAWS.forEach(b => { list.appendChild(el('h3', 'glabel', `${b.title} · 관련 ${b.related.length}개 / 전체 ${b.articles.length}개`));
        b.articles.filter(a => b.related.includes(a.no)).forEach(a => list.appendChild(lawCard(b, a))); });
      return;
    }
    list.appendChild(el('h3', 'glabel', `${bk.title} · 전체 ${bk.articles.length}개 조문`));
    list.appendChild(el('div', 'small', `${bk.version} · ${bk.retrieved} 받음 · 부칙·별표·서식 제외`));
    const groups = []; bk.articles.forEach(a => { const g = groups[groups.length - 1]; if(g && g.path === a.path) g.arts.push(a); else groups.push({path: a.path, arts: [a]}); });
    groups.forEach(g => {
      const open = g.arts.some(a => a.no === NAV.art), cards = () => g.arts.map(a => lawCard(bk, a, a.no === NAV.art));
      if(groups.length === 1){ cards().forEach(c => list.appendChild(c)); return; }
      const d = el('details', 'lawgrp'); d.appendChild(el('summary', '', `${g.path || '총칙'} (${g.arts.length})`));
      const fill = () => { if(!d.dataset.full){ d.dataset.full = 1; cards().forEach(c => d.appendChild(c)); } };
      d.ontoggle = () => { if(d.open) fill(); };
      if(open){ fill(); d.open = true; }
      list.appendChild(d);
    });
  };
  inp.oninput = draw;
  f.onsubmit = e => { e.preventDefault(); NAV = {...NAV, lq: inp.value}; history.replaceState(NAV, ''); draw(); };
  draw();
  if(NAV.art) setTimeout(() => { const t = document.getElementById(`art-${NAV.law}-${NAV.art}`), h = t && (t.querySelector('.hit') || t);
    if(h) h.scrollIntoView({block: 'center'}); }, 50);
}

/* ══════════════ 근거·정보 ══════════════ */
function renderInfo(){
  head('근거·정보'); const v = view;
  const about = el('div', 'card'); about.innerHTML = `<h2>이 앱</h2><div class="small">유치장 업무 절차 안내 챗봇 · 출감 일정 알림 — 인터넷 없이 동작합니다.<br>
    절차 데이터: ${D.built} 기준 · 모든 절차·근거는 <b>검증 전 초안</b>이며 입감·석방·투약 결정은 담당 경찰관·책임자가 합니다.<br>
    ${D.server ? '출감 일정은 이 PC 프로그램(instance 폴더)에만 저장되며 외부로 보내지 않습니다.' : '출감 일정은 이 휴대폰 브라우저에만 저장되며 서버로 보내지 않습니다.'} 실명 대신 가명·호실을 쓰세요.<br>
    응급 증상별 안내는 앱 안의 <a href="${D.manual.url}">유치인 응급대응 매뉴얼</a>을 사용합니다.</div>`;
  v.appendChild(about);
  if(D.office){ const o = el('div', 'card'); o.appendChild(el('h2', '', '📘 관서 자료 적용됨'));
    o.appendChild(el('div', 'small', `${D.office.docs.join(' · ')} — 단계에 보라색 📘 칩으로 표시됩니다. 이 PC 에만 있는 자료이며 휴대폰 앱에는 들어가지 않습니다.`)); v.appendChild(o); }
  if(D.server){
    const m = el('div', 'card'); m.appendChild(el('h2', '', '관서 매뉴얼 · 근거 검증'));
    const acts = el('div', 'acts');
    [['📚 관서 매뉴얼 등록·승인', D.server.rules_url], ['🖨 근거 검증표 (인쇄해서 조문 대조)', D.server.review_url]]
      .forEach(([t, u]) => { const a = el('a', 'act go', t); a.href = u; acts.appendChild(a); });
    m.appendChild(acts);
    if((D.custom || []).length) m.appendChild(el('div', 'small', `등록된 관서 매뉴얼 ${D.custom.length}건 — 해당 단계 근거와 검색에 함께 나옵니다.`));
    v.appendChild(m);
  }
  v.appendChild(questionCard());
  const asks = askItems();
  if(asks.length){
    const c = el('div', 'card'); c.appendChild(el('h2', '', `🟡 관서에서 확인할 것 ${asks.reduce((n, x) => n + x.items.length, 0)}가지`));
    asks.forEach(x => c.appendChild(ruleBox({kind: 'ask', title: x.title, items: x.items})));
    c.appendChild(btn('📋 확인 목록 복사', 'block', async () => {
      const text = asks.map(x => `[${x.title}]\n` + x.items.map(t => `□ ${t} → `).join('\n')).join('\n\n');
      try { await navigator.clipboard.writeText(text); toast('📋 복사했습니다'); }
      catch(e){ const ta = el('textarea'); ta.value = text; ta.rows = 8; c.appendChild(ta); ta.select(); toast('길게 눌러 복사하세요'); } }));
    v.appendChild(c);
  }
  const list = el('div', 'card'); list.appendChild(el('h2', '', '법령·규칙 근거'));
  Object.values(D.basis).forEach(b => { const d = el('details'); const s = el('summary', '', `${b.title} ${b.article}`);
    d.appendChild(s); d.appendChild(el('div', 'small', b.summary + (b.verified ? '' : ' (검증 전)'))); list.appendChild(d); });
  v.appendChild(list);
}


/* ══════════════ 시작 ══════════════ */
NAV = (history.state && history.state.tab) ? history.state : {...HOME, tab: location.hash === '#sched' ? 'sched' : 'home'};
const START = new URLSearchParams(location.search);   // ?p=업무&a={"질문":"답"} → 그 절차를 바로 엶
history.replaceState(NAV, '', location.pathname);
if(!history.state.run && PROCS[START.get('p')]){
  let a = {}; try { a = JSON.parse(START.get('a') || '{}'); } catch(e){ a = {}; }
  startRun(START.get('p'), Object.fromEntries(Object.entries(a && typeof a === 'object' ? a : {}).map(([k, v]) => [k, str(v)])));
} else render();
const tick = () => { const before = JSON.stringify(STORE.list());   // 바뀐 게 있고 입력 중이 아닐 때만 다시 그림
  return STORE.sync().then(() => { if(NAV.tab === 'sched' && JSON.stringify(STORE.list()) !== before && !view.contains(document.activeElement)) render(); refreshAlerts(); },
    () => refreshAlerts()); };
refreshAlerts(); tick();
setInterval(tick, 60000);
document.addEventListener('visibilitychange', () => { if(!document.hidden) tick(); });
if('serviceWorker' in navigator && location.protocol.startsWith('http') && !D.server){
  // 새 버전이 설치되면 한 번 새로고침해 바로 반영 (진행 중 단계는 기록에 남아 그대로 이어짐)
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if(had && !window.__reloaded){ window.__reloaded = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

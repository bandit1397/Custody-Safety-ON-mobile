/* 유치안심ON 휴대폰 오프라인 앱 — 절차 안내 챗봇 · 출감 일정 알림
   서버·외부 전송 없음. 출감 일정은 이 휴대폰 브라우저(localStorage)에만 저장됩니다.
   절차 데이터(data.js)는 tools/build_mobile.py 가 rules/*.yaml 에서 만듭니다. */
'use strict';
const D = window.CSO;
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
function basisList(ids){
  return (ids || []).map(id => D.basis[id]).filter(Boolean)
    .map(b => ({title: b.title, article: b.article, summary: b.summary, status: b.verified ? '검증됨' : '검증 전'}));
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
  proc.sections.forEach(sec => {
    if(!match(sec.when, answers)) return;
    sec.steps.forEach(st => {
      if(!match(st.when, answers)) return;
      const links = [];
      (st.links || []).forEach(ln => {
        if(ln[0] === '@'){ const o = chosen[ln.slice(1)]; if(o && o.link) links.push(manualLink(o.link)); }
        else links.push(manualLink(ln));
      });
      const goto = st.goto ? {p: st.goto.p, a: Object.fromEntries(Object.entries(st.goto.a || {}).map(([k, v]) => [k, str(v)])), label: PROCS[st.goto.p].title} : null;
      const schedule = st.schedule ? {reason: st.schedule, label: REASONS[st.schedule].label} : null;
      steps.push({group: sec.title || '', text: st.text, how: st.how || '', level: st.level || 'required', docs: st.docs || [],
        basis: basisList(st.basis), links, goto, schedule});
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
  return ORDER.map((k, i) => { const p = PROCS[k]; const s = (p.keywords || []).filter(kw => q.includes(kw)).length;
    return {k, i, score: s * (p.weight || 1)}; }).filter(x => x.score).sort((a, b) => b.score - a.score || a.i - b.i).map(x => x.k);
}
function search(q, limit = 6){
  const ts = terms(q); if(!ts.length) return [];
  const docs = [];
  for(const [k, p] of Object.entries(PROCS)) for(const sec of p.sections) for(const st of sec.steps)
    docs.push({source: `${p.title} › ${sec.title || ''}`, text: st.text, how: st.how || '', docs: st.docs || [], basis: st.basis});
  for(const [id, b] of Object.entries(D.basis)) docs.push({source: `${b.layer} › ${b.title}`, text: `${b.article} — ${b.summary}`, how: '', docs: [], basis: [id]});
  return docs.map(d => { const hay = `${d.source} ${d.text} ${d.how} ${d.docs.join(' ')}`; return [ts.reduce((s, t) => s + (hay.includes(t) ? t.length : 0), 0), d]; })
    .filter(x => x[0]).sort((a, b) => b[0] - a[0]).slice(0, limit).map(x => ({...x[1], basis: basisList(x[1].basis)}));
}

/* ══════════════ 화면 도우미 ══════════════ */
const log = $('#log');
function el(tag, cls, text){ const e = document.createElement(tag); if(cls) e.className = cls; if(text != null) e.textContent = text; return e; }
function scroll(){ const m = $('main'); m.scrollTop = m.scrollHeight; }
function bot(text, cls){ const m = el('div', 'msg bot' + (cls ? ' ' + cls : ''), text); log.appendChild(m); scroll(); return m; }
function user(text){ log.appendChild(el('div', 'msg user', text)); scroll(); }
function lock(box){ box.querySelectorAll('button,input').forEach(x => x.disabled = true); }
function opts(list){ const box = el('div', 'opts'); list.forEach(o => { const b = el('button', o.cls || '', o.label); b.type = 'button';
  b.onclick = () => { lock(box); o.fn(); }; box.appendChild(b); }); log.appendChild(box); scroll(); return box; }
function basisLine(parent, basis){
  const b = el('div', 'bas');
  if(!basis.length){ b.appendChild(el('span', '', '근거 미등록 — 관서 매뉴얼 확인')); parent.appendChild(b); return; }
  b.appendChild(document.createTextNode('근거: '));
  basis.forEach(x => { const s = el('span', '', `${x.title} ${x.article}` + (x.status !== '검증됨' ? ` (${x.status})` : '')); s.title = x.summary; b.appendChild(s); });
  parent.appendChild(b);
}
const pad = n => String(n).padStart(2, '0');
const localIso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/* ══════════════ 절차 안내 챗봇 ══════════════ */
let S = null; const STACK = [];
function setProgress(){
  const prog = $('#prog');
  if(!S || !S.steps){ prog.hidden = true; $('#sub').textContent = ''; return; }
  prog.hidden = false; prog.firstElementChild.style.width = (100 * S.i / S.steps.length) + '%';
  $('#sub').textContent = `${Math.min(S.i, S.steps.length)} / ${S.steps.length} 단계`;
}
function welcome(){
  S = null; STACK.length = 0; setProgress(); $('#title').textContent = '유치안심ON';
  bot('어떤 업무를 처리하시나요?\n고르거나 아래에 질문을 입력하세요.\n필요 서류 → 확인 사항 → 처리 순서로 한 단계씩 안내합니다.');
  D.menu.forEach(g => { log.appendChild(el('div', 'glabel', g.group));
    opts(g.items.map(k => ({label: `${PROCS[k].icon || ''} ${PROCS[k].title}`, cls: URGENT.has(k) ? 'warn' : '', fn: () => { log.querySelectorAll('.opts').forEach(lock); start(k, {}); }}))); });
}
function start(p, answers, fromGoto){
  if(S && fromGoto && S.steps && S.i < S.steps.length) STACK.push(S); else if(!fromGoto) STACK.length = 0;
  user(`${PROCS[p].icon || ''} ${PROCS[p].title}`);
  S = {p, answers: {...answers}, picked: [], results: [], i: 0, steps: null, title: PROCS[p].title};
  next();
}
function next(){
  const r = flow(S.p, S.answers); S.title = r.title; $('#title').textContent = r.title;
  if(r.question){ bot(r.question.text);
    opts(r.question.options.map(o => ({label: o.label, fn: () => { user(o.label); S.answers[r.question.id] = o.value; S.picked.push(o.label); next(); }})));
    return; }
  if(r.stop){ const m = bot('⛔ ' + r.stop, 'alert-red'); basisLine(m, r.basis); opts([{label: '처음으로', fn: welcome}]); return; }
  r.intro.forEach(t => bot('ℹ️ ' + t));
  S.steps = r.steps; S.i = 0;
  const docs = [...new Set(S.steps.flatMap(s => s.docs))];
  const m = bot(`모두 ${S.steps.length}단계입니다.` + (docs.length ? ' 먼저 필요한 서류입니다.' : ''));
  if(docs.length){ const ul = el('ul', 'docs'); docs.forEach(x => ul.appendChild(el('li', '', '📄 ' + x))); m.appendChild(ul); }
  showStep();
}
function showStep(){
  setProgress();
  if(S.i >= S.steps.length) return finish();
  const s = S.steps[S.i]; const m = bot('');
  if(s.group) m.appendChild(el('div', 'grp', s.group));
  const head = el('div'); head.appendChild(el('span', 'num', `${S.i + 1}/${S.steps.length}`));
  head.appendChild(el('span', 'lv-' + s.level, s.level === 'required' ? '필수 ' : '권고 ')); head.appendChild(document.createTextNode(s.text)); m.appendChild(head);
  if(s.docs.length){ const ul = el('ul', 'docs'); s.docs.forEach(x => ul.appendChild(el('li', '', '📄 ' + x))); m.appendChild(ul); }
  if(s.how) m.appendChild(el('div', 'how', '💡 ' + s.how));
  if(s.links.length || s.schedule){
    const acts = el('div', 'acts');
    s.links.forEach(l => { const a = el('a', 'em', '🚑 ' + l.label); a.href = l.url; acts.appendChild(a); });
    if(s.schedule){ const a = el('a', 'sc', '⏰ 출감 일정 등록 — ' + s.schedule.label); a.href = '#sched'; a.onclick = () => { PREFILL = s.schedule.reason; }; acts.appendChild(a); }
    m.appendChild(acts);
  }
  basisLine(m, s.basis);
  const list = [
    {label: '✅ 확인', cls: 'primary', fn: () => { user('확인'); S.results.push({text: s.text, state: 'done'}); S.i++; showStep(); }},
    {label: '⏭ 예외 (사유)', cls: 'warn', fn: () => askReason(s)},
  ];
  if(s.goto) list.push({label: `↪ ${s.goto.label}`, cls: 'go', fn: () => { log.appendChild(el('hr')); start(s.goto.p, s.goto.a, true); }});
  opts(list);
}
function askReason(s){
  const box = el('div', 'opts'); const inp = el('input'); inp.placeholder = s.level === 'required' ? '필수 단계 — 못 한 이유' : '하지 않은 이유';
  const ok = el('button', 'warn', '저장'); ok.type = 'button';
  const save = () => { const v = inp.value.trim(); if(!v){ inp.focus(); return; } lock(box); user('예외: ' + v);
    S.results.push({text: s.text, state: 'skip', note: v});
    if(s.level === 'required') bot('⚠️ 필수 단계를 예외로 넘겼습니다. 책임자에게 보고하고 사유를 기록하세요.', 'alert-red');
    S.i++; showStep(); };
  ok.onclick = save; inp.onkeydown = e => { if(e.key === 'Enter'){ e.preventDefault(); save(); } };
  box.appendChild(inp); box.appendChild(ok); log.appendChild(box); scroll(); inp.focus();
}
function summaryText(){
  const t = new Date();
  const lines = [`[${S.title}] ${localIso(t).replace('T', ' ')}`];
  if(S.picked.length) lines.push('구분: ' + S.picked.join(' / '));
  S.results.forEach((r, i) => lines.push(`${i + 1}. [${r.state === 'done' ? '확인' : '예외'}] ${r.text}` + (r.note ? ` — 사유: ${r.note}` : '')));
  return lines.join('\n');
}
function finish(){
  setProgress();
  const skips = S.results.filter(r => r.state === 'skip');
  const m = bot(`🏁 ${S.title} 안내를 마쳤습니다.\n확인 ${S.results.length - skips.length}건` + (skips.length ? `, 예외 ${skips.length}건` : ''));
  if(skips.length){ const ul = el('ul', 'docs'); skips.forEach(x => ul.appendChild(el('li', '', `${x.text} — ${x.note}`))); m.appendChild(ul); }
  endMenu(true);
}
function endMenu(withCopy){
  const list = [];
  if(withCopy) list.push({label: '📋 결과 복사', cls: 'primary', fn: async () => {
    const text = summaryText();
    try { await navigator.clipboard.writeText(text); bot('📋 복사했습니다.'); }
    catch(e){ const mm = bot('아래 내용을 길게 눌러 복사하세요.'); const ta = el('textarea'); ta.value = text; ta.rows = 8; ta.style.width = '100%'; mm.appendChild(ta); }
    endMenu(false); }});
  if(STACK.length){ const prev = STACK[STACK.length - 1];
    list.push({label: `↩ ${prev.title}(으)로`, cls: 'go', fn: () => { S = STACK.pop(); log.appendChild(el('hr')); bot(`${S.title} ${S.i + 1}단계부터 이어갑니다.`); $('#title').textContent = S.title; showStep(); }}); }
  list.push({label: '처음으로', fn: welcome});
  opts(list);
}
$('#composer').addEventListener('submit', e => {
  e.preventDefault(); const q = $('#q').value.trim(); if(!q) return; $('#q').value = '';
  if(location.hash !== '#chat' && location.hash !== '') location.hash = '#chat';
  user(q);
  const routes = route(q), hits = search(q);
  if(routes.length){ bot('이 업무의 절차를 안내해 드릴까요?');
    opts(routes.slice(0, 3).map((k, i) => ({label: `${PROCS[k].icon || ''} ${PROCS[k].title}`, cls: i ? '' : 'primary', fn: () => { log.appendChild(el('hr')); start(k, {}); }}))); }
  if(hits.length){ const m = bot('관련 절차·근거:');
    hits.forEach(h => { const d = el('div', 'hit'); d.appendChild(el('div', 'src', h.source)); d.appendChild(el('div', '', h.text));
      if(h.docs.length) d.appendChild(el('div', 'how', '📄 ' + h.docs.join(' / '))); if(h.how) d.appendChild(el('div', 'how', '💡 ' + h.how));
      basisLine(d, h.basis); m.appendChild(d); }); }
  else if(!routes.length) bot('등록된 절차에서 찾지 못했습니다 (근거 미등록).\n추측해서 답하지 않습니다. 관서 매뉴얼·책임자에게 확인하세요.');
});

/* ══════════════ 출감 일정 (이 휴대폰에만 저장) ══════════════ */
const KEY = 'cso.schedules';
let PREFILL = '';
function load(){ try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch(e){ return []; } }
function save(list){ localStorage.setItem(KEY, JSON.stringify(list)); }
function fmtLeft(ms){ const mins = Math.floor(Math.abs(ms) / 60000), d = Math.floor(mins / 1440), h = Math.floor(mins % 1440 / 60), m = mins % 60;
  return (d ? `${d}일 ${h}시간` : h ? `${h}시간 ${m}분` : `${m}분`) + (ms < 0 ? ' 지남' : ' 남음'); }
function evaluate(due, now){
  const left = due - now, day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dd = Math.round((day(due) - day(now)) / 86400000);
  if(left < 0) return ['red', '⛔ 지남 — ' + fmtLeft(left)];
  if(left <= 2 * 3600000) return ['red', '⏰ 임박 — ' + fmtLeft(left)];
  if(dd === 0) return ['amber', '오늘 — ' + fmtLeft(left)];
  if(dd === 1) return ['amber', '내일 (D-1) — 미리 준비'];
  if(dd <= 3) return ['blue', `D-${dd}`];
  return ['none', `D-${dd}`];
}
function annotated(){
  const now = new Date();
  return load().map(s => { const [level, left] = s.status === 'planned' ? evaluate(new Date(s.due), now) : ['none', ''];
    return {...s, level, left, label: (REASONS[s.reason] || {}).label || s.reason, kind: (REASONS[s.reason] || {}).kind || ''}; })
    .sort((a, b) => (a.status !== 'planned') - (b.status !== 'planned') || a.due.localeCompare(b.due));
}
function refreshAlerts(){
  const items = annotated().filter(s => s.status === 'planned' && (s.level === 'red' || s.level === 'amber'));
  const bar = $('#alertBar'), cnt = $('#cnt');
  cnt.hidden = !items.length; cnt.textContent = items.length;
  if(!items.length){ bar.hidden = true; return; }
  const red = items.some(s => s.level === 'red');
  bar.hidden = false; bar.className = 'alertbar' + (red ? ' red' : '');
  bar.textContent = `${red ? '⛔' : '⏰'} 출감 알림 ${items.length}건 — ` + items.slice(0, 2).map(s => `${s.person} ${s.label} ${s.left}`).join(' · ');
  notify(items);
}
function notify(items){
  if(!('Notification' in window) || Notification.permission !== 'granted') return;
  const sent = JSON.parse(localStorage.getItem('cso.notified') || '{}');
  items.forEach(s => { const k = `${s.id}:${s.level}:${s.due}`; if(sent[k]) return; sent[k] = 1;
    const body = `${s.person} · ${s.label} · ${s.due.replace('T', ' ')} · ${s.left}`;
    navigator.serviceWorker && navigator.serviceWorker.ready.then(r => r.showNotification('유치안심ON 출감 알림', {body, tag: k, icon: 'manual/icons/icon-192.png'}))
      .catch(() => new Notification('유치안심ON 출감 알림', {body})); });
  localStorage.setItem('cso.notified', JSON.stringify(sent));
}
function renderSched(){
  const v = $('#v-sched'); v.innerHTML = '';
  const form = el('div', 'card'); form.innerHTML = `<h2>출감 일정 등록</h2>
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
    <div class="small muted" style="margin-top:6px">하루 전·당일·2시간 전·지남을 위쪽 알림줄로 표시합니다. 일정은 이 휴대폰에만 저장됩니다.</div>`;
  v.appendChild(form);
  const reason = $('#sReason'); if(PREFILL){ reason.value = PREFILL; PREFILL = ''; }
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
    const list = load(); list.push({id: Date.now().toString(36), person, reason: reason.value, due, memo: $('#sMemo').value.trim(), status: 'planned', created: localIso(new Date())});
    save(list); renderSched(); refreshAlerts();
  };
  const nb = $('#sNotif'); if(nb) nb.onclick = () => Notification.requestPermission().then(() => { renderSched(); refreshAlerts(); });

  const items = annotated();
  const box = el('div', 'card'); box.appendChild(el('h2', '', `일정 ${items.filter(s => s.status === 'planned').length}건`));
  if(!items.length) box.appendChild(el('div', 'small muted', '등록된 일정이 없습니다.'));
  items.forEach(s => {
    const it = el('div', 'sitem ' + (s.status === 'planned' ? s.level : 'closed'));
    it.innerHTML = `<span class="lv ${s.status === 'planned' ? s.level : 'none'}"></span> <b></b><div class="small"></div><div class="small muted"></div><div class="ops"></div>`;
    it.querySelector('.lv').textContent = s.status === 'planned' ? s.left : (s.status === 'done' ? '완료' : '취소');
    const d = new Date(s.due); it.querySelector('b').textContent = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} (${'일월화수목금토'[d.getDay()]}) ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    it.querySelectorAll('.small')[0].textContent = `${s.person} · ${s.label}`;
    it.querySelectorAll('.small')[1].textContent = s.memo || '';
    const ops = it.querySelector('.ops');
    const btn = (label, cls, fn) => { const b = el('button', 'btn ' + cls, label); b.onclick = fn; ops.appendChild(b); };
    const g = (REASONS[s.reason] || {}).guide;
    if(g) btn('📋 절차', '', () => { location.hash = '#chat'; log.appendChild(el('hr')); start(g.p, Object.fromEntries(Object.entries(g.a || {}).map(([k, v2]) => [k, str(v2)]))); });
    const setStatus = st => { const list = load(); const x = list.find(y => y.id === s.id); x.status = st; save(list); renderSched(); refreshAlerts(); };
    if(s.status === 'planned'){
      btn('완료', 'primary', () => setStatus('done')); btn('취소', '', () => setStatus('cancelled'));
      btn('변경', '', () => { const nv = prompt('새 출감 예정 일시 (예: 2026-12-20T10:00)', s.due); if(!nv || isNaN(new Date(nv))) return;
        const list = load(); list.find(y => y.id === s.id).due = nv.slice(0, 16); save(list); renderSched(); refreshAlerts(); });
    } else {
      btn('되돌리기', '', () => setStatus('planned'));
      btn('삭제', '', () => { save(load().filter(y => y.id !== s.id)); renderSched(); refreshAlerts(); });
    }
    box.appendChild(it);
  });
  v.appendChild(box);
}

/* ══════════════ 근거·정보 ══════════════ */
function renderInfo(){
  const v = $('#v-info'); v.innerHTML = '';
  const about = el('div', 'card'); about.innerHTML = `<h2>이 앱</h2><div class="small">유치장 업무 절차 안내 챗봇 · 출감 일정 알림 — 인터넷 없이 동작합니다.<br>
    절차 데이터: ${D.built} 기준 · 모든 절차·근거는 <b>검증 전 초안</b>이며 입감·석방·투약 결정은 담당 경찰관·책임자가 합니다.<br>
    출감 일정은 이 휴대폰 브라우저에만 저장되며 서버로 보내지 않습니다. 실명 대신 가명·호실을 쓰세요.<br>
    응급 증상별 안내는 앱 안의 <a href="manual/">유치인 응급대응 매뉴얼</a>을 사용합니다.</div>`;
  v.appendChild(about);
  const list = el('div', 'card'); list.appendChild(el('h2', '', '법령·규칙 근거'));
  Object.values(D.basis).forEach(b => { const d = el('details'); const s = el('summary', '', `${b.title} ${b.article}`);
    d.appendChild(s); d.appendChild(el('div', 'small', b.summary + (b.verified ? '' : ' (검증 전)'))); list.appendChild(d); });
  v.appendChild(list);
}

/* ══════════════ 탭 · 시작 ══════════════ */
function show(){
  const tab = (location.hash || '#chat').slice(1);
  ['chat', 'sched', 'info'].forEach(t => $('#v-' + t).hidden = t !== tab);
  document.querySelectorAll('.tabs a[data-tab]').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  document.body.classList.toggle('nochat', tab !== 'chat');
  if(tab === 'sched'){ $('#title').textContent = '출감 일정'; $('#sub').textContent = ''; $('#prog').hidden = true; renderSched(); }
  else if(tab === 'info'){ $('#title').textContent = '근거·정보'; $('#sub').textContent = ''; $('#prog').hidden = true; renderInfo(); }
  else { $('#title').textContent = S ? S.title : '유치안심ON'; setProgress(); }
}
window.addEventListener('hashchange', show);
welcome(); show(); refreshAlerts();
setInterval(refreshAlerts, 60000);
document.addEventListener('visibilitychange', () => { if(!document.hidden) refreshAlerts(); });
if('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});

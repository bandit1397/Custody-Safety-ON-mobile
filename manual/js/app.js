/* 유치인 응급대응·의약품 관리 안내 앱
 * - 서버 없음. 모든 기록은 이 기기 브라우저(localStorage)에만 저장됩니다.
 * - 매뉴얼 내용은 js/data.js 에 있습니다.
 */
(() => {
'use strict';
const D = window.DATA;
const APP_VERSION = '0.1.0';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ───── 저장소 ───── */
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem('derm.' + k)); return v ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem('derm.' + k, JSON.stringify(v)); }
};
const DEFAULT_SETTINGS = {
  station: '', officer: '', theme: 'auto', retentionDays: 7,
  contacts: [
    { name: '상황실', tel: '' }, { name: '유치인보호주무자', tel: '' },
    { name: '협력병원', tel: '' }, { name: '당번약국', tel: '' }
  ]
};
let settings = Object.assign({}, DEFAULT_SETTINGS, store.get('settings', {}));
const saveSettings = () => store.set('settings', settings);
const recs = () => store.get('records', []);
const saveRecs = r => store.set('records', r);
const getRec = id => recs().find(r => r.id === id);
function upsert(rec) {
  const all = recs(); const i = all.findIndex(r => r.id === rec.id);
  rec.updatedAt = nowLocal();
  if (i >= 0) all[i] = rec; else all.unshift(rec);
  saveRecs(all);
}
function purgeOld() {
  const days = Number(settings.retentionDays) || 7;
  const limit = Date.now() - days * 864e5;
  saveRecs(recs().filter(r => !r.closed || new Date(r.updatedAt || r.createdAt).getTime() > limit));
}

/* ───── 시간 ───── */
const pad = n => String(n).padStart(2, '0');
const toLocal = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const nowLocal = () => toLocal(new Date());
const hm = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmt = s => { if (!s) return ''; const d = new Date(s); return isNaN(d) ? s : `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const addMin = (m) => toLocal(new Date(Date.now() + m * 60000));
const isDue = r => !r.closed && r.recheckAt && new Date(r.recheckAt).getTime() <= Date.now();

/* ───── 화면 간 임시 상태 ───── */
const T = { l1: new Set(), l2: new Set() };          // 응급 선별 체크
const ACT = { 1: {}, 2: {}, 3: {} };                  // 단계별 조치 체크 시각
const MS = { id: null };                              // 소지약 상태
const CK = { checks: new Set(), f: {} };              // 7가지 확인
const TR = {};                                        // 호송 체크
let draft = null;                                     // 새 기록 미리 채우기
let timerH = null, timerStart = null;

function newDraft(extra = {}) {
  const triage = [...[...T.l1].map(i => D.triage.l1[i]), ...[...T.l2].map(i => D.triage.l2[i])];
  draft = Object.assign({ triage }, extra);
  go('record/new');
}

/* ───── 공통 조각 ───── */
const level = { 1: ['r', '1단계 · 긴급'], 2: ['a', '2단계 · 신속 진료'], 3: ['g', '3단계 · 경미'] };
const pillLv = l => l ? `<span class="pill ${level[l][0]}">${level[l][1]}</span>` : '';
const pillDec = d => d ? `<span class="pill ${d === '제공' ? 'g' : d === '보류' ? 'a' : ''}">${esc(d)}</span>` : '';
function contactBtns(filter) {
  const list = settings.contacts.filter(c => c.tel && (!filter || filter.some(f => c.name.includes(f))));
  if (!list.length) return `<a class="btn o" href="#/settings">📞 연락처 등록하기 (설정)</a>`;
  return `<div class="row" style="flex-wrap:wrap">${list.map(c => `<a class="btn o" style="flex:1 0 45%" href="tel:${esc(c.tel)}">📞 ${esc(c.name)}</a>`).join('')}</div>`;
}
const checkList = (items, stateObj, key, cls = '') => items.map((t, i) => {
  const at = stateObj[i];
  return `<label class="chk ${cls} ${at ? 'done' : ''}"><input type="checkbox" data-${key}="${i}" ${at ? 'checked' : ''}><span>${esc(t)}${at ? ` <small class="muted">(${at})</small>` : ''}</span></label>`;
}).join('');
function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 2200);
}

/* ───── 화면들 ───── */
const V = {};

V[''] = () => {
  const open = recs().filter(r => !r.closed);
  const due = open.filter(isDue).length;
  return { title: settings.station ? `${settings.station} 유치장` : '유치인 건강안전 안내', home: true, tab: 'home', html: `
    <a class="big119" href="tel:119">📞 119 즉시 신고<small>의식·호흡 이상, 경련, 가슴통증, 마비, 음독 등</small></a>
    ${open.length ? `<a class="alert ${due ? 'a' : 'b'}" style="display:block;text-decoration:none;color:inherit" href="#/observe">
      관찰 중 <b>${open.length}건</b>${due ? ` · <b>재관찰 시간 지남 ${due}건</b>` : ''} →</a>` : ''}
    <a class="tile r" href="#/triage"><div class="ic">🚨</div><div><b>응급 선별</b><span>위험 증상 체크 → 1·2·3단계 조치</span></div></a>
    <a class="tile b" href="#/meds"><div class="ic">💊</div><div><b>소지약 요청 처리</b><span>약 상태 판정 · 투약 전 7가지 확인</span></div></a>
    <a class="tile a" href="#/sit"><div class="ic">📋</div><div><b>상황별 행동요령</b><span>경련·금단·음독·저혈당 등 할 것/하지 말 것</span></div></a>
    <a class="tile g" href="#/transport"><div class="ic">🚓</div><div><b>병원 호송 절차</b><span>보고 · 의료기관 연락 · 호송 준비</span></div></a>
    <div class="grid2">
      <a class="tile" href="#/record/new"><div class="ic">📝</div><div><b>새 기록</b></div></a>
      <a class="tile" href="#/stock"><div class="ic">🧰</div><div><b>상비약 기준</b></div></a>
      <a class="tile" href="#/refs"><div class="ic">📚</div><div><b>근거·참고</b></div></a>
      <a class="tile" href="#/a4"><div class="ic">🖨</div><div><b>A4 요약표</b></div></a>
    </div>
    <a class="tile" href="#/settings" style="margin-top:9px"><div class="ic">⚙️</div><div><b>설정 · 연락처</b><span>경찰서명, 협력병원·당번약국 전화번호</span></div></a>
    <p class="muted small" style="margin-top:14px">이 앱은 진단이나 처방을 하지 않습니다. 근무자가 확인·연계·기록할 사항을 안내합니다. 기록은 이 휴대폰에만 저장됩니다.</p>` };
};

V.triage = () => {
  const res = () => {
    if (T.l1.size) return `<div class="alert r"><b class="t">🚨 1단계 — 즉시 119 신고</b>약 제공·결재 대기 금지. 의식·호흡 없으면 CPR/AED.
      <div class="row"><a class="btn" style="background:#fff;color:#d62828" href="tel:119">📞 119</a><button class="btn p" data-go="act/1">조치 순서 →</button></div></div>`;
    if (T.l2.size) return `<div class="alert a"><b class="t">2단계 — 신속한 의료진 상담·진료</b>악화되거나 판단이 어려우면 1단계로 대응.
      <button class="btn a" data-go="act/2">조치 순서 →</button></div>`;
    return `<div class="alert g"><b class="t">해당 항목 없음 → 3단계(경미)</b>위 증상이 없을 때만 해당합니다.
      <button class="btn g" data-go="act/3">3단계 조치 →</button></div>`;
  };
  return { title: '응급 선별', tab: 'triage', html: `
    <p class="muted">해당하는 증상을 모두 체크하세요. 판단이 어려우면 <b>위험한 쪽</b>으로 판단합니다.</p>
    <span class="lvl r">1단계 · 하나라도 있으면 즉시 119</span>
    <div class="card">${D.triage.l1.map((t, i) => `<label class="chk l1"><input type="checkbox" data-g="l1" data-i="${i}" ${T.l1.has(i) ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div>
    <span class="lvl a">2단계 · 신속한 의료진 상담</span>
    <div class="card">${D.triage.l2.map((t, i) => `<label class="chk"><input type="checkbox" data-g="l2" data-i="${i}" ${T.l2.has(i) ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div>
    <span class="lvl g">3단계 · 경미 (예시)</span>
    <p class="muted small">${D.triage.l3.map(esc).join(' · ')}</p>
    <div class="sticky-res" id="tres">${res()}</div>
    <button class="btn o" id="treset">체크 초기화</button>`,
    after() {
      $$('[data-g]').forEach(c => c.onchange = () => {
        const s = T[c.dataset.g], i = +c.dataset.i;
        c.checked ? s.add(i) : s.delete(i);
        $('#tres').innerHTML = res();
        if (c.dataset.g === 'l1' && c.checked && navigator.vibrate) navigator.vibrate(200);
      });
      $('#treset').onclick = () => { T.l1.clear(); T.l2.clear(); ACT[1] = {}; ACT[2] = {}; ACT[3] = {}; render(true); };
    } };
};

V.act = (n) => {
  n = +n || 3; const a = D.actions[n]; const [c] = level[n];
  return { title: a.title, tab: 'triage', html: `
    ${n === 1 ? `<a class="big119" href="tel:119">📞 119 전화</a>` : ''}
    <div class="alert ${c}"><b class="t">${esc(a.title)}</b>${esc(a.lead)}</div>
    <p class="muted small">한 항목씩 체크하면 시각이 함께 기록됩니다.</p>
    <div class="card">${checkList(a.steps, ACT[n], 'st', n === 1 ? 'l1' : '')}</div>
    ${n >= 2 ? `<h3>연락</h3>${contactBtns()}` : ''}
    ${n === 3 ? `<button class="btn p" data-go="meds">💊 소지약 요청 처리</button><button class="btn o" data-go="stock">🧰 상비약 기준 보기</button>` : ''}
    ${n <= 2 ? `<button class="btn o" data-go="transport">🚓 병원 호송 절차</button>` : ''}
    <button class="btn p" id="mkrec">📝 이 내용으로 기록 작성</button>`,
    after() {
      $$('[data-st]').forEach(x => x.onchange = () => { const i = x.dataset.st; if (x.checked) ACT[n][i] = hm(); else delete ACT[n][i]; render(true); });
      $('#mkrec').onclick = () => {
        const done = Object.entries(ACT[n]).map(([i, t]) => `${t} ${a.steps[i]}`).join('\n');
        newDraft({ level: String(n), actions: done });
      };
    } };
};

V.meds = () => {
  const s = D.medStatus.find(m => m.id === MS.id);
  const lv = { ok: 'g', check: 'a', hold: 'a', no: 'r', urgent: 'r' };
  const resHtml = s ? `<div class="alert ${lv[s.level]}" id="mres"><b class="t">${esc(s.title)}</b>
      <ol>${s.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol>${s.note ? `<p class="small"><b>※</b> ${esc(s.note)}</p>` : ''}</div>
    ${s.id === 'loose' ? `<a class="btn o" target="_blank" rel="noopener" href="https://www.health.kr/searchIdentity/search.asp">🔍 약학정보원 낱알식별 열기</a>` : ''}
    ${['ok', 'check'].includes(s.level) ? `<button class="btn p" data-go="check7">투약 전 7가지 확인 →</button>` : ''}
    ${s.level !== 'ok' ? contactBtns() : ''}
    <button class="btn ${s.level === 'ok' ? 'o' : 'a'}" id="hold">보류(제공 안 함)로 기록</button>` : '';
  return { title: '소지약 요청 처리', tab: 'triage', html: `
    <div class="alert b small">먼저 <a href="#/triage"><b>응급 선별</b></a>을 하셨나요? 응급 증상이 있으면 약보다 119·진료가 우선입니다.</div>
    <details><summary>⛔ 경찰관이 독자적으로 제공하지 않을 약</summary>
      <table style="margin-top:8px"><tr><th>약</th><th>이유</th></tr>${D.noSolo.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.reason)}</td></tr>`).join('')}</table>
      <p class="small">${esc(D.noSoloNote)}</p></details>
    <h3>영치된 약의 상태를 고르세요</h3>
    ${D.medStatus.map(m => `<button class="opt ${m.id === MS.id ? 'sel' : ''}" data-ms="${m.id}">${esc(m.label)}</button>`).join('')}
    ${resHtml}`,
    after() {
      $$('[data-ms]').forEach(b => b.onclick = () => { MS.id = b.dataset.ms; render(true); setTimeout(() => $('#mres')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); });
      const h = $('#hold'); if (h) h.onclick = () => newDraft({ level: '3', medStatus: s.label, decision: '보류', reason: s.title + ' — ' + s.label });
    } };
};

V.check7 = () => {
  const s = D.medStatus.find(m => m.id === MS.id);
  const n = D.check7.length, ok = CK.checks.size === n;
  const fld = (k, label, ph) => `<div class="f"><label>${label}</label><input data-ckf="${k}" value="${esc(CK.f[k] || '')}" placeholder="${ph}"></div>`;
  const res = () => {
    const ok = CK.checks.size === n;
    return ok ? `<div class="alert g"><b class="t">✅ 7가지 모두 확인 — 제공 가능</b><ul>${D.giveRules.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
        <button class="btn g" id="give">제공 기록 작성</button></div>`
      : `<div class="alert a"><b class="t">미확인 ${n - CK.checks.size}개 → 제공 보류</b>확인되지 않은 항목은 약사·의료진에게 확인하세요.
        <button class="btn a" id="hold7">보류 기록 작성</button></div>`;
  };
  return { title: '투약 전 7가지 확인', tab: 'triage', html: `
    ${s ? `<p class="muted small">약 상태: ${esc(s.label)}</p>` : ''}
    <div class="card">
      ${fld('medName', '약품명 / 성분', '예: 아세트아미노펜 500mg')}
      ${fld('dose', '1회 복용량 · 방법', '예: 1정, 물과 함께')}
      ${fld('lastDose', '마지막 복용 시각', '예: 어제 18:00')}
      ${fld('basis', '확인 근거', '예: 약봉투 / ○○약국 전화확인')}
      ${fld('medic', '확인한 약사·의료진 (성명·시각)', '예: 이○○ 약사 02:28')}
    </div>
    <div class="card">${D.check7.map((c, i) => `<label class="chk"><input type="checkbox" data-c7="${i}" ${CK.checks.has(i) ? 'checked' : ''}><span><b>${esc(c.k)}</b> — ${esc(c.q)}</span></label>`).join('')}</div>
    <div id="c7res">${res()}</div>
    ${ok ? '' : contactBtns()}`,
    after() {
      const bind = () => {
        const g = $('#give'), h = $('#hold7');
        const base = () => ({ level: '3', medStatus: s ? s.label : '', medName: CK.f.medName, dose: CK.f.dose, lastDose: CK.f.lastDose, basis: CK.f.basis, medic: CK.f.medic });
        if (g) g.onclick = () => newDraft(Object.assign(base(), { decision: '제공', takenAt: nowLocal(), recheckAt: addMin(60) }));
        if (h) h.onclick = () => newDraft(Object.assign(base(), { decision: '보류', reason: '투약 전 확인 미충족: ' + D.check7.filter((_, i) => !CK.checks.has(i)).map(c => c.k).join(', ') }));
      };
      $$('[data-ckf]').forEach(x => x.oninput = () => CK.f[x.dataset.ckf] = x.value);
      $$('[data-c7]').forEach(x => x.onchange = () => { const i = +x.dataset.c7; x.checked ? CK.checks.add(i) : CK.checks.delete(i); $('#c7res').innerHTML = res(); bind(); });
      bind();
    } };
};

V.sit = (id) => {
  if (!id) return { title: '상황별 행동요령', tab: 'home', html: D.situations.map(s =>
    `<a class="tile ${s.call ? 'r' : 'a'}" href="#/sit/${s.id}"><div class="ic">${s.icon}</div><div><b>${esc(s.title)}</b><span>${s.call ? '119 신고 대상' : '의료진 평가 · 악화 시 119'}</span></div></a>`).join('') };
  const s = D.situations.find(x => x.id === id);
  if (!s) return V.sit();
  return { title: s.title, tab: 'home', html: `
    ${s.call ? `<a class="big119" href="tel:119">📞 119 신고</a>` : ''}
    ${s.timer ? `<div class="card"><div class="timer" id="tm">00:00</div><p class="muted small" id="tms" style="text-align:center">시작 시각 미기록</p>
      <div class="row"><button class="btn r" id="tgo">⏱ 시작</button><button class="btn o" id="tstop">정지</button></div></div>` : ''}
    <h3>✅ 할 것</h3>${s.do.map(x => `<div class="do">${esc(x)}</div>`).join('')}
    <h3>⛔ 하지 말 것</h3>${s.dont.map(x => `<div class="dont">${esc(x)}</div>`).join('')}
    ${s.note ? `<div class="alert b small">${esc(s.note)}</div>` : ''}
    <button class="btn p" id="mk">📝 기록 작성</button>`,
    after() {
      $('#mk').onclick = () => newDraft({ symptom: s.title, level: s.call ? '1' : '', actions: timerStart ? `경련 시작 ${timerStart}` : '' });
      if (s.timer) {
        const draw = (t0) => { const sec = Math.floor((Date.now() - t0) / 1000); $('#tm').textContent = `${pad(Math.floor(sec / 60))}:${pad(sec % 60)}`; if (sec === 300 && navigator.vibrate) navigator.vibrate([300, 100, 300]); };
        $('#tgo').onclick = () => { clearInterval(timerH); const t0 = Date.now(); timerStart = hm(); $('#tms').textContent = `시작 ${timerStart} · 5분 이상 지속 시 119`; draw(t0); timerH = setInterval(() => draw(t0), 1000); };
        $('#tstop').onclick = () => { clearInterval(timerH); if (timerStart) $('#tms').textContent = `시작 ${timerStart} · 종료 ${hm()} (지속 ${$('#tm').textContent})`; };
      }
    } };
};

V.transport = () => ({ title: '병원 호송 절차', tab: 'home', html: `
  <div class="alert b small">소속 경찰서 내부 절차(보고 라인·호송 인원 기준)에 맞게 <code>js/data.js</code>에서 수정해 사용하세요.</div>
  <a class="btn o" target="_blank" rel="noopener" href="https://www.e-gen.or.kr">🏥 응급의료포털 E-Gen (진료 가능 병원·당번약국)</a>
  ${contactBtns()}
  ${D.transport.map((g, gi) => `<h3>${gi + 1}. ${esc(g.title)}</h3><div class="card">${g.items.map((t, i) => {
    const k = gi + '-' + i, at = TR[k];
    return `<label class="chk ${at ? 'done' : ''}"><input type="checkbox" data-tr="${k}" ${at ? 'checked' : ''}><span>${esc(t)}${at ? ` <small class="muted">(${at})</small>` : ''}</span></label>`; }).join('')}</div>`).join('')}
  <button class="btn p" id="mk">📝 호송 기록 작성</button>`,
  after() {
    $$('[data-tr]').forEach(x => x.onchange = () => { const k = x.dataset.tr; if (x.checked) TR[k] = hm(); else delete TR[k]; render(true); });
    $('#mk').onclick = () => {
      const done = Object.entries(TR).map(([k, t]) => { const [g, i] = k.split('-'); return `${t} ${D.transport[g].items[i]}`; }).join('\n');
      newDraft({ hospital: '병원 호송', actions: done });
    };
  } });

V.records = (filter) => {
  const all = recs(); const list = filter === 'all' ? all : all.filter(r => !r.closed);
  return { title: '기록', tab: 'records', html: `
    <a class="btn p" href="#/record/new" style="margin:0 0 10px">＋ 새 기록</a>
    <div class="row" style="margin-bottom:10px"><a class="btn ${filter === 'all' ? 'o' : 'p'}" style="margin:0;padding:9px" href="#/records">진행 중 (${all.filter(r => !r.closed).length})</a>
      <a class="btn ${filter === 'all' ? 'p' : 'o'}" style="margin:0;padding:9px" href="#/records/all">전체 (${all.length})</a></div>
    ${list.length ? list.map(recItem).join('') : '<p class="muted">기록이 없습니다.</p>'}` };
};
function recItem(r) {
  return `<a class="rec ${isDue(r) ? 'over' : ''}" href="#/record/${r.id}">
    <div class="h"><span>${esc(r.room || '유치실 미기재')} ${esc(r.subject || '')}</span><span class="muted small">${fmt(r.complaintAt || r.createdAt)}</span></div>
    <div class="m">${esc(r.symptom || '증상 미기재')}</div>
    <div class="m">${pillLv(r.level)}${pillDec(r.decision)}${r.hospital && r.hospital !== '없음' ? `<span class="pill r">${esc(r.hospital)}</span>` : ''}${r.closed ? '<span class="pill">종결</span>' : ''}
    ${r.recheckAt && !r.closed ? `<span class="pill ${isDue(r) ? 'r' : ''}">⏰ ${fmt(r.recheckAt)}</span>` : ''}</div></a>`;
}

/* 기록 작성/수정 */
V.record = (id) => {
  let r;
  if (id === 'new' || !id) {
    r = Object.assign({ id: 'r' + Date.now().toString(36), createdAt: nowLocal(), complaintAt: nowLocal(), officer: settings.officer, obs: [], interview: [], triage: [] }, draft || {});
    if (draft && !r.symptom && r.triage.length) r.symptom = r.triage.join(', ');
    draft = null;
  } else {
    r = getRec(id);
    if (!r) return { title: '기록 없음', html: '<p>기록을 찾을 수 없습니다.</p>' };
  }
  const isNew = !getRec(r.id);
  const v = k => esc(r[k] ?? '');
  const inp = (k, label, type = 'text', ph = '') => `<div class="f"><label>${label}</label><input name="${k}" type="${type}" value="${v(k)}" placeholder="${ph}"></div>`;
  const ta = (k, label, ph = '') => `<div class="f"><label>${label}</label><textarea name="${k}" placeholder="${ph}">${v(k)}</textarea></div>`;
  const seg = (k, label, opts) => `<div class="f"><label>${label}</label><input type="hidden" name="${k}" value="${v(k)}"><div class="seg">${opts.map(([val, txt]) => `<button type="button" data-seg="${k}" data-v="${esc(val)}" class="${String(r[k] ?? '') === val ? 'on' : ''}">${esc(txt)}</button>`).join('')}</div></div>`;
  const vt = r.vitals || {};
  return { title: isNew ? '새 기록' : '기록 수정', tab: 'records', html: `
  <form id="rf" autocomplete="off">
    <fieldset><legend>대상 · 호소</legend>
      <div class="row">${inp('room', '유치실', 'text', '예: 3호실')}${inp('subject', '대상(이니셜·번호)', 'text', '실명 대신 이니셜')}</div>
      ${inp('complaintAt', '호소 일시', 'datetime-local')}
      ${ta('symptom', '호소 증상', '어디가, 언제부터, 어떻게')}
      ${inp('pain', '통증 정도 (0~10)', 'number')}
      ${seg('level', '선별 결과', [['1', '1단계'], ['2', '2단계'], ['3', '3단계'], ['', '미선별']])}
      ${r.triage && r.triage.length ? `<p class="small muted">체크된 증상: ${r.triage.map(esc).join(', ')}</p>` : ''}
    </fieldset>
    <fieldset><legend>상태 확인</legend>
      ${seg('conscious', '의식', [['명료', '명료'], ['기면/혼미', '기면·혼미'], ['무반응', '무반응']])}
      <div class="f"><label>측정값 (있으면)</label><div class="vit">
        <input name="v_bp" placeholder="혈압" value="${esc(vt.bp || '')}"><input name="v_pulse" placeholder="맥박" value="${esc(vt.pulse || '')}"><input name="v_temp" placeholder="체온" value="${esc(vt.temp || '')}">
        <input name="v_spo2" placeholder="산소포화도" value="${esc(vt.spo2 || '')}"><input name="v_glu" placeholder="혈당" value="${esc(vt.glu || '')}"></div></div>
      ${inp('history', '기저질환 · 알레르기')}
      <details><summary>문진 12항목 (${(r.interview || []).length}/12)</summary>
        ${D.interview.map((q, i) => `<label class="chk"><input type="checkbox" name="iv" value="${i}" ${(r.interview || []).includes(i) ? 'checked' : ''}><span>${esc(q)}</span></label>`).join('')}
      </details>
    </fieldset>
    <fieldset><legend>의약품</legend>
      ${inp('medStatus', '소지약 상태')}
      ${inp('medName', '약품명 / 성분')}
      <div class="row">${inp('dose', '용량·방법')}${inp('lastDose', '마지막 복용')}</div>
      ${inp('basis', '처방·약품 확인 근거')}
      ${inp('medic', '의료진/약사 성명 · 확인시간')}
      ${ta('medicOrder', '의료진 지시사항')}
      ${seg('decision', '결정', [['제공', '제공'], ['보류', '보류'], ['해당없음', '해당 없음']])}
      ${ta('reason', '보류 사유 / 대체 조치', '보류한 경우 반드시 기록')}
      <div class="row">${inp('takenAt', '실제 복용 시각', 'datetime-local')}${inp('nextDose', '다음 복용 예정', 'text', '예: 09:00 혈압약')}</div>
      ${ta('afterState', '복용 후 상태')}
    </fieldset>
    <fieldset><legend>조치 · 보고</legend>
      ${ta('actions', '조치 내용 (시각)')}
      ${seg('hospital', '진료·이송', [['없음', '없음'], ['의료상담', '의료상담'], ['병원 호송', '병원 호송'], ['119 이송', '119 이송']])}
      ${inp('reported', '보고 (대상·시각)', 'text', '예: 주무자 ○○○ 02:34')}
    </fieldset>
    <fieldset><legend>관찰 · 인계</legend>
      ${inp('recheckAt', '다음 재관찰 시각', 'datetime-local')}
      <div class="seg" style="display:flex;gap:6px;margin:-4px 0 12px">${[15, 30, 60, 120].map(m => `<button type="button" class="btn o" style="margin:0;padding:8px" data-plus="${m}">+${m}분</button>`).join('')}</div>
      ${(r.obs || []).length ? `<div class="f"><label>관찰 기록</label>${r.obs.map(o => `<div class="small">• ${fmt(o.at)} ${esc(o.note)}</div>`).join('')}</div>` : ''}
      ${ta('handover', '다음 근무자 인계사항')}
      ${inp('officer', '담당 경찰관')}
      <label class="chk"><input type="checkbox" name="closed" ${r.closed ? 'checked' : ''}><span>관찰 종료 (종결)</span></label>
    </fieldset>
    <button class="btn p" type="submit">💾 저장</button>
    ${isNew ? '' : `<a class="btn o" href="#/print/${r.id}">🖨 인쇄 / PDF</a><button type="button" class="btn o" id="del" style="color:var(--red)">삭제</button>`}
  </form>`,
    after() {
      const f = $('#rf');
      $$('[data-seg]').forEach(b => b.onclick = () => {
        const k = b.dataset.seg; $$(`[data-seg="${k}"]`).forEach(x => x.classList.remove('on')); b.classList.add('on');
        f.elements[k].value = b.dataset.v;
      });
      $$('[data-plus]').forEach(b => b.onclick = () => { f.elements.recheckAt.value = addMin(+b.dataset.plus); });
      f.onsubmit = e => {
        e.preventDefault();
        const o = Object.assign({}, r);
        ['room', 'subject', 'complaintAt', 'symptom', 'pain', 'level', 'conscious', 'history', 'medStatus', 'medName', 'dose', 'lastDose', 'basis', 'medic', 'medicOrder',
          'decision', 'reason', 'takenAt', 'nextDose', 'afterState', 'actions', 'hospital', 'reported', 'recheckAt', 'handover', 'officer'].forEach(k => o[k] = f.elements[k].value.trim());
        o.vitals = { bp: f.elements.v_bp.value, pulse: f.elements.v_pulse.value, temp: f.elements.v_temp.value, spo2: f.elements.v_spo2.value, glu: f.elements.v_glu.value };
        o.interview = $$('input[name="iv"]:checked', f).map(x => +x.value);
        o.closed = f.elements.closed.checked;
        if (o.decision === '보류' && !o.reason) { toast('보류 사유를 적어 주세요'); f.elements.reason.focus(); return; }
        if (o.officer && !settings.officer) { settings.officer = o.officer; saveSettings(); }
        upsert(o); toast('저장했습니다'); go('records');
      };
      const d = $('#del'); if (d) d.onclick = () => {
        if (d.dataset.ok) { saveRecs(recs().filter(x => x.id !== r.id)); toast('삭제했습니다'); go('records'); }
        else { d.dataset.ok = 1; d.textContent = '한 번 더 누르면 삭제됩니다'; }
      };
    } };
};

/* 인쇄용 기록 */
V.print = (id) => {
  const r = getRec(id); if (!r) return { title: '인쇄', html: '<p>기록 없음</p>' };
  const vt = r.vitals || {};
  const rows = [
    ['경찰서', settings.station], ['유치실 / 대상', `${r.room || ''} ${r.subject || ''}`], ['호소 일시', fmt(r.complaintAt)], ['호소 증상 · 통증', `${r.symptom || ''}${r.pain ? ` (통증 ${r.pain}/10)` : ''}`],
    ['선별 결과', r.level ? level[r.level][1] : ''], ['체크된 위험 증상', (r.triage || []).join(', ')], ['의식', r.conscious],
    ['측정값', [vt.bp && `혈압 ${vt.bp}`, vt.pulse && `맥박 ${vt.pulse}`, vt.temp && `체온 ${vt.temp}`, vt.spo2 && `SpO2 ${vt.spo2}`, vt.glu && `혈당 ${vt.glu}`].filter(Boolean).join(' · ')],
    ['기저질환 · 알레르기', r.history], ['문진 확인', `${(r.interview || []).length}/12 항목`], ['소지약 상태', r.medStatus], ['약품명 · 성분', r.medName], ['용량 · 방법', r.dose], ['마지막 복용', r.lastDose],
    ['확인 근거', r.basis], ['의료진/약사 · 확인시간', r.medic], ['의료진 지시', r.medicOrder], ['결정', r.decision], ['보류 사유 / 대체 조치', r.reason],
    ['실제 복용 시각', fmt(r.takenAt)], ['다음 복용 예정', r.nextDose], ['복용 후 상태', r.afterState], ['조치 내용', r.actions], ['진료 · 이송', r.hospital], ['보고', r.reported],
    ['관찰 기록', (r.obs || []).map(o => `${fmt(o.at)} ${o.note}`).join('\n')], ['다음 재관찰', fmt(r.recheckAt)], ['인계사항', r.handover], ['담당 경찰관', r.officer]
  ];
  return { title: '기록 인쇄', tab: 'records', html: `
    <button class="btn p no-print" onclick="window.print()">🖨 인쇄 / PDF로 저장</button>
    <h2>유치인 건강관리 및 의약품 제공 기록</h2>
    <table>${rows.map(([k, val]) => `<tr><th style="width:32%">${k}</th><td style="white-space:pre-wrap">${esc(val)}</td></tr>`).join('')}</table>
    <p class="small muted">작성 ${fmt(r.createdAt)} · 수정 ${fmt(r.updatedAt)}</p>
    <p style="margin-top:24px">확인자: ____________________ (서명)</p>` };
};

/* 관찰 */
V.observe = () => {
  const list = recs().filter(r => !r.closed).sort((a, b) => (a.recheckAt || '9').localeCompare(b.recheckAt || '9'));
  return { title: '경과 관찰', tab: 'observe', html: `
    <p class="muted small">재관찰 시간이 되면 화면 상단에 알림이 뜹니다(앱이 열려 있을 때). 상태가 나빠지면 즉시 <a href="#/triage">응급 선별</a>.</p>
    ${list.length ? list.map(r => `<div class="card ${isDue(r) ? 'rec over' : ''}" style="${isDue(r) ? 'padding:14px' : ''}">
      <div style="display:flex;justify-content:space-between"><b>${esc(r.room || '')} ${esc(r.subject || '')}</b><a href="#/record/${r.id}" class="small">기록 열기</a></div>
      <div class="small muted">${esc(r.symptom || '')} ${pillDec(r.decision)}</div>
      <div class="small" style="margin:4px 0">${r.recheckAt ? `⏰ 재관찰 <b style="${isDue(r) ? 'color:var(--red)' : ''}">${fmt(r.recheckAt)}</b>${isDue(r) ? ' — 시간 지남' : ''}` : '재관찰 시각 없음'}</div>
      ${(r.obs || []).slice(-2).map(o => `<div class="small muted">• ${fmt(o.at)} ${esc(o.note)}</div>`).join('')}
      <div class="f" style="margin:8px 0 0"><input data-on="${r.id}" placeholder="관찰 내용 (예: 수면 중, 호흡 양호)"></div>
      <div class="row" style="margin-top:6px">
        <select data-onext="${r.id}" style="border:1px solid var(--line);border-radius:10px;padding:10px;background:var(--card)">
          <option value="30">30분 후</option><option value="60" selected>1시간 후</option><option value="120">2시간 후</option><option value="15">15분 후</option><option value="0">종결</option></select>
        <button class="btn p" style="margin:0" data-osave="${r.id}">관찰 저장</button></div>
    </div>`).join('') : '<p class="muted">관찰 중인 기록이 없습니다.</p>'}` ,
    after() {
      $$('[data-osave]').forEach(b => b.onclick = () => {
        const id = b.dataset.osave, r = getRec(id); const note = $(`[data-on="${id}"]`).value.trim() || '이상 없음';
        const m = +$(`[data-onext="${id}"]`).value;
        r.obs = r.obs || []; r.obs.push({ at: nowLocal(), note });
        if (m) r.recheckAt = addMin(m); else { r.closed = true; r.recheckAt = ''; }
        notified.delete(id); upsert(r); toast('관찰 기록 저장'); render(true);
      });
    } };
};

/* 인계 */
V.handover = () => {
  const list = recs().filter(r => !r.closed);
  return { title: '근무 인계', tab: 'handover', html: `
    <button class="btn p no-print" onclick="window.print()" style="margin-top:0">🖨 인계서 출력</button>
    <h2>근무 인계서 <small class="muted">${fmt(nowLocal())}</small></h2>
    ${settings.station ? `<p class="muted">${esc(settings.station)}</p>` : ''}
    <div class="alert ${list.length ? 'a' : 'g'}"><b class="t">관찰 중 ${list.length}명</b></div>
    ${list.map(r => `<div class="card">
      <b>${esc(r.room || '')} ${esc(r.subject || '')}</b> ${pillLv(r.level)}${pillDec(r.decision)}
      <div class="small">증상: ${esc(r.symptom || '')}</div>
      ${r.medName ? `<div class="small">약: ${esc(r.medName)} ${r.takenAt ? `(복용 ${fmt(r.takenAt)})` : ''}</div>` : ''}
      ${r.decision === '보류' ? `<div class="small">보류 사유: ${esc(r.reason)}</div>` : ''}
      ${r.nextDose ? `<div class="small"><b>💊 다음 복용 예정: ${esc(r.nextDose)}</b></div>` : ''}
      ${r.hospital && r.hospital !== '없음' ? `<div class="small">진료·이송: ${esc(r.hospital)}</div>` : ''}
      ${(r.obs || []).length ? `<div class="small">최근 관찰: ${fmt(r.obs[r.obs.length - 1].at)} ${esc(r.obs[r.obs.length - 1].note)}</div>` : ''}
      <div class="small">⏰ 다음 재관찰: <b>${fmt(r.recheckAt) || '미정'}</b></div>
      ${r.handover ? `<div class="small"><b>인계:</b> ${esc(r.handover)}</div>` : ''}
    </div>`).join('')}
    <p style="margin-top:20px">인계자: ______________ &nbsp; 인수자: ______________</p>` };
};

V.stock = () => ({ title: '상비약 기준', tab: 'home', html: `
  ${D.REVIEWED ? '' : `<div class="alert a small"><b>의사·약사 검토 전 후보 목록입니다.</b> 경찰관에게 독자적인 투약 권한을 주는 목록이 아닙니다. 검토 후 확정하세요.</div>`}
  <table><tr><th>분류</th><th>성분·종류</th><th>주의사항</th></tr>${D.stock.map(s => `<tr><td>${esc(s.cat)}</td><td>${esc(s.item)}</td><td>${esc(s.caution)}</td></tr>`).join('')}</table>
  <h3>⛔ 독자적으로 제공하지 않을 약</h3>
  <table><tr><th>약</th><th>이유</th></tr>${D.noSolo.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.reason)}</td></tr>`).join('')}</table>
  <p class="small">${esc(D.noSoloNote)}</p>
  <h3>비치 권장 장비</h3><p class="small">${D.equipment.map(esc).join(' · ')}</p>
  <p class="small muted">측정값이 정상이라는 이유만으로 응급질환을 배제하지 마세요.</p>` });

V.refs = () => ({ title: '근거 · 참고', tab: 'home', html: `
  <h3>피의자 유치 및 호송 규칙 (관련 내용)</h3>
  <table><tr><th>규정</th><th>주요 내용</th></tr>${D.law.map(l => `<tr><td>${esc(l.a)}</td><td>${esc(l.d)}</td></tr>`).join('')}</table>
  <p class="small muted">조문 번호와 최신 내용은 국가법령정보센터에서 확인하세요.</p>
  <h3>확인용 사이트</h3>
  ${D.refs.map(r => `<a class="tile" target="_blank" rel="noopener" href="${esc(r.url)}"><div class="ic">🔗</div><div><b>${esc(r.name)}</b><span>${esc(r.use)}</span></div></a>`).join('')}
  <div class="alert b small">유치인 개인정보·건강정보를 외부 사이트나 AI 서비스에 입력하지 마세요.</div>` });

V.a4 = () => ({ title: 'A4 응급대응 요약표', tab: 'home', html: `
  <button class="btn p no-print" onclick="window.print()" style="margin-top:0">🖨 인쇄 (근무석 부착용)</button>
  <div class="a4">
    <h1>유치장 응급대응 요약표 ${settings.station ? '· ' + esc(settings.station) : ''}</h1>
    <p class="small">${D.REVIEWED ? esc(D.reviewInfo) : '※ 의료진 검토 전 초안'}</p>
    <div class="alert r"><b class="t">아래 중 하나라도 → 즉시 119 · 약 제공/결재 대기 금지</b>
      <ul>${D.triage.l1.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
    <div class="cols">
      <div class="card"><h3>2단계 · 신속 의료진 상담</h3><ul class="small">${D.triage.l2.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
      <div class="card"><h3>소지약 처리</h3><ul class="small">${D.medStatus.map(m => `<li>${esc(m.label)} → <b>${esc(m.title)}</b></li>`).join('')}</ul></div>
      <div class="card"><h3>투약 전 7가지 확인</h3><ul class="small">${D.check7.map(c => `<li><b>${esc(c.k)}</b> ${esc(c.q)}</li>`).join('')}</ul></div>
      <div class="card"><h3>절대 하지 말 것</h3><ul class="small">
        <li>응급 증상인데 약만 주고 방치</li><li>경련 중 입에 물건 넣기·강제로 누르기</li><li>음독 의심 시 강제로 구토시키기</li>
        <li>의식 흐린 사람에게 음식·물·약</li><li>금단 떨림을 단순 주취로 치부, 수면제·안정제 임의 제공</li><li>"꾀병" 단정, 이전 호소 이유로 조치 생략</li><li>약을 주지 않고 사유 미기록</li></ul></div>
    </div>
    <div class="card"><h3>연락처</h3><p class="small">119 · ${settings.contacts.map(c => `${esc(c.name)} ${esc(c.tel || '__________')}`).join(' · ')}</p></div>
  </div>` });

V.settings = () => ({ title: '설정', tab: 'home', html: `
  <form id="sf">
    <fieldset><legend>기본</legend>
      <div class="f"><label>경찰서 / 유치장 이름</label><input name="station" value="${esc(settings.station)}"></div>
      <div class="f"><label>기본 담당 경찰관</label><input name="officer" value="${esc(settings.officer)}"></div>
      <div class="f"><label>화면 테마</label><select name="theme">${[['auto', '자동'], ['light', '밝게'], ['dark', '어둡게(야간)']].map(([v, t]) => `<option value="${v}" ${settings.theme === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="f"><label>종결 기록 보관 기간(일) — 지나면 자동 삭제</label><input name="retentionDays" type="number" min="1" value="${esc(settings.retentionDays)}"></div>
    </fieldset>
    <fieldset><legend>연락처</legend>
      ${settings.contacts.map((c, i) => `<div class="row"><div class="f"><input data-cn="${i}" value="${esc(c.name)}" placeholder="이름"></div><div class="f"><input data-ct="${i}" type="tel" value="${esc(c.tel)}" placeholder="전화번호"></div></div>`).join('')}
      <button type="button" class="btn o" id="addc" style="margin-top:0">＋ 연락처 추가</button>
    </fieldset>
    <button class="btn p" type="submit">💾 설정 저장</button>
  </form>
  <h3>알림</h3>
  <button class="btn o" id="notif">🔔 재관찰 알림 허용 ${'Notification' in window ? `(현재: ${Notification.permission === 'granted' ? '허용됨' : Notification.permission === 'denied' ? '차단됨' : '미설정'})` : '(미지원)'}</button>
  <p class="small muted">알림은 앱(브라우저)이 열려 있을 때 동작합니다. 근무 중에는 앱을 열어 두세요.</p>
  <h3>데이터</h3>
  <button class="btn o" id="exp">⬇ 기록 백업 파일로 내보내기</button>
  <button class="btn o" id="wipe" style="color:var(--red)">🗑 이 기기의 모든 기록 삭제</button>
  <h3>휴대폰 홈 화면에 추가</h3>
  <p class="small">안드로이드(크롬): 메뉴 ⋮ → <b>홈 화면에 추가</b> / 아이폰(사파리): 공유 □↑ → <b>홈 화면에 추가</b></p>
  <p class="small muted">앱 버전 ${APP_VERSION} · 매뉴얼 ${esc(D.version)} ${D.REVIEWED ? '· ' + esc(D.reviewInfo) : '· 의료진 검토 전 초안'}</p>`,
  after() {
    const f = $('#sf');
    $('#addc').onclick = () => { collect(); settings.contacts.push({ name: '', tel: '' }); render(true); };
    const collect = () => {
      settings.station = f.elements.station.value.trim(); settings.officer = f.elements.officer.value.trim();
      settings.theme = f.elements.theme.value; settings.retentionDays = Math.max(1, +f.elements.retentionDays.value || 7);
      settings.contacts = settings.contacts.map((c, i) => ({ name: $(`[data-cn="${i}"]`).value.trim(), tel: $(`[data-ct="${i}"]`).value.trim() }));
    };
    f.onsubmit = e => { e.preventDefault(); collect(); settings.contacts = settings.contacts.filter(c => c.name || c.tel); saveSettings(); applyTheme(); toast('저장했습니다'); render(true); };
    $('#notif').onclick = async () => { if ('Notification' in window) { await Notification.requestPermission(); render(true); } };
    $('#exp').onclick = () => {
      const blob = new Blob([JSON.stringify({ exportedAt: nowLocal(), records: recs() }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `유치인기록_${nowLocal().replace(/[:T]/g, '')}.json`; a.click();
    };
    const w = $('#wipe'); w.onclick = () => {
      if (w.dataset.ok) { saveRecs([]); toast('모든 기록을 삭제했습니다'); render(true); }
      else { w.dataset.ok = 1; w.textContent = '한 번 더 누르면 모든 기록이 삭제됩니다'; }
    };
  } });

/* ───── 라우터 · 레이아웃 ───── */
function go(p) { location.hash = '#/' + p; }
const TABS = [['home', '', '🏠', '홈'], ['triage', 'triage', '🚨', '선별'], ['records', 'records', '📝', '기록'], ['observe', 'observe', '⏰', '관찰'], ['handover', 'handover', '🔁', '인계']];

function render(keep) {
  const y = window.scrollY;
  clearInterval(timerH); timerStart = null;
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const name = parts[0] || '';
  const view = (V[name] || V[''])(decodeURIComponent(parts[1] || ''));
  const due = recs().filter(isDue).length;
  document.title = view.title + ' · 유치인 응급대응';
  $("#root").innerHTML = `
    <div class="top"><div class="bar">
      ${view.home ? '' : `<button class="back" aria-label="뒤로" id="back">‹</button>`}
      <h1>${esc(view.title)}</h1><a class="call119" href="tel:119">📞 119</a></div>
      ${D.REVIEWED ? '' : '<div class="draft">의료진 검토 전 초안 — 판단이 어려우면 119·의료진에게</div>'}
      <div id="duewrap">${dueBar(due, name)}</div></div>
    <main>${view.html}</main>
    <nav class="tabs">${TABS.map(([k, h, ic, t]) => `<a href="#/${h}" class="${view.tab === k ? 'on' : ''}"><b>${ic}</b>${t}${k === 'observe' && due ? `<span class="cnt">${due}</span>` : ''}</a>`).join('')}</nav>`;
  const b = $('#back'); if (b) b.onclick = () => history.length > 1 ? history.back() : go('');
  view.after && view.after();
  window.scrollTo(0, keep === true ? y : 0);
}
const dueBar = (n, page) => n && page !== 'observe' ? `<a class="duebar" href="#/observe">⏰ 재관찰 시간이 지난 유치인 ${n}명 — 확인하기</a>` : '';

/* 재관찰 알림 (30초마다) */
const notified = new Set();
function checkDue() {
  const due = recs().filter(isDue);
  const w = $('#duewrap'); const page = location.hash.replace(/^#\/?/, '').split('/')[0];
  if (w) w.innerHTML = dueBar(due.length, page);
  const fresh = due.filter(r => !notified.has(r.id));
  if (!fresh.length) return;
  fresh.forEach(r => notified.add(r.id));
  if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
  const msg = fresh.map(r => `${r.room || ''} ${r.subject || ''}`.trim() || '유치인').join(', ') + ' 재관찰 시간입니다';
  toast('⏰ ' + msg);
  if ('Notification' in window && Notification.permission === 'granted') {
    const opt = { body: msg, tag: 'recheck', renotify: true, icon: 'icons/icon-192.png' };
    navigator.serviceWorker?.ready.then(reg => reg.showNotification('재관찰 알림', opt)).catch(() => new Notification('재관찰 알림', opt));
  }
}

function applyTheme() {
  const t = settings.theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : settings.theme;
  document.documentElement.dataset.theme = t;
}

/* 시작 */
applyTheme();
purgeOld();
window.addEventListener('hashchange', () => render());
document.addEventListener('click', e => { const g = e.target.closest('[data-go]'); if (g) go(g.dataset.go); });
render();
setInterval(checkDue, 30000); setTimeout(checkDue, 1500);
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();

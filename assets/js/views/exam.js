/**
 * Thi thử giữa kì / cuối kì.
 * Đề gồm nhiều phần (trắc nghiệm, trả lời ngắn, vận dụng), có đồng hồ đếm ngược,
 * chỉ chấm khi nộp bài hoặc khi hết giờ. Cấu trúc đề khai báo trong data/<môn>/index.json (khoá "exam").
 */
import { mathHtml, mathBlock, escapeHtml } from '../math.js';
import { isCorrect, formatAnswer, shuffle, shuffleChoices } from '../grade.js';
import { saveResult } from '../store.js';

const LEVEL_LABEL = { nb: 'Nhận biết', th: 'Thông hiểu', vd: 'Vận dụng' };
const KEYS = ['A', 'B', 'C', 'D'];
const TYPE_OF_SET = { mc: 'multiple-choice', short: 'short-answer' };

let session = null;
let timerId = null;

export function hasSession() { return session !== null; }
export function sessionSubject() { return session ? session.subjectId : null; }

export function clearSession() {
  session = null;
  if (timerId) { clearInterval(timerId); timerId = null; }
}

const fmt = (n) => (Math.round(n * 100) / 100).toString().replace('.', ',');
const clock = (sec) => {
  const s = Math.max(0, Math.round(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

/* ==========================================================================
   Dựng đề
   ========================================================================== */

/** Lấy ngẫu nhiên n câu, chia đều giữa các chương để đề phủ rộng phạm vi. */
function pickBalanced(pool, n, chapters) {
  const byChapter = new Map(chapters.map((c) => [c, []]));
  shuffle(pool).forEach((q) => { if (byChapter.has(q.chapter)) byChapter.get(q.chapter).push(q); });
  const lanes = shuffle([...byChapter.values()].filter((l) => l.length));
  const out = [];
  while (out.length < n && lanes.some((l) => l.length)) {
    for (const lane of lanes) {
      if (out.length >= n) break;
      if (lane.length) out.push(lane.pop());
    }
  }
  return out;
}

export function buildPaper(ctx, paper) {
  const { exam } = ctx.index;
  const used = new Set();
  const questions = [];
  const partSummary = [];

  for (const part of exam.parts) {
    const take = (setId, levels, need) => {
      const src = ctx.sets[setId]?.questions || [];
      const pool = src.filter((q) => paper.chapters.includes(q.chapter)
        && levels.includes(q.level) && !used.has(`${setId}:${q.id}`));
      return pickBalanced(pool, need, paper.chapters).map((q) => ({ q, setId }));
    };

    let picked = take(part.set, part.levels, part.count);
    // Thiếu câu thì bù từ bộ khác cùng mức độ (ví dụ câu vận dụng dạng trắc nghiệm).
    for (const alt of part.fallbackSets || []) {
      if (picked.length >= part.count) break;
      picked = picked.concat(take(alt, part.levels, part.count - picked.length));
    }

    const each = part.points / Math.max(picked.length, 1);
    picked.forEach(({ q, setId }) => {
      used.add(`${setId}:${q.id}`);
      const type = TYPE_OF_SET[setId];
      const item = type === 'multiple-choice' ? shuffleChoices(q) : { ...q };
      questions.push({ ...item, type, partId: part.id, points: each });
    });
    partSummary.push({ id: part.id, title: part.title, count: picked.length, wanted: part.count, points: part.points });
  }

  return { questions, partSummary };
}

/* ==========================================================================
   1. Trang chọn đề
   ========================================================================== */

export function renderExamSetup(ctx) {
  const { exam } = ctx.index;
  if (!exam) {
    return `<div class="empty"><h2>Môn này chưa có chế độ thi thử</h2>
      <p>Hiện hỗ trợ Toán 10, Vật lí 10, Hóa học 10. <a href="#/luyen-tap">Sang phần luyện tập</a></p></div>`;
  }
  const chapterName = (id) => {
    const ch = ctx.index.chapters.find((c) => c.id === id);
    return ch ? `Chương ${ch.roman}` : id;
  };
  const cards = exam.papers.map((p, i) => `
    <label class="opt-card${i === 0 ? ' selected' : ''}" data-paper-card="${p.id}">
      <input type="radio" name="paper" value="${p.id}" ${i === 0 ? 'checked' : ''}>
      <span>
        <strong>${p.title}</strong>
        <small>${p.chapters.map(chapterName).join(', ')}</small>
      </span>
    </label>`).join('');
  const total = exam.parts.reduce((s, p) => s + p.count, 0);
  const rows = exam.parts.map((p) => `<dt>${p.title}</dt><dd>${p.count} câu · ${fmt(p.points)}đ</dd>`).join('');

  return `
    <div class="page-head">
      <h1>Thi thử giữa kì / cuối kì</h1>
      <p class="sub">${exam.note}</p>
    </div>
    <form class="setup-grid" id="exam-form">
      <div class="field">
        <span class="field-label">Chọn đề</span>
        <div class="opt-cards">${cards}</div>
        <p class="hint">Mỗi lần bấm bắt đầu, hệ thống ghép một đề mới từ ngân hàng câu hỏi, chia đều theo các chương trong phạm vi.</p>
      </div>
      <aside class="summary-panel">
        <h3>Cấu trúc đề</h3>
        <dl>
          <dt>Thời gian</dt><dd>${exam.durationMin} phút</dd>
          <dt>Tổng số câu</dt><dd>${total}</dd>
          ${rows}
          <dt>Thang điểm</dt><dd>10</dd>
        </dl>
        <button class="btn btn-primary" type="submit">Bắt đầu làm bài</button>
        <p class="hint" style="margin:10px 0 0">Hết giờ hệ thống tự nộp bài. Không hiện đáp án trong lúc làm.</p>
      </aside>
    </form>`;
}

export function bindExamSetup(ctx, root) {
  const form = root.querySelector('#exam-form');
  if (!form) return;
  form.addEventListener('change', () => {
    form.querySelectorAll('[data-paper-card]').forEach((c) => {
      c.classList.toggle('selected', c.querySelector('input').checked);
    });
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const paperId = form.querySelector('input[name="paper"]:checked').value;
    const paper = ctx.index.exam.papers.find((p) => p.id === paperId);
    const { questions, partSummary } = buildPaper(ctx, paper);
    if (!questions.length) return;
    const now = Date.now();
    clearSession();
    session = {
      subjectId: ctx.subject.id,
      paper,
      exam: ctx.index.exam,
      questions,
      partSummary,
      responses: questions.map(() => null),
      current: 0,
      startedAt: now,
      endsAt: now + ctx.index.exam.durationMin * 60 * 1000,
      finished: false,
      finishedAt: null,
      timedOut: false
    };
    location.hash = '#/thi-thu/lam-bai';
  });
}

/* ==========================================================================
   2. Trang làm bài
   ========================================================================== */

export function renderExamQuiz() {
  const s = session;
  return `
    <div class="quiz-layout">
      <div>
        <div class="quiz-bar">
          <span class="q-pos" data-pos></span>
          <span class="badge badge-accent">${s.paper.title}</span>
          <span class="badge" data-part-badge></span>
          <span class="spacer"></span>
          <span class="badge exam-timer" data-timer>--:--</span>
        </div>
        <div class="progress"><span data-progress></span></div>
        <div id="q-area"></div>
      </div>
      <aside class="q-nav">
        <h3>Danh sách câu</h3>
        <div id="q-grid-wrap"></div>
        <button class="btn btn-primary btn-sm" style="width:100%;margin-top:14px" data-submit type="button">Nộp bài</button>
        <button class="btn btn-sm btn-ghost" style="width:100%;margin-top:8px" data-quit type="button">Thoát, bỏ bài</button>
      </aside>
    </div>`;
}

function choicesHtml(q, response) {
  return `<div class="choices">${q.choices.map((c, i) => `
    <button type="button" class="choice${i === response ? ' selected' : ''}" data-choice="${i}">
      <span class="key">${KEYS[i]}</span><span>${mathBlock(c)}</span>
    </button>`).join('')}</div>`;
}

function shortHtml(q, response) {
  return `<div class="answer-input">
    <input type="text" data-answer inputmode="decimal" autocomplete="off" placeholder="Nhập đáp số…" value="${escapeHtml(response ?? '')}">
    ${q.unit ? `<span class="unit">${mathHtml(q.unit)}</span>` : ''}
  </div>
  <p class="hint" style="margin:10px 0 0;color:var(--text-muted);font-size:13.5px">Đáp án là một số. Có thể nhập 7,5 hoặc 7.5.${
    q.tolerance ? ` Chấp nhận sai số ±${String(q.tolerance).replace('.', ',')}.` : ''}</p>`;
}

const answered = (r) => r !== null && r !== '';

function paintExam(root) {
  const s = session;
  const q = s.questions[s.current];
  const part = s.exam.parts.find((p) => p.id === q.partId);
  const done = s.responses.filter(answered).length;

  root.querySelector('[data-pos]').textContent = `Câu ${s.current + 1} / ${s.questions.length}`;
  root.querySelector('[data-part-badge]').textContent = part.title.split('.')[0];
  root.querySelector('[data-progress]').style.width = `${(done / s.questions.length) * 100}%`;

  root.querySelector('#q-area').innerHTML = `
    <div class="q-card">
      <div class="q-meta">
        <span class="badge badge-accent">Câu ${s.current + 1}</span>
        <span class="badge">${fmt(q.points)} điểm</span>
      </div>
      <p class="hint" style="margin:0 0 8px;color:var(--text-muted);font-size:13.5px">${part.title}</p>
      <div class="q-text">${mathBlock(q.question)}</div>
      ${q.type === 'multiple-choice' ? choicesHtml(q, s.responses[s.current]) : shortHtml(q, s.responses[s.current])}
      <div class="quiz-actions">
        <button class="btn" data-prev type="button" ${s.current === 0 ? 'disabled' : ''}>← Câu trước</button>
        <button class="btn" data-next type="button" ${s.current === s.questions.length - 1 ? 'disabled' : ''}>Câu sau →</button>
        <span class="spacer"></span>
        <span style="color:var(--text-muted);font-size:14px">Đã trả lời ${done}/${s.questions.length}</span>
      </div>
    </div>`;

  root.querySelector('#q-grid-wrap').innerHTML = s.exam.parts.map((p) => {
    const dots = s.questions.map((qq, i) => ({ qq, i })).filter(({ qq }) => qq.partId === p.id).map(({ i }) => {
      const cls = ['q-dot'];
      if (answered(s.responses[i])) cls.push('answered');
      if (i === s.current) cls.push('current');
      return `<button type="button" class="${cls.join(' ')}" data-goto="${i}">${i + 1}</button>`;
    }).join('');
    return dots ? `<div class="part-label">${p.title.split('.')[0]}</div><div class="q-grid">${dots}</div>` : '';
  }).join('');

  bindArea(root);
}

function goTo(root, i) {
  session.current = Math.max(0, Math.min(i, session.questions.length - 1));
  paintExam(root);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function bindArea(root) {
  const s = session;
  root.querySelectorAll('[data-choice]').forEach((b) => b.addEventListener('click', () => {
    s.responses[s.current] = Number(b.dataset.choice);
    paintExam(root);
  }));
  const input = root.querySelector('[data-answer]');
  if (input) {
    input.addEventListener('input', () => {
      s.responses[s.current] = input.value;
      // Cập nhật ô trạng thái mà không vẽ lại (giữ con trỏ trong ô nhập).
      const dot = root.querySelector(`[data-goto="${s.current}"]`);
      if (dot) dot.classList.toggle('answered', answered(input.value.trim()));
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); goTo(root, s.current + 1); }
    });
    input.focus();
  }
  root.querySelector('[data-prev]')?.addEventListener('click', () => goTo(root, s.current - 1));
  root.querySelector('[data-next]')?.addEventListener('click', () => goTo(root, s.current + 1));
  root.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => goTo(root, Number(b.dataset.goto))));
}

function finish(timedOut) {
  const s = session;
  if (!s || s.finished) return;
  s.finished = true;
  s.timedOut = timedOut;
  s.finishedAt = Math.min(Date.now(), s.endsAt);
  if (timerId) { clearInterval(timerId); timerId = null; }

  const score = s.questions.reduce((sum, q, i) => sum + (isCorrect(q, q.type, s.responses[i]) ? q.points : 0), 0);
  s.score = Math.round(score * 100) / 100;
  saveResult(s.subjectId, {
    setId: `exam-${s.paper.id}`,
    setTitle: `Thi thử ${s.paper.title}`,
    chapters: 'Đề thi thử',
    total: s.questions.length,
    correct: s.questions.filter((q, i) => isCorrect(q, q.type, s.responses[i])).length,
    ratio: s.score / 10,
    score: s.score,
    at: Date.now()
  });
  location.hash = '#/thi-thu/ket-qua';
}

export function bindExamQuiz(ctx, root) {
  const s = session;
  paintExam(root);

  const timerEl = root.querySelector('[data-timer]');
  const tick = () => {
    if (!timerEl.isConnected) { clearInterval(timerId); timerId = null; return; }
    const left = (s.endsAt - Date.now()) / 1000;
    timerEl.textContent = clock(left);
    timerEl.classList.toggle('low', left <= 300);
    if (left <= 0) {
      alert('Hết giờ làm bài. Hệ thống sẽ nộp bài của bạn.');
      finish(true);
    }
  };
  if (timerId) clearInterval(timerId);
  tick();
  timerId = setInterval(tick, 1000);

  root.querySelector('[data-quit]').addEventListener('click', () => {
    if (confirm('Thoát và bỏ bài làm hiện tại? Bài sẽ không được chấm.')) {
      clearSession();
      location.hash = '#/thi-thu';
    }
  });
  root.querySelector('[data-submit]').addEventListener('click', () => {
    const left = s.responses.filter((r) => !answered(r)).length;
    if (left > 0 && !confirm(`Còn ${left} câu chưa trả lời. Nộp bài luôn?`)) return;
    finish(false);
  });
}

/* ==========================================================================
   3. Trang kết quả
   ========================================================================== */

function reviewHtml(q, i, response, ok) {
  const given = q.type === 'multiple-choice'
    ? (Number.isInteger(response) ? `${KEYS[response]}. ${mathBlock(q.choices[response])}` : '<em>chưa trả lời</em>')
    : (answered(response) ? mathBlock(String(response)) : '<em>chưa trả lời</em>');
  return `
    <article class="review-item ${ok ? 'is-right' : 'is-wrong'}" data-state="${ok ? 'right' : 'wrong'}">
      <div class="r-head">
        <span class="num">Câu ${i + 1}</span>
        <span class="badge ${ok ? 'badge-ok' : 'badge-bad'}">${ok ? `Đúng +${fmt(q.points)}đ` : 'Sai 0đ'}</span>
        ${q.level ? `<span class="badge">${LEVEL_LABEL[q.level] || q.level}</span>` : ''}
      </div>
      <div class="r-q">${mathBlock(q.question)}</div>
      <p class="r-line"><span class="lbl">Bạn trả lời:</span> ${given}</p>
      <p class="r-line"><span class="lbl">Đáp án:</span> <strong>${mathBlock(formatAnswer(q, q.type))}</strong></p>
      ${q.explanation ? `<div class="r-exp"><strong>Lời giải.</strong> ${mathBlock(q.explanation)}</div>` : ''}
    </article>`;
}

export function renderExamResult() {
  const s = session;
  if (!s || !s.finished) {
    return '<div class="empty"><h2>Chưa có bài thi</h2><p><a href="#/thi-thu">Chọn đề thi thử</a></p></div>';
  }
  const rows = s.questions.map((q, i) => ({ q, i, ok: isCorrect(q, q.type, s.responses[i]) }));
  const usedSec = (s.finishedAt - s.startedAt) / 1000;
  const parts = s.exam.parts.map((p) => {
    const mine = rows.filter((r) => r.q.partId === p.id);
    const got = mine.filter((r) => r.ok).reduce((sum, r) => sum + r.q.points, 0);
    const max = mine.reduce((sum, r) => sum + r.q.points, 0);
    return `<tr><td>${p.title}</td><td>${mine.filter((r) => r.ok).length}/${mine.length}</td><td>${fmt(got)}/${fmt(max)}</td></tr>`;
  }).join('');
  const wrong = rows.filter((r) => !r.ok).length;

  const shortage = s.partSummary.filter((p) => p.count < p.wanted)
    .map((p) => `${p.title.split('.')[0]}: ${p.count}/${p.wanted} câu`).join('; ');
  const maxPts = rows.reduce((sum, r) => sum + r.q.points, 0);

  return `
    <div class="score-card">
      <div class="eyebrow">Thi thử ${s.paper.title}${s.timedOut ? ' · hết giờ tự nộp' : ''}</div>
      <div class="big">${fmt(s.score)}<span style="font-size:22px"> / 10</span></div>
      <p class="pct">Đúng ${rows.length - wrong}/${rows.length} câu · thời gian làm ${clock(usedSec)} / ${s.exam.durationMin}:00</p>
      <div class="btn-row" style="justify-content:center">
        <a class="btn btn-primary" href="#/thi-thu">Thi đề khác</a>
        <a class="btn" href="#/ly-thuyet">Xem lại lý thuyết</a>
      </div>
    </div>
    <table class="exam-table">
      <thead><tr><th>Phần</th><th>Số câu đúng</th><th>Điểm</th></tr></thead>
      <tbody>${parts}</tbody>
    </table>
    ${shortage ? `<p class="hint">Ngân hàng chưa đủ câu cho: ${shortage}. Điểm tối đa của đề này là ${fmt(maxPts)}đ.</p>` : ''}
    <h2>Xem lại từng câu</h2>
    <div class="filter-tabs" data-filters>
      <button class="active" data-filter="all">Tất cả (${rows.length})</button>
      <button data-filter="wrong">Câu sai (${wrong})</button>
      <button data-filter="right">Câu đúng (${rows.length - wrong})</button>
    </div>
    <div id="review-list">${rows.map((r) => reviewHtml(r.q, r.i, s.responses[r.i], r.ok)).join('')}</div>`;
}

export function bindExamResult(ctx, root) {
  const tabs = root.querySelector('[data-filters]');
  if (!tabs) return;
  tabs.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
    root.querySelectorAll('.review-item').forEach((item) => {
      item.style.display = (btn.dataset.filter === 'all' || item.dataset.state === btn.dataset.filter) ? '' : 'none';
    });
  });
}

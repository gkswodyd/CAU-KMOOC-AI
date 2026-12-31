import { FocusTracker } from "./focus.js?v=9";
import { helperAnswer, professorQuestion } from "./helper.js?v=9";
import { Narrator, koreanVoices, splitSentences } from "./voice.js?v=9";
import * as Rec from "./records.js?v=9";

const $ = (id) => document.getElementById(id);
const C = window.COURSE;
const CFG = window.CONFIG;
C.quiz.forEach((q, i) => (q.id = i));

// 강의 구간별 시작 시각 계산 (길이가 없으면 내레이션 길이로 자동: 초당 약 6.5자)
let acc = 0;
const SEGS = C.segments.map((s, i) => {
  const duration = s.duration || Math.max(6, Math.ceil(s.narration.length / 6.5));
  const seg = { ...s, duration, index: i, start: acc };
  acc += duration;
  seg.end = acc;
  // 문장별 시간 구간(글자 수 비례) — 자막과 음성 진행을 맞추는 데 사용
  seg.sentences = splitSentences(s.narration);
  let c = 0;
  seg.win = seg.sentences.map((t) => {
    const a = c;
    c += t.length;
    return [(a / s.narration.length) * duration, (c / s.narration.length) * duration];
  });
  return seg;
});
const sentenceAt = (seg, t) => Math.max(0, seg.win.findIndex(([, b]) => t - seg.start < b));
const TOTAL = acc;

const DROWSY_SEC = 1.2; // 눈 감김 지속 시간 → 졸음
const AWAY_SEC = 1.5; // 시선 이탈 지속 시간 → 이탈
const RECOVER_SEC = 0.6; // 다시 집중으로 인정되는 시간
const SKIPPED = -1; // focusLog: 건너뛴 초
const VOICE_KEY = "kmooc-voice";

const params = new URLSearchParams(location.search);
const rival = params.get("vs") && params.get("s")
  ? { name: params.get("vs").slice(0, 12), score: Math.max(0, Math.min(9999, parseInt(params.get("s"), 10) || 0)) }
  : null;

const G = {
  t: 0,
  playing: false,
  paused: false,
  speed: 1,
  hp: 100,
  segIndex: -1,
  focusLog: new Array(Math.ceil(TOTAL)).fill(null), // null=미기록, -1=건너뜀, 0~100=집중도
  events: [], // { t, type: 'drowsy' | 'away', seg }
  hintsLeft: CFG.hintCards,
  hintsUsed: 0,
  chat: [],
  badKind: null,
  badSince: 0,
  goodSince: 0,
  episode: null,
  nextAmbush: 15 + Math.random() * 10,
  ambush: null,
  boss: null,
};

const tracker = new FocusTracker();
const narrator = new Narrator();
// 음성이 강의 진행을 이끈다: 문장이 시작되면 시계를 그 문장 시작으로, 구간 낭독이 끝나면 구간 끝으로
narrator.onSentence = (seg, idx) => {
  if (seg.index !== G.segIndex) return;
  G.t = Math.max(G.t, seg.start + seg.win[idx][0]);
  $("subtitle").textContent = seg.sentences[idx];
};
narrator.onDone = (seg) => {
  if (seg.index === G.segIndex) G.t = Math.max(G.t, seg.end);
};
const video = CFG.videoSrc ? $("lecture-video") : null;
const data = Rec.getData();

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const num = (n) => Math.round(n).toLocaleString("ko-KR");
const segAt = (t) => SEGS.find((s) => t < s.end) || SEGS[SEGS.length - 1];
const segById = (id) => SEGS.find((s) => s.id === id);
const lab = (s) => s.label || `${s.index + 1}`;
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

function show(id) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("active", s.id === id));
  window.scrollTo(0, 0);
}

let toastTimer;
function toast(msg, ms = 2000) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

// ───────────────── 인트로 ─────────────────
$("course-title").textContent = C.title;
$("lecture-len").textContent = TOTAL < 90 ? `${TOTAL}초` : `${Math.round(TOTAL / 60)}분`;
$("hint-max").textContent = CFG.hintCards;
$("nickname").value = data.nickname || "";
$("nickname").oninput = (e) => {
  data.nickname = e.target.value.trim().slice(0, 12);
  Rec.saveData(data);
};

if (rival) {
  const b = $("rival-banner");
  b.hidden = false;
  b.textContent = `⚔️ ${rival.name}님이 도전장을 보냈어요! ${num(rival.score)}점을 넘어 보세요`;
}

function renderMastery(box, sumEl, newly = new Set()) {
  const m = Rec.mastery(data, SEGS, C.quiz);
  box.innerHTML = "";
  let done = 0, total = 0;
  m.forEach(({ seg, done: d, total: t }) => {
    done += d;
    total += t;
    const row = el("div", "m-row");
    row.append(el("span", "m-name", `${lab(seg)}. ${seg.title}`));
    const bar = el("div", "m-bar");
    const fill = el("div", "m-fill");
    fill.style.width = `${(d / t) * 100}%`;
    if (d === t) fill.classList.add("full");
    bar.append(fill);
    row.append(bar, el("span", "m-num", d === t ? "✔" : `${d}/${t}`));
    if (newly.has(seg.id)) row.append(el("span", "new", "UP"));
    box.append(row);
  });
  sumEl.textContent = `${Math.round((done / total) * 100)}%`;
  return done === total;
}

function renderBadges(box, sumEl, fresh = []) {
  box.innerHTML = "";
  Rec.BADGES.forEach((b) => {
    const d = el("div", `badge-item ${data.badges[b.id] ? "on" : ""} ${fresh.includes(b.id) ? "fresh" : ""}`);
    d.title = `${b.name} — ${b.desc}`;
    d.append(el("span", "b-icon", data.badges[b.id] ? b.icon : "🔒"), el("span", "b-name", b.name));
    box.append(d);
  });
  sumEl.textContent = `${Object.keys(data.badges).length} / ${Rec.BADGES.length}`;
}

function renderIntroRecords() {
  if (!data.history.length) return;
  $("my-records").hidden = false;
  const best = Math.max(...data.history.map((h) => h.score));
  const st = $("rec-stats");
  st.innerHTML = "";
  [
    [`${num(best)}`, "최고 점수"],
    [`${data.history.length}회`, "플레이"],
    [`🔥 ${Rec.streak(data.days)}일`, "연속 학습"],
    [`${data.history[data.history.length - 1].grade}`, "최근 등급"],
  ].forEach(([v, k]) => {
    const d = el("div");
    d.append(el("b", null, v), el("span", null, k));
    st.append(d);
  });
  renderMastery($("rec-mastery"), $("mastery-sum"));
  renderBadges($("rec-badges"), $("badge-sum"));
}
renderIntroRecords();

function renderRankList(box, list, me) {
  box.innerHTML = "";
  list.forEach((r, i) => {
    const li = el("li", me && r.name === me.name && r.score === me.score ? "me" : "");
    li.append(el("span", "r-no", ["🥇", "🥈", "🥉"][i] || `${i + 1}`), el("span", "r-name", r.name), el("span", "r-grade", r.grade || ""), el("b", "r-score", num(r.score)));
    box.append(li);
  });
}

Rec.fetchRanking().then((r) => {
  if (!r?.top?.length) return;
  $("intro-rank").hidden = false;
  renderRankList($("intro-rank-list"), r.top.slice(0, 5));
});

$("btn-cam").onclick = async () => {
  const btn = $("btn-cam");
  btn.disabled = true;
  btn.textContent = "⏳ 얼굴 인식 모델 불러오는 중…";
  try {
    await tracker.startCamera($("cam"));
    $("cam").hidden = false;
    startLecture();
    toast("🎯 처음 1~2초는 화면을 편하게 바라봐 주세요. 그 자세를 기준으로 시선을 봐요");
  } catch (e) {
    console.error(e);
    $("cam-error").hidden = false;
    $("cam-error").textContent = "카메라를 사용할 수 없어요. '카메라 없이 도전'으로 플레이해 주세요.";
    btn.disabled = false;
    btn.textContent = "📷 카메라로 도전 (추천)";
  }
};
$("btn-nocam").onclick = () => {
  tracker.startFallback();
  startLecture();
};

// ───────────────── 강의 스테이지 ─────────────────
function buildTimeline() {
  const wrap = $("timeline-segs");
  wrap.innerHTML = "";
  SEGS.forEach((s) => {
    const d = el("div", s.emphasis ? "star" : "");
    d.style.flex = s.duration;
    d.title = s.title;
    d.onclick = () => jumpTo(s.start);
    wrap.appendChild(d);
  });
}

function buildChapters() {
  const ol = $("chapters");
  ol.innerHTML = "";
  SEGS.forEach((s) => {
    const li = el("li");
    const btn = el("button");
    btn.append(el("span", "c-no", lab(s)), el("span", "c-title", `${s.emphasis ? "⭐ " : ""}${s.title}`), el("span", "c-point", s.point), el("span", "c-state"));
    btn.onclick = () => jumpTo(s.start);
    li.append(btn);
    ol.append(li);
  });
}

function updateChapters() {
  const cur = segAt(G.t);
  [...$("chapters").children].forEach((li, i) => {
    const s = SEGS[i];
    const w = watchedFrac(s);
    const skipped = G.focusLog.slice(Math.floor(s.start), Math.ceil(s.end)).some((v) => v === SKIPPED);
    li.className = i === cur.index ? "current" : w >= 0.9 ? "done" : skipped && s.end <= G.t ? "skipped" : "";
    li.querySelector(".c-state").textContent = i === cur.index ? "▶ 시청 중" : w >= 0.9 ? "✔" : skipped && s.end <= G.t ? "⏭ 건너뜀" : `${fmt(s.start)}`;
  });
  // 목차가 길면 지금 강의가 보이도록 목록 안에서만 스크롤
  if (updateChapters.last !== cur.index) {
    updateChapters.last = cur.index;
    const ol = $("chapters"), li = ol.children[cur.index];
    if (li) ol.scrollTop = Math.max(0, li.offsetTop - ol.offsetTop - ol.clientHeight / 2 + li.offsetHeight / 2);
  }
}

// 사람 같은 목소리(Edge의 Natural 등)가 없으면 시작 화면에 안내
function checkVoiceTip() {
  const vs = koreanVoices();
  if (!vs.length && !("speechSynthesis" in window)) return;
  $("voice-tip").hidden = vs.some((v) => /natural|neural|online/i.test(v.name)) || !!CFG.videoSrc || C.segments.every((s) => s.audio);
}
checkVoiceTip();
if ("speechSynthesis" in window) speechSynthesis.addEventListener("voiceschanged", checkVoiceTip);

function setupVoices() {
  const sel = $("voice-select");
  const fill = () => {
    const vs = koreanVoices();
    if (vs.length < 2 || video) return;
    sel.innerHTML = "";
    vs.forEach((v) => sel.append(new Option(v.name.replace(/^Microsoft |\s*-\s*Korean.*$/g, ""), v.name)));
    sel.value = narrator.voiceName || vs[0].name;
    sel.hidden = false;
  };
  fill();
  if ("speechSynthesis" in window) speechSynthesis.addEventListener("voiceschanged", fill);
  sel.onchange = () => {
    narrator.voiceName = sel.value;
    restartNarration();
  };
}

function startLecture() {
  show("screen-lecture");
  buildTimeline();
  buildChapters();
  setupVoices();
  $("hint-left").textContent = G.hintsLeft;
  if (video) {
    video.src = CFG.videoSrc;
    video.hidden = false;
    $("slide-visual").hidden = true;
    $("btn-voice").hidden = true;
    narrator.enabled = false;
    video.play();
  }
  if (params.get("demo")) {
    G.speed = 8;
    narrator.enabled = false;
    $("btn-speed").textContent = "8x";
    $("btn-voice").textContent = "🔇 음성 켜기";
  }
  // 기본은 낱말카드처럼 읽으며 진행(음성 꺼짐). 음성을 켜면 다음 판에도 기억
  if (!video && !params.get("demo")) {
    narrator.enabled = localStorage.getItem(VOICE_KEY) === "on";
    $("btn-voice").textContent = narrator.enabled ? "🔊 음성 끄기" : "🔇 음성 켜기";
  }
  narrator.rate = G.speed;
  G.playing = true;
  last = performance.now();
  requestAnimationFrame(loop);
}

function renderSegment(seg) {
  $("slide-no").textContent = seg.label ? `${seg.label}강 · ${seg.index + 1} / ${SEGS.length}` : `${seg.index + 1} / ${SEGS.length}`;
  $("slide-title").textContent = seg.title;
  $("slide-visual").textContent = seg.visual;
  $("slide-star").hidden = !seg.emphasis;
  $("point-title").textContent = `${lab(seg)}. ${seg.title}`;
  $("point-text").textContent = seg.point;
  const card = $("slide");
  card.classList.remove("flip");
  void card.offsetWidth;
  card.classList.add("flip");
  const ul = $("slide-bullets");
  ul.innerHTML = "";
  seg.bullets.forEach((b) => {
    const li = el("li", null, b);
    li.hidden = true;
    ul.appendChild(li);
  });
  if (seg.emphasis) {
    const f = $("star-flash");
    f.hidden = false;
    f.style.animation = "none";
    void f.offsetWidth;
    f.style.animation = "";
    setTimeout(() => (f.hidden = true), 2600);
  }
  if (!G.paused) narrator.play(seg, sentenceAt(seg, G.t));
  updateChapters();
}

function updateSegmentProgress(seg) {
  const frac = (G.t - seg.start) / seg.duration;
  [...$("slide-bullets").children].forEach((li, i) => {
    if (frac >= i / seg.bullets.length - 0.02 && li.hidden) {
      li.hidden = false;
      li.classList.add("on");
    }
  });
  const sp = narrator.speaking;
  const idx = sp && sp.seg.index === seg.index ? sp.index : sentenceAt(seg, G.t);
  $("subtitle").textContent = seg.sentences[idx];
}

function restartNarration() {
  if (G.paused || !G.playing) return;
  const seg = segAt(G.t);
  narrator.play(seg, sentenceAt(seg, G.t));
}

function setPaused(p) {
  G.paused = p;
  if (video) p ? video.pause() : video.play();
  if (p) narrator.stop();
  else {
    restartNarration();
    last = performance.now();
  }
  $("btn-play").textContent = p ? "▶ 재생" : "⏸ 일시정지";
}

// 구간 이동 (앞으로 가면 그 사이는 '건너뜀'으로 기록)
function jumpTo(target) {
  if (!G.playing) return;
  target = Math.max(0, Math.min(TOTAL, target));
  for (let i = Math.floor(G.t) + 1; i < Math.floor(target); i++) if (G.focusLog[i] == null) G.focusLog[i] = SKIPPED;
  G.t = target;
  if (video) video.currentTime = target;
  if (G.ambush) {
    G.ambush = null;
    hideMonster(false);
  }
  G.nextAmbush = target + 10 + Math.random() * 10;
  if (target >= TOTAL) return endLecture();
  G.segIndex = -1;
  const seg = segAt(G.t);
  G.segIndex = seg.index;
  renderSegment(seg);
  updateSegmentProgress(seg);
  $("timeline-head").style.left = `${(G.t / TOTAL) * 100}%`;
}

$("btn-play").onclick = () => setPaused(!G.paused);
$("btn-next").onclick = () => jumpTo(segAt(G.t).end);
$("btn-skip").onclick = () => {
  if (confirm("남은 강의를 건너뛰고 보스전으로 갈까요?\n건너뛴 구간 문제도 출제되고, 집중 점수는 본 만큼만 계산돼요.")) jumpTo(TOTAL);
};
$("btn-speed").onclick = () => {
  G.speed = G.speed === 1 ? 1.5 : G.speed === 1.5 ? 2 : 1;
  $("btn-speed").textContent = `${G.speed}x`;
  narrator.rate = G.speed;
  if (video) video.playbackRate = G.speed;
  restartNarration();
};
// 키보드: → 다음 카드, ← 이전 카드, 스페이스 일시정지 (강의 중에만)
document.addEventListener("keydown", (e) => {
  if (!$("screen-lecture").classList.contains("active") || e.target.closest("input, textarea, select")) return;
  if (e.key === "ArrowRight") $("btn-next").click();
  else if (e.key === "ArrowLeft") jumpTo(SEGS[Math.max(0, segAt(G.t).index - 1)].start);
  else if (e.key === " ") $("btn-play").click();
  else return;
  e.preventDefault();
});
$("btn-voice").onclick = () => {
  narrator.enabled = !narrator.enabled;
  localStorage.setItem(VOICE_KEY, narrator.enabled ? "on" : "off");
  $("btn-voice").textContent = narrator.enabled ? "🔊 음성 끄기" : "🔇 음성 켜기";
  if (!narrator.enabled) narrator.stop();
  else restartNarration();
};

// 탭이 숨겨지면 rAF가 멈추므로 여기서 이탈을 기록하고 강의를 멈춘다
document.addEventListener("visibilitychange", () => {
  if (!G.playing) return;
  if (document.hidden && !G.paused) {
    if (tracker.mode === "fallback") {
      recordEvent("away", segAt(G.t));
      G.hp = Math.max(0, G.hp - 15);
    }
    G.autoPaused = true;
    setPaused(true);
  } else if (!document.hidden && G.autoPaused) {
    G.autoPaused = false;
    setPaused(false);
    if (tracker.mode === "fallback") toast("👀 딴짓 감지! 몬스터가 집중력 15를 가져갔어요");
  }
});

let last = 0;
let lastChapterUpdate = 0;
function loop(now) {
  if (!G.playing) return;
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;

  if (!G.paused) {
    if (video) G.t = video.currentTime;
    else {
      let t = G.t + dt * G.speed;
      // 음성이 아직 읽는 중이면 그 문장 끝을 넘어가지 않고 기다린다
      const sp = narrator.speaking;
      if (sp && sp.seg.index === G.segIndex) t = Math.min(t, sp.seg.start + sp.seg.win[sp.index][1] - 0.01);
      G.t = Math.max(G.t, t);
    }
    const seg = segAt(G.t);
    if (seg.index !== G.segIndex) {
      G.segIndex = seg.index;
      renderSegment(seg);
    }
    updateSegmentProgress(seg);
    updateFocus(dt, seg);
    $("time-label").textContent = `${fmt(G.t)} / ${fmt(TOTAL)}`;
    $("timeline-head").style.left = `${(G.t / TOTAL) * 100}%`;
    if (now - lastChapterUpdate > 1000) {
      lastChapterUpdate = now;
      updateChapters();
    }
    if (G.t >= TOTAL || (video && video.ended)) return endLecture();
  }
  requestAnimationFrame(loop);
}

// ───────────────── 집중도 판정 ─────────────────
function logFocus(sec, val) {
  if (sec < 0 || sec >= G.focusLog.length) return;
  const cur = G.focusLog[sec];
  G.focusLog[sec] = cur == null || cur === SKIPPED ? val : Math.min(cur, val);
}

function updateFocus(dt, seg) {
  const focused = tracker.mode === "camera" ? updateCameraFocus(dt, seg) : updateFallbackFocus(dt, seg);
  if (focused) G.hp = Math.min(100, G.hp + 1.5 * dt);
  logFocus(Math.floor(G.t), G.episode ? 15 : focused ? 100 : 60);
  renderHud();
}

function updateCameraFocus(dt, seg) {
  const st = tracker.state;
  const kind = st.eyesClosed ? "drowsy" : st.away && !(st.calibrating && st.face) ? "away" : null;
  const now = performance.now() / 1000;

  if (kind) {
    G.goodSince = 0;
    if (G.badKind !== kind) {
      G.badKind = kind;
      G.badSince = now;
    }
    const limit = kind === "drowsy" ? DROWSY_SEC : AWAY_SEC;
    if (!G.episode && now - G.badSince >= limit) {
      G.episode = kind;
      recordEvent(kind, seg);
      showMonster(kind === "drowsy" ? "Zzz… 눈 감았지? 😴" : "어디 봐? 👀 여기야!");
    }
  } else {
    G.badKind = null;
    if (G.episode) {
      if (!G.goodSince) G.goodSince = now;
      if (now - G.goodSince >= RECOVER_SEC) {
        G.episode = null;
        hideMonster(true);
        toast("💥 졸음 몬스터 퇴치! 다시 집중!");
      }
    }
  }
  if (G.episode) G.hp = Math.max(0, G.hp - 8 * dt);
  $("cam").classList.toggle("warn", !!kind);
  return !kind;
}

function updateFallbackFocus(dt, seg) {
  if (tracker.state.away) {
    if (!G.episode) {
      G.episode = "away";
      recordEvent("away", seg);
    }
    G.hp = Math.max(0, G.hp - 8 * dt);
    return false;
  } else if (G.episode) {
    G.episode = null;
    toast("👀 딴짓 감지! 몬스터가 집중력을 가져갔어요");
  }

  // 졸음 몬스터 기습: 제한 시간 안에 클릭해서 퇴치
  if (!G.ambush && G.t >= G.nextAmbush && G.t < TOTAL - 5) {
    G.ambush = { until: performance.now() + 3500, seg, startT: G.t };
    showMonster("나를 눌러서 깨어 있음을 증명해! ⏰", true);
  }
  if (G.ambush && performance.now() > G.ambush.until) {
    recordEvent("drowsy", G.ambush.seg);
    for (let i = Math.floor(G.ambush.startT); i <= Math.floor(G.t); i++) logFocus(i, 15);
    G.hp = Math.max(0, G.hp - 15);
    G.ambush = null;
    hideMonster(false);
    toast("😴 몬스터를 놓쳤어요! 이 구간이 보스전에 나와요");
    G.nextAmbush = G.t + 18 + Math.random() * 12;
  }
  return true;
}

function recordEvent(type, seg) {
  G.events.push({ t: G.t, type, seg: seg.id });
  const mark = el("span", "drowsy-mark", type === "drowsy" ? "💤" : "👀");
  mark.style.left = `${(G.t / TOTAL) * 100}%`;
  document.querySelector(".timeline").appendChild(mark);
}

function showMonster(say, clickable = false) {
  const m = $("monster");
  m.classList.remove("hit");
  m.hidden = false;
  $("monster-say").textContent = say;
  m.style.left = `${10 + Math.random() * 55}%`;
  m.style.top = `${15 + Math.random() * 40}%`;
  m.onclick = clickable
    ? () => {
        if (!G.ambush) return;
        G.ambush = null;
        G.hp = Math.min(100, G.hp + 3);
        hideMonster(true);
        toast("💥 퇴치 성공! 집중력 +3");
        G.nextAmbush = G.t + 18 + Math.random() * 12;
      }
    : null;
  $("slide").classList.add("dim");
}

function hideMonster(hit) {
  const m = $("monster");
  $("slide").classList.remove("dim");
  if (hit) {
    m.classList.add("hit");
    setTimeout(() => (m.hidden = true), 400);
  } else m.hidden = true;
}

function renderHud() {
  const hp = Math.round(G.hp);
  $("hp-bar").style.width = `${hp}%`;
  $("hp-bar").classList.toggle("low", hp < 40);
  $("hp-num").textContent = hp;
  $("drowsy-count").textContent = G.events.length;
  const bad = G.episode || G.ambush || G.badKind;
  const pill = $("focus-status");
  pill.className = `pill ${bad ? "warn" : "ok"}`;
  const st = tracker.mode === "camera" ? tracker.state : null;
  if (st?.calibrating && !bad) {
    pill.className = "pill";
    pill.textContent = st.face ? "🎯 화면 보는 자세 기억 중…" : "🙂 얼굴을 카메라에 비춰 주세요";
  } else {
    pill.textContent = bad ? (G.badKind === "away" || G.episode === "away" ? "👀 시선 이탈" : "😴 졸음 감지") : "😀 집중 중";
    if (bad && st?.reason) pill.textContent += ` · ${st.reason}`;
  }
}

function watchedFrac(seg) {
  const slice = G.focusLog.slice(Math.floor(seg.start), Math.ceil(seg.end));
  return slice.filter((v) => v != null && v !== SKIPPED).length / slice.length;
}

function endLecture() {
  if (!G.playing) return;
  G.playing = false;
  narrator.stop();
  if (video) video.pause();
  hideMonster(false);
  closeTutor();
  toast("🔔 강의 끝! 망각 대마왕이 나타났다!", 1800);
  setTimeout(startBoss, 1600);
}

// ───────────────── 학습 도우미 · 교수님께 질문 ─────────────────
let tutorSeg = null;
let tutorResume = false;

function openTutor(seg) {
  tutorSeg = seg;
  tutorResume = G.playing && !G.paused;
  if (tutorResume) setPaused(true);
  $("tutor-seg").textContent = seg.title;
  $("tutor").hidden = false;
  if (!$("tutor-log").children.length)
    addMsg("ai", `궁금한 걸 물어보세요! 질문 1번에 힌트 카드 1장을 써요. (남은 카드 ${G.hintsLeft}장)\n더 깊은 질문은 아래 '교수님께 질문하기'로 직접 물어볼 수 있어요.`);
  $("tutor-input").focus();
}
function closeTutor() {
  $("tutor").hidden = true;
  if (tutorResume) setPaused(false);
  tutorResume = false;
}
function addMsg(who, text) {
  const d = el("div", `msg ${who}`, text);
  $("tutor-log").appendChild(d);
  d.scrollIntoView({ block: "end" });
  return d;
}
async function ask(q) {
  q = q.trim();
  if (!q) return;
  if (G.hintsLeft <= 0) {
    addMsg("ai", "힌트 카드를 모두 썼어요! 🃏 남은 궁금증은 '교수님께 질문하기'로 직접 물어보세요.");
    G.lastQ = q;
    return;
  }
  G.hintsLeft--;
  G.hintsUsed++;
  $("hint-left").textContent = G.hintsLeft;
  addMsg("me", q);
  G.lastQ = q;
  addMsg("ai", helperAnswer(q, tutorSeg));
}

// 질문 문구를 복사하고 강좌 Q&A를 새 탭으로 연다 (Q&A는 수강신청 후 이용 가능)
async function askProfessor(seg, question) {
  const text = professorQuestion(question ?? ($("tutor-input").value.trim() || G.lastQ), seg);
  try {
    await navigator.clipboard.writeText(text);
    toast("📋 질문이 복사됐어요! Q&A 게시판에 붙여넣으세요", 3000);
  } catch {
    toast("Q&A 게시판에서 질문을 남겨 주세요", 3000);
  }
  G.profQs = (G.profQs || 0) + 1;
  window.open(CFG.qnaUrl, "_blank", "noopener");
}

$("btn-hint").onclick = () => openTutor(segAt(G.t));
$("tutor-close").onclick = closeTutor;
$("btn-professor").onclick = () => askProfessor(tutorSeg);
$("btn-professor-result").onclick = () => askProfessor(segById(G.result.weakest.seg.id), "");
$("tutor-form").onsubmit = (e) => {
  e.preventDefault();
  ask($("tutor-input").value);
  $("tutor-input").value = "";
};
document.querySelectorAll(".quick button").forEach((b) => (b.onclick = () => ask(b.dataset.q)));

// ───────────────── 보스전 ─────────────────
const BASE_PTS = { drowsy: 150, skipped: 100, star: 100, review: 100, normal: 100 };
const COMBO_PTS = 20;

function buildQuestions() {
  const drowsySegs = new Set(G.events.map((e) => e.seg));
  const skippedSegs = SEGS.filter((s) => watchedFrac(s) < 0.5).map((s) => s.id);
  const picked = [];
  const add = (q, tag) => {
    if (!picked.some((p) => p.id === q.id)) picked.push({ ...q, tag });
  };
  // 아직 못 맞혀 본 문제 → 강조 문제 순으로 우선
  const prio = (a, b) => !!data.mastered[a.id] - !!data.mastered[b.id] || b.star - a.star;
  // 1) 졸았던 구간 (구간당 최대 2개)
  drowsySegs.forEach((id) => C.quiz.filter((q) => q.seg === id).sort(prio).slice(0, 2).forEach((q) => add(q, "drowsy")));
  // 2) 핵심 문제 (주차별 1개씩 고르게)
  C.quiz.filter((q) => q.star).sort(prio).forEach((q) => add(q, "star"));
  // 3) 건너뛴 구간 (구간당 1개, 앞 주차에 몰리지 않게 섞어서)
  skippedSegs.sort(() => Math.random() - 0.5).forEach((id) => C.quiz.filter((q) => q.seg === id).sort(prio).slice(0, 1).forEach((q) => add(q, "skipped")));
  // 4) 아직 못 맞혀 본 문제로 최소 6문제까지
  [...C.quiz].sort(prio).forEach((q) => picked.length < 6 && add(q, data.mastered[q.id] ? "normal" : "review"));
  const order = (q) => SEGS.findIndex((s) => s.id === q.seg);
  const list = picked.slice(0, 8).sort((a, b) => order(a) - order(b));
  const weight = (q) => (q.tag === "drowsy" ? 1.5 : 1);
  const totalW = list.reduce((s, q) => s + weight(q), 0);
  return list.map((q) => ({ ...q, dmg: (weight(q) / totalW) * 100 }));
}

function startBoss() {
  tracker.stop();
  show("screen-boss");
  G.boss = {
    qs: buildQuestions(),
    i: 0,
    bossHp: 100,
    playerHp: Math.max(40, Math.round(G.hp)),
    correct: 0,
    wrong: [],
    points: 0,
    combo: 0,
    maxCombo: 0,
    newlyMastered: new Set(),
  };
  renderBossBars();
  nextQuestion();
}

function renderBossBars() {
  const b = G.boss;
  $("boss-bar").style.width = `${Math.max(0, b.bossHp)}%`;
  $("player-bar").style.width = `${Math.max(0, b.playerHp)}%`;
  $("player-bar").classList.toggle("low", b.playerHp < 40);
  $("player-hp").textContent = Math.max(0, Math.round(b.playerHp));
  $("boss-points").textContent = num(b.points);
  const c = $("combo");
  c.hidden = b.combo < 2;
  c.textContent = `🔥 ${b.combo} COMBO`;
}

const TAGS = {
  drowsy: ["drowsy", "💤 내가 졸았던 구간 (데미지 x1.5)"],
  skipped: ["skipped", "⏭ 건너뛴 구간"],
  star: ["star", "⭐ 핵심 개념"],
  review: ["", "🆕 아직 못 맞혀 본 문제"],
  normal: ["", "📘 복습"],
};

let qTimer;
function nextQuestion() {
  const b = G.boss;
  if (b.i >= b.qs.length || b.playerHp <= 0 || b.bossHp <= 0.5) return endBoss();
  const q = b.qs[b.i];
  $("quiz-progress").textContent = `문제 ${b.i + 1} / ${b.qs.length} · ${segById(q.seg).title}`;
  const [cls, label] = TAGS[q.tag];
  $("quiz-tag").className = `tag ${cls}`;
  $("quiz-tag").textContent = label;
  $("quiz-q").textContent = q.q;
  $("quiz-feedback").hidden = true;
  const box = $("quiz-options");
  box.innerHTML = "";
  q.options.forEach((opt, i) => {
    const btn = el("button", null, `${"ABCD"[i]}. ${opt}`);
    btn.onclick = () => answer(i);
    box.appendChild(btn);
  });
  const limit = 20000;
  const start = performance.now();
  clearInterval(qTimer);
  qTimer = setInterval(() => {
    const left = 1 - (performance.now() - start) / limit;
    $("quiz-timer").style.width = `${Math.max(0, left) * 100}%`;
    if (left <= 0) answer(-1);
  }, 100);
}

function floatText(text) {
  const f = $("float");
  f.textContent = text;
  f.hidden = false;
  f.style.animation = "none";
  void f.offsetWidth;
  f.style.animation = "";
  setTimeout(() => (f.hidden = true), 1000);
}

function answer(i) {
  clearInterval(qTimer);
  const b = G.boss;
  const q = b.qs[b.i];
  const seg = segById(q.seg);
  [...$("quiz-options").children].forEach((btn, k) => {
    btn.disabled = true;
    if (k === q.answer) btn.classList.add("correct");
    else if (k === i) btn.classList.add("wrong");
  });
  const ok = i === q.answer;
  const fb = $("quiz-feedback");
  fb.hidden = false;
  fb.innerHTML = "";
  const head = el("b");
  if (ok) {
    b.correct++;
    b.combo++;
    b.maxCombo = Math.max(b.maxCombo, b.combo);
    const pts = BASE_PTS[q.tag] + (b.combo - 1) * COMBO_PTS;
    b.points += pts;
    q.correct = true;
    b.bossHp -= q.dmg;
    if (!data.mastered[q.id]) {
      data.mastered[q.id] = true;
      b.newlyMastered.add(q.seg);
    }
    head.textContent = q.tag === "drowsy" ? "💥 크리티컬 히트! 졸았던 구간을 극복했어요!" : "⚔️ 명중!";
    floatText(`+${pts}${b.combo >= 2 ? ` · ${b.combo} COMBO` : ""}`);
    shake("boss-avatar");
  } else {
    b.combo = 0;
    b.playerHp -= q.tag === "drowsy" ? 20 : 15;
    b.wrong.push(q.seg);
    head.textContent = i === -1 ? "⏰ 시간 초과! 반격당했어요" : "🛡️ 반격당했어요! 콤보가 끊겼어요";
  }
  fb.append(head, el("br"), q.explain);
  const row = el("div", "row");
  if (!ok) {
    const re = el("button", "btn small", "📺 그 구간 다시 보기");
    re.onclick = () => openReplay(seg);
    const ai = el("button", "btn small", `💡 도우미에게 묻기 (${G.hintsLeft})`);
    ai.onclick = () => openTutor(seg);
    row.append(re, ai);
  }
  const next = el("button", "btn small primary", "다음 ▶");
  next.onclick = () => {
    next.disabled = true;
    closeTutor();
    b.i++;
    nextQuestion();
  };
  row.append(next);
  fb.append(row);
  renderBossBars();
}

function shake(id) {
  const e = $(id);
  e.classList.remove("shake");
  void e.offsetWidth;
  e.classList.add("shake");
}

function openReplay(seg) {
  $("replay-title").textContent = `${seg.title} (${fmt(seg.start)}~${fmt(seg.end)})`;
  const ul = $("replay-bullets");
  ul.innerHTML = "";
  seg.bullets.forEach((b) => ul.appendChild(el("li", null, b)));
  $("replay-text").textContent = seg.narration;
  $("replay").hidden = false;
  narrator.rate = 1;
  narrator.play(seg, 0);
}
$("replay-close").onclick = () => {
  $("replay").hidden = true;
  narrator.stop();
};

function endBoss() {
  clearInterval(qTimer);
  const b = G.boss;
  if (b.ended) return;
  b.ended = true;
  b.won = b.bossHp <= 0.5;
  toast(b.won ? "🏆 망각 대마왕 격파!" : b.playerHp <= 0 ? "💀 쓰러졌어요… 하지만 결과를 확인해 봐요" : "보스전 종료!", 1800);
  setTimeout(showResult, 1200);
}

// ───────────────── 결과 ─────────────────
function computeResult() {
  const b = G.boss;
  // 강의가 정상 진행됐는데 프레임 사이에 비어 있는 초(null)는 시청한 것으로 본다
  const log = G.focusLog.map((v) => (v == null ? 100 : v));
  const watched = log.filter((v) => v !== SKIPPED);
  const watchedFracAll = watched.length / log.length;
  const avgFocus = watched.length ? Math.round(watched.reduce((s, v) => s + v, 0) / watched.length) : 0;

  const focusPts = Math.round(avgFocus * 5 * watchedFracAll);
  const bossPts = b.won ? 200 : 0;
  const hpPts = Math.round(Math.max(0, b.playerHp) * 2);
  const score = focusPts + b.points + bossPts + hpPts;
  const maxQuiz = b.qs.reduce((s, q, k) => s + BASE_PTS[q.tag] + k * COMBO_PTS, 0);
  const ratio = score / (500 + maxQuiz + 200 + 200);
  const grade = ratio >= 0.85 ? "S" : ratio >= 0.7 ? "A" : ratio >= 0.55 ? "B" : "C";
  const accRate = b.qs.length ? b.correct / b.qs.length : 0;

  const n = G.events.length;
  let title, desc;
  if (watchedFracAll < 0.5) {
    title = "번개 스킵러";
    desc = "강의를 많이 건너뛰었어요. 끝까지 보면 집중 점수 최대 500점을 더 받을 수 있어요!";
  } else if (n === 0 && accRate >= 0.9) {
    title = "불면의 멀티모달 마스터";
    desc = "한 번도 졸지 않고 보스까지 완벽 격파! 이미 수강생의 자질이 충분해요.";
  } else if (accRate >= 0.8) {
    title = "크로스 어텐션 집중러";
    desc = "졸음 몬스터가 와도 핵심은 놓치지 않았어요. 전체 강좌에서 실력을 완성해 보세요!";
  } else if (n >= 3) {
    title = "꾸벅꾸벅 임베딩 탐험가";
    desc = "졸음 몬스터와 자주 마주쳤어요. 짧은 영상으로 나뉜 K-MOOC 강좌로 내 속도에 맞춰 배워 보세요.";
  } else if (accRate < 0.5) {
    title = "망각 대마왕의 단골손님";
    desc = "아직 개념이 헷갈려요. 걱정 마세요, 강좌에서 처음부터 차근차근 알려줘요!";
  } else {
    title = "떠오르는 멀티모달 루키";
    desc = "기본기는 잡혔어요! 전체 강좌로 CLIP부터 멀티모달 LLM까지 레벨업해 보세요.";
  }

  const segAvg = SEGS.map((s) => {
    const slice = log.slice(Math.floor(s.start), Math.ceil(s.end)).filter((v) => v !== SKIPPED);
    return { seg: s, avg: slice.length ? slice.reduce((a, v) => a + v, 0) / slice.length : 101, events: G.events.filter((e) => e.seg === s.id).length };
  });
  const weakest = [...segAvg].sort((a, c) => a.avg - c.avg || c.events - a.events)[0];
  const segFocus = segAvg.map((x) => (x.avg > 100 ? null : Math.round(x.avg)));
  const drowsyQs = b.qs.filter((q) => q.tag === "drowsy");
  return {
    log, avgFocus, accRate, grade, title, desc, weakest, segFocus, score, watchedFrac: watchedFracAll,
    breakdown: [["집중", focusPts], ["퀴즈·콤보", b.points], ["보스 격파", bossPts], ["남은 HP", hpPts]],
    drowsyQs: drowsyQs.length, drowsyCorrect: drowsyQs.filter((q) => q.correct).length,
  };
}

function saveRecords(R) {
  const b = G.boss;
  const prevBest = data.history.length ? Math.max(...data.history.map((h) => h.score)) : null;
  const prev = data.history[data.history.length - 1];
  data.history.push({ date: Rec.today(), score: R.score, grade: R.grade, focus: R.avgFocus, acc: Math.round(R.accRate * 100), segs: R.segFocus });
  data.history = data.history.slice(-30);
  if (!data.days.includes(Rec.today())) data.days.push(Rec.today());
  data.days = data.days.slice(-60);
  const st = Rec.streak(data.days);
  const masteryAll = Rec.mastery(data, SEGS, C.quiz).every((m) => m.done === m.total);
  const earned = Rec.checkBadges({
    play: { ...R, events: G.events.length, won: b.won, correct: b.correct, questions: b.qs.length, maxCombo: b.maxCombo, hints: G.hintsUsed + (G.profQs || 0) },
    streak: st,
    masteryAll,
    rival,
  });
  const fresh = earned.filter((id) => !data.badges[id]);
  fresh.forEach((id) => (data.badges[id] = Rec.today()));
  Rec.saveData(data);
  return { prevBest, streak: st, fresh, prev };
}

function countUp(node, to, ms = 1200) {
  const start = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - start) / ms);
    node.textContent = num(to * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

async function showResult() {
  show("screen-result");
  const R = computeResult();
  const S = saveRecords(R);
  G.result = R;
  const b = G.boss;

  $("result-grade").textContent = R.grade;
  $("result-title").textContent = `「${R.title}」`;
  $("result-desc").textContent = R.desc;
  countUp($("result-score"), R.score);
  const msg = $("record-msg");
  if (S.prevBest == null) msg.textContent = "🐣 첫 기록 달성! 다시 도전해서 기록을 깨 보세요";
  else if (R.score > S.prevBest) {
    msg.textContent = `🎉 신기록! 이전 최고 ${num(S.prevBest)}점보다 +${num(R.score - S.prevBest)}점`;
    msg.classList.add("best");
  } else msg.textContent = `최고 기록 ${num(S.prevBest)}점까지 ${num(S.prevBest - R.score)}점 남았어요`;
  const bd = $("score-breakdown");
  bd.innerHTML = "";
  R.breakdown.forEach(([k, v]) => {
    const s = el("span");
    s.append(`${k} `, el("b", null, num(v)));
    bd.append(s);
  });

  if (rival) {
    const rv = $("rival-result");
    rv.hidden = false;
    const win = R.score > rival.score;
    rv.className = `rival-result ${win ? "win" : "lose"}`;
    rv.textContent = win
      ? `🏆 ${rival.name}님(${num(rival.score)}점)을 ${num(R.score - rival.score)}점 차로 이겼어요! 도전장을 돌려주세요`
      : `😤 ${rival.name}님(${num(rival.score)}점)까지 ${num(rival.score - R.score)}점! 다시 도전해 볼까요?`;
  }

  $("st-focus").textContent = R.watchedFrac < 0.98 ? `${R.avgFocus}%*` : `${R.avgFocus}%`;
  $("st-drowsy").textContent = `${G.events.length}회`;
  $("st-acc").textContent = `${Math.round(R.accRate * 100)}%`;
  $("st-combo").textContent = `${b.maxCombo}`;

  const w = R.weakest;
  const wk = $("weakest");
  wk.innerHTML = "";
  if (w.avg > 99 && !G.events.length) {
    wk.append(el("b", null, "🎯 본 구간 모두 집중력 유지! "), "전체 강좌에서는 이 개념들을 실습으로 직접 다뤄 봐요.");
  } else {
    wk.append(el("b", null, `📉 집중이 가장 떨어진 구간: '${w.seg.title}' (${fmt(w.seg.start)}~${fmt(w.seg.end)})`), el("br"), `핵심 요약 → ${w.seg.point}`);
  }
  if (R.watchedFrac < 0.98) wk.append(el("br"), el("small", null, `* 건너뛴 ${Math.round((1 - R.watchedFrac) * 100)}% 구간은 집중도에서 제외, 집중 점수는 시청한 비율만큼 계산됐어요.`));
  drawChart($("chart"), R.log);

  renderSegCompare(R.segFocus, S.prev?.segs);

  if (S.fresh.length) {
    const nb = $("new-badges");
    nb.hidden = false;
    nb.innerHTML = "";
    nb.append(el("b", null, "🎖️ 새 배지 획득!"));
    S.fresh.forEach((id) => {
      const bd = Rec.BADGES.find((x) => x.id === id);
      const d = el("div", "badge-item on fresh");
      d.append(el("span", "b-icon", bd.icon), el("span", "b-name", bd.name), el("small", null, bd.desc));
      nb.append(d);
    });
  }

  renderMastery($("res-mastery"), $("res-mastery-sum"), b.newlyMastered);
  $("res-streak").textContent = `🔥 ${S.streak}일 연속 · ${data.history.length}회째`;
  drawHistory($("history-chart"), data.history.slice(-10));

  $("btn-course").href = CFG.courseUrl;

  // 랭킹: 서버가 있으면 전체 랭킹, 없으면 내 기기의 기록
  const me = { name: data.nickname || "나", score: R.score, grade: R.grade };
  const list = $("rank-list");
  if (CFG.rankApi && data.nickname) {
    $("rank-title").textContent = "🏆 전체 랭킹 (등록 중…)";
    const res = await Rec.submitScore(me);
    if (res?.top) {
      $("rank-title").textContent = `🏆 전체 랭킹 · 이번 기록 ${res.rank ? `${res.rank}위` : "100위 밖"} (누적 참여 ${num(res.total)}회)`;
      renderRankList(list, res.top.slice(0, 10), me);
      return;
    }
    // 등록이 거절돼도(1분 내 재등록 등) 전체 랭킹은 보여준다
    const board = await Rec.fetchRanking();
    if (board?.top?.length) {
      $("rank-title").textContent = "🏆 전체 랭킹 (이번 기록은 1분 뒤 다시 도전하면 등록돼요)";
      renderRankList(list, board.top.slice(0, 10));
      return;
    }
  }
  $("rank-title").textContent = CFG.rankApi && !data.nickname ? "🏆 내 기록 TOP 5 (닉네임을 입력하면 전체 랭킹에 등록돼요)" : "🏆 내 기록 TOP 5";
  const mine = data.history.map((h) => ({ name: `${h.date} · ${data.nickname || "나"}`, score: h.score, grade: h.grade }));
  const top = mine.sort((a, c) => c.score - a.score).slice(0, 5);
  renderRankList(list, top, top.find((t) => t.score === R.score));
}

// 구간별 집중도: 이번 판 vs 지난 판
function renderSegCompare(now, before) {
  const box = $("seg-compare");
  box.innerHTML = "";
  $("seg-compare-sub").textContent = before ? "지난 판 대비" : "다음 판부터 지난 판과 비교돼요";
  SEGS.forEach((s, i) => {
    const v = now[i];
    const p = before?.[i];
    const row = el("div", "m-row");
    row.append(el("span", "m-name", `${lab(s)}. ${s.title}`));
    const bar = el("div", "m-bar");
    const fill = el("div", "m-fill");
    fill.style.width = `${v ?? 0}%`;
    if (v != null && v < 60) fill.classList.add("weak");
    bar.append(fill);
    row.append(bar, el("span", "m-num", v == null ? "건너뜀" : `${v}%`));
    let diff = "";
    let cls = "flat";
    if (v != null && p != null) {
      const d = v - p;
      diff = d > 0 ? `▲${d}` : d < 0 ? `▼${-d}` : "–";
      cls = d > 0 ? "up" : d < 0 ? "down" : "flat";
    }
    row.append(el("span", `diff ${cls}`, diff));
    box.append(row);
  });
}

function drawChart(cv, log, opts = {}) {
  const ctx = cv.getContext("2d");
  const W = cv.width, H = cv.height;
  const pad = { l: 34, r: 10, t: 22, b: 26 };
  const x = (t) => pad.l + (t / TOTAL) * (W - pad.l - pad.r);
  const y = (v) => pad.t + (1 - v / 100) * (H - pad.t - pad.b);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = opts.bg || "#f6f7fd";
  ctx.fillRect(0, 0, W, H);
  ctx.font = "12px 'Noto Sans KR', sans-serif";
  SEGS.forEach((s, i) => {
    if (s.emphasis) {
      ctx.fillStyle = "rgba(255,216,77,.22)";
      ctx.fillRect(x(s.start), pad.t, x(s.end) - x(s.start), H - pad.t - pad.b);
    }
    ctx.strokeStyle = "#dfe3f3";
    ctx.beginPath();
    ctx.moveTo(x(s.start), pad.t);
    ctx.lineTo(x(s.start), H - pad.b);
    ctx.stroke();
    ctx.fillStyle = "#6b7394";
    // 구간이 많으면(주차-강 라벨) 주차 시작에만 번호 표시
    if (!s.label) ctx.fillText(`${i + 1}${s.emphasis ? "⭐" : ""}`, x(s.start) + 4, H - 8);
    else if (s.label.endsWith("-1")) ctx.fillText(`${s.label.split("-")[0]}주`, x(s.start) + 4, H - 8);
  });
  // 건너뛴 구간 회색 처리
  ctx.fillStyle = "rgba(107,115,148,.18)";
  log.forEach((v, i) => v === SKIPPED && ctx.fillRect(Math.floor(x(i)), pad.t, Math.ceil(x(i + 1) - x(i)) + 1, H - pad.t - pad.b));
  ctx.fillStyle = "#6b7394";
  ctx.fillText("100", 4, y(100) + 4);
  ctx.fillText("0", 18, y(0) + 4);
  // 시청한 구간만 선으로 (건너뛴 곳은 끊김)
  const runs = [];
  let cur = null;
  log.forEach((v, i) => {
    if (v === SKIPPED) cur = null;
    else {
      if (!cur) runs.push((cur = []));
      cur.push([i, v]);
    }
  });
  const grad = ctx.createLinearGradient(0, pad.t, 0, H - pad.b);
  grad.addColorStop(0, "rgba(43,75,216,.35)");
  grad.addColorStop(1, "rgba(43,75,216,0)");
  runs.forEach((run) => {
    ctx.beginPath();
    run.forEach(([i, v], k) => (k ? ctx.lineTo(x(i + 0.5), y(v)) : ctx.moveTo(x(i + 0.5), y(v))));
    ctx.lineTo(x(run[run.length - 1][0] + 0.5), y(0));
    ctx.lineTo(x(run[0][0] + 0.5), y(0));
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.beginPath();
    run.forEach(([i, v], k) => (k ? ctx.lineTo(x(i + 0.5), y(v)) : ctx.moveTo(x(i + 0.5), y(v))));
    ctx.strokeStyle = "#2b4bd8";
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.lineWidth = 1;
  });
  ctx.font = "16px sans-serif";
  G.events.forEach((e) => ctx.fillText(e.type === "drowsy" ? "💤" : "👀", x(e.t) - 8, pad.t - 4));
}

function drawHistory(cv, hist) {
  const ctx = cv.getContext("2d");
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#f6f7fd";
  ctx.fillRect(0, 0, W, H);
  const max = Math.max(...hist.map((h) => h.score), 1);
  const bw = (W - 20) / Math.max(hist.length, 5);
  ctx.font = "11px 'Noto Sans KR', sans-serif";
  ctx.textAlign = "center";
  hist.forEach((h, i) => {
    const bh = (h.score / max) * (H - 50);
    const x = 10 + i * bw;
    const latest = i === hist.length - 1;
    ctx.fillStyle = latest ? "#6a5cff" : "#c8cff0";
    ctx.fillRect(x + bw * 0.15, H - 22 - bh, bw * 0.7, bh);
    ctx.fillStyle = latest ? "#2b4bd8" : "#6b7394";
    ctx.fillText(num(h.score), x + bw / 2, H - 26 - bh);
    ctx.fillText(latest ? "이번" : `${i + 1}회`, x + bw / 2, H - 8);
  });
}

function shareUrl(score) {
  const u = new URL(location.href);
  u.search = "";
  u.hash = "";
  u.searchParams.set("vs", data.nickname || "친구");
  u.searchParams.set("s", String(score));
  return u.toString();
}

$("btn-card").onclick = () => {
  const R = G.result;
  const cv = document.createElement("canvas");
  cv.width = 1080;
  cv.height = 1350;
  const ctx = cv.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 1080, 1350);
  g.addColorStop(0, "#2b4bd8");
  g.addColorStop(1, "#6a5cff");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1080, 1350);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.font = "700 36px 'Noto Sans KR', sans-serif";
  ctx.fillText("졸음 몬스터를 물리쳐라!", 540, 100);
  ctx.font = "400 28px 'Noto Sans KR', sans-serif";
  ctx.fillText(`${C.school} 「${C.title}」`, 540, 150);
  ctx.font = "900 200px 'Noto Sans KR', sans-serif";
  ctx.fillText(R.grade, 540, 370);
  ctx.font = "900 54px 'Noto Sans KR', sans-serif";
  ctx.fillText(`「${R.title}」`, 540, 460);
  ctx.font = "900 80px 'Noto Sans KR', sans-serif";
  ctx.fillText(`${num(R.score)}점`, 540, 570);
  ctx.font = "500 32px 'Noto Sans KR', sans-serif";
  ctx.fillText(`${data.nickname || ""}  집중도 ${R.avgFocus}% · 정답률 ${Math.round(R.accRate * 100)}% · 최대 ${G.boss.maxCombo}콤보`, 540, 630);
  const chart = document.createElement("canvas");
  chart.width = 920;
  chart.height = 300;
  drawChart(chart, R.log, { bg: "#ffffff" });
  ctx.drawImage(chart, 80, 680);
  ctx.font = "700 40px 'Noto Sans KR', sans-serif";
  ctx.fillText("이 점수, 넘을 수 있어? 🐮", 540, 1080);
  ctx.font = "400 26px 'Noto Sans KR', sans-serif";
  ctx.fillText(shareUrl(R.score), 540, 1135);
  ctx.fillText("K-MOOC에서 무료 수강 가능", 540, 1250);
  const a = document.createElement("a");
  a.download = "졸음몬스터_결과.png";
  a.href = cv.toDataURL("image/png");
  a.click();
};

$("btn-share").onclick = async () => {
  const R = G.result;
  const who = data.nickname ? `${data.nickname}의` : "내";
  const text = `⚔️ 도전장! '${C.title}' 맛보기 게임에서 ${who} 기록은 ${num(R.score)}점(${R.grade}등급, 「${R.title}」). 이 점수 넘을 수 있어? 🐮💤`;
  const url = shareUrl(R.score);
  try {
    if (navigator.share) await navigator.share({ title: "졸음 몬스터를 물리쳐라!", text, url });
    else {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      toast("📋 도전장 링크가 복사됐어요! 친구에게 보내 보세요");
    }
  } catch {}
};
$("btn-retry").onclick = () => location.reload();

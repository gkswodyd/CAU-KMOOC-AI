import { FocusTracker } from "./focus.js";
import { askTutor } from "./ai.js";

const $ = (id) => document.getElementById(id);
const C = window.COURSE;
const CFG = window.CONFIG;

// 강의 구간별 시작 시각 계산
let acc = 0;
const SEGS = C.segments.map((s, i) => {
  const seg = { ...s, index: i, start: acc };
  acc += s.duration;
  seg.end = acc;
  return seg;
});
const TOTAL = acc;

const DROWSY_SEC = 1.2; // 눈 감김 지속 시간 → 졸음
const AWAY_SEC = 2.0; // 시선 이탈 지속 시간 → 이탈
const RECOVER_SEC = 0.6; // 다시 집중으로 인정되는 시간

const G = {
  t: 0,
  playing: false,
  paused: false, // 튜터/다시보기로 인한 일시정지
  speed: 1,
  voice: "speechSynthesis" in window,
  hp: 100,
  segIndex: -1,
  focusLog: new Array(Math.ceil(TOTAL)).fill(null),
  events: [], // { t, type: 'drowsy' | 'away', seg }
  hintsLeft: CFG.hintCards,
  hintsUsed: 0,
  chat: [],
  // 카메라 모드 상태
  badKind: null,
  badSince: 0,
  goodSince: 0,
  episode: null,
  // 카메라 없는 모드: 졸음 몬스터 기습
  nextAmbush: 15 + Math.random() * 10,
  ambush: null,
  boss: null,
};

const tracker = new FocusTracker();
const video = CFG.videoSrc ? $("lecture-video") : null;

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const segAt = (t) => SEGS.find((s) => t < s.end) || SEGS[SEGS.length - 1];

function show(id) {
  document.querySelectorAll(".screen").forEach((el) => el.classList.toggle("active", el.id === id));
  window.scrollTo(0, 0);
}

let toastTimer;
function toast(msg, ms = 2000) {
  const el = $("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}

// ───────────────── 인트로 ─────────────────
$("course-title").textContent = C.title;
$("hint-max").textContent = CFG.hintCards;

$("btn-cam").onclick = async () => {
  const btn = $("btn-cam");
  btn.disabled = true;
  btn.textContent = "⏳ 얼굴 인식 모델 불러오는 중…";
  try {
    await tracker.startCamera($("cam"));
    $("cam").hidden = false;
    startLecture();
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
    const d = document.createElement("div");
    d.style.flex = s.duration;
    d.title = s.title;
    if (s.emphasis) d.classList.add("star");
    wrap.appendChild(d);
  });
}

function startLecture() {
  show("screen-lecture");
  buildTimeline();
  $("hint-left").textContent = G.hintsLeft;
  if (video) {
    video.src = CFG.videoSrc;
    video.hidden = false;
    $("slide-visual").hidden = true;
    $("btn-voice").hidden = true;
    video.play();
  }
  if (!G.voice) $("btn-voice").hidden = true;
  G.playing = true;
  last = performance.now();
  requestAnimationFrame(loop);
}

function renderSegment(seg) {
  $("slide-no").textContent = `${seg.index + 1} / ${SEGS.length}`;
  $("slide-title").textContent = seg.title;
  $("slide-visual").textContent = seg.visual;
  $("slide-star").hidden = !seg.emphasis;
  const ul = $("slide-bullets");
  ul.innerHTML = "";
  seg.bullets.forEach((b) => {
    const li = document.createElement("li");
    li.textContent = b;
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
  speak(seg, 0);
}

function updateSegmentProgress(seg) {
  const frac = (G.t - seg.start) / seg.duration;
  [...$("slide-bullets").children].forEach((li, i) => {
    const visible = frac >= i / seg.bullets.length - 0.02;
    if (visible && li.hidden) {
      li.hidden = false;
      li.classList.add("on");
    }
  });
  // 자막: 진행률에 맞춰 문장 단위로 표시
  const sentences = seg.narration.split(/(?<=[.?!])\s+/);
  const idx = Math.min(sentences.length - 1, Math.floor(frac * sentences.length));
  $("subtitle").textContent = sentences[idx];
}

function speak(seg, frac) {
  if (!G.voice || video) return;
  speechSynthesis.cancel();
  const text = seg.narration.slice(Math.floor(frac * seg.narration.length));
  if (!text.trim()) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "ko-KR";
  u.rate = Math.min(2, 1.05 * G.speed);
  const ko = speechSynthesis.getVoices().find((v) => v.lang.startsWith("ko"));
  if (ko) u.voice = ko;
  speechSynthesis.speak(u);
}

function setPaused(p) {
  G.paused = p;
  if (video) p ? video.pause() : video.play();
  if (p) {
    if (G.voice) speechSynthesis.cancel();
  } else {
    const seg = segAt(G.t);
    speak(seg, (G.t - seg.start) / seg.duration);
    last = performance.now();
  }
  $("btn-play").textContent = p ? "▶ 재생" : "⏸ 일시정지";
}

$("btn-play").onclick = () => setPaused(!G.paused);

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
$("btn-speed").onclick = () => {
  G.speed = G.speed === 1 ? 1.5 : G.speed === 1.5 ? 2 : 1;
  $("btn-speed").textContent = `${G.speed}x`;
  if (video) video.playbackRate = G.speed;
  if (!G.paused) {
    const seg = segAt(G.t);
    speak(seg, (G.t - seg.start) / seg.duration);
  }
};
$("btn-voice").onclick = () => {
  G.voice = !G.voice;
  $("btn-voice").textContent = G.voice ? "🔊 음성" : "🔇 음성";
  if (!G.voice) speechSynthesis.cancel();
  else if (!G.paused) {
    const seg = segAt(G.t);
    speak(seg, (G.t - seg.start) / seg.duration);
  }
};

let last = 0;
function loop(now) {
  if (!G.playing) return;
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;

  if (!G.paused) {
    G.t = video ? video.currentTime : G.t + dt * G.speed;
    const seg = segAt(G.t);
    if (seg.index !== G.segIndex) {
      G.segIndex = seg.index;
      renderSegment(seg);
    }
    updateSegmentProgress(seg);
    updateFocus(dt, seg);
    $("time-label").textContent = `${fmt(G.t)} / ${fmt(TOTAL)}`;
    $("timeline-head").style.left = `${(G.t / TOTAL) * 100}%`;
    if (G.t >= TOTAL || (video && video.ended)) return endLecture();
  }
  requestAnimationFrame(loop);
}

// ───────────────── 집중도 판정 ─────────────────
function updateFocus(dt, seg) {
  let focused = true;
  if (tracker.mode === "camera") focused = updateCameraFocus(dt, seg);
  else focused = updateFallbackFocus(dt, seg);

  if (focused) G.hp = Math.min(100, G.hp + 1.5 * dt);
  const sec = Math.min(G.focusLog.length - 1, Math.floor(G.t));
  const val = G.episode ? 15 : focused ? 100 : 60;
  G.focusLog[sec] = G.focusLog[sec] == null ? val : Math.min(G.focusLog[sec], val);
  renderHud();
}

function updateCameraFocus(dt, seg) {
  const st = tracker.state;
  const kind = st.eyesClosed ? "drowsy" : st.away ? "away" : null;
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
  // 탭 전환/창 이탈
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
    // 놓친 기습 구간 전체를 저집중으로 기록
    for (let i = Math.floor(G.ambush.startT); i <= Math.min(G.focusLog.length - 1, Math.floor(G.t)); i++) G.focusLog[i] = 15;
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
  const mark = document.createElement("span");
  mark.className = "drowsy-mark";
  mark.textContent = type === "drowsy" ? "💤" : "👀";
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
  pill.textContent = bad
    ? G.badKind === "away" || G.episode === "away" ? "👀 시선 이탈" : "😴 졸음 감지"
    : "😀 집중 중";
}

function endLecture() {
  G.playing = false;
  if (G.voice) speechSynthesis.cancel();
  hideMonster(false);
  closeTutor();
  toast("🔔 강의 끝! 망각 대마왕이 나타났다!", 1800);
  setTimeout(startBoss, 1600);
}

// ───────────────── AI 튜터 ─────────────────
let tutorSeg = null;
let tutorResume = false;

function openTutor(seg) {
  tutorSeg = seg;
  tutorResume = G.playing && !G.paused;
  if (tutorResume) setPaused(true);
  $("tutor-seg").textContent = seg.title;
  $("tutor").hidden = false;
  if (!$("tutor-log").children.length)
    addMsg("ai", `궁금한 걸 물어보세요! 질문 1번에 힌트 카드 1장을 써요. (남은 카드 ${G.hintsLeft}장)`);
  $("tutor-input").focus();
}
function closeTutor() {
  $("tutor").hidden = true;
  if (tutorResume) setPaused(false);
  tutorResume = false;
}
function addMsg(who, text) {
  const d = document.createElement("div");
  d.className = `msg ${who}`;
  d.textContent = text;
  $("tutor-log").appendChild(d);
  d.scrollIntoView({ block: "end" });
  return d;
}
async function ask(q) {
  q = q.trim();
  if (!q) return;
  if (G.hintsLeft <= 0) {
    addMsg("ai", "힌트 카드를 모두 썼어요! 🃏 전체 강좌에서는 Q&A 게시판으로 언제든 질문할 수 있어요.");
    return;
  }
  G.hintsLeft--;
  G.hintsUsed++;
  $("hint-left").textContent = G.hintsLeft;
  addMsg("me", q);
  const pending = addMsg("ai", "생각 중… 🤔");
  const answer = await askTutor(q, tutorSeg, G.chat);
  pending.textContent = answer;
  G.chat.push({ role: "user", content: q }, { role: "assistant", content: answer });
}

$("btn-hint").onclick = () => openTutor(segAt(G.t));
$("tutor-close").onclick = closeTutor;
$("tutor-form").onsubmit = (e) => {
  e.preventDefault();
  ask($("tutor-input").value);
  $("tutor-input").value = "";
};
document.querySelectorAll(".quick button").forEach((b) => (b.onclick = () => ask(b.dataset.q)));

// ───────────────── 보스전 ─────────────────
function buildQuestions() {
  const drowsySegs = new Set(G.events.map((e) => e.seg));
  const picked = [];
  const add = (q, tag) => {
    if (!picked.some((p) => p.q === q)) picked.push({ ...q, tag });
  };
  // 1) 졸았던 구간 문제 (구간당 최대 2개, 강조 문제 우선)
  drowsySegs.forEach((id) => {
    C.quiz.filter((q) => q.seg === id).sort((a, b) => b.star - a.star).slice(0, 2).forEach((q) => add(q, "drowsy"));
  });
  // 2) 교수님 강조 문제
  C.quiz.filter((q) => q.star).forEach((q) => add(q, "star"));
  // 3) 최소 6문제까지 채우기
  C.quiz.forEach((q) => picked.length < 6 && add(q, "normal"));
  const order = (q) => SEGS.findIndex((s) => s.id === q.seg);
  const list = picked.slice(0, 8).sort((a, b) => order(a) - order(b));
  const weight = (q) => (q.tag === "drowsy" ? 1.5 : 1);
  const totalW = list.reduce((s, q) => s + weight(q), 0);
  return list.map((q) => ({ ...q, dmg: (weight(q) / totalW) * 100 }));
}

function startBoss() {
  tracker.stop();
  show("screen-boss");
  G.boss = { qs: buildQuestions(), i: 0, bossHp: 100, playerHp: Math.max(40, Math.round(G.hp)), correct: 0, wrong: [] };
  renderBossBars();
  nextQuestion();
}

function renderBossBars() {
  const b = G.boss;
  $("boss-bar").style.width = `${Math.max(0, b.bossHp)}%`;
  $("player-bar").style.width = `${Math.max(0, b.playerHp)}%`;
  $("player-bar").classList.toggle("low", b.playerHp < 40);
  $("player-hp").textContent = Math.max(0, Math.round(b.playerHp));
}

let qTimer;
function nextQuestion() {
  const b = G.boss;
  if (b.i >= b.qs.length || b.playerHp <= 0 || b.bossHp <= 0.5) return endBoss();
  const q = b.qs[b.i];
  const seg = SEGS.find((s) => s.id === q.seg);
  $("quiz-progress").textContent = `문제 ${b.i + 1} / ${b.qs.length} · ${seg.title}`;
  const tag = $("quiz-tag");
  tag.className = `tag ${q.tag === "drowsy" ? "drowsy" : q.tag === "star" ? "star" : ""}`;
  tag.textContent =
    q.tag === "drowsy" ? `💤 내가 졸았던 구간 (데미지 x1.5)` : q.tag === "star" ? "⭐ 교수님 강조" : "📘 복습";
  $("quiz-q").textContent = q.q;
  $("quiz-feedback").hidden = true;
  const box = $("quiz-options");
  box.innerHTML = "";
  q.options.forEach((opt, i) => {
    const btn = document.createElement("button");
    btn.textContent = `${"ABCD"[i]}. ${opt}`;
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

function answer(i) {
  clearInterval(qTimer);
  const b = G.boss;
  const q = b.qs[b.i];
  const seg = SEGS.find((s) => s.id === q.seg);
  const btns = [...$("quiz-options").children];
  btns.forEach((btn, k) => {
    btn.disabled = true;
    if (k === q.answer) btn.classList.add("correct");
    else if (k === i) btn.classList.add("wrong");
  });
  const ok = i === q.answer;
  const fb = $("quiz-feedback");
  fb.hidden = false;
  fb.innerHTML = "";
  const head = document.createElement("b");
  if (ok) {
    b.correct++;
    b.bossHp -= q.dmg;
    head.textContent = q.tag === "drowsy" ? "💥 크리티컬 히트! 졸았던 구간을 극복했어요!" : "⚔️ 명중!";
    shake("boss-avatar");
  } else {
    b.playerHp -= q.tag === "drowsy" ? 20 : 15;
    b.wrong.push(q.seg);
    head.textContent = i === -1 ? "⏰ 시간 초과! 반격당했어요" : "🛡️ 반격당했어요!";
  }
  fb.append(head, document.createElement("br"), q.explain);
  const row = document.createElement("div");
  row.className = "row";
  if (!ok) {
    const re = document.createElement("button");
    re.className = "btn small";
    re.textContent = "📺 그 구간 다시 보기";
    re.onclick = () => openReplay(seg);
    const ai = document.createElement("button");
    ai.className = "btn small";
    ai.textContent = `🤖 AI에게 물어보기 (${G.hintsLeft})`;
    ai.onclick = () => openTutor(seg);
    row.append(re, ai);
  }
  const next = document.createElement("button");
  next.className = "btn small primary";
  next.textContent = "다음 ▶";
  next.onclick = () => {
    closeTutor();
    b.i++;
    nextQuestion();
  };
  row.append(next);
  fb.append(row);
  renderBossBars();
}

function shake(id) {
  const el = $(id);
  el.classList.remove("shake");
  void el.offsetWidth;
  el.classList.add("shake");
}

function openReplay(seg) {
  $("replay-title").textContent = `${seg.title} (${fmt(seg.start)}~${fmt(seg.end)})`;
  const ul = $("replay-bullets");
  ul.innerHTML = "";
  seg.bullets.forEach((b) => {
    const li = document.createElement("li");
    li.textContent = b;
    ul.appendChild(li);
  });
  $("replay-text").textContent = seg.narration;
  $("replay").hidden = false;
  speak(seg, 0);
}
$("replay-close").onclick = () => {
  $("replay").hidden = true;
  if ("speechSynthesis" in window) speechSynthesis.cancel();
};

function endBoss() {
  clearInterval(qTimer);
  const b = G.boss;
  const won = b.bossHp <= 0.5;
  toast(won ? "🏆 망각 대마왕 격파!" : b.playerHp <= 0 ? "💀 쓰러졌어요… 하지만 결과를 확인해 봐요" : "보스전 종료!", 1800);
  setTimeout(showResult, 1200);
}

// ───────────────── 결과 ─────────────────
function computeResult() {
  const log = G.focusLog.map((v) => (v == null ? 100 : v));
  const avgFocus = Math.round(log.reduce((s, v) => s + v, 0) / log.length);
  const b = G.boss;
  const accRate = b.qs.length ? b.correct / b.qs.length : 0;
  const score = avgFocus * 0.4 + accRate * 100 * 0.6;
  const grade = score >= 90 ? "S" : score >= 75 ? "A" : score >= 60 ? "B" : "C";
  const n = G.events.length;
  let title, desc;
  if (n === 0 && accRate >= 0.9) {
    title = "불면의 멀티모달 마스터";
    desc = "한 번도 졸지 않고 보스까지 완벽 격파! 이미 수강생의 자질이 충분해요.";
  } else if (accRate >= 0.8) {
    title = "크로스 어텐션 집중러";
    desc = "졸음 몬스터가 와도 핵심은 놓치지 않았어요. 전체 강좌에서 실력을 완성해 보세요!";
  } else if (n >= 3) {
    title = "꾸벅꾸벅 임베딩 탐험가";
    desc = "졸음 몬스터와 자주 마주쳤어요. 짧은 영상으로 나눠진 K-MOOC 강좌로 내 속도에 맞춰 배워 보세요.";
  } else if (accRate < 0.5) {
    title = "망각 대마왕의 단골손님";
    desc = "아직 개념이 헷갈려요. 걱정 마세요, 강좌에서 처음부터 차근차근 알려줘요!";
  } else {
    title = "떠오르는 멀티모달 루키";
    desc = "기본기는 잡혔어요! 전체 강좌로 CLIP부터 멀티모달 LLM까지 레벨업해 보세요.";
  }
  // 집중도가 가장 낮았던 구간
  const segAvg = SEGS.map((s) => {
    const slice = log.slice(Math.floor(s.start), Math.ceil(s.end));
    return { seg: s, avg: slice.reduce((a, v) => a + v, 0) / slice.length, events: G.events.filter((e) => e.seg === s.id).length };
  });
  const weakest = [...segAvg].sort((a, b) => a.avg - b.avg || b.events - a.events)[0];
  return { log, avgFocus, accRate, grade, title, desc, weakest };
}

function showResult() {
  show("screen-result");
  const R = computeResult();
  G.result = R;
  $("result-grade").textContent = R.grade;
  $("result-title").textContent = `「${R.title}」`;
  $("result-desc").textContent = R.desc;
  $("st-focus").textContent = `${R.avgFocus}%`;
  $("st-drowsy").textContent = `${G.events.length}회`;
  $("st-acc").textContent = `${Math.round(R.accRate * 100)}%`;
  $("st-hint").textContent = `${G.hintsUsed}회`;
  const w = R.weakest;
  $("weakest").innerHTML = "";
  const head = document.createElement("b");
  if (w.avg >= 99 && !G.events.length) {
    head.textContent = "🎯 모든 구간에서 집중력 유지! ";
    $("weakest").append(head, "전체 강좌에서는 이 개념들을 실습으로 직접 다뤄 봐요.");
  } else {
    head.textContent = `📉 집중이 가장 떨어진 구간: '${w.seg.title}' (${fmt(w.seg.start)}~${fmt(w.seg.end)})`;
    $("weakest").append(head, document.createElement("br"), `핵심 요약 → ${w.seg.easy}`);
  }
  $("btn-course").href = CFG.courseUrl;
  drawChart($("chart"), R.log);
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
  // 구간 배경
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
    ctx.fillText(`${i + 1}${s.emphasis ? "⭐" : ""}`, x(s.start) + 4, H - 8);
  });
  ctx.fillStyle = "#6b7394";
  ctx.fillText("100", 4, y(100) + 4);
  ctx.fillText("0", 18, y(0) + 4);
  // 집중도 선
  const grad = ctx.createLinearGradient(0, pad.t, 0, H - pad.b);
  grad.addColorStop(0, "rgba(43,75,216,.35)");
  grad.addColorStop(1, "rgba(43,75,216,0)");
  ctx.beginPath();
  log.forEach((v, i) => (i ? ctx.lineTo(x(i + 0.5), y(v)) : ctx.moveTo(x(0.5), y(v))));
  ctx.lineTo(x(log.length - 0.5), y(0));
  ctx.lineTo(x(0.5), y(0));
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.beginPath();
  log.forEach((v, i) => (i ? ctx.lineTo(x(i + 0.5), y(v)) : ctx.moveTo(x(0.5), y(v))));
  ctx.strokeStyle = "#2b4bd8";
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.lineWidth = 1;
  // 졸음/이탈 표시
  ctx.font = "16px sans-serif";
  G.events.forEach((e) => ctx.fillText(e.type === "drowsy" ? "💤" : "👀", x(e.t) - 8, pad.t - 4));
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
  ctx.fillText("졸음 몬스터를 물리쳐라!", 540, 110);
  ctx.font = "400 28px 'Noto Sans KR', sans-serif";
  ctx.fillText(`${C.school} 「${C.title}」`, 540, 160);
  ctx.font = "900 220px 'Noto Sans KR', sans-serif";
  ctx.fillText(R.grade, 540, 410);
  ctx.font = "900 54px 'Noto Sans KR', sans-serif";
  ctx.fillText(`「${R.title}」`, 540, 510);
  ctx.font = "500 34px 'Noto Sans KR', sans-serif";
  ctx.fillText(`집중도 ${R.avgFocus}%  ·  졸음 ${G.events.length}회  ·  정답률 ${Math.round(R.accRate * 100)}%`, 540, 590);
  const chart = document.createElement("canvas");
  chart.width = 920;
  chart.height = 300;
  drawChart(chart, R.log, { bg: "#ffffff" });
  ctx.drawImage(chart, 80, 650);
  ctx.font = "700 40px 'Noto Sans KR', sans-serif";
  ctx.fillText("너는 몇 분 버틸 수 있어? 🐮", 540, 1060);
  ctx.font = "400 30px 'Noto Sans KR', sans-serif";
  ctx.fillText(location.href.split("#")[0], 540, 1120);
  ctx.fillText("K-MOOC에서 무료 수강 가능", 540, 1240);
  const a = document.createElement("a");
  a.download = "졸음몬스터_결과.png";
  a.href = cv.toDataURL("image/png");
  a.click();
};

$("btn-share").onclick = async () => {
  const R = G.result;
  const text = `나는 '${C.title}' 3분 맛보기에서 「${R.title}」(${R.grade}등급)! 너는 졸음 몬스터를 이길 수 있어? 🐮💤`;
  const url = location.href.split("#")[0];
  try {
    if (navigator.share) await navigator.share({ title: "졸음 몬스터를 물리쳐라!", text, url });
    else {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      toast("📋 도전장이 복사됐어요!");
    }
  } catch {}
};
$("btn-retry").onclick = () => location.reload();

// 개발/심사용: ?demo=1 이면 강의를 8배속으로 진행
if (new URLSearchParams(location.search).get("demo")) {
  G.speed = 8;
  G.voice = false;
  $("btn-speed").textContent = "8x";
}

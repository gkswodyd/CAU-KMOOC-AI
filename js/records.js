// 학습 기록 · 배지 · 개념 마스터리 · 랭킹
// 개인 기록은 브라우저(localStorage)에 남고, CONFIG.rankApi가 있으면 전체 랭킹 서버와 연동합니다.

const KEY = "kmooc-multimodal-game-v1";

function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
}

export function getData() {
  return { nickname: "", history: [], badges: {}, mastered: {}, days: [], ...load() };
}

export function saveData(d) {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {}
}

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// 오늘(또는 어제)까지 이어진 연속 학습 일수
export function streak(days) {
  const set = new Set(days);
  const d = new Date();
  if (!set.has(today())) d.setDate(d.getDate() - 1);
  let n = 0;
  for (;;) {
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (!set.has(k)) return n;
    n++;
    d.setDate(d.getDate() - 1);
  }
}

// 구간(개념)별 마스터리: 그 구간 문제를 한 번 이상 맞힌 비율 (플레이를 거듭하며 누적)
export function mastery(data, segments, quiz) {
  return segments.map((s) => {
    const qs = quiz.filter((q) => q.seg === s.id);
    const done = qs.filter((q) => data.mastered[q.id]).length;
    return { seg: s, done, total: qs.length };
  });
}

export const BADGES = [
  { id: "first", icon: "🐣", name: "첫 도전", desc: "첫 플레이 완료" },
  { id: "fullWatch", icon: "🎬", name: "정주행", desc: "건너뛰기 없이 강의 완주" },
  { id: "noSleep", icon: "🦉", name: "올빼미", desc: "졸음·이탈 0회로 완주" },
  { id: "bossKill", icon: "⚔️", name: "대마왕 격파", desc: "망각 대마왕 쓰러뜨리기" },
  { id: "perfect", icon: "💯", name: "퍼펙트", desc: "보스전 전 문제 정답" },
  { id: "comeback", icon: "🔥", name: "역전의 용사", desc: "졸았던 구간 문제를 모두 맞히기" },
  { id: "combo5", icon: "⚡", name: "5콤보", desc: "5문제 연속 정답" },
  { id: "curious", icon: "🙋", name: "질문왕", desc: "도우미·교수님께 3번 질문" },
  { id: "gradeS", icon: "👑", name: "S등급", desc: "S등급 달성" },
  { id: "streak3", icon: "📅", name: "작심삼일 돌파", desc: "3일 연속 학습" },
  { id: "master", icon: "🧠", name: "개념 마스터", desc: "6개 개념 마스터리 100%" },
  { id: "rival", icon: "🏆", name: "도전장 승리", desc: "친구의 기록 넘기" },
];

export function checkBadges(ctx) {
  const p = ctx.play;
  const got = {
    first: true,
    fullWatch: p.watchedFrac >= 0.98,
    noSleep: p.watchedFrac >= 0.98 && p.events === 0,
    bossKill: p.won,
    perfect: p.correct === p.questions,
    comeback: p.drowsyQs > 0 && p.drowsyCorrect === p.drowsyQs,
    combo5: p.maxCombo >= 5,
    curious: p.hints >= 3,
    gradeS: p.grade === "S",
    streak3: ctx.streak >= 3,
    master: ctx.masteryAll,
    rival: !!ctx.rival && p.score > ctx.rival.score,
  };
  return BADGES.filter((b) => got[b.id]).map((b) => b.id);
}

// ── 전체 랭킹 (worker/ 의 /rank) ──
export async function fetchRanking() {
  const base = window.CONFIG.rankApi;
  if (!base) return null;
  try {
    const res = await fetch(`${base}/rank`);
    if (!res.ok) throw new Error(res.status);
    return await res.json();
  } catch (e) {
    console.warn("랭킹 불러오기 실패:", e);
    return null;
  }
}

export async function submitScore(entry) {
  const base = window.CONFIG.rankApi;
  if (!base || !entry.name) return null;
  try {
    const res = await fetch(`${base}/rank`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entry),
    });
    if (!res.ok) throw new Error(res.status);
    return await res.json();
  } catch (e) {
    console.warn("랭킹 등록 실패:", e);
    return null;
  }
}

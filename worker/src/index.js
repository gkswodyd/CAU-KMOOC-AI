// 게임 백엔드 (Cloudflare Workers)
//   POST /ask  : AI 튜터. 브라우저에 API 키를 노출하지 않기 위해 게임 → 워커 → Claude API 순서로 호출
//   GET  /rank : 전체 랭킹 TOP 20
//   POST /rank : 점수 등록 (닉네임당 최고 점수만 유지, KV 바인딩 RANK 필요)
import Anthropic from "@anthropic-ai/sdk";

const SYSTEM = `너는 중앙대학교 K-MOOC 강좌의 친절한 AI 튜터야.
학습자는 강좌를 아직 수강하지 않은 예비 수강생이고, 3분짜리 맛보기 강의를 보며 게임을 하고 있어.
- 지금 보고 있는 강의 구간 내용을 바탕으로, 고등학생도 이해할 수 있게 한국어로 답해.
- 3~5문장 이내로 짧게, 필요하면 일상적인 비유나 예시를 하나 들어.
- 강의 범위를 벗어난 질문이면 짧게 답하고 "전체 강좌에서 더 깊이 다뤄요"라고 안내해.
- 마크다운 표나 코드 블록은 쓰지 마.`;

const MAX_QUESTION = 300;
const MAX_SCORE = 3000; // 게임에서 나올 수 있는 최대 점수보다 약간 크게
const KEEP = 100; // 저장하는 랭킹 인원

function cors(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim());
  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0] || "",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

const json = (body, status, headers) =>
  new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = cors(origin, env);
    if (request.method === "OPTIONS") return new Response(null, { headers });
    if (headers["Access-Control-Allow-Origin"] !== origin) return json({ error: "origin not allowed" }, 403, headers);

    const { pathname } = new URL(request.url);
    if (pathname === "/rank") return rank(request, env, headers);
    if (pathname === "/ask" && request.method === "POST") return ask(request, env, headers);
    return json({ error: "not found" }, 404, headers);
  },
};

async function rank(request, env, headers) {
  if (!env.RANK) return json({ error: "ranking not configured" }, 501, headers);
  const board = (await env.RANK.get("board", "json")) || { top: [], total: 0 };
  if (request.method === "GET") return json({ top: board.top.slice(0, 20), total: board.total }, 200, headers);
  if (request.method !== "POST") return json({ error: "method not allowed" }, 405, headers);

  // 같은 IP에서 1분에 한 번만 등록
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (await env.RANK.get(`ip:${ip}`)) return json({ error: "too many requests" }, 429, headers);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid json" }, 400, headers);
  }
  const name = String(body.name || "").replace(/[<>]/g, "").trim().slice(0, 12);
  const score = Math.round(Number(body.score));
  const grade = ["S", "A", "B", "C"].includes(body.grade) ? body.grade : "";
  if (!name || !Number.isFinite(score) || score < 0 || score > MAX_SCORE) return json({ error: "invalid entry" }, 400, headers);

  await env.RANK.put(`ip:${ip}`, "1", { expirationTtl: 60 });
  board.total += 1;
  const prev = board.top.find((r) => r.name === name);
  if (prev) {
    if (score > prev.score) Object.assign(prev, { score, grade, date: new Date().toISOString().slice(0, 10) });
  } else board.top.push({ name, score, grade, date: new Date().toISOString().slice(0, 10) });
  board.top.sort((a, b) => b.score - a.score);
  board.top = board.top.slice(0, KEEP);
  await env.RANK.put("board", JSON.stringify(board));

  const idx = board.top.findIndex((r) => r.name === name);
  // 이번 점수보다 높은 사람 수 + 1 = 이번 판 순위
  const rankNow = board.top.filter((r) => r.score > score).length + 1;
  return json({ rank: idx === -1 ? null : rankNow, total: board.total, top: board.top.slice(0, 20) }, 200, headers);
}

async function ask(request, env, headers) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: "AI tutor not configured" }, 501, headers);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid json" }, 400, headers);
  }
  const question = String(body.question || "").slice(0, MAX_QUESTION);
  if (!question.trim()) return json({ error: "empty question" }, 400, headers);

  const seg = body.segment || {};
  const context = `강좌: ${body.course}\n현재 구간: ${seg.title}\n요점: ${(seg.bullets || []).join(" / ")}\n강의 내용: ${seg.narration}`;
  const history = (Array.isArray(body.history) ? body.history : [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-6)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 1500) }));

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  try {
    const response = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 1024,
      output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: `${SYSTEM}\n\n[강의 컨텍스트]\n${context}`,
      messages: [...history, { role: "user", content: question }],
    });
    if (response.stop_reason === "refusal") {
      return json({ answer: "그 질문에는 답하기 어려워요. 강의 내용에 대해 물어봐 주세요! 🙂" }, 200, headers);
    }
    const answer = response.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();
    return json({ answer }, 200, headers);
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return json({ error: "rate limited" }, 429, headers);
    if (err instanceof Anthropic.APIError) return json({ error: "upstream error" }, 502, headers);
    throw err;
  }
}

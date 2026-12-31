// 랭킹 서버 (Cloudflare Workers + KV, 무료 플랜으로 충분)
//   GET  /rank : 전체 랭킹 TOP 20
//   POST /rank : 점수 등록 (닉네임당 최고 점수만 유지, KV 바인딩 RANK 필요)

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

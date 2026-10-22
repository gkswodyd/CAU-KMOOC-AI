// AI 튜터 프록시 (Cloudflare Workers)
// 브라우저에 API 키를 노출하지 않기 위해 게임 → 이 워커 → Claude API 순서로 호출합니다.
import Anthropic from "@anthropic-ai/sdk";

const SYSTEM = `너는 중앙대학교 K-MOOC 강좌의 친절한 AI 튜터야.
학습자는 강좌를 아직 수강하지 않은 예비 수강생이고, 3분짜리 맛보기 강의를 보며 게임을 하고 있어.
- 지금 보고 있는 강의 구간 내용을 바탕으로, 고등학생도 이해할 수 있게 한국어로 답해.
- 3~5문장 이내로 짧게, 필요하면 일상적인 비유나 예시를 하나 들어.
- 강의 범위를 벗어난 질문이면 짧게 답하고 "전체 강좌에서 더 깊이 다뤄요"라고 안내해.
- 마크다운 표나 코드 블록은 쓰지 마.`;

const MAX_QUESTION = 300;

function cors(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim());
  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0] || "",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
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
    if (request.method !== "POST") return json({ error: "POST only" }, 405, headers);
    if (headers["Access-Control-Allow-Origin"] !== origin) return json({ error: "origin not allowed" }, 403, headers);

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
  },
};

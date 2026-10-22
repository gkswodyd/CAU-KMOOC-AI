// AI 튜터: CONFIG.aiEndpoint(Claude 프록시)가 있으면 실시간 답변, 없으면 강좌 데이터 기반 내장 답변

export async function askTutor(question, segment, history = []) {
  const { aiEndpoint } = window.CONFIG;
  if (aiEndpoint) {
    try {
      const res = await fetch(aiEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          course: window.COURSE.title,
          segment: { title: segment.title, narration: segment.narration, bullets: segment.bullets },
          history: history.slice(-6),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.answer) return data.answer;
    } catch (e) {
      console.warn("AI 튜터 연결 실패, 내장 답변 사용:", e);
    }
  }
  return localAnswer(question, segment);
}

function localAnswer(question, segment) {
  const q = question.toLowerCase().replace(/\s+/g, " ");
  const hits = Object.entries(window.COURSE.glossary).filter(([k]) => q.includes(k));
  if (/예시|예를|example/.test(q)) return `💡 예시로 볼게요!\n${segment.example}`;
  if (hits.length) return hits.map(([k, v]) => `📘 ${k}: ${v}`).join("\n\n");
  return `🙂 '${segment.title}' 구간을 쉽게 말하면…\n${segment.easy}\n\n💡 예시: ${segment.example}`;
}

// 학습 도우미: 강좌 데이터(쉬운 설명·예시·용어 사전)로 바로 답한다. 더 깊은 질문은 교수님 Q&A로 연결.

export function helperAnswer(question, segment) {
  const q = question.toLowerCase().replace(/\s+/g, " ");
  const hits = Object.entries(window.COURSE.glossary).filter(([k]) => q.includes(k));
  if (/예시|예를|example/.test(q)) return `💡 예시로 볼게요!\n${segment.example}`;
  if (hits.length) return hits.map(([k, v]) => `📘 ${k}: ${v}`).join("\n\n");
  return `🙂 '${segment.title}' 구간을 쉽게 말하면…\n${segment.easy}\n\n💡 예시: ${segment.example}\n\n더 궁금하면 아래 '교수님께 질문하기'로 직접 물어보세요!`;
}

// 교수님께 보낼 질문 문구 (Q&A 게시판에 붙여넣기용)
export function professorQuestion(question, segment) {
  const body = question?.trim() || "(궁금한 내용을 적어 주세요)";
  return `[${window.COURSE.title}] '${segment.title}' 관련 질문\n\n${body}\n\n(맛보기 게임 '졸음 몬스터를 물리쳐라'에서 남긴 질문입니다)`;
}

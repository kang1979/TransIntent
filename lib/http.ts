// 실패 응답 본문을 사용자 표시용으로 안전하게 읽는 헬퍼.
// /api/questions·/api/generate는 에러를 한국어 plain text로 반환(API_CONTRACT) —
// 그 본문을 그대로 쓰되, 프록시 HTML 에러 페이지·빈 본문은 fallback으로 방어한다.
// 렌더는 항상 텍스트 노드로만(불변 규칙 6).

const MAX_MESSAGE_LEN = 160;

export async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const text = (await res.text()).trim();
    if (!text || text.startsWith("<")) return fallback;
    return text.length > MAX_MESSAGE_LEN ? text.slice(0, MAX_MESSAGE_LEN) + "…" : text;
  } catch {
    return fallback;
  }
}

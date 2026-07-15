// 서버 데이터 레이어 (AUTH_DB_DESIGN §4-C/§4-D/§5-A).
// 서버(RSC/Route Handler) 문맥용 repo — createRepo에 getSupabaseServer(쿠키·next/headers)를 주입.
// CRUD 본체는 core.ts, 순수 매퍼는 mappers.ts(클라 안전). 이 파일만 server-only(next/headers 간접 의존).
// 브라우저 경로는 server-client.ts(getSupabaseBrowser)가 동일 core를 재사용한다.
// 불변식: 소유자 격리는 RLS(auth.uid())가 강제. 쓰기는 with check 충족 위해 getUser() uid 주입(§3-B).
import { getSupabaseServer } from "@/lib/auth/server";
import { createRepo } from "./core";

// 매퍼·Row 타입 re-export — 기존 import 경로(`@/lib/store-backend/server`) 보존.
export {
  toConversationRow,
  fromConversationRow,
  toProfileRow,
  fromProfileRow,
  toSettingsRow,
  fromSettingsRow,
} from "./mappers";
export type { ConversationRow, ProfileRow, SettingsRow } from "./mappers";

const repo = createRepo(getSupabaseServer);

export const listConversations = repo.listConversations;
export const loadConversation = repo.loadConversation;
export const saveConversation = repo.saveConversation;
export const renameConversation = repo.renameConversation;
export const deleteConversation = repo.deleteConversation;
export const loadSettings = repo.loadSettings;
export const saveSettings = repo.saveSettings;
export const listProfiles = repo.listProfiles;
export const loadProfile = repo.loadProfile;
export const saveProfile = repo.saveProfile;
export const deleteProfile = repo.deleteProfile;

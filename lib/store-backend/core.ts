// CRUD 쿼리 본체 1벌 (AUTH_DB_DESIGN §4-C/§5-A) — 클라이언트 주입형 팩토리.
// server.ts(getSupabaseServer)와 server-client.ts(getSupabaseBrowser)가 같은 CRUD를 공유한다.
// next/headers 미의존 → 클라 번들 안전. 소유자 격리는 RLS(auth.uid())가 DB에서 강제.
// 계약: 읽기/저장 에러는 **throw**(호출부/백엔드 어댑터가 처리). save는 with check 충족 위해 user_id 주입.
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Conversation,
  ConversationMeta,
  ContextProfile,
  ProfileMeta,
  Settings,
} from "@/types";
import {
  fromConversationRow,
  fromProfileRow,
  fromSettingsRow,
  toConversationRow,
  toProfileRow,
  toSettingsRow,
  type ConversationRow,
  type ProfileRow,
  type SettingsRow,
} from "./mappers";

/** throw 시맨틱을 유지하는 raw repo(서버 A4 계약과 동일). 백엔드 어댑터가 boolean으로 감싼다. */
export type Repo = {
  listConversations(): Promise<ConversationMeta[]>;
  loadConversation(id: string): Promise<Conversation | null>;
  saveConversation(conv: Conversation, uid?: string): Promise<void>;
  renameConversation(id: string, title: string): Promise<void>;
  deleteConversation(id: string): Promise<void>;
  loadSettings(): Promise<Settings | null>;
  saveSettings(s: Settings, uid?: string): Promise<void>;
  listProfiles(): Promise<ProfileMeta[]>;
  loadProfile(id: string): Promise<ContextProfile | null>;
  saveProfile(profile: ContextProfile, uid?: string): Promise<void>;
  deleteProfile(id: string): Promise<void>;
};

/**
 * @param resolveClient 매 CRUD 호출 시 인증된 Supabase 클라이언트를 반환(서버=요청스코프, 브라우저=지연싱글톤).
 */
export function createRepo(resolveClient: () => Promise<SupabaseClient>): Repo {
  /** 쓰기 소유자 uid — 넘겨받은 값 우선(왕복 절감), 없으면 getUser()로 판단(§3-B). 미인증이면 throw. */
  async function requireUserId(supabase: SupabaseClient, uid?: string): Promise<string> {
    if (uid) return uid;
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw new Error("서버 저장: 인증되지 않은 요청");
    return data.user.id;
  }

  return {
    async listConversations() {
      const supabase = await resolveClient();
      // §4-C: JSONB 제외 명시 프로젝션(대용량 blob 미전송). select * 금지.
      const { data, error } = await supabase
        .from("conversations")
        .select("id,title,updated_at")
        .order("updated_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((r) => ({
        id: r.id as string,
        title: r.title as string,
        updatedAt: new Date(r.updated_at as string).getTime(),
      }));
    },

    async loadConversation(id) {
      const supabase = await resolveClient();
      const { data, error } = await supabase.from("conversations").select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      return data ? fromConversationRow(data as ConversationRow) : null;
    },

    async saveConversation(conv, uid) {
      const supabase = await resolveClient();
      const owner = await requireUserId(supabase, uid);
      const { error } = await supabase
        .from("conversations")
        .upsert(toConversationRow(conv, owner), { onConflict: "id" });
      if (error) throw error;
    },

    async renameConversation(id, title) {
      const t = title.trim();
      if (!t) return;
      const supabase = await resolveClient();
      const { error } = await supabase
        .from("conversations")
        .update({ title: t, updated_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
    },

    async deleteConversation(id) {
      const supabase = await resolveClient();
      const { error } = await supabase.from("conversations").delete().eq("id", id);
      if (error) throw error;
    },

    async loadSettings() {
      const supabase = await resolveClient();
      const { data, error } = await supabase.from("user_settings").select("*").maybeSingle();
      if (error) throw error;
      return data ? fromSettingsRow(data as SettingsRow) : null;
    },

    async saveSettings(s, uid) {
      const supabase = await resolveClient();
      const owner = await requireUserId(supabase, uid);
      const { error } = await supabase
        .from("user_settings")
        .upsert(toSettingsRow(s, owner), { onConflict: "user_id" });
      if (error) throw error;
    },

    async listProfiles() {
      const supabase = await resolveClient();
      const { data, error } = await supabase
        .from("context_profiles")
        .select("id,name,updated_at")
        .order("updated_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((r) => ({
        id: r.id as string,
        name: r.name as string,
        updatedAt: new Date(r.updated_at as string).getTime(),
      }));
    },

    async loadProfile(id) {
      const supabase = await resolveClient();
      const { data, error } = await supabase.from("context_profiles").select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      return data ? fromProfileRow(data as ProfileRow) : null;
    },

    async saveProfile(profile, uid) {
      const supabase = await resolveClient();
      const owner = await requireUserId(supabase, uid);
      const { error } = await supabase
        .from("context_profiles")
        .upsert(toProfileRow(profile, owner), { onConflict: "id" });
      if (error) throw error;
    },

    async deleteProfile(id) {
      const supabase = await resolveClient();
      const { error } = await supabase.from("context_profiles").delete().eq("id", id);
      if (error) throw error;
    },
  };
}

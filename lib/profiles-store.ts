"use client";
// My Context 프로필 store. 저장 백엔드(selectBackend)를 SSOT로, 메타 목록만 메모리에 캐시.
// A5: 게스트=noop(저장 불가→false) / 로그인=서버 / 인증꺼짐=local. 액션은 async(Promise 반환).
import { create } from "zustand";
import { selectBackend } from "@/lib/store-backend/select";
import type { ContextItem, ContextProfile, ProfileMeta } from "@/types";

export type ProfilesState = {
  profiles: ProfileMeta[];
  hydrated: boolean;
  hydrateProfiles: () => Promise<void>;
  /** 현재 맥락을 이름 붙여 프로필로 저장. 성공 시 true(게스트=false). */
  saveAsProfile: (name: string, contexts: ContextItem[]) => Promise<boolean>;
  /** 기존 프로필의 이름·내용 편집(id·createdAt 보존, updatedAt 갱신). 성공 시 true. */
  updateProfile: (id: string, patch: { name?: string; contexts?: ContextItem[] }) => Promise<boolean>;
  removeProfile: (id: string) => Promise<void>;
  getProfile: (id: string) => Promise<ContextProfile | null>;
};

export const useProfiles = create<ProfilesState>((set) => ({
  profiles: [],
  hydrated: false,

  /** effect에서 호출 — 선택된 백엔드의 프로필 인덱스를 메모리에 반영. */
  hydrateProfiles: async () => {
    const profiles = await selectBackend().listProfiles();
    set({ profiles, hydrated: true });
  },

  saveAsProfile: async (name, contexts) => {
    const n = name.trim();
    if (!n || contexts.length === 0) return false;
    const now = Date.now();
    const profile: ContextProfile = { id: crypto.randomUUID(), name: n, contexts, createdAt: now, updatedAt: now };
    const ok = await selectBackend().saveProfile(profile); // 게스트=noop→false
    if (ok) set({ profiles: await selectBackend().listProfiles() });
    return ok;
  },

  updateProfile: async (id, patch) => {
    const backend = selectBackend();
    const cur = await backend.loadProfile(id);
    if (!cur) return false;
    const name = (patch.name ?? cur.name).trim();
    const contexts = patch.contexts ?? cur.contexts;
    if (!name || contexts.length === 0) return false; // 빈 이름/빈 맥락 거부
    const ok = await backend.saveProfile({ ...cur, name, contexts, updatedAt: Date.now() }); // id·createdAt 보존
    if (ok) set({ profiles: await backend.listProfiles() });
    return ok;
  },

  removeProfile: async (id) => {
    const backend = selectBackend();
    await backend.deleteProfile(id);
    set({ profiles: await backend.listProfiles() });
  },

  getProfile: (id) => selectBackend().loadProfile(id),
}));

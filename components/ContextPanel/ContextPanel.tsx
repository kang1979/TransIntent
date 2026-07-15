"use client";
// 적용된 맥락 패널 (S2·S3, FR-3·4) — 0003_dark 리스킨.
// 맥락 카드(수정/삭제) + 삭제 확인 모달 + 직접 추가 + "변경사항으로 다시 생성".
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useSession } from "@/lib/store";
import { useProfiles } from "@/lib/profiles-store";
import { useSettings, OPEN_SETTINGS_EVENT } from "@/lib/settings-store";
import { onStorageSync } from "@/lib/storage";
import { toast } from "@/lib/toast-store";
import { withGuestSyncHint } from "@/lib/auth/useAuth";
import { localPersistAllowed } from "@/lib/auth/local-persist";
import type { ContextItem } from "@/types";
import styles from "./ContextPanel.module.css";

const SOURCE_LABEL: Record<ContextItem["source"], string> = {
  question: "질문 답변",
  chat: "대화에서 추가",
  manual: "직접 추가",
};

/** 맥락 카드 — 질문 유래는 '수정' 시 해당 질문으로 이동, 그 외는 값 인라인 편집. + 삭제 요청. */
function ContextCard({ item, onAskDelete }: { item: ContextItem; onAskDelete: (id: string) => void }) {
  const updateContext = useSession((s) => s.updateContext);
  const questions = useSession((s) => s.questions);
  const focusQuestion = useSession((s) => s.focusQuestion);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.value);
  const inputRef = useRef<HTMLInputElement>(null);

  // 질문에서 유래(`ctx-<questionId>`)하고 그 질문이 아직 있으면 이동 대상.
  const linkedQid =
    item.source === "question" && item.id.startsWith("ctx-") ? item.id.slice(4) : "";
  const isQuestionLinked = !!linkedQid && questions.some((q) => q.id === linkedQid);

  function startEdit() {
    setDraft(item.value);
    setEditing(true);
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  // 질문 유래면 해당 질문으로 이동, 아니면 인라인 편집(폴백).
  function handleEdit() {
    if (isQuestionLinked) focusQuestion(linkedQid);
    else startEdit();
  }
  function commit() {
    const t = draft.trim();
    if (t && t !== item.value) updateContext(item.id, { value: t });
    setEditing(false);
  }
  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      commit();
    } else if (e.key === "Escape") {
      setDraft(item.value);
      setEditing(false);
    }
  }

  return (
    <div className={styles.card} data-disabled={!item.enabled ? "true" : "false"}>
      <div className={styles.cardBody}>
        <div className={styles.cardMain}>
          <div className={styles.category}>{item.label || item.category}</div>
          {editing ? (
            <input
              ref={inputRef}
              className={styles.valueInput}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={onKey}
              aria-label={`"${item.label}" 값 편집`}
            />
          ) : (
            <div className={styles.value}>{item.value}</div>
          )}
          <div className={styles.source}>{SOURCE_LABEL[item.source]}</div>
        </div>
        <div className={styles.cardActions}>
          <button
            type="button"
            className={styles.miniBtn}
            onClick={handleEdit}
            aria-label={isQuestionLinked ? "질문으로 이동" : "맥락 수정"}
            title={isQuestionLinked ? "질문으로 이동" : "수정"}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
            </svg>
          </button>
          <button
            type="button"
            className={`${styles.miniBtn} ${styles.miniDanger}`}
            onClick={() => onAskDelete(item.id)}
            aria-label="맥락 삭제"
            title="삭제"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}

export function ContextPanel() {
  const contexts = useSession((s) => s.contexts);
  const addContext = useSession((s) => s.addContext);
  const addContexts = useSession((s) => s.addContexts);
  const removeContext = useSession((s) => s.removeContext);
  const contextsDirty = useSession((s) => s.contextsDirty);
  const stage = useSession((s) => s.stage);
  const requestRegen = useSession((s) => s.requestRegen);

  const replaceContexts = useSession((s) => s.replaceContexts);

  // My Context 프로필
  const profiles = useProfiles((s) => s.profiles);
  const hydrateProfiles = useProfiles((s) => s.hydrateProfiles);
  const saveAsProfile = useProfiles((s) => s.saveAsProfile);
  const updateProfile = useProfiles((s) => s.updateProfile);
  const removeProfile = useProfiles((s) => s.removeProfile);
  const getProfile = useProfiles((s) => s.getProfile);

  // 나의 기본 맥락(설정) — 표시칩 계산용.
  const personalContexts = useSettings((s) => s.personalContexts);
  const personalContextEnabled = useSettings((s) => s.personalContextEnabled);
  const activePersonal = personalContextEnabled ? personalContexts.filter((c) => c.enabled).length : 0;

  const [draft, setDraft] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [profileName, setProfileName] = useState<string | null>(null); // null = 저장폼 닫힘
  const [loadMode, setLoadMode] = useState<"append" | "replace">("append"); // 불러오기 방식
  const [renameId, setRenameId] = useState<string | null>(null); // 프로필 인라인 이름변경 대상
  const [renameValue, setRenameValue] = useState("");
  // 프로필 파괴적 동작(덮어쓰기 불러오기·삭제) 확인 모달 대상. null = 닫힘.
  const [profileConfirm, setProfileConfirm] = useState<{ kind: "replace" | "delete"; id: string; name: string } | null>(null);
  const profileInputRef = useRef<HTMLInputElement>(null);

  const activeCount = contexts.filter((c) => c.enabled).length;
  const ctxToDelete = contexts.find((c) => c.id === deleteId) ?? null;
  // 결과 단계에서 (a) 이미 변경됐거나 (b) 아직 확정 안 된 입력이 있으면 버튼 활성.
  // (b) 덕에 값만 치고 "+"를 안 눌러도 버튼이 켜지고, 클릭 시 handleRegen이 먼저 확정한다.
  const canRegen = stage === "result" && (contextsDirty || draft.trim().length > 0);

  function handleAdd() {
    const v = draft.trim();
    if (!v) return;
    // "레이블: 값" 형태면 분리, 아니면 레이블 "추가".
    const idx = v.indexOf(":");
    if (idx > 0 && idx <= 8) addContext(v.slice(0, idx).trim(), v.slice(idx + 1).trim());
    else addContext("추가", v);
    setDraft("");
  }
  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleAdd();
    }
  }
  function confirmDelete() {
    if (deleteId) removeContext(deleteId);
    setDeleteId(null);
  }
  // "변경사항으로 다시 생성": 입력창에 대기 중인 draft가 있으면 먼저 맥락으로 확정('+' 생략 허용),
  // 그 다음 결과 단계·변경 있을 때만 재생성 신호. 커밋 직후 상태는 스토어 최신값으로 판정.
  function handleRegen() {
    if (draft.trim()) handleAdd();
    const s = useSession.getState();
    if (s.stage === "result" && s.contextsDirty) requestRegen();
  }

  // 현재 활성 맥락을 프로필로 저장. quota 실패 시 폼 유지(이름 보존 → 재시도 가능).
  async function commitSaveProfile() {
    const name = (profileName ?? "").trim();
    const active = contexts.filter((c) => c.enabled);
    if (name && active.length > 0) {
      if (!(await saveAsProfile(name, active))) {
        // 게스트 무저장(§13-F): 용량 문제로 오해되는 실패 문구 대신 로그인 유도.
        if (!localPersistAllowed()) {
          toast.info("로그인하면 My Context 프로필을 저장할 수 있어요.");
        } else {
          toast.error(withGuestSyncHint("프로필 저장에 실패했어요. 저장 공간이 부족하거나 네트워크 문제일 수 있어요."));
        }
        return;
      }
      toast.success("프로필을 저장했어요.");
    }
    setProfileName(null);
  }
  // 프로필 불러오기: 저장 맥락을 현재 세션에 주입. 방식(추가/덮어쓰기)은 loadMode.
  async function loadProfileById(id: string) {
    const p = await getProfile(id);
    if (!p) return;
    const items = p.contexts.map((c) => ({ label: c.label, value: c.value, category: c.category, enabled: c.enabled }));
    if (loadMode === "replace") {
      replaceContexts(items);
      toast.success(`"${p.name}" 맥락 ${items.length}개로 덮어썼어요.`);
    } else {
      addContexts(items);
      toast.success(`"${p.name}" 맥락 ${items.length}개를 추가했어요.`);
    }
  }
  // 칩 클릭: 덮어쓰기 + 지울 맥락이 있으면 확인 모달, 그 외(추가·현재 맥락 없음)는 즉시 실행.
  function requestLoadProfile(id: string, name: string) {
    if (loadMode === "replace" && contexts.length > 0) setProfileConfirm({ kind: "replace", id, name });
    else void loadProfileById(id);
  }
  // 확인 모달 확정: 종류에 따라 덮어쓰기 불러오기 또는 삭제 실행 후 닫기.
  function confirmProfileAction() {
    if (!profileConfirm) return;
    if (profileConfirm.kind === "replace") void loadProfileById(profileConfirm.id);
    else void removeProfile(profileConfirm.id);
    setProfileConfirm(null);
  }
  // 프로필 인라인 이름변경.
  function startRename(id: string, name: string) {
    setRenameId(id);
    setRenameValue(name);
  }
  async function commitRename() {
    if (!renameId) return;
    const id = renameId;
    const v = renameValue.trim();
    setRenameId(null);
    if (v) {
      if (!(await updateProfile(id, { name: v }))) {
        if (!localPersistAllowed()) toast.info("로그인하면 프로필을 관리할 수 있어요.");
        else toast.error("이름 변경에 실패했어요.");
      }
    }
  }
  function onRenameKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      commitRename();
    } else if (e.key === "Escape") {
      setRenameId(null);
    }
  }
  function onProfileKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      commitSaveProfile();
    } else if (e.key === "Escape") {
      setProfileName(null);
    }
  }

  // Escape로 모달 닫기.
  useEffect(() => {
    if (!deleteId) return;
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setDeleteId(null);
    };
    document.addEventListener("keydown", onEsc);
    return () => document.removeEventListener("keydown", onEsc);
  }, [deleteId]);

  // Escape로 프로필 확인 모달 닫기.
  useEffect(() => {
    if (!profileConfirm) return;
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setProfileConfirm(null);
    };
    document.addEventListener("keydown", onEsc);
    return () => document.removeEventListener("keydown", onEsc);
  }, [profileConfirm]);

  // 저장폼 열리면 포커스.
  useEffect(() => {
    if (profileName !== null) profileInputRef.current?.focus();
  }, [profileName]);

  // 탭 동기화: 다른 탭의 프로필 저장/삭제를 목록에 반영.
  useEffect(() => onStorageSync(hydrateProfiles), [hydrateProfiles]);

  return (
    <div className={styles.root}>
      <div className={styles.header}>
        <div className={styles.title}>
          적용된 맥락
          <span className={styles.countBadge}>{activeCount}</span>
        </div>
        <div className={styles.subtitle}>생성 전·후 언제든 수정·삭제할 수 있어요.</div>
        {activePersonal > 0 && (
          <div className={styles.personalNote}>
            <span>나의 기본 맥락 {activePersonal}개 자동 적용</span>
            <button
              type="button"
              className={styles.manageLink}
              onClick={() => window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT))}
            >
              설정에서 관리
            </button>
          </div>
        )}
      </div>

      <div className={styles.list}>
        {contexts.length === 0 ? (
          <p className={styles.empty} role="status">
            질문에 답하면 여기에
            <br />맥락이 쌓여요.
          </p>
        ) : (
          contexts.map((c) => <ContextCard key={c.id} item={c} onAskDelete={setDeleteId} />)
        )}
      </div>

      <div className={styles.footer}>
        {/* My Context — 재사용 맥락 프로필 */}
        <div className={styles.profiles}>
          <div className={styles.profilesHead}>
            <span className={styles.profilesTitle}>내 맥락 프로필</span>
            {profileName === null ? (
              // 저장 버튼: 폼이 닫혀 있을 때만.
              <button
                type="button"
                className={styles.profileSaveBtn}
                onClick={() => setProfileName("")}
                disabled={activeCount === 0}
                title={activeCount === 0 ? "저장할 맥락이 없어요" : "현재 맥락을 프로필로 저장"}
              >
                현재 맥락 저장
              </button>
            ) : null}
          </div>

          {/* "나의 기본 맥락"(자동 적용)과 구분되는 개념임을 한 줄로 설명. */}
          <p className={styles.profilesDesc}>저장해 두고 다른 대화에서 다시 불러오는 맥락 묶음</p>

          {profiles.length === 0 && profileName === null && (
            <p className={styles.profileEmptyHint}>현재 맥락을 저장해 두면 다른 대화에서 바로 불러올 수 있어요.</p>
          )}

          {profileName !== null && (
            <div className={styles.addRow}>
              <input
                ref={profileInputRef}
                className={styles.addInput}
                placeholder="프로필 이름…"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                onKeyDown={onProfileKey}
                aria-label="프로필 이름"
              />
              <button type="button" className={styles.addBtn} onClick={commitSaveProfile} aria-label="프로필 저장">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12l5 5L20 6" />
                </svg>
              </button>
              {/* 저장 취소 — 모바일엔 Escape가 없으므로 눈에 보이는 닫기 제공. */}
              <button type="button" className={styles.saveCancelBtn} onClick={() => setProfileName(null)} aria-label="저장 취소" title="취소">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
          )}

          {profiles.length > 0 && (
            <>
              {/* 저장 영역과 불러오기 영역의 시각적 구분. */}
              <div className={styles.profileDivider} />
              <div className={styles.loadModeRow}>
                <span className={styles.loadModeLabel}>불러오기</span>
                <div className={styles.loadModeToggle} role="radiogroup" aria-label="불러오기 방식">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={loadMode === "append"}
                    className={styles.loadModeChip}
                    data-active={loadMode === "append" ? "true" : "false"}
                    onClick={() => setLoadMode("append")}
                    title="현재 맥락에 추가"
                  >
                    추가
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={loadMode === "replace"}
                    className={styles.loadModeChip}
                    data-active={loadMode === "replace" ? "true" : "false"}
                    onClick={() => setLoadMode("replace")}
                    title="현재 맥락을 전부 지우고 이 프로필로 교체"
                  >
                    덮어쓰기
                  </button>
                </div>
              </div>
              {/* 토글이 즉시 실행이 아니라 '방식 스위치'임을 알림. */}
              <p className={styles.loadHint}>칩을 누르면 이 방식으로 불러와요.</p>
              <ul className={styles.profileList}>
                {profiles.map((p) => (
                  <li key={p.id} className={styles.profileChip}>
                    {renameId === p.id ? (
                      <input
                        autoFocus
                        className={styles.profileRenameInput}
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={onRenameKey}
                        aria-label="프로필 이름 변경"
                      />
                    ) : (
                      <>
                        <button
                          type="button"
                          className={styles.profileLoad}
                          onClick={() => requestLoadProfile(p.id, p.name)}
                          title={loadMode === "replace" ? "현재 맥락을 이 프로필로 덮어쓰기" : "이 프로필의 맥락을 현재 대화에 추가"}
                        >
                          {p.name}
                        </button>
                        <button
                          type="button"
                          className={styles.profileEdit}
                          onClick={() => startRename(p.id, p.name)}
                          aria-label={`"${p.name}" 이름 변경`}
                          title="이름 변경"
                        >
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          className={styles.profileDelete}
                          onClick={() => setProfileConfirm({ kind: "delete", id: p.id, name: p.name })}
                          aria-label={`"${p.name}" 프로필 삭제`}
                          title="삭제"
                        >
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                            <path d="M18 6 6 18M6 6l12 12" />
                          </svg>
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        <div className={styles.addRow}>
          <input
            className={styles.addInput}
            placeholder="맥락 직접 추가…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            aria-label="맥락 직접 추가"
          />
          <button type="button" className={styles.addBtn} onClick={handleAdd} aria-label="맥락 추가">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>
        <button
          type="button"
          className={styles.regenBtn}
          onClick={handleRegen}
          disabled={!canRegen}
          aria-disabled={!canRegen}
          title={canRegen ? "변경된 맥락으로 다시 생성" : "변경사항이 없어요"}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6" />
          </svg>
          변경사항으로 다시 생성
        </button>
      </div>

      {/* 맥락 삭제 확인 모달 — body 포털(글래스 패널·드로어의 backdrop-filter/transform 클리핑 회피) */}
      {ctxToDelete &&
        createPortal(
        <div
          className={styles.overlay}
          role="dialog"
          aria-modal="true"
          aria-label="맥락 삭제 확인"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeleteId(null);
          }}
        >
          <div className={styles.modal}>
            <div className={styles.modalIcon}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ff7a5c" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 7h16M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M10 11v6M14 11v6" />
              </svg>
            </div>
            <div className={styles.modalTitle}>이 맥락을 삭제할까요?</div>
            <div className={styles.modalCategory}>{ctxToDelete.label || ctxToDelete.category}</div>
            <div className={styles.modalValue}>&ldquo;{ctxToDelete.value}&rdquo;</div>
            <div className={styles.modalActions}>
              <button type="button" className={styles.cancelBtn} onClick={() => setDeleteId(null)}>취소</button>
              <button type="button" className={styles.deleteBtn} onClick={confirmDelete}>삭제</button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 프로필 파괴적 동작 확인 모달 — 덮어쓰기 불러오기 / 프로필 삭제 공용. body 포털. */}
      {profileConfirm &&
        createPortal(
          <div
            className={styles.overlay}
            role="dialog"
            aria-modal="true"
            aria-label={profileConfirm.kind === "replace" ? "덮어쓰기 확인" : "프로필 삭제 확인"}
            onClick={(e) => {
              if (e.target === e.currentTarget) setProfileConfirm(null);
            }}
          >
            <div className={styles.modal}>
              <div className={styles.modalIcon}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ff7a5c" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  {profileConfirm.kind === "replace" ? (
                    <path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
                  ) : (
                    <path d="M4 7h16M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M10 11v6M14 11v6" />
                  )}
                </svg>
              </div>
              <div className={styles.modalTitle}>
                {profileConfirm.kind === "replace" ? "이 프로필로 덮어쓸까요?" : "이 프로필을 삭제할까요?"}
              </div>
              <div className={styles.modalValue}>
                {profileConfirm.kind === "replace" ? (
                  <>현재 맥락 {contexts.length}개가 사라지고 &ldquo;{profileConfirm.name}&rdquo;(으)로 교체돼요.</>
                ) : (
                  <>&ldquo;{profileConfirm.name}&rdquo;</>
                )}
              </div>
              <div className={styles.modalActions}>
                <button type="button" className={styles.cancelBtn} onClick={() => setProfileConfirm(null)}>취소</button>
                <button type="button" className={styles.deleteBtn} onClick={confirmProfileAction}>
                  {profileConfirm.kind === "replace" ? "덮어쓰기" : "삭제"}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

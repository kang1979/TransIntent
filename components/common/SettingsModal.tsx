"use client";
// SettingsModal — 테마·언어·부가설정 + 나의 기본 맥락·내 맥락 프로필 관리.
// 표준 모달 패턴: overlay/role=dialog/aria-modal/ESC/배경클릭/초기 포커스+복귀.
// body 포털: 사이드바(backdrop-filter + overflow:hidden) 안에서 렌더돼도 오버레이가 클리핑되지 않도록.
// 프로필 내용 편집/새로 만들기는 모달 본문을 에디터 서브뷰로 전환(좁은 중첩 UI 회피).
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useSettings } from "@/lib/settings-store";
import { useProfiles } from "@/lib/profiles-store";
import { onStorageSync } from "@/lib/storage";
import { toast } from "@/lib/toast-store";
import { localPersistAllowed } from "@/lib/auth/local-persist";
import { adapters } from "@/lib/deeplink";
import type { ContextItem, ContextProfile } from "@/types";
import { ThemeToggle } from "./ThemeToggle";
import { LangToggle } from "./LangToggle";
import { ContextListEditor } from "./ContextListEditor";
import styles from "./SettingsModal.module.css";

type Props = {
  onClose: () => void;
};

/** 프로필 편집 서브뷰 상태. null = 메인 뷰. */
type Subview = { kind: "new" } | { kind: "edit"; id: string } | null;

export function SettingsModal({ onClose }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  const defaultTarget = useSettings((s) => s.defaultTarget);
  const setDefaultTarget = useSettings((s) => s.setDefaultTarget);
  const clearDefaultTarget = useSettings((s) => s.clearDefaultTarget);
  const quality = useSettings((s) => s.quality);
  const setQuality = useSettings((s) => s.setQuality);
  const noticeDismissed = useSettings((s) => s.noticeDismissed);
  const restoreNotice = useSettings((s) => s.restoreNotice);

  // 나의 기본 맥락
  const personalContexts = useSettings((s) => s.personalContexts);
  const personalContextEnabled = useSettings((s) => s.personalContextEnabled);
  const addPersonalContext = useSettings((s) => s.addPersonalContext);
  const updatePersonalContext = useSettings((s) => s.updatePersonalContext);
  const removePersonalContext = useSettings((s) => s.removePersonalContext);
  const togglePersonalContext = useSettings((s) => s.togglePersonalContext);
  const setPersonalContextEnabled = useSettings((s) => s.setPersonalContextEnabled);

  // 내 맥락 프로필
  const profiles = useProfiles((s) => s.profiles);
  const hydrateProfiles = useProfiles((s) => s.hydrateProfiles);
  const saveAsProfile = useProfiles((s) => s.saveAsProfile);
  const updateProfile = useProfiles((s) => s.updateProfile);
  const removeProfile = useProfiles((s) => s.removeProfile);
  const getProfile = useProfiles((s) => s.getProfile);

  const [subview, setSubview] = useState<Subview>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);

  useEffect(() => {
    const prevFocus = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.key === "Escape") {
        // 서브뷰 열려 있으면 먼저 서브뷰만 닫기.
        if (subview) setSubview(null);
        else onClose();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      prevFocus?.focus?.(); // 트리거(톱니 버튼)로 포커스 복귀
    };
  }, [onClose, subview]);

  // 프로필 목록 하이드레이트 + 다른 탭 동기화.
  useEffect(() => {
    hydrateProfiles();
    return onStorageSync(hydrateProfiles);
  }, [hydrateProfiles]);

  function guestOr(quotaMsg: string) {
    if (!localPersistAllowed()) toast.info("로그인하면 맥락 프로필을 저장할 수 있어요.");
    else toast.error(quotaMsg);
  }

  function startRename(id: string, name: string) {
    setDeleteId(null);
    setRenameId(id);
    setRenameValue(name);
  }
  async function commitRename() {
    if (!renameId) return;
    const id = renameId;
    const v = renameValue.trim();
    setRenameId(null);
    if (v) {
      if (!(await updateProfile(id, { name: v }))) guestOr("이름 변경에 실패했어요.");
    }
  }
  async function confirmDelete(id: string) {
    setDeleteId(null);
    await removeProfile(id);
  }

  // 편집 대상 프로필을 백엔드에서 비동기 로드(서버 왕복 가능) — subview 변경 시 재조회.
  const [editing, setEditing] = useState<ContextProfile | null>(null);
  const [editLoading, setEditLoading] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      await Promise.resolve(); // 동기 setState 회피(effect 본문 밖으로 지연)
      if (cancelled) return;
      if (subview?.kind !== "edit") {
        setEditing(null);
        setEditLoading(false);
        return;
      }
      setEditLoading(true);
      const p = await getProfile(subview.id);
      if (cancelled) return;
      setEditing(p);
      setEditLoading(false);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [subview, getProfile]);

  // ── 프로필 편집 서브뷰 본문 ──
  if (subview) {
    // 편집 대상 로딩 중이면 에디터를 아직 열지 않는다(초기값이 빈 채로 마운트되는 것 방지).
    if (subview.kind === "edit" && editLoading) {
      return createPortal(
        <div className={styles.overlay} role="dialog" aria-modal="true" aria-busy="true" aria-labelledby={titleId}>
          <div className={styles.modal}>
            <p id={titleId} className={styles.subLoading}>불러오는 중…</p>
          </div>
        </div>,
        document.body,
      );
    }
    const initialName = subview.kind === "edit" ? editing?.name ?? "" : "";
    const initialItems: ContextItem[] = subview.kind === "edit" ? editing?.contexts ?? [] : [];
    return createPortal(
      <ProfileEditor
        titleId={titleId}
        mode={subview.kind}
        initialName={initialName}
        initialItems={initialItems}
        onCancel={() => setSubview(null)}
        onSave={async (name, items) => {
          const ok =
            subview.kind === "new"
              ? await saveAsProfile(name, items)
              : await updateProfile(subview.id, { name, contexts: items });
          if (!ok) {
            guestOr("프로필 저장에 실패했어요. 저장 공간이 부족하거나 네트워크 문제일 수 있어요.");
            return;
          }
          toast.success(subview.kind === "new" ? "프로필을 만들었어요." : "프로필을 저장했어요.");
          setSubview(null);
        }}
      />,
      document.body,
    );
  }

  return createPortal(
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // 오버레이 클릭 닫기
      }}
    >
      <div className={styles.modal}>
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            설정
          </h2>
          <button ref={closeRef} type="button" className={styles.iconClose} aria-label="설정 닫기" onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>테마</span>
          <ThemeToggle />
        </div>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>언어</span>
          <LangToggle />
        </div>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>기본 AI 챗</span>
          <div className={styles.chips} role="radiogroup" aria-label="기본 AI 챗 선택">
            <button
              type="button"
              role="radio"
              aria-checked={defaultTarget === undefined}
              className={styles.chip}
              data-active={defaultTarget === undefined ? "true" : "false"}
              onClick={clearDefaultTarget}
            >
              자동(최근 사용)
            </button>
            {adapters.map((a) => (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={defaultTarget === a.id}
                className={styles.chip}
                data-active={defaultTarget === a.id ? "true" : "false"}
                onClick={() => setDefaultTarget(a.id)}
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>생성 품질</span>
          <div className={styles.chips} role="radiogroup" aria-label="생성 품질 모드 선택">
            <button
              type="button"
              role="radio"
              aria-checked={quality === "fast"}
              className={styles.chip}
              data-active={quality === "fast" ? "true" : "false"}
              onClick={() => setQuality("fast")}
              title="의도를 반영해 한 번에 생성 — 빠름"
            >
              빠르게
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={quality === "max"}
              className={styles.chip}
              data-active={quality === "max" ? "true" : "false"}
              onClick={() => setQuality("max")}
              title="초안→자기검토→최종(정제 루프) — 더 높은 품질, 더 느림"
            >
              최고 품질
            </button>
          </div>
        </div>

        {/* 나의 기본 맥락 — 항상 자동 적용되는 전역 맥락 */}
        <div className={styles.section}>
          <div className={styles.sectionHead}>
            <span className={styles.sectionLabel}>나의 기본 맥락</span>
            <div className={styles.chips} role="radiogroup" aria-label="나의 기본 맥락 사용 여부">
              <button
                type="button"
                role="radio"
                aria-checked={personalContextEnabled}
                className={styles.chipSm}
                data-active={personalContextEnabled ? "true" : "false"}
                onClick={() => setPersonalContextEnabled(true)}
              >
                사용
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={!personalContextEnabled}
                className={styles.chipSm}
                data-active={!personalContextEnabled ? "true" : "false"}
                onClick={() => setPersonalContextEnabled(false)}
              >
                끄기
              </button>
            </div>
          </div>
          <p className={styles.hint}>모든 생성에 자동으로 적용돼요. 체크를 해제하면 항목별로 잠시 뺄 수 있어요.</p>
          <ContextListEditor
            items={personalContexts}
            onAdd={addPersonalContext}
            onUpdate={updatePersonalContext}
            onRemove={removePersonalContext}
            onToggle={togglePersonalContext}
            addPlaceholder="기본 맥락 추가 (예: 직무: 마케터)"
            emptyText="아직 기본 맥락이 없어요. 자주 쓰는 배경을 추가해 보세요."
          />
        </div>

        {/* 내 맥락 프로필 — 재사용 맥락 묶음 관리 */}
        <div className={styles.section}>
          <div className={styles.sectionHead}>
            <span className={styles.sectionLabel}>내 맥락 프로필</span>
            <button type="button" className={styles.ghostBtn} onClick={() => setSubview({ kind: "new" })}>
              새 프로필
            </button>
          </div>
          {profiles.length === 0 ? (
            <p className={styles.hint}>저장한 프로필이 없어요. 사이드바에서 현재 맥락을 저장하거나 “새 프로필”로 만들 수 있어요.</p>
          ) : (
            <ul className={styles.profileList}>
              {profiles.map((p) => (
                <li key={p.id} className={styles.profileRow}>
                  {renameId === p.id ? (
                    <input
                      autoFocus
                      className={styles.renameInput}
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={commitRename}
                      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          commitRename();
                        } else if (e.key === "Escape") {
                          setRenameId(null);
                        }
                      }}
                      aria-label="프로필 이름 변경"
                    />
                  ) : deleteId === p.id ? (
                    <div className={styles.confirmRow}>
                      <span className={styles.confirmText}>삭제할까요?</span>
                      <button type="button" className={styles.confirmDelete} onClick={() => confirmDelete(p.id)}>
                        삭제
                      </button>
                      <button type="button" className={styles.confirmCancel} onClick={() => setDeleteId(null)}>
                        취소
                      </button>
                    </div>
                  ) : (
                    <>
                      <span className={styles.profileName} title={p.name}>
                        {p.name}
                      </span>
                      <div className={styles.profileActions}>
                        <button type="button" className={styles.miniBtn} onClick={() => startRename(p.id, p.name)} aria-label={`"${p.name}" 이름 변경`} title="이름 변경">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
                          </svg>
                        </button>
                        <button type="button" className={styles.miniBtn} onClick={() => setSubview({ kind: "edit", id: p.id })} aria-label={`"${p.name}" 내용 편집`} title="내용 편집">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M4 6h16M4 12h16M4 18h10" />
                          </svg>
                        </button>
                        <button type="button" className={`${styles.miniBtn} ${styles.miniDanger}`} onClick={() => { setRenameId(null); setDeleteId(p.id); }} aria-label={`"${p.name}" 삭제`} title="삭제">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                            <path d="M18 6 6 18M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>안전 고지</span>
          <div className={styles.noticeRow}>
            <span className={styles.noticeState}>{noticeDismissed ? "숨김" : "표시 중"}</span>
            <button
              type="button"
              className={styles.ghostBtn}
              onClick={restoreNotice}
              disabled={!noticeDismissed}
            >
              다시 보기
            </button>
          </div>
        </div>

        <div className={styles.actions}>
          <button type="button" className={styles.primary} onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ── 프로필 편집기(신규/편집 공용) ── 로컬 draft로 항목을 편집하고 저장 시 상위 콜백.
function ProfileEditor({
  titleId,
  mode,
  initialName,
  initialItems,
  onCancel,
  onSave,
}: {
  titleId: string;
  mode: "new" | "edit";
  initialName: string;
  initialItems: ContextItem[];
  onCancel: () => void;
  onSave: (name: string, items: ContextItem[]) => void;
}) {
  const [name, setName] = useState(initialName);
  const [items, setItems] = useState<ContextItem[]>(initialItems);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const canSave = name.trim().length > 0 && items.length > 0;

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby={titleId}
      onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className={styles.modal}>
        <div className={styles.header}>
          <button type="button" className={styles.iconClose} aria-label="뒤로" onClick={onCancel}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <h2 id={titleId} className={styles.title}>{mode === "new" ? "새 프로필" : "프로필 편집"}</h2>
          <span style={{ width: 30 }} aria-hidden="true" />
        </div>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>프로필 이름</span>
          <input
            ref={nameRef}
            className={styles.nameInput}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="프로필 이름…"
            aria-label="프로필 이름"
          />
        </div>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>맥락 항목</span>
          <ContextListEditor
            items={items}
            onAdd={(label, value) =>
              setItems((prev) => [
                ...prev,
                { id: crypto.randomUUID(), category: "기타", label, value, source: "manual", enabled: true },
              ])
            }
            onUpdate={(id, patch) => setItems((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)))}
            onRemove={(id) => setItems((prev) => prev.filter((c) => c.id !== id))}
            addPlaceholder="맥락 추가 (예: 톤: 친근하게)"
            emptyText="맥락 항목을 하나 이상 추가하세요."
          />
        </div>

        <div className={styles.actions}>
          <button type="button" className={styles.ghostBtn} onClick={onCancel}>취소</button>
          <button type="button" className={styles.primary} disabled={!canSave} onClick={() => onSave(name.trim(), items)}>
            저장
          </button>
        </div>
      </div>
    </div>
  );
}

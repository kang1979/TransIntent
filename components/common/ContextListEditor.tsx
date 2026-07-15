"use client";
// 맥락 항목(label:value) 리스트 편집기 — 컨트롤드 프리미티브.
// 나의 기본 맥락(설정)·프로필 내용 편집에서 공용. 추가는 "레이블: 값" 파싱(ContextPanel와 동일 관습).
import { useRef, useState, type KeyboardEvent } from "react";
import type { ContextItem } from "@/types";
import styles from "./ContextListEditor.module.css";

type Props = {
  items: ContextItem[];
  onAdd: (label: string, value: string) => void;
  onUpdate: (id: string, patch: { label?: string; value?: string }) => void;
  onRemove: (id: string) => void;
  /** 있으면 개별 enabled 토글 UI 노출(나의 기본 맥락용). */
  onToggle?: (id: string) => void;
  addPlaceholder?: string;
  emptyText?: string;
};

/** "레이블: 값" 분리(콜론 위치 1~8) — ContextPanel handleAdd와 동일 규칙. 없으면 레이블 "추가". */
function parseEntry(raw: string): { label: string; value: string } {
  const v = raw.trim();
  const idx = v.indexOf(":");
  if (idx > 0 && idx <= 8) return { label: v.slice(0, idx).trim(), value: v.slice(idx + 1).trim() };
  return { label: "추가", value: v };
}

function ItemRow({ item, onUpdate, onRemove, onToggle }: {
  item: ContextItem;
  onUpdate: Props["onUpdate"];
  onRemove: Props["onRemove"];
  onToggle?: Props["onToggle"];
}) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(item.label);
  const [value, setValue] = useState(item.value);
  const valueRef = useRef<HTMLInputElement>(null);

  function startEdit() {
    setLabel(item.label);
    setValue(item.value);
    setEditing(true);
    setTimeout(() => valueRef.current?.focus(), 0);
  }
  function commit() {
    const l = label.trim();
    const v = value.trim();
    if (v && (l !== item.label || v !== item.value)) onUpdate(item.id, { label: l || item.label, value: v });
    setEditing(false);
  }
  function cancel() {
    setLabel(item.label);
    setValue(item.value);
    setEditing(false);
  }
  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      commit();
    } else if (e.key === "Escape") {
      cancel();
    }
  }

  return (
    <li className={styles.row} data-disabled={onToggle && !item.enabled ? "true" : "false"}>
      {onToggle && (
        <input
          type="checkbox"
          className={styles.toggle}
          checked={item.enabled}
          onChange={() => onToggle(item.id)}
          aria-label={`"${item.label}" 사용`}
        />
      )}
      <div className={styles.main}>
        {editing ? (
          <div className={styles.editFields}>
            <input
              className={styles.labelInput}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              onKeyDown={onKey}
              placeholder="레이블"
              aria-label="레이블 편집"
            />
            <input
              ref={valueRef}
              className={styles.valueInput}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onBlur={commit}
              onKeyDown={onKey}
              placeholder="값"
              aria-label="값 편집"
            />
          </div>
        ) : (
          <>
            <div className={styles.label}>{item.label}</div>
            <div className={styles.value}>{item.value}</div>
          </>
        )}
      </div>
      <div className={styles.actions}>
        {!editing && (
          <button type="button" className={styles.miniBtn} onClick={startEdit} aria-label="맥락 수정" title="수정">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
            </svg>
          </button>
        )}
        <button
          type="button"
          className={`${styles.miniBtn} ${styles.miniDanger}`}
          onClick={() => onRemove(item.id)}
          aria-label="맥락 삭제"
          title="삭제"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
    </li>
  );
}

export function ContextListEditor({
  items,
  onAdd,
  onUpdate,
  onRemove,
  onToggle,
  addPlaceholder = "맥락 추가 (예: 톤: 친근하게)",
  emptyText = "아직 맥락이 없어요.",
}: Props) {
  const [draft, setDraft] = useState("");

  function handleAdd() {
    const v = draft.trim();
    if (!v) return;
    const { label, value } = parseEntry(v);
    onAdd(label, value);
    setDraft("");
  }
  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleAdd();
    }
  }

  return (
    <div className={styles.root}>
      {items.length === 0 ? (
        <p className={styles.empty}>{emptyText}</p>
      ) : (
        <ul className={styles.list}>
          {items.map((it) => (
            <ItemRow key={it.id} item={it} onUpdate={onUpdate} onRemove={onRemove} onToggle={onToggle} />
          ))}
        </ul>
      )}
      <div className={styles.addRow}>
        <input
          className={styles.addInput}
          placeholder={addPlaceholder}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          aria-label="맥락 직접 추가"
        />
        <button type="button" className={styles.addBtn} onClick={handleAdd} aria-label="맥락 추가" disabled={!draft.trim()}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </div>
    </div>
  );
}

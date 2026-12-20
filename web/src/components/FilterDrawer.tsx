import { useEffect, useMemo, useRef, useState } from "react";
import { buildQueue } from "../store/filter";
import { buildBackupJson } from "../store/storage";
import { buildSyncShareUrl, type SyncStatus } from "../store/sync";
import { ALL_WORDS } from "../store/useStudyStore";
import {
  DEFAULT_FILTER,
  TAG_COLORS,
  type DrivingConfig,
  type FilterQuery,
  type PersistedStateV1,
  type TagColorKey,
  type TagDefinition
} from "../types/state";
import { CATEGORIES, type WordEntry } from "../types/vocab";
import { DrivingSettingsPanel } from "./DrivingSettingsPanel";
import { ShuffleIcon } from "./Icons";

export type DrawerTab = "filter" | "tags" | "backup" | "settings";

interface FilterDrawerProps {
  open: boolean;
  initialTab?: DrawerTab;
  state: PersistedStateV1;
  queue: WordEntry[];
  currentIndex: number;
  currentWord: WordEntry | null;
  tagCounts: { counts: Record<string, number>; untagged: number };
  onClose: () => void;
  onUpdateFilter: (updater: (prev: FilterQuery) => FilterQuery) => void;
  onReshuffle: () => void;
  onCreateTag: (name: string, color: TagColorKey) => string | null;
  onUpdateTag: (tagId: string, patch: { name?: string; color?: TagColorKey }) => boolean;
  onDeleteTag: (tagId: string) => void;
  onJumpToIndex: (nextIndex: number) => void;
  onResetProgress: () => void;
  onImportBackup: (jsonText: string, mode: "replace" | "merge") => void;
  syncEndpoint: string | null;
  syncStatus: SyncStatus;
  syncError: string | null;
  lastSyncedAt: number | null;
  onConnectSync: (input: string) => Promise<string | null>;
  onCreateSync: () => Promise<string | null>;
  onDisconnectSync: () => void;
  onSyncNow: () => void;
  onUpdateDriving: (patch: Partial<DrivingConfig>) => void;
  onToggleAutoSpeak: (enabled: boolean) => void;
}

export function FilterDrawer({
  open,
  initialTab = "filter",
  state,
  queue,
  currentIndex,
  currentWord,
  tagCounts,
  onClose,
  onUpdateFilter,
  onReshuffle,
  onCreateTag,
  onUpdateTag,
  onDeleteTag,
  onJumpToIndex,
  onResetProgress,
  onImportBackup,
  syncEndpoint,
  syncStatus,
  syncError,
  lastSyncedAt,
  onConnectSync,
  onCreateSync,
  onDisconnectSync,
  onSyncNow,
  onUpdateDriving,
  onToggleAutoSpeak
}: FilterDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>(initialTab);
  const [newTagName, setNewTagName] = useState("");
  const [newTagColor, setNewTagColor] = useState<TagColorKey>("sky");
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [jsonCopied, setJsonCopied] = useState(false);
  const [syncLinkCopied, setSyncLinkCopied] = useState(false);
  const [jumpInput, setJumpInput] = useState("");
  const [syncInput, setSyncInput] = useState("");
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncEditing, setSyncEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editTagName, setEditTagName] = useState("");
  const [editTagColor, setEditTagColor] = useState<TagColorKey>("sky");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const searchInputRef = useRef("");
  const searchTimerRef = useRef<number | null>(null);
  const onUpdateFilterRef = useRef(onUpdateFilter);
  onUpdateFilterRef.current = onUpdateFilter;

  const commitSearch = (value: string) => {
    const next = value.trim() ? value : undefined;
    onUpdateFilterRef.current((prev) => {
      if ((prev.query ?? "") === (next ?? "")) return prev;
      return { ...prev, query: next };
    });
  };

  const flushSearch = () => {
    if (searchTimerRef.current === null) return;
    window.clearTimeout(searchTimerRef.current);
    searchTimerRef.current = null;
    commitSearch(searchInputRef.current);
  };

  const handleSearchInput = (value: string) => {
    searchInputRef.current = value;
    setSearchInput(value);
    if (searchTimerRef.current !== null) window.clearTimeout(searchTimerRef.current);
    searchTimerRef.current = window.setTimeout(() => {
      searchTimerRef.current = null;
      commitSearch(value);
    }, 220);
  };

  const clearSearch = () => {
    if (searchTimerRef.current !== null) {
      window.clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
    searchInputRef.current = "";
    setSearchInput("");
    onUpdateFilterRef.current((prev) => ({ ...prev, query: undefined }));
  };

  // 仅在抽屉打开或指定初始页签变化时重置，避免筛选/切换词时把用户正查看的页签与提示清掉
  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setNotice(null);
    setSyncEditing(false);
    setEditingTagId(null);
    setJumpInput(queue.length > 0 ? String(currentIndex + 1) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab]);

  // 抽屉打开时同步搜索词；关闭时把尚未防抖提交的搜索立即生效，避免输入后立刻关闭丢失
  useEffect(() => {
    if (open) {
      const q = state.activeFilter.query ?? "";
      searchInputRef.current = q;
      setSearchInput(q);
    } else {
      flushSearch();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, state.activeFilter.query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const exportJson = useMemo(() => (open ? buildBackupJson(state) : ""), [open, state]);

  if (!open) return null;

  const filter = state.activeFilter;
  const previewCount = buildQueue(ALL_WORDS, state.annotations, filter, null).length;
  const exportSizeKb = (new Blob([exportJson]).size / 1024).toFixed(1);
  const cursorCount = Object.keys(state.cursors).length;
  const annotatedCount = Object.keys(state.annotations).length;

  const toggleIncludeTag = (tagId: string) => {
    onUpdateFilter((prev) => {
      const exists = prev.includeTags.includes(tagId);
      return {
        ...prev,
        untaggedOnly: false,
        includeTags: exists
          ? prev.includeTags.filter((id) => id !== tagId)
          : [...prev.includeTags, tagId],
        excludeTags: exists ? prev.excludeTags : prev.excludeTags.filter((id) => id !== tagId)
      };
    });
  };

  const toggleExcludeTag = (tagId: string) => {
    onUpdateFilter((prev) => {
      const exists = prev.excludeTags.includes(tagId);
      return {
        ...prev,
        untaggedOnly: false,
        excludeTags: exists
          ? prev.excludeTags.filter((id) => id !== tagId)
          : [...prev.excludeTags, tagId],
        includeTags: exists ? prev.includeTags : prev.includeTags.filter((id) => id !== tagId)
      };
    });
  };

  const handleCreateTag = (e: React.FormEvent) => {
    e.preventDefault();
    const created = onCreateTag(newTagName, newTagColor);
    if (created) {
      setNewTagName("");
      setNotice("已新建自定义标签");
    } else {
      setNotice("请输入不重复的标签名称");
    }
  };

  const startEditTag = (tag: TagDefinition) => {
    setEditingTagId(tag.id);
    setEditTagName(tag.name);
    setEditTagColor(tag.color);
    setNotice(null);
  };

  const handleSaveEditTag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTagId) return;
    const ok = onUpdateTag(editingTagId, { name: editTagName, color: editTagColor });
    if (!ok) {
      setNotice("标签名称不能为空，且不能与已有标签重名");
      return;
    }
    setEditingTagId(null);
    setNotice("已更新标签名称与颜色");
  };

  const handleDeleteTag = (tag: TagDefinition) => {
    if (!window.confirm(`确定删除标签「${tag.name}」吗？相关词条上的该标签也会一并移除。`)) {
      return;
    }
    onDeleteTag(tag.id);
    if (editingTagId === tag.id) setEditingTagId(null);
    setNotice(`已删除标签「${tag.name}」`);
  };

  const handleJumpProgress = (e: React.FormEvent) => {
    e.preventDefault();
    if (queue.length === 0) return;
    const parsed = Number.parseInt(jumpInput, 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > queue.length) {
      setNotice(`请输入 1 ~ ${queue.length} 之间的序号`);
      return;
    }
    onJumpToIndex(parsed - 1);
    setNotice(`已跳转到第 ${parsed} 词（${queue[parsed - 1]?.word ?? ""}）并更新配置进度`);
  };

  const handleConfirmDownload = () => {
    const blob = new Blob([exportJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    a.href = url;
    a.download = `ogden-850-config-${date}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice("已导出包含单词进度与播放配置的 JSON 文件");
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(exportJson);
      setJsonCopied(true);
      setTimeout(() => setJsonCopied(false), 2000);
    } catch {
      setNotice("复制失败，请手动选中预览框内容复制");
    }
  };

  const handleConnectSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (syncBusy) return;
    setSyncBusy(true);
    try {
      const err = await onConnectSync(syncInput);
      if (err) {
        setNotice(err);
      } else {
        setSyncInput("");
        setSyncEditing(false);
        setNotice("已连接云端同步，正在拉取远端状态…");
      }
    } finally {
      setSyncBusy(false);
    }
  };

  const handleCreateSync = async () => {
    if (syncBusy) return;
    setSyncBusy(true);
    try {
      const err = await onCreateSync();
      setNotice(err ?? "已创建新的同步空间，正在拉取远端状态…");
    } finally {
      setSyncBusy(false);
    }
  };

  const handleCopySyncEndpoint = async () => {
    if (!syncEndpoint) return;
    try {
      await navigator.clipboard.writeText(buildSyncShareUrl(syncEndpoint));
      setSyncLinkCopied(true);
      setTimeout(() => setSyncLinkCopied(false), 2000);
    } catch {
      setNotice("复制失败，请手动选中地址复制");
    }
  };

  const syncStatusText = !syncEndpoint
    ? ""
    : syncStatus === "pulling"
      ? "正在同步…"
      : syncStatus === "error"
        ? `同步失败：${syncError ?? "未知错误"}`
        : lastSyncedAt
          ? `已同步 · ${new Date(lastSyncedAt).toLocaleString("zh-CN", {
              month: "numeric",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit"
            })}`
          : "已连接";

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      onImportBackup(text, importMode);
      setNotice(importMode === "merge" ? "已合并导入标签、标注与单词进度" : "已覆盖恢复全部配置与进度");
    } catch {
      setNotice("导入失败：JSON 格式无效");
    } finally {
      e.target.value = "";
    }
  };

  return (
    <div
      className="drawer-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="筛选与设置"
    >
      <div className="drawer-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-handle" />
        <div className="drawer-header">
          <div className="drawer-tabs">
            <button
              type="button"
              className={tab === "filter" ? "active" : ""}
              onClick={() => {
                setTab("filter");
                setNotice(null);
              }}
            >
              筛选 ({previewCount})
            </button>
            <button
              type="button"
              className={tab === "tags" ? "active" : ""}
              onClick={() => {
                setTab("tags");
                setNotice(null);
              }}
            >
              标签管理
            </button>
            <button
              type="button"
              className={tab === "backup" ? "active" : ""}
              onClick={() => {
                setTab("backup");
                setNotice(null);
              }}
            >
              配置与备份
            </button>
            <button
              type="button"
              className={tab === "settings" ? "active" : ""}
              onClick={() => {
                setTab("settings");
                setNotice(null);
              }}
            >
              设置
            </button>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>

        <div className="drawer-body">
          {notice && <div className="drawer-notice">{notice}</div>}

          {tab === "filter" && (
            <div className="drawer-section-list">
              <section className="drawer-section">
                <div className="section-head">
                  <h4>关键词搜索</h4>
                  {searchInput && (
                    <button type="button" className="link-btn" onClick={clearSearch}>
                      清除搜索
                    </button>
                  )}
                </div>
                <input
                  type="search"
                  className="search-input"
                  maxLength={64}
                  placeholder="搜索单词 / 释义 / 例句 / 同义词…"
                  value={searchInput}
                  onChange={(e) => handleSearchInput(e.target.value)}
                  onBlur={flushSearch}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") flushSearch();
                  }}
                />
                <p className="muted-text">
                  匹配范围：英文单词、中文释义、英文释义、核心画面、例句与同义词辨析。
                </p>
              </section>

              <section className="drawer-section">
                <div className="section-head">
                  <h4>词类范围</h4>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      if (searchTimerRef.current !== null) {
                        window.clearTimeout(searchTimerRef.current);
                        searchTimerRef.current = null;
                      }
                      searchInputRef.current = "";
                      setSearchInput("");
                      onUpdateFilter(() => ({ ...DEFAULT_FILTER }));
                    }}
                  >
                    重置全部条件
                  </button>
                </div>
                <div className="chip-grid">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat.code}
                      type="button"
                      className={`chip ${filter.category === cat.code ? "active" : ""}`}
                      data-cat={cat.code}
                      onClick={() =>
                        onUpdateFilter((prev) => ({ ...prev, category: cat.code }))
                      }
                    >
                      {cat.shortZh}
                    </button>
                  ))}
                </div>
              </section>

              <section className="drawer-section">
                <div className="section-head">
                  <h4>快捷筛选</h4>
                </div>
                <div className="chip-row">
                  <button
                    type="button"
                    className={`chip ${filter.excludeTags.includes("mastered") ? "active" : ""}`}
                    onClick={() => toggleExcludeTag("mastered")}
                  >
                    排除已掌握 ({tagCounts.counts.mastered ?? 0})
                  </button>
                  <button
                    type="button"
                    className={`chip ${filter.untaggedOnly ? "active" : ""}`}
                    onClick={() =>
                      onUpdateFilter((prev) => ({
                        ...prev,
                        untaggedOnly: !prev.untaggedOnly,
                        includeTags: !prev.untaggedOnly ? [] : prev.includeTags,
                        excludeTags: !prev.untaggedOnly ? [] : prev.excludeTags
                      }))
                    }
                  >
                    仅看未标记 ({tagCounts.untagged})
                  </button>
                </div>
              </section>

              <section className="drawer-section">
                <div className="section-head">
                  <h4>包含标签（命中即可刷卡与自动播放）</h4>
                  {filter.includeTags.length > 1 && (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() =>
                        onUpdateFilter((prev) => ({
                          ...prev,
                          includeMode: prev.includeMode === "any" ? "all" : "any"
                        }))
                      }
                    >
                      匹配：{filter.includeMode === "any" ? "任一" : "全部"}
                    </button>
                  )}
                </div>
                <div className="chip-row">
                  {state.tags.map((tag) => {
                    const active = filter.includeTags.includes(tag.id);
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        className={`chip tag-chip color-${tag.color} ${active ? "active" : ""}`}
                        aria-pressed={active}
                        onClick={() => toggleIncludeTag(tag.id)}
                      >
                        <span className="tag-dot" />
                        {tag.name} ({tagCounts.counts[tag.id] ?? 0})
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="drawer-section">
                <div className="section-head">
                  <h4>排除标签</h4>
                </div>
                <div className="chip-row">
                  {state.tags.map((tag) => {
                    const active = filter.excludeTags.includes(tag.id);
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        className={`chip ${active ? "active danger" : ""}`}
                        aria-pressed={active}
                        onClick={() => toggleExcludeTag(tag.id)}
                      >
                        排除 {tag.name}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="drawer-section">
                <div className="section-head">
                  <h4>队列顺序（断点独立记忆）</h4>
                </div>
                <div className="chip-row">
                  <button
                    type="button"
                    className={`chip ${filter.order === "sequential" ? "active" : ""}`}
                    onClick={() =>
                      onUpdateFilter((prev) => ({ ...prev, order: "sequential" }))
                    }
                  >
                    Ogden 顺序
                  </button>
                  <button
                    type="button"
                    className={`chip ${filter.order === "shuffle" ? "active" : ""}`}
                    onClick={() =>
                      onUpdateFilter((prev) => ({ ...prev, order: "shuffle" }))
                    }
                  >
                    <ShuffleIcon size={14} /> 固定乱序
                  </button>
                  {filter.order === "shuffle" && (
                    <button type="button" className="chip" onClick={onReshuffle}>
                      重新洗牌
                    </button>
                  )}
                </div>
              </section>
            </div>
          )}

          {tab === "tags" && (
            <div className="drawer-section-list">
              <form className="new-tag-form" onSubmit={handleCreateTag}>
                <input
                  type="text"
                  maxLength={16}
                  placeholder="新建自定义标签（如：易混介词、高频动词）"
                  value={newTagName}
                  onChange={(e) => setNewTagName(e.target.value)}
                />
                <div className="color-picker-row">
                  <div className="color-dots">
                    {TAG_COLORS.map((c) => (
                      <button
                        key={c.key}
                        type="button"
                        className={`color-swatch ${newTagColor === c.key ? "selected" : ""}`}
                        style={{ backgroundColor: c.hex }}
                        aria-label={c.label}
                        onClick={() => setNewTagColor(c.key)}
                      />
                    ))}
                  </div>
                  <button type="submit" className="primary-btn small">
                    添加标签
                  </button>
                </div>
              </form>

              <div className="tag-manage-list">
                {state.tags.map((tag) => (
                  <div key={tag.id} className="tag-manage-item">
                    {editingTagId === tag.id ? (
                      <form className="new-tag-form tag-edit-form" onSubmit={handleSaveEditTag}>
                        <input
                          type="text"
                          maxLength={16}
                          value={editTagName}
                          onChange={(e) => setEditTagName(e.target.value)}
                          aria-label="编辑标签名称"
                          autoFocus
                        />
                        <div className="color-picker-row">
                          <div className="color-dots">
                            {TAG_COLORS.map((c) => (
                              <button
                                key={c.key}
                                type="button"
                                className={`color-swatch ${editTagColor === c.key ? "selected" : ""}`}
                                style={{ backgroundColor: c.hex }}
                                aria-label={c.label}
                                onClick={() => setEditTagColor(c.key)}
                              />
                            ))}
                          </div>
                          <div className="tag-row-actions">
                            <button type="submit" className="primary-btn small">
                              保存
                            </button>
                            <button
                              type="button"
                              className="link-btn"
                              onClick={() => setEditingTagId(null)}
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      </form>
                    ) : (
                      <div className="tag-manage-row">
                        <div className="tag-row-main">
                          <span className={`tag-pill color-${tag.color}`}>
                            <span className="tag-dot" />
                            {tag.name}
                          </span>
                          <span className="muted-text">{tagCounts.counts[tag.id] ?? 0} 词</span>
                        </div>
                        {tag.preset ? (
                          <span className="preset-badge">预设</span>
                        ) : (
                          <div className="tag-row-actions">
                            <button
                              type="button"
                              className="link-btn"
                              onClick={() => startEditTag(tag)}
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              className="danger-link"
                              onClick={() => handleDeleteTag(tag)}
                            >
                              删除
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "settings" && (
            <div className="drawer-section-list">
              <section className="drawer-section">
                <h4>播放节奏与语音配置</h4>
                <DrivingSettingsPanel
                  state={state}
                  onUpdateDriving={onUpdateDriving}
                  onToggleAutoSpeak={onToggleAutoSpeak}
                />
              </section>
            </div>
          )}

          {tab === "backup" && (
            <div className="drawer-section-list">
              <section className="drawer-section">
                <div className="section-head">
                  <h4>当前单词进度（已维护在配置中）</h4>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      onResetProgress();
                      setNotice("已将当前队列进度重置到第 1 词");
                    }}
                    disabled={queue.length === 0}
                  >
                    重置到第 1 词
                  </button>
                </div>

                <div className="config-summary-grid">
                  <div className="summary-tile">
                    <span className="summary-label">当前单词</span>
                    <strong className="summary-value">
                      {currentWord ? `${currentWord.word}` : "无"}
                    </strong>
                    <span className="summary-sub">
                      {queue.length > 0 ? `第 ${currentIndex + 1} / ${queue.length} 词` : "空队列"}
                    </span>
                  </div>
                  <div className="summary-tile">
                    <span className="summary-label">累计学习</span>
                    <strong className="summary-value">{state.progress.learnedCount} / 850</strong>
                    <span className="summary-sub">
                      掌握 {state.progress.masteredCount} · 背错 {state.progress.wrongCount} · 重点{" "}
                      {state.progress.starredCount}
                    </span>
                  </div>
                  <div className="summary-tile">
                    <span className="summary-label">断点与标签</span>
                    <strong className="summary-value">
                      {cursorCount} 视图断点 · {state.tags.length} 标签
                    </strong>
                    <span className="summary-sub">已记录 {annotatedCount} 个词条状态</span>
                  </div>
                </div>

                {queue.length > 0 && (
                  <form className="progress-jump-row" onSubmit={handleJumpProgress}>
                    <label htmlFor="progress-jump-input">快速定位进度序号：</label>
                    <input
                      id="progress-jump-input"
                      type="number"
                      min={1}
                      max={queue.length}
                      value={jumpInput}
                      onChange={(e) => setJumpInput(e.target.value)}
                    />
                    <button type="submit" className="secondary-btn small">
                      跳转
                    </button>
                  </form>
                )}
              </section>

              <section className="drawer-section">
                <div className="section-head">
                  <h4>配置预览与导出</h4>
                  <span className="muted-text">{exportSizeKb} KB</span>
                </div>
                <p className="muted-text">
                  导出配置包含单词进度、各筛选视图断点、标签与词条标注、以及自动播放参数。建议先预览确认内容后再导出。
                </p>

                <div className="backup-actions">
                  <button
                    type="button"
                    className={previewOpen ? "secondary-btn" : "primary-btn"}
                    onClick={() => setPreviewOpen((v) => !v)}
                  >
                    {previewOpen ? "收起配置预览" : "预览完整配置 JSON"}
                  </button>

                  {previewOpen && (
                    <div className="json-preview-panel">
                      <pre className="json-preview-box">{exportJson}</pre>
                      <div className="preview-export-actions">
                        <button
                          type="button"
                          className="primary-btn"
                          onClick={handleConfirmDownload}
                        >
                          确认导出 JSON 文件
                        </button>
                        <button
                          type="button"
                          className="secondary-btn"
                          onClick={() => void handleCopyJson()}
                        >
                          {jsonCopied ? "已复制 ✓" : "复制 JSON"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </section>

              <section className="drawer-section">
                <h4>导入配置与进度</h4>
                <div className="import-box">
                  <div className="import-actions">
                    <button
                      type="button"
                      className={`chip ${importMode === "merge" ? "active" : ""}`}
                      onClick={() => setImportMode("merge")}
                    >
                      合并导入
                    </button>
                    <button
                      type="button"
                      className={`chip ${importMode === "replace" ? "active" : ""}`}
                      onClick={() => setImportMode("replace")}
                    >
                      覆盖恢复
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="application/json,.json"
                      hidden
                      onChange={handleImportFile}
                    />
                    <button
                      type="button"
                      className="secondary-btn small"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      选择 JSON 文件
                    </button>
                  </div>
                  <p className="muted-text">
                    {importMode === "merge"
                      ? "合并：保留较新进度，标签按名称去重"
                      : "覆盖：用文件内容替换全部配置与进度"}
                  </p>
                </div>
              </section>

              <section className="drawer-section">
                <div className="section-head">
                  <h4>云端同步（多端共用）</h4>
                </div>
                {syncEndpoint && !syncEditing ? (
                  <div className="import-box">
                    <p className="muted-text sync-endpoint">{syncEndpoint}</p>
                    <p className={`muted-text ${syncStatus === "error" ? "sync-error-text" : ""}`}>
                      {syncStatusText}
                    </p>
                    <div className="backup-actions sync-actions">
                      <button type="button" className="secondary-btn" onClick={onSyncNow}>
                        立即同步
                      </button>
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => void handleCopySyncEndpoint()}
                      >
                        {syncLinkCopied ? "已复制 ✓" : "复制同步链接"}
                      </button>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => {
                          setSyncInput(syncEndpoint ?? "");
                          setSyncEditing(true);
                        }}
                      >
                        更换链接
                      </button>
                      <button type="button" className="danger-link" onClick={onDisconnectSync}>
                        断开同步
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="import-box">
                    <form className="sync-connect-form" onSubmit={handleConnectSync}>
                      <input
                        type="url"
                        inputMode="url"
                        placeholder="粘贴同步链接或地址，支持他人分享的同步服务"
                        value={syncInput}
                        onChange={(e) => setSyncInput(e.target.value)}
                      />
                      <button type="submit" className="primary-btn small" disabled={syncBusy}>
                        {syncBusy ? "连接中…" : "加入"}
                      </button>
                      <button
                        type="button"
                        className="secondary-btn small"
                        onClick={() => void handleCreateSync()}
                        disabled={syncBusy || Boolean(syncEndpoint)}
                      >
                        创建新同步
                      </button>
                      {syncEditing && (
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() => {
                            setSyncEditing(false);
                            setSyncInput("");
                          }}
                        >
                          取消
                        </button>
                      )}
                    </form>
                    <p className="muted-text">
                      {syncEndpoint
                        ? "支持粘贴他人分享的任意同步服务链接，加入或切换同步空间。"
                        : "token 随机生成；创建后点「复制同步链接」分享给其他设备，对方打开即自动同步。"}
                    </p>
                  </div>
                )}
              </section>

              <section className="drawer-section about-box">
                <h4>关于与词库致谢</h4>
                <p className="muted-text">
                  基础词表源自 Charles Kay Ogden 1930 年发布的公共领域词表{" "}
                  <em>Basic English (850 words)</em>；中文释义、核心画面、例句与同义词辨析整理参考自
                  ogden.munch.love。
                </p>
                <p className="muted-text">
                  安装提示：在 Android Chrome 浏览器菜单中点击“添加到主屏幕 / 安装应用”，即可获得全屏类原生体验并支持离线缓存。
                </p>
              </section>
            </div>
          )}
        </div>

        <div className="drawer-footer">
          <button type="button" className="primary-btn full" onClick={onClose}>
            完成（当前词列 {previewCount} 词）
          </button>
        </div>
      </div>
    </div>
  );
}

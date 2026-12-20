import { useCallback, useEffect, useRef, useState } from "react";
import { speechEngine } from "../engine/speech";
import type { PersistedStateV1, ThemeMode } from "../types/state";
import { CATEGORY_MAP, getWordLengthTier, type WordEntry } from "../types/vocab";
import type { DrawerTab } from "./FilterDrawer";
import {
  CarIcon,
  FilterIcon,
  ShareIcon,
  SpeakerIcon,
  SunMoonIcon
} from "./Icons";

interface StudyViewProps {
  state: PersistedStateV1;
  queue: WordEntry[];
  currentIndex: number;
  currentWord: WordEntry | null;
  /** 抽屉打开时暂停自动朗读与键盘快捷键，避免操作抽屉时误切词或误翻面 */
  drawerOpen: boolean;
  onNext: () => void;
  onPrev: () => void;
  onToggleTag: (wordId: string, tagId: string) => void;
  onMarkReviewed: (wordId: string) => void;
  onOpenDrawer: (tab?: DrawerTab) => void;
  onShare: () => void;
  onEnterDriving: () => void;
  onCycleTheme: (next: ThemeMode) => void;
  onToggleAutoSpeak: (enabled: boolean) => void;
  onResetFilter: () => void;
}

export function StudyView({
  state,
  queue,
  currentIndex,
  currentWord,
  drawerOpen,
  onNext,
  onPrev,
  onToggleTag,
  onMarkReviewed,
  onOpenDrawer,
  onShare,
  onEnterDriving,
  onCycleTheme,
  onToggleAutoSpeak,
  onResetFilter
}: StudyViewProps) {
  const [flipped, setFlipped] = useState(false);
  const [synsOpen, setSynsOpen] = useState(false);
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  // 朗读任务代号：切词或点读新音频后旧任务立即失效，避免其 finally/续播污染最新状态
  const speakOpRef = useRef(0);

  // 切词时重置翻面和同义词展开态，并按开关自动朗读当前单词
  useEffect(() => {
    speechEngine.stop();
    speakOpRef.current += 1;
    setFlipped(false);
    setSynsOpen(false);
    setSpeakingKey(null);
    if (!currentWord) return;
    // 预取下一词核心音频
    const nextWord = queue[(currentIndex + 1) % Math.max(1, queue.length)];
    if (nextWord) {
      speechEngine.prefetch([
        nextWord.audio.word,
        nextWord.audio.example,
        nextWord.audio.spell,
        nextWord.audio.exampleZh
      ]);
    }
    if (state.autoSpeakOnCard && !drawerOpen) {
      void speakWord(currentWord);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentWord?.id]);

  // 打开筛选/设置抽屉时立即停掉卡片朗读，避免搜索筛词时在后台连续自动发声
  useEffect(() => {
    if (!drawerOpen) return;
    speechEngine.stop();
    speakOpRef.current += 1;
    setSpeakingKey(null);
  }, [drawerOpen]);

  const handleFlip = useCallback(() => {
    if (!currentWord) return;
    speechEngine.unlock();
    const next = !flipped;
    setFlipped(next);
    if (next) onMarkReviewed(currentWord.id);
  }, [flipped, currentWord, onMarkReviewed]);

  // 桌面端键盘快捷键
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (drawerOpen) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        onNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        onPrev();
      } else if (e.key === " ") {
        e.preventDefault();
        handleFlip();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onNext, onPrev, handleFlip, drawerOpen]);

  const handleSpeak = async (
    text: string,
    audioUrl: string | undefined,
    lang: "en-US" | "zh-CN",
    key: string
  ) => {
    const op = ++speakOpRef.current;
    setSpeakingKey(key);
    try {
      await speechEngine.speak(text, {
        lang,
        audioUrl,
        rate: lang === "zh-CN" ? state.driving.zhSpeechRate : state.driving.enSpeechRate
      });
    } finally {
      if (speakOpRef.current === op) setSpeakingKey(null);
    }
  };

  // 朗读单词：读完后拼读一遍字母
  const speakWord = async (entry: WordEntry) => {
    const op = ++speakOpRef.current;
    setSpeakingKey("word");
    try {
      const result = await speechEngine.speak(entry.word, {
        lang: "en-US",
        audioUrl: entry.audio.word,
        rate: state.driving.enSpeechRate
      });
      if (result !== "completed" || speakOpRef.current !== op) return;
      const spelled = entry.word
        .replace(/[^a-z]/gi, "")
        .split("")
        .join(", ");
      if (spelled) {
        await speechEngine.speak(spelled, {
          lang: "en-US",
          audioUrl: entry.audio.spell,
          rate: state.driving.enSpeechRate
        });
      }
    } finally {
      if (speakOpRef.current === op) setSpeakingKey(null);
    }
  };

  // 朗读例句：英文播完后接着播中文译文
  const speakExample = async (entry: WordEntry) => {
    const op = ++speakOpRef.current;
    setSpeakingKey("ex");
    try {
      const result = await speechEngine.speak(entry.example, {
        lang: "en-US",
        audioUrl: entry.audio.example,
        rate: state.driving.enSpeechRate
      });
      if (result !== "completed" || speakOpRef.current !== op) return;
      if (entry.exampleZh) {
        await speechEngine.speak(entry.exampleZh, {
          lang: "zh-CN",
          audioUrl: entry.audio.exampleZh,
          rate: state.driving.zhSpeechRate
        });
      }
    } finally {
      if (speakOpRef.current === op) setSpeakingKey(null);
    }
  };

  // 仅点击空白区域翻面：排除按钮/链接，且目标元素自身不含直接文字
  const handleBlankFlip = (e: React.MouseEvent) => {
    const el = e.target as HTMLElement;
    if (el.closest("button, a, input, select, textarea")) return;
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) return;
    }
    handleFlip();
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) onNext();
      else onPrev();
    }
  };

  const nextTheme = (): ThemeMode => {
    if (state.theme === "system") return "dark";
    if (state.theme === "dark") return "light";
    return "system";
  };

  const filterSummary = () => {
    const parts: string[] = [];
    const f = state.activeFilter;
    parts.push(f.category === "all" ? "全部" : CATEGORY_MAP[f.category].shortZh);
    if (f.untaggedOnly) {
      parts.push("未标记");
    } else {
      if (f.includeTags.length > 0) {
        const names = f.includeTags
          .map((id) => state.tags.find((t) => t.id === id)?.name)
          .filter(Boolean);
        if (names.length) parts.push(names.join("+"));
      }
      if (f.excludeTags.length > 0) {
        const excluded = f.excludeTags
          .map((id) => state.tags.find((t) => t.id === id)?.name)
          .filter(Boolean);
        if (excluded.length) parts.push(`不含${excluded.join("/")}`);
      }
      if (f.includeTags.length > 1 && f.includeMode === "all") parts.push("全部命中");
    }
    if (f.order === "shuffle") parts.push("乱序");
    if (f.query?.trim()) parts.push(`“${f.query.trim()}”`);
    return parts.join(" · ");
  };

  const activeWordTags = currentWord ? state.annotations[currentWord.id]?.tags ?? [] : [];
  const wordTier = currentWord ? getWordLengthTier(currentWord.word) : "";
  const progressPct = queue.length > 0 ? ((currentIndex + 1) / queue.length) * 100 : 0;

  return (
    <div className="study-shell">
      <header className="topbar">
        <button
          type="button"
          className="filter-pill-btn"
          onClick={() => onOpenDrawer("filter")}
          aria-label="打开筛选与标签"
          title={filterSummary()}
        >
          <FilterIcon size={15} />
          <span className="filter-pill-text">{filterSummary()}</span>
          <span className="filter-pill-count">{queue.length}</span>
        </button>

        <div className="topbar-actions">
          <button
            type="button"
            className={`icon-btn ${state.autoSpeakOnCard ? "active" : ""}`}
            aria-pressed={state.autoSpeakOnCard}
            onClick={() => onToggleAutoSpeak(!state.autoSpeakOnCard)}
            title={state.autoSpeakOnCard ? "自动读词：开" : "自动读词：关"}
            aria-label="切换切词自动发音"
          >
            <SpeakerIcon size={17} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => onCycleTheme(nextTheme())}
            title={`主题：${state.theme}`}
            aria-label="切换明暗主题"
          >
            <SunMoonIcon size={17} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onShare}
            title="分享同步链接"
            aria-label="分享同步链接"
          >
            <ShareIcon size={17} />
          </button>
          <button
            type="button"
            className="drive-entry-btn"
            onClick={onEnterDriving}
            disabled={queue.length === 0}
          >
            <CarIcon size={16} />
            <span>自动播放</span>
          </button>
        </div>
      </header>

      <div className="progress-track" aria-hidden="true">
        <div className="progress-fill" style={{ width: `${progressPct}%` }} />
      </div>

      <main
        className="study-stage"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {!currentWord ? (
          <div className="empty-card">
            <div className="empty-title">当前筛选条件没有匹配的单词</div>
            <p className="muted-text">可以放宽筛选条件，或切换到全部词库继续学习。</p>
            <div className="empty-actions">
              <button type="button" className="primary-btn" onClick={onResetFilter}>
                恢复全部 850 词
              </button>
              <button type="button" className="secondary-btn" onClick={() => onOpenDrawer("filter")}>
                调整筛选条件
              </button>
            </div>
          </div>
        ) : (
          <article className="word-card" data-cat={currentWord.category}>
            <div className="card-accent-bar" />

            <div className="card-meta-row" onClick={handleBlankFlip}>
              <span className="cat-badge" data-cat={currentWord.category}>
                {CATEGORY_MAP[currentWord.category].zh} · {CATEGORY_MAP[currentWord.category].en}
              </span>
              <span className="card-counter">
                {currentIndex + 1} / {queue.length}
              </span>
            </div>

            {!flipped ? (
              <div className="card-front" onClick={handleBlankFlip}>
                <div className="card-front-main">
                  <button
                    type="button"
                    className={`word-display ${wordTier} ${speakingKey === "word" ? "playing" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void speakWord(currentWord);
                    }}
                  >
                    {currentWord.word}
                  </button>
                  <div className="ipa-row">
                    <span className="ipa-text">{currentWord.ipa.us}</span>
                    <button
                      type="button"
                      className={`speak-chip ${speakingKey === "word" ? "playing" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void speakWord(currentWord);
                      }}
                      aria-label="朗读单词"
                    >
                      <SpeakerIcon size={16} />
                      <span>美音</span>
                    </button>
                  </div>

                  {activeWordTags.length > 0 && (
                    <div className="front-tags">
                      {activeWordTags.map((tagId) => {
                        const def = state.tags.find((t) => t.id === tagId);
                        if (!def) return null;
                        return (
                          <span key={tagId} className={`tag-pill small color-${def.color}`}>
                            <span className="tag-dot" />
                            {def.name}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flip-hint">左右滑切词</div>
                <button type="button" className="flip-back-btn" onClick={handleFlip}>
                  看释义
                </button>
              </div>
            ) : (
              <div className="card-back" onClick={handleBlankFlip}>
                <div className="back-header">
                  <div>
                    <div className="back-word-row">
                      <button
                        type="button"
                        className="back-word-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          void speakWord(currentWord);
                        }}
                      >
                        {currentWord.word}
                      </button>
                      <span className="ipa-text small">{currentWord.ipa.us}</span>
                    </div>
                    <div className="zh-meaning-row">
                      <span className="zh-meaning">{currentWord.zh}</span>
                      <button
                        type="button"
                        className={`inline-speak ${speakingKey === "zh" ? "playing" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleSpeak(
                            currentWord.zh,
                            currentWord.audio.zh,
                            "zh-CN",
                            "zh"
                          );
                        }}
                        aria-label="朗读中文释义"
                      >
                        <SpeakerIcon size={14} />
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`circle-speak ${speakingKey === "word" ? "playing" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void speakWord(currentWord);
                    }}
                    aria-label="朗读单词"
                  >
                    <SpeakerIcon size={18} />
                  </button>
                </div>

                {currentWord.core && (
                  <div className="core-box">
                    <div className="detail-row">
                      <span className="box-label">核心画面</span>
                      <button
                        type="button"
                        className={`inline-speak ${speakingKey === "core" ? "playing" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleSpeak(
                            currentWord.core,
                            currentWord.audio.core,
                            "zh-CN",
                            "core"
                          );
                        }}
                        aria-label="朗读核心画面"
                      >
                        <SpeakerIcon size={14} />
                      </button>
                    </div>
                    <p>{currentWord.core}</p>
                  </div>
                )}

                <div className="detail-block">
                  <div className="detail-row">
                    <span className="box-label">英文释义</span>
                    <button
                      type="button"
                      className={`inline-speak ${speakingKey === "en" ? "playing" : ""}`}
                      onClick={() =>
                        void handleSpeak(currentWord.en, currentWord.audio.en, "en-US", "en")
                      }
                      aria-label="朗读英文释义"
                    >
                      <SpeakerIcon size={14} />
                    </button>
                  </div>
                  <p className="en-def">{currentWord.en}</p>
                </div>

                <div className="example-box">
                  <div className="detail-row">
                    <span className="box-label">例句</span>
                    <button
                      type="button"
                      className={`inline-speak ${speakingKey === "ex" ? "playing" : ""}`}
                      onClick={() => void speakExample(currentWord)}
                      aria-label="朗读例句（英中）"
                    >
                      <SpeakerIcon size={14} />
                    </button>
                  </div>
                  <p className="example-en">{currentWord.example}</p>
                  <p className="example-zh">{currentWord.exampleZh}</p>
                </div>

                {currentWord.synonyms.length > 0 && (
                  <div className="syns-section">
                    <button
                      type="button"
                      className="syns-toggle"
                      aria-expanded={synsOpen}
                      onClick={() => setSynsOpen((v) => !v)}
                    >
                      <span className="syns-title">
                        同义词辨析 ({currentWord.synonyms.map((s) => s.word).join(" / ")})
                      </span>
                      <span className="syns-action">{synsOpen ? "收起 ▲" : "展开 ▼"}</span>
                    </button>
                    {synsOpen && (
                      <div className="syns-list">
                        {currentWord.synonyms.map((syn) => (
                          <div key={syn.word} className="syn-item">
                            <div className="syn-head">
                              <button
                                type="button"
                                className="syn-word-btn"
                                onClick={() =>
                                  void handleSpeak(
                                    syn.word,
                                    syn.wordAudio,
                                    "en-US",
                                    `syn_${syn.word}`
                                  )
                                }
                              >
                                {syn.word} <SpeakerIcon size={13} />
                              </button>
                              <span className="syn-def">{syn.def}</span>
                            </div>
                            {syn.vs && <div className="syn-vs">{syn.vs}</div>}
                            {syn.use && (
                              <button
                                type="button"
                                className="syn-use-btn"
                                onClick={() =>
                                  void handleSpeak(
                                    syn.use,
                                    syn.useAudio,
                                    "en-US",
                                    `syn_use_${syn.word}`
                                  )
                                }
                              >
                                <span>{syn.use}</span>
                                <SpeakerIcon size={13} />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <button type="button" className="flip-back-btn" onClick={handleFlip}>
                  回到正面
                </button>
              </div>
            )}
          </article>
        )}
      </main>

      <footer className="study-dock">
        {currentWord && (
          <div className="tag-dock" aria-label="快捷打标">
            {state.tags.map((tag) => {
              const active = activeWordTags.includes(tag.id);
              return (
                <button
                  key={tag.id}
                  type="button"
                  className={`dock-tag-btn color-${tag.color} ${active ? "active" : ""}`}
                  aria-pressed={active}
                  onClick={() => onToggleTag(currentWord.id, tag.id)}
                >
                  <span className="tag-dot" />
                  <span>{tag.name}</span>
                </button>
              );
            })}
            <button
              type="button"
              className="dock-tag-btn add"
              onClick={() => onOpenDrawer("tags")}
            >
              + 标签
            </button>
          </div>
        )}

        <div className="nav-dock">
          <button
            type="button"
            className="nav-btn"
            onClick={onPrev}
            disabled={queue.length <= 1}
          >
            ← 上一个
          </button>
          <button
            type="button"
            className="nav-btn primary"
            onClick={onNext}
            disabled={queue.length <= 1}
          >
            下一个 →
          </button>
        </div>
      </footer>
    </div>
  );
}

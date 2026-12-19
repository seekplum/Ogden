import { useCallback, useEffect, useRef, useState } from "react";
import { useDrivingPlayer } from "../engine/useDrivingPlayer";
import { speechEngine } from "../engine/speech";
import type { PersistedStateV1, ThemeMode } from "../types/state";
import { CATEGORY_MAP, type WordEntry } from "../types/vocab";
import type { DrawerTab } from "./FilterDrawer";
import {
  CarIcon,
  FilterIcon,
  PauseIcon,
  PlayIcon,
  SlidersIcon,
  SpeakerIcon,
  SunMoonIcon
} from "./Icons";

interface StudyViewProps {
  state: PersistedStateV1;
  queue: WordEntry[];
  currentIndex: number;
  currentWord: WordEntry | null;
  onNext: () => void;
  onPrev: () => void;
  onToggleTag: (wordId: string, tagId: string) => void;
  onMarkReviewed: (wordId: string) => void;
  onOpenDrawer: (tab?: DrawerTab) => void;
  onOpenDrivingSettings: () => void;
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
  onNext,
  onPrev,
  onToggleTag,
  onMarkReviewed,
  onOpenDrawer,
  onOpenDrivingSettings,
  onEnterDriving,
  onCycleTheme,
  onToggleAutoSpeak,
  onResetFilter
}: StudyViewProps) {
  const [flipped, setFlipped] = useState(false);
  const [synsOpen, setSynsOpen] = useState(false);
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  // 学习页内嵌自动播报流程（与自动播放模式同一状态机），由底部按钮手动触发
  const driverGoNext = useCallback(() => {
    onNext();
    return true;
  }, [onNext]);
  const driverGoPrev = useCallback(() => {
    onPrev();
    return true;
  }, [onPrev]);
  const driver = useDrivingPlayer({
    queue,
    currentIndex,
    currentWord,
    config: state.driving,
    autoStart: false,
    goNext: driverGoNext,
    goPrev: driverGoPrev,
    markReviewed: onMarkReviewed
  });

  // 切词时重置翻面和同义词展开态，并按开关自动朗读当前单词
  useEffect(() => {
    setFlipped(false);
    setSynsOpen(false);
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
    if (state.autoSpeakOnCard && !driver.isPlaying) {
      void speakWord(currentWord);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentWord?.id]);

  // 自动播报流程中同步卡片翻面：揭晓后显示释义，进入下一词时回正面
  useEffect(() => {
    setFlipped(driver.isBackRevealed);
  }, [driver.isBackRevealed]);

  // 桌面端键盘快捷键
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        onNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        onPrev();
      } else if (e.key === " ") {
        e.preventDefault();
        setFlipped((v) => {
          const next = !v;
          if (next && currentWord) onMarkReviewed(currentWord.id);
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onNext, onPrev, onMarkReviewed, currentWord]);

  const handleSpeak = async (
    text: string,
    audioUrl: string | undefined,
    lang: "en-US" | "zh-CN",
    key: string
  ) => {
    setSpeakingKey(key);
    try {
      await speechEngine.speak(text, { lang, audioUrl });
    } finally {
      setSpeakingKey((prev) => (prev === key ? null : prev));
    }
  };

  // 朗读单词：读完后拼读一遍字母
  const speakWord = async (entry: WordEntry) => {
    setSpeakingKey("word");
    try {
      await speechEngine.speak(entry.word, {
        lang: "en-US",
        audioUrl: entry.audio.word
      });
      const spelled = entry.word
        .replace(/[^a-z]/gi, "")
        .split("")
        .join(", ");
      if (spelled) {
        await speechEngine.speak(spelled, { lang: "en-US", audioUrl: entry.audio.spell });
      }
    } finally {
      setSpeakingKey((prev) => (prev === "word" ? null : prev));
    }
  };

  // 朗读例句：英文播完后接着播中文译文
  const speakExample = async (entry: WordEntry) => {
    setSpeakingKey("ex");
    try {
      await speechEngine.speak(entry.example, {
        lang: "en-US",
        audioUrl: entry.audio.example
      });
      if (entry.exampleZh) {
        await speechEngine.speak(entry.exampleZh, {
          lang: "zh-CN",
          audioUrl: entry.audio.exampleZh
        });
      }
    } finally {
      setSpeakingKey((prev) => (prev === "ex" ? null : prev));
    }
  };

  const handleFlip = () => {
    if (!currentWord) return;
    setFlipped((v) => {
      const next = !v;
      if (next) onMarkReviewed(currentWord.id);
      return next;
    });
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
      if (f.excludeTags.includes("mastered")) parts.push("不含已掌握");
    }
    if (f.order === "shuffle") parts.push("乱序");
    if (f.query?.trim()) parts.push(`“${f.query.trim()}”`);
    return parts.join(" · ");
  };

  const activeWordTags = currentWord ? state.annotations[currentWord.id]?.tags ?? [] : [];
  const progressPct = queue.length > 0 ? ((currentIndex + 1) / queue.length) * 100 : 0;

  return (
    <div className="study-shell">
      <header className="topbar">
        <button
          type="button"
          className="filter-pill-btn"
          onClick={() => onOpenDrawer("filter")}
          aria-label="打开筛选与标签"
        >
          <FilterIcon size={15} />
          <span className="filter-pill-text">{filterSummary()}</span>
          <span className="filter-pill-count">{queue.length}</span>
        </button>

        <div className="topbar-actions">
          <button
            type="button"
            className={`icon-btn ${state.autoSpeakOnCard ? "active" : ""}`}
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
            onClick={onOpenDrivingSettings}
            title="播放节奏设置"
            aria-label="播放节奏设置"
          >
            <SlidersIcon size={17} />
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
                    className={`word-display ${speakingKey === "word" ? "playing" : ""}`}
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
                      onClick={() => setSynsOpen((v) => !v)}
                    >
                      <span>
                        同义词辨析 ({currentWord.synonyms.map((s) => s.word).join(" / ")})
                      </span>
                      <span>{synsOpen ? "收起 ▲" : "展开 ▼"}</span>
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
            className={`nav-btn driver-btn ${driver.isPlaying ? "playing" : ""}`}
            onClick={driver.togglePlay}
            disabled={queue.length === 0}
            title="按播放节奏自动播报当前词列（单词+拼写+释义+例句）"
          >
            {driver.isPlaying ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
            {driver.isPlaying ? "暂停播报" : "自动播报"}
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

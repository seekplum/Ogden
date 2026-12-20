import { useState } from "react";
import { useDrivingPlayer, type DrivingPhase } from "../engine/useDrivingPlayer";
import { type DrivingConfig, type PersistedStateV1 } from "../types/state";
import { CATEGORY_MAP, getWordLengthTier, type WordEntry } from "../types/vocab";
import { DrivingSettingsSheet } from "./DrivingSettingsSheet";
import type { DrawerTab } from "./FilterDrawer";
import {
  BackIcon,
  NextTrackIcon,
  PauseIcon,
  PlayIcon,
  PrevTrackIcon,
  SlidersIcon
} from "./Icons";

interface DrivingViewProps {
  state: PersistedStateV1;
  queue: WordEntry[];
  currentIndex: number;
  currentWord: WordEntry | null;
  autoStart?: boolean;
  onGoNext: () => boolean;
  onGoPrev: () => boolean;
  onMarkReviewed: (wordId: string) => void;
  onToggleTag: (wordId: string, tagId: string) => void;
  onUpdateDriving: (patch: Partial<DrivingConfig>) => void;
  onToggleAutoSpeak: (enabled: boolean) => void;
  onOpenDrawer: (tab?: DrawerTab) => void;
  onExitDriving: () => void;
}

function phaseLabel(
  phase: DrivingPhase,
  countdown: number,
  currentRepeat: number,
  totalRepeats: number
): string {
  switch (phase) {
    case "speak_word":
      return totalRepeats > 1
        ? `朗读单词（第 ${currentRepeat}/${totalRepeats} 次）`
        : "正在朗读单词…";
    case "speak_spell":
      return totalRepeats > 1
        ? `拼读字母（第 ${currentRepeat}/${totalRepeats} 次）`
        : "正在拼读字母…";
    case "think_pause":
      return `思考回忆 ${Math.ceil(countdown)}s`;
    case "reveal_back":
      return totalRepeats > 1
        ? `播报释义（第 ${currentRepeat}/${totalRepeats} 次）`
        : "正在播报释义…";
    case "speak_example":
      return totalRepeats > 1
        ? `朗读例句（第 ${currentRepeat}/${totalRepeats} 次）`
        : "正在朗读例句…";
    case "next_pause":
      return `自动下一词 ${Math.ceil(countdown)}s`;
    case "paused":
      return "已暂停";
    default:
      return "点击下方开始自动播报";
  }
}

export function DrivingView({
  state,
  queue,
  currentIndex,
  currentWord,
  autoStart = true,
  onGoNext,
  onGoPrev,
  onMarkReviewed,
  onToggleTag,
  onUpdateDriving,
  onToggleAutoSpeak,
  onOpenDrawer,
  onExitDriving
}: DrivingViewProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const cfg = state.driving;

  const player = useDrivingPlayer({
    queue,
    currentIndex,
    currentWord,
    config: cfg,
    autoStart,
    goNext: onGoNext,
    goPrev: onGoPrev,
    markReviewed: onMarkReviewed
  });

  const quickTags = cfg.quickTagIds
    .map((id) => state.tags.find((t) => t.id === id))
    .filter((t): t is NonNullable<typeof t> => Boolean(t));
  const currentTags = currentWord ? state.annotations[currentWord.id]?.tags ?? [] : [];

  const handleQuickTag = (tagId: string) => {
    if (!currentWord) return;
    onToggleTag(currentWord.id, tagId);
    navigator.vibrate?.(25);
  };

  const wordTier = currentWord ? getWordLengthTier(currentWord.word) : "";
  const progressPct = queue.length > 0 ? ((currentIndex + 1) / queue.length) * 100 : 0;

  return (
    <div className="driving-shell">
      <header className="driving-topbar">
        <button
          type="button"
          className="driving-pill-btn"
          onClick={() => {
            player.pause();
            onExitDriving();
          }}
        >
          <BackIcon size={18} />
          <span>退出播放</span>
        </button>

        <div className="driving-status-group">
          <span className={`wakelock-dot ${player.wakeLockActive ? "on" : ""}`}>
            {player.wakeLockActive
              ? "屏幕常亮中"
              : player.wakeLockSupported
                ? "播报时防熄屏"
                : "需手动常亮"}
          </span>
          <span className="driving-counter">
            {currentIndex + 1} / {queue.length}
          </span>
        </div>

        <button
          type="button"
          className="driving-pill-btn"
          onClick={() => onOpenDrawer("settings")}
          aria-label="打开配置"
        >
          <SlidersIcon size={18} />
          <span>配置</span>
        </button>
      </header>

      <div className="driving-progress-bar">
        <div className="driving-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>

      <main className="driving-stage" onClick={() => player.revealNow()}>
        {!currentWord ? (
          <div className="driving-empty">当前筛选词列为空，请返回调整筛选条件</div>
        ) : (
          <>
            <div className="driving-meta-bar">
              <div className="driving-phase-pill" data-phase={player.phase}>
                {phaseLabel(
                  player.phase,
                  player.countdown,
                  player.currentRepeat,
                  player.currentRepeatTotal
                )}
              </div>
              <button
                type="button"
                className="driving-rhythm-chip"
                onClick={(e) => {
                  e.stopPropagation();
                  setSettingsOpen(true);
                }}
              >
                {cfg.advancedConfig ? "高级配置" : `重复 ${cfg.wordRepeats} 次`} · 思考{" "}
                {cfg.thinkSeconds}s · {cfg.autoNextWord ? "自动下一词" : "单次播报"}
              </button>
            </div>

            <div className="driving-word-block">
              <div className="driving-cat">{CATEGORY_MAP[currentWord.category].zh}</div>
              <div className={`driving-word ${wordTier}`}>{currentWord.word}</div>
              <div className="driving-ipa">{currentWord.ipa.us}</div>
            </div>

            <div className={`driving-answer-block ${player.isBackRevealed ? "revealed" : ""}`}>
              {player.isBackRevealed ? (
                <>
                  <div className="driving-zh">{currentWord.zh}</div>
                  {currentWord.core && <div className="driving-core">{currentWord.core}</div>}
                  {cfg.speakExample && (
                    <div className="driving-example">
                      <p className="driving-ex-en">{currentWord.example}</p>
                      <p className="driving-ex-zh">{currentWord.exampleZh}</p>
                    </div>
                  )}
                </>
              ) : (
                <div className="driving-think-placeholder">默念中文释义 · 轻触提前显示</div>
              )}
            </div>
          </>
        )}
      </main>

      {quickTags.length > 0 && (
        <div className="driving-quickbar">
          {quickTags.map((tag) => {
            const active = currentTags.includes(tag.id);
            return (
              <button
                key={tag.id}
                type="button"
                className={`quick-tag-btn color-${tag.color} ${active ? "active" : ""}`}
                aria-pressed={active}
                onClick={() => handleQuickTag(tag.id)}
                disabled={!currentWord}
              >
                <span className="tag-dot" />
                {active ? `已标${tag.name}` : `标为${tag.name}`}
              </button>
            );
          })}
        </div>
      )}

      <footer className="driving-controls">
        <button
          type="button"
          className="drive-pad"
          onClick={player.skipPrev}
          disabled={queue.length <= 1}
        >
          <PrevTrackIcon size={24} />
          <span className="pad-main">上一词</span>
        </button>

        <button
          type="button"
          className={`drive-pad play-pad ${player.isPlaying ? "playing" : ""}`}
          onClick={player.togglePlay}
          disabled={!currentWord}
          aria-label={
            player.isPlaying
              ? "暂停播报"
              : player.phase === "paused"
                ? "继续播报"
                : "开始播报"
          }
        >
          {player.isPlaying ? <PauseIcon size={34} /> : <PlayIcon size={34} />}
          <span className="pad-main">
            {player.isPlaying ? "暂停" : player.phase === "paused" ? "继续播报" : "开始播报"}
          </span>
        </button>

        <button
          type="button"
          className="drive-pad next-pad"
          onClick={player.skipNext}
          disabled={queue.length <= 1}
        >
          <NextTrackIcon size={24} />
          <span className="pad-main">下一词</span>
        </button>
      </footer>

      {settingsOpen && (
        <DrivingSettingsSheet
          state={state}
          onUpdateDriving={onUpdateDriving}
          onToggleAutoSpeak={onToggleAutoSpeak}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}

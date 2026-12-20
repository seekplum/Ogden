import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DrivingConfig } from "../types/state";
import type { WordEntry } from "../types/vocab";
import { bindMediaSession, updateMediaSessionMetadata } from "./mediaSession";
import { speechEngine } from "./speech";
import { ScreenWakeLockController } from "./wakeLock";

export type DrivingPhase =
  | "idle"
  | "speak_word"
  | "think_pause"
  | "reveal_back"
  | "speak_example"
  | "next_pause"
  | "paused";

interface UseDrivingPlayerOptions {
  queue: WordEntry[];
  currentIndex: number;
  currentWord: WordEntry | null;
  config: DrivingConfig;
  autoStart?: boolean;
  goNext: () => boolean;
  goPrev: () => boolean;
  markReviewed: (wordId: string) => void;
}

function waitWithCountdown(
  seconds: number,
  signal: AbortSignal,
  onTick: (remaining: number) => void
): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const totalMs = Math.max(0, Math.round(seconds * 1000));
    if (totalMs === 0) {
      onTick(0);
      resolve(true);
      return;
    }
    const started = performance.now();
    onTick(seconds);

    const interval = window.setInterval(() => {
      const left = Math.max(0, (totalMs - (performance.now() - started)) / 1000);
      onTick(left);
    }, 100);

    const doneTimer = window.setTimeout(() => {
      cleanup();
      onTick(0);
      resolve(true);
    }, totalMs);

    const onAbort = () => {
      cleanup();
      resolve(false);
    };

    const cleanup = () => {
      window.clearInterval(interval);
      window.clearTimeout(doneTimer);
      signal.removeEventListener("abort", onAbort);
    };

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function useDrivingPlayer({
  queue,
  currentIndex,
  currentWord,
  config,
  autoStart = true,
  goNext,
  goPrev,
  markReviewed
}: UseDrivingPlayerOptions) {
  const [phase, setPhase] = useState<DrivingPhase>("idle");
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBackRevealed, setIsBackRevealed] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [currentRepeat, setCurrentRepeat] = useState(1);
  const [cycleNonce, setCycleNonce] = useState(0);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [wakeLockSupported, setWakeLockSupported] = useState(true);

  const runTokenRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const wakeLockRef = useRef<ScreenWakeLockController | null>(null);
  const autoStartedRef = useRef(false);
  const configRef = useRef(config);
  configRef.current = config;

  const queueRef = useRef(queue);
  queueRef.current = queue;
  const indexRef = useRef(currentIndex);
  indexRef.current = currentIndex;
  const currentWordRef = useRef(currentWord);
  currentWordRef.current = currentWord;
  const goNextRef = useRef(goNext);
  goNextRef.current = goNext;
  const goPrevRef = useRef(goPrev);
  goPrevRef.current = goPrev;
  const markReviewedRef = useRef(markReviewed);
  markReviewedRef.current = markReviewed;

  const currentWordId = currentWord?.id ?? null;

  useEffect(() => {
    const controller = new ScreenWakeLockController(setWakeLockActive);
    wakeLockRef.current = controller;
    setWakeLockSupported(controller.isSupported);
    return () => {
      controller.destroy();
      wakeLockRef.current = null;
    };
  }, []);

  const cancelCurrentStep = useCallback(() => {
    runTokenRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    speechEngine.stop();
  }, []);

  const pause = useCallback(() => {
    cancelCurrentStep();
    setIsPlaying(false);
    setPhase("paused");
    setCountdown(0);
    void wakeLockRef.current?.disable();
  }, [cancelCurrentStep]);

  const start = useCallback(() => {
    if (!currentWord) return;
    speechEngine.unlock();
    setIsPlaying(true);
    setPhase("speak_word");
    setCountdown(0);
    setCycleNonce((n) => n + 1);
    void wakeLockRef.current?.enable();
  }, [currentWord]);

  // 进入自动播放后默认自动开始播报并自动流转到下一个单词（布局阶段启动，避免首帧闪现待机文案）
  useLayoutEffect(() => {
    if (autoStart && currentWord && !autoStartedRef.current) {
      autoStartedRef.current = true;
      setIsPlaying(true);
      setPhase("speak_word");
      setCountdown(0);
      setCycleNonce((n) => n + 1);
      void wakeLockRef.current?.enable();
    }
  }, [autoStart, currentWord]);

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      pause();
    } else {
      start();
    }
  }, [isPlaying, pause, start]);

  const skipNext = useCallback(() => {
    cancelCurrentStep();
    setIsBackRevealed(false);
    if (isPlaying) {
      setPhase("speak_word");
      setCountdown(0);
    }
    goNextRef.current();
    setCycleNonce((n) => n + 1);
  }, [cancelCurrentStep, isPlaying]);

  const skipPrev = useCallback(() => {
    cancelCurrentStep();
    setIsBackRevealed(false);
    if (isPlaying) {
      setPhase("speak_word");
      setCountdown(0);
    }
    goPrevRef.current();
    setCycleNonce((n) => n + 1);
  }, [cancelCurrentStep, isPlaying]);

  // 同步车载蓝牙 / 耳机 MediaSession
  useEffect(() => {
    return bindMediaSession({
      onPlay: start,
      onPause: pause,
      onNext: skipNext,
      onPrev: skipPrev
    });
  }, [start, pause, skipNext, skipPrev]);

  useEffect(() => {
    updateMediaSessionMetadata(currentWord, currentIndex, queue.length, isPlaying);
  }, [currentWord, currentIndex, queue.length, isPlaying]);

  // 核心异步状态机：仅在播放状态、当前词 ID 或轮次变化时重启，避免 markReviewed / 打标刷新回调引用打断当前词播报
  useEffect(() => {
    const word = currentWordRef.current;
    if (!isPlaying || !currentWordId || !word) {
      return;
    }

    cancelCurrentStep();
    const myToken = runTokenRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;

    // 静默预取未来 2 个词的核心音频，消除弱网切词停顿
    const upcomingUrls: (string | undefined)[] = [];
    for (let offset = 1; offset <= 2; offset++) {
      const nextItem =
        queueRef.current[(indexRef.current + offset) % Math.max(1, queueRef.current.length)];
      if (nextItem) {
        upcomingUrls.push(
          nextItem.audio.word,
          nextItem.audio.zh,
          nextItem.audio.example,
          nextItem.audio.spell,
          nextItem.audio.exampleZh,
          nextItem.audio.core
        );
      }
    }
    speechEngine.prefetch(upcomingUrls);

    const isStale = () => signal.aborted || runTokenRef.current !== myToken;

    // 统一处理朗读结果：自动播放被浏览器拦截时直接停到待机，不降级为系统语音
    const say = async (
      text: string,
      options: { lang: "en-US" | "zh-CN"; rate: number; audioUrl?: string }
    ): Promise<boolean> => {
      const result = await speechEngine.speak(text, { ...options, signal });
      if (isStale()) return false;
      if (result === "blocked") {
        setIsPlaying(false);
        setPhase("idle");
        setCountdown(0);
        void wakeLockRef.current?.disable();
        return false;
      }
      return result === "completed";
    };

    const runCycle = async () => {
      const cfg = configRef.current;
      const repeats = Math.min(10, Math.max(1, Math.round(cfg.wordRepeats || 1)));
      setIsBackRevealed(false);
      setCountdown(0);
      setPhase("speak_word");

      // 1. 朗读英文单词 (1 ~ 10 次可自定义)
      for (let i = 0; i < repeats; i++) {
        if (isStale()) return;
        setCurrentRepeat(i + 1);
        if (
          !(await say(word.word, {
            lang: "en-US",
            rate: configRef.current.enSpeechRate,
            audioUrl: word.audio.word
          }))
        )
          return;
        if (i + 1 < repeats) {
          const ok = await waitWithCountdown(0.55, signal, () => {});
          if (!ok || isStale()) return;
        }
      }

      // 1b. 单词读完后拼读一遍字母
      const spelled = word.word
        .replace(/[^a-z]/gi, "")
        .split("")
        .join(", ");
      if (spelled && !isStale()) {
        setPhase("speak_word");
        if (
          !(await say(spelled, {
            lang: "en-US",
            rate: configRef.current.enSpeechRate,
            audioUrl: word.audio.spell
          }))
        )
          return;
        const ok = await waitWithCountdown(0.4, signal, () => {});
        if (!ok || isStale()) return;
      }

      // 2. 思考留白 (0 ~ 30 秒可自定义)
      const thinkSec = Math.max(0, configRef.current.thinkSeconds);
      if (thinkSec > 0) {
        setPhase("think_pause");
        const thinkOk = await waitWithCountdown(thinkSec, signal, (rem) => {
          if (!isStale()) setCountdown(rem);
        });
        if (!thinkOk || isStale()) return;
      }

      // 3. 自动翻面并播报中文释义（与单词共享重复次数） + 可选英文例句
      setIsBackRevealed(true);
      setPhase("reveal_back");
      setCountdown(0);
      markReviewedRef.current(word.id);

      const latestCfg = configRef.current;
      if (latestCfg.speakZh) {
        const zhRepeats = Math.min(10, Math.max(1, Math.round(latestCfg.wordRepeats || 1)));
        for (let i = 0; i < zhRepeats; i++) {
          if (isStale()) return;
          setCurrentRepeat(i + 1);
          if (
            !(await say(word.zh, {
              lang: "zh-CN",
              rate: configRef.current.zhSpeechRate,
              audioUrl: word.audio.zh
            }))
          )
            return;
          if (i + 1 < zhRepeats) {
            const ok = await waitWithCountdown(0.55, signal, () => {});
            if (!ok || isStale()) return;
          }
        }

        // 中文释义播完后补读核心画面描述一次
        if (word.core && !isStale()) {
          if (
            !(await say(word.core, {
              lang: "zh-CN",
              rate: configRef.current.zhSpeechRate,
              audioUrl: word.audio.core
            }))
          )
            return;
        }
      }

      if (configRef.current.speakExample && word.example) {
        const exampleRepeats = Math.min(
          10,
          Math.max(1, Math.round(configRef.current.wordRepeats || 1))
        );
        setPhase("speak_example");
        await waitWithCountdown(0.35, signal, () => {});
        if (isStale()) return;
        for (let i = 0; i < exampleRepeats; i++) {
          if (isStale()) return;
          setCurrentRepeat(i + 1);
          if (
            !(await say(word.example, {
              lang: "en-US",
              rate: configRef.current.enSpeechRate,
              audioUrl: word.audio.example
            }))
          )
            return;
          // 英文例句后接着播中文译文
          if (word.exampleZh) {
            if (
              !(await say(word.exampleZh, {
                lang: "zh-CN",
                rate: configRef.current.zhSpeechRate,
                audioUrl: word.audio.exampleZh
              }))
            )
              return;
          }
          if (i + 1 < exampleRepeats) {
            const ok = await waitWithCountdown(0.55, signal, () => {});
            if (!ok || isStale()) return;
          }
        }
      }

      // 若关闭了“自动下一个单词”，则单次播完后停留待命
      if (!configRef.current.autoNextWord) {
        setIsPlaying(false);
        setPhase("idle");
        void wakeLockRef.current?.disable();
        return;
      }

      // 4. 切换停顿 (0 ~ 15 秒可自定义)
      const revealSec = Math.max(0, configRef.current.revealSeconds);
      if (revealSec > 0) {
        setPhase("next_pause");
        const nextOk = await waitWithCountdown(revealSec, signal, (rem) => {
          if (!isStale()) setCountdown(rem);
        });
        if (!nextOk || isStale()) return;
      }

      // 5. 自动前进下一个单词或停止
      const isLast = indexRef.current >= queueRef.current.length - 1;
      if (isLast && !configRef.current.loopQueue) {
        setIsPlaying(false);
        setPhase("idle");
        void wakeLockRef.current?.disable();
        return;
      }

      goNextRef.current();
      setCycleNonce((n) => n + 1);
    };

    void runCycle();

    return () => {
      controller.abort();
      speechEngine.stop();
    };
  }, [isPlaying, currentWordId, cycleNonce, cancelCurrentStep]);

  // 组件卸载时彻底停止音频与常亮锁
  useEffect(() => {
    return () => {
      cancelCurrentStep();
      void wakeLockRef.current?.disable();
    };
  }, [cancelCurrentStep]);

  return {
    phase,
    isPlaying,
    isBackRevealed,
    countdown,
    currentRepeat,
    wakeLockActive,
    wakeLockSupported,
    start,
    pause,
    togglePlay,
    skipNext,
    skipPrev,
    revealNow: () => setIsBackRevealed(true)
  };
}

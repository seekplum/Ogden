import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import rawWords from "../data/words.json";
import type {
  AppMode,
  DrivingConfig,
  FilterQuery,
  PersistedStateV1,
  TagColorKey,
  ThemeMode
} from "../types/state";
import type { WordEntry } from "../types/vocab";
import { buildQueue, getFilterSignature, resolveCursorIndex } from "./filter";
import { loadState, mergeStates, parseBackupJson, saveState } from "./storage";
import {
  getSyncEndpoint,
  getSyncEndpointFromUrl,
  mergeForSync,
  pullRemoteState,
  pushRemoteState,
  generateSyncToken,
  resolveSyncInput,
  saveSyncEndpoint,
  tokenToEndpoint,
  type SyncStatus
} from "./sync";

export const ALL_WORDS: WordEntry[] = rawWords as WordEntry[];

function generateId(): string {
  return `tag_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function useStudyStore() {
  const [state, setState] = useState<PersistedStateV1>(() => loadState());
  // 防止给当前词打标（如标为已掌握）时在“排除已掌握”筛选下突然跳词
  const [pinnedWordId, setPinnedWordId] = useState<string | null>(null);

  // 云端同步：仅在初始拉取成功后才允许推送，避免空状态覆盖远端；URL 携带 ?sync= 时优先一键连接
  const [syncEndpoint, setSyncEndpoint] = useState<string | null>(() => {
    const fromUrl = getSyncEndpointFromUrl();
    if (fromUrl) {
      saveSyncEndpoint(fromUrl);
      // 连接后清理地址栏 ?sync=，避免用户断开同步后刷新页面又被参数自动连回
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete("sync");
        window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
      } catch {
        // 忽略历史记录 API 不可用
      }
      return fromUrl;
    }
    return getSyncEndpoint();
  });
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(syncEndpoint ? "pulling" : "off");
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const syncEnabledRef = useRef(false);
  const syncSeqRef = useRef(0);
  const stateRef = useRef(state);
  stateRef.current = state;
  const pushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    saveState(state);
  }, [state]);

  // 同步应用主题色到 <html data-theme>
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
      const isDark = state.theme === "dark" || (state.theme === "system" && prefersDark);
      if (isDark) {
        root.dataset.theme = "dark";
      } else {
        delete root.dataset.theme;
      }
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute("content", isDark ? "#0f172a" : "#f8fafc");
      }
    };
    apply();
    if (state.theme !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [state.theme]);

  const filterSignature = useMemo(
    () => getFilterSignature(state.activeFilter),
    [state.activeFilter]
  );

  const queue = useMemo(
    () => buildQueue(ALL_WORDS, state.annotations, state.activeFilter, pinnedWordId),
    [state.annotations, state.activeFilter, pinnedWordId]
  );

  const savedCursor = state.cursors[filterSignature];
  const currentIndex = useMemo(
    () => resolveCursorIndex(queue, savedCursor),
    [queue, savedCursor]
  );
  const currentWord = queue[currentIndex] ?? null;

  const progressSnapshot = useMemo(() => {
    let learnedCount = 0;
    let masteredCount = 0;
    let wrongCount = 0;
    let starredCount = 0;
    for (const ann of Object.values(state.annotations)) {
      if (ann.reviewCount > 0 || ann.tags.length > 0) learnedCount += 1;
      if (ann.tags.includes("mastered")) masteredCount += 1;
      if (ann.tags.includes("wrong")) wrongCount += 1;
      if (ann.tags.includes("starred")) starredCount += 1;
    }
    return {
      currentFilterKey: filterSignature,
      currentWordId: currentWord?.id ?? "",
      currentIndex,
      queueTotal: queue.length,
      learnedCount,
      masteredCount,
      wrongCount,
      starredCount
    };
  }, [state.annotations, filterSignature, currentWord?.id, currentIndex, queue.length]);

  // 实时把当前单词进度与当前视图断点维护进持久化配置对象，确保随时预览/导出都包含最新进度
  useEffect(() => {
    setState((prev) => {
      const p = prev.progress;
      const c = prev.cursors[progressSnapshot.currentFilterKey];
      const progressChanged =
        p.currentFilterKey !== progressSnapshot.currentFilterKey ||
        p.currentWordId !== progressSnapshot.currentWordId ||
        p.currentIndex !== progressSnapshot.currentIndex ||
        p.queueTotal !== progressSnapshot.queueTotal ||
        p.learnedCount !== progressSnapshot.learnedCount ||
        p.masteredCount !== progressSnapshot.masteredCount ||
        p.wrongCount !== progressSnapshot.wrongCount ||
        p.starredCount !== progressSnapshot.starredCount;

      const cursorNeedsSync =
        Boolean(progressSnapshot.currentWordId) &&
        (!c ||
          c.wordId !== progressSnapshot.currentWordId ||
          c.fallbackIndex !== progressSnapshot.currentIndex);

      if (!progressChanged && !cursorNeedsSync) return prev;

      const now = Date.now();
      return {
        ...prev,
        progress: {
          ...progressSnapshot,
          updatedAt: now
        },
        cursors: cursorNeedsSync
          ? {
              ...prev.cursors,
              [progressSnapshot.currentFilterKey]: {
                wordId: progressSnapshot.currentWordId,
                fallbackIndex: progressSnapshot.currentIndex,
                updatedAt: now
              }
            }
          : prev.cursors
      };
    });
  }, [progressSnapshot]);

  // 从远端拉取并合并状态；成功后才开启自动推送
  const runPull = useCallback(async (endpoint: string) => {
    const seq = ++syncSeqRef.current;
    setSyncStatus("pulling");
    setSyncError(null);
    try {
      const remote = await pullRemoteState(endpoint);
      if (seq !== syncSeqRef.current) return;
      if (remote) {
        setState((prev) => mergeForSync(prev, remote));
      }
      syncEnabledRef.current = true;
      setSyncStatus("synced");
      setLastSyncedAt(Date.now());
      if (!remote) {
        // KV 中尚无数据：把本地状态作为初始快照推送
        void pushRemoteState(endpoint, stateRef.current)
          .then(() => setLastSyncedAt(Date.now()))
          .catch((e: unknown) => {
            setSyncStatus("error");
            setSyncError(e instanceof Error ? e.message : "推送失败");
          });
      }
    } catch (e) {
      if (seq !== syncSeqRef.current) return;
      syncEnabledRef.current = false;
      setSyncStatus("error");
      setSyncError(e instanceof Error ? e.message : "同步失败");
    }
  }, []);

  // 端点变化（含启动恢复）时执行拉取
  useEffect(() => {
    if (syncEndpoint) {
      void runPull(syncEndpoint);
    }
    return () => {
      syncSeqRef.current += 1;
    };
  }, [syncEndpoint, runPull]);

  const doPush = useCallback(() => {
    if (!syncEndpoint) return;
    void pushRemoteState(syncEndpoint, stateRef.current)
      .then(() => {
        setLastSyncedAt(Date.now());
        setSyncStatus("synced");
      })
      .catch((e: unknown) => {
        setSyncStatus("error");
        setSyncError(e instanceof Error ? e.message : "推送失败");
      });
  }, [syncEndpoint]);

  // 状态变更后防抖推送到远端
  useEffect(() => {
    if (!syncEndpoint || !syncEnabledRef.current) return;
    if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    pushTimerRef.current = setTimeout(() => {
      pushTimerRef.current = null;
      doPush();
    }, 1500);
    return () => {
      if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    };
  }, [state, syncEndpoint, doPush]);

  // 回到前台/网络恢复时拉取合并；退到后台时冲刷未完成的防抖推送
  useEffect(() => {
    if (!syncEndpoint) return;
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void runPull(syncEndpoint);
      } else if (syncEnabledRef.current && pushTimerRef.current) {
        clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
        doPush();
      }
    };
    const onOnline = () => {
      void runPull(syncEndpoint);
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
    };
  }, [syncEndpoint, runPull, doPush]);

  const applySyncEndpoint = useCallback((endpoint: string) => {
    saveSyncEndpoint(endpoint);
    syncEnabledRef.current = false;
    setSyncError(null);
    setSyncEndpoint(endpoint);
  }, []);

  // 加入已有同步：仅接受完整链接/地址
  const connectSync = useCallback(
    async (rawInput: string): Promise<string | null> => {
      const { endpoint } = resolveSyncInput(rawInput);
      if (!endpoint) return "请输入完整的同步链接或地址";
      applySyncEndpoint(endpoint);
      return null;
    },
    [applySyncEndpoint]
  );

  // 创建新同步空间：token 仅随机生成，附带防重检查
  const createSync = useCallback(async (): Promise<string | null> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const endpoint = tokenToEndpoint(generateSyncToken());
      if (!endpoint) continue;
      try {
        const remote = await pullRemoteState(endpoint);
        if (remote) continue; // 极小概率撞车，重新生成
      } catch (e) {
        return e instanceof Error ? e.message : "无法连接同步服务";
      }
      applySyncEndpoint(endpoint);
      return null;
    }
    return "生成 token 冲突，请重试";
  }, [applySyncEndpoint]);

  const disconnectSync = useCallback(() => {
    saveSyncEndpoint(null);
    syncEnabledRef.current = false;
    syncSeqRef.current += 1;
    setSyncEndpoint(null);
    setSyncStatus("off");
    setSyncError(null);
    setLastSyncedAt(null);
  }, []);

  const syncNow = useCallback(() => {
    if (syncEndpoint) void runPull(syncEndpoint);
  }, [syncEndpoint, runPull]);

  const setCursorByIndex = useCallback(
    (nextIndex: number, targetQueue: WordEntry[] = queue, sig: string = filterSignature) => {
      if (targetQueue.length === 0) return;
      const clamped = ((nextIndex % targetQueue.length) + targetQueue.length) % targetQueue.length;
      const targetWord = targetQueue[clamped];
      if (!targetWord) return;
      setPinnedWordId(null);
      setState((prev) => ({
        ...prev,
        cursors: {
          ...prev.cursors,
          [sig]: {
            wordId: targetWord.id,
            fallbackIndex: clamped,
            updatedAt: Date.now()
          }
        }
      }));
    },
    [queue, filterSignature]
  );

  const goNext = useCallback((): boolean => {
    if (queue.length === 0) return false;
    // 切换前计算剥离 pinnedWordId 后的真实队列，保证自然衔接到下一个未完成词
    const nextQueue = buildQueue(ALL_WORDS, state.annotations, state.activeFilter, null);
    if (nextQueue.length === 0) {
      setPinnedWordId(null);
      return false;
    }
    const posInNext = currentWord ? nextQueue.findIndex((w) => w.id === currentWord.id) : -1;
    let nextIdx: number;
    if (posInNext >= 0) {
      nextIdx = posInNext + 1;
    } else {
      // 当前词已被筛出，直接落到同下标位置（即原来的下一个词）
      nextIdx = currentIndex;
    }
    if (nextIdx >= nextQueue.length) {
      nextIdx = 0;
    }
    setCursorByIndex(nextIdx, nextQueue, filterSignature);
    return true;
  }, [queue.length, state.annotations, state.activeFilter, currentWord, currentIndex, setCursorByIndex, filterSignature]);

  const goPrev = useCallback((): boolean => {
    if (queue.length === 0) return false;
    const nextQueue = buildQueue(ALL_WORDS, state.annotations, state.activeFilter, null);
    if (nextQueue.length === 0) {
      setPinnedWordId(null);
      return false;
    }
    const posInNext = currentWord ? nextQueue.findIndex((w) => w.id === currentWord.id) : -1;
    let prevIdx: number;
    if (posInNext >= 0) {
      prevIdx = (posInNext - 1 + nextQueue.length) % nextQueue.length;
    } else {
      prevIdx = (currentIndex - 1 + nextQueue.length) % nextQueue.length;
    }
    setCursorByIndex(prevIdx, nextQueue, filterSignature);
    return true;
  }, [queue.length, state.annotations, state.activeFilter, currentWord, currentIndex, setCursorByIndex, filterSignature]);

  const markReviewed = useCallback((wordId: string) => {
    setState((prev) => {
      const existing = prev.annotations[wordId] ?? { tags: [], reviewCount: 0 };
      return {
        ...prev,
        annotations: {
          ...prev.annotations,
          [wordId]: {
            ...existing,
            reviewCount: existing.reviewCount + 1,
            lastReviewedAt: Date.now()
          }
        }
      };
    });
  }, []);

  const toggleWordTag = useCallback((wordId: string, tagId: string) => {
    setPinnedWordId(wordId);
    setState((prev) => {
      const existing = prev.annotations[wordId] ?? { tags: [], reviewCount: 0 };
      const hasTag = existing.tags.includes(tagId);
      const nextTags = hasTag
        ? existing.tags.filter((id) => id !== tagId)
        : [...existing.tags, tagId];
      return {
        ...prev,
        annotations: {
          ...prev.annotations,
          [wordId]: {
            ...existing,
            tags: nextTags,
            lastReviewedAt: Date.now()
          }
        }
      };
    });
  }, []);

  const createTag = useCallback((name: string, color: TagColorKey): string | null => {
    const trimmed = name.trim().slice(0, 16);
    if (!trimmed) return null;
    if (stateRef.current.tags.some((t) => t.name === trimmed)) return null;
    const newId = generateId();
    setState((prev) => {
      if (prev.tags.some((t) => t.name === trimmed)) return prev;
      return {
        ...prev,
        tags: [
          ...prev.tags,
          { id: newId, name: trimmed, color, preset: false, createdAt: Date.now() }
        ]
      };
    });
    return newId;
  }, []);

  const updateTag = useCallback(
    (tagId: string, patch: { name?: string; color?: TagColorKey }): boolean => {
      const current = stateRef.current.tags.find((t) => t.id === tagId);
      if (!current) return false;
      let nextName: string | undefined;
      if (!current.preset && patch.name !== undefined) {
        const trimmed = patch.name.trim().slice(0, 16);
        if (!trimmed) return false;
        if (stateRef.current.tags.some((t) => t.id !== tagId && t.name === trimmed)) {
          return false;
        }
        nextName = trimmed;
      }
      const nextColor = patch.color ?? current.color;
      setState((prev) => ({
        ...prev,
        tags: prev.tags.map((t) => {
          if (t.id !== tagId) return t;
          return {
            ...t,
            name: !t.preset && nextName ? nextName : t.name,
            color: nextColor
          };
        })
      }));
      return true;
    },
    []
  );

  const deleteTag = useCallback((tagId: string) => {
    setState((prev) => {
      const target = prev.tags.find((t) => t.id === tagId);
      if (!target || target.preset) return prev;
      const nextAnnotations: PersistedStateV1["annotations"] = {};
      for (const [wId, ann] of Object.entries(prev.annotations)) {
        nextAnnotations[wId] = {
          ...ann,
          tags: ann.tags.filter((id) => id !== tagId)
        };
      }
      return {
        ...prev,
        tags: prev.tags.filter((t) => t.id !== tagId),
        annotations: nextAnnotations,
        activeFilter: {
          ...prev.activeFilter,
          includeTags: prev.activeFilter.includeTags.filter((id) => id !== tagId),
          excludeTags: prev.activeFilter.excludeTags.filter((id) => id !== tagId)
        },
        driving: {
          ...prev.driving,
          quickTagIds: prev.driving.quickTagIds.filter((id) => id !== tagId)
        }
      };
    });
  }, []);

  const updateFilter = useCallback((updater: (prev: FilterQuery) => FilterQuery) => {
    setPinnedWordId(null);
    setState((prev) => {
      const nextFilter = updater(prev.activeFilter);
      if (nextFilter.order === "shuffle" && !nextFilter.shuffleSeed) {
        nextFilter.shuffleSeed = Math.floor(Date.now() % 2147483647) || 1;
      }
      return {
        ...prev,
        activeFilter: nextFilter
      };
    });
  }, []);

  const reshuffle = useCallback(() => {
    setPinnedWordId(null);
    const seed = Math.floor(Math.random() * 2147483646) + 1;
    setState((prev) => ({
      ...prev,
      activeFilter: {
        ...prev.activeFilter,
        order: "shuffle",
        shuffleSeed: seed
      }
    }));
  }, []);

  const updateDriving = useCallback((patch: Partial<DrivingConfig>) => {
    setState((prev) => {
      const next = { ...prev.driving, ...patch };
      next.wordRepeats = Math.min(10, Math.max(1, Math.round(next.wordRepeats || 1)));
      const clampRepeats = (value: number | undefined, fallback: number) => {
        const safe = typeof value === "number" && Number.isFinite(value) ? value : fallback;
        return Math.min(10, Math.max(1, Math.round(safe)));
      };
      // 从基础配置切到高级配置时，以当前共享重复次数作为各项独立配置的起点
      if (!prev.driving.advancedConfig && next.advancedConfig) {
        if (patch.zhRepeats === undefined) next.zhRepeats = next.wordRepeats;
        if (patch.exampleRepeats === undefined) next.exampleRepeats = next.wordRepeats;
        if (patch.exampleZhRepeats === undefined) next.exampleZhRepeats = next.wordRepeats;
        if (patch.spellRepeats === undefined) next.spellRepeats = 1;
        if (patch.coreRepeats === undefined) next.coreRepeats = 1;
        if (patch.speakWord === undefined) next.speakWord = true;
        if (patch.speakSpell === undefined) next.speakSpell = true;
        if (patch.speakCore === undefined) next.speakCore = true;
        if (patch.speakExampleZh === undefined) next.speakExampleZh = true;
      }
      next.zhRepeats = clampRepeats(next.zhRepeats, next.wordRepeats);
      next.spellRepeats = clampRepeats(next.spellRepeats, 1);
      next.coreRepeats = clampRepeats(next.coreRepeats, 1);
      next.exampleRepeats = clampRepeats(next.exampleRepeats, next.wordRepeats);
      next.exampleZhRepeats = clampRepeats(next.exampleZhRepeats, next.exampleRepeats);
      const clampTenth = (v: number, min: number, max: number) =>
        Math.min(max, Math.max(min, Number((Math.round(v * 10) / 10).toFixed(1))));
      next.thinkSeconds = clampTenth(next.thinkSeconds ?? 0, 0, 5);
      next.revealSeconds = clampTenth(next.revealSeconds ?? 0, 0, 5);
      const clampRate = (value: number | undefined) => {
        const safe = typeof value === "number" && Number.isFinite(value) ? value : 1;
        return Math.min(3.0, Math.max(0.5, Number(safe.toFixed(1))));
      };
      next.enSpeechRate = clampRate(next.enSpeechRate);
      next.zhSpeechRate = clampRate(next.zhSpeechRate);
      if (Array.isArray(next.quickTagIds)) {
        next.quickTagIds = Array.from(
          new Set(next.quickTagIds.filter((id) => typeof id === "string"))
        );
      } else {
        next.quickTagIds = [];
      }
      return {
        ...prev,
        driving: next
      };
    });
  }, []);

  const resetCurrentProgress = useCallback(() => {
    if (queue.length === 0) return;
    setCursorByIndex(0, queue, filterSignature);
  }, [queue, filterSignature, setCursorByIndex]);

  const setMode = useCallback((mode: AppMode) => {
    setState((prev) => ({ ...prev, lastMode: mode }));
  }, []);

  const setTheme = useCallback((theme: ThemeMode) => {
    setState((prev) => ({ ...prev, theme }));
  }, []);

  const setAutoSpeakOnCard = useCallback((enabled: boolean) => {
    setState((prev) => ({ ...prev, autoSpeakOnCard: enabled }));
  }, []);

  const importBackup = useCallback((jsonText: string, mode: "replace" | "merge") => {
    const incoming = parseBackupJson(jsonText);
    setPinnedWordId(null);
    setState((prev) => (mode === "replace" ? incoming : mergeStates(prev, incoming)));
  }, []);

  const tagCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const tag of state.tags) counts[tag.id] = 0;
    let untagged = 0;
    for (const word of ALL_WORDS) {
      const tags = state.annotations[word.id]?.tags ?? [];
      if (tags.length === 0) {
        untagged += 1;
      } else {
        for (const id of tags) {
          counts[id] = (counts[id] ?? 0) + 1;
        }
      }
    }
    return { counts, untagged };
  }, [state.tags, state.annotations]);

  return {
    state,
    queue,
    currentIndex,
    currentWord,
    tagCounts,
    goNext,
    goPrev,
    jumpToIndex: setCursorByIndex,
    resetCurrentProgress,
    markReviewed,
    toggleWordTag,
    createTag,
    updateTag,
    deleteTag,
    updateFilter,
    reshuffle,
    updateDriving,
    setMode,
    setTheme,
    setAutoSpeakOnCard,
    importBackup,
    syncEndpoint,
    syncStatus,
    syncError,
    lastSyncedAt,
    connectSync,
    createSync,
    disconnectSync,
    syncNow
  };
}

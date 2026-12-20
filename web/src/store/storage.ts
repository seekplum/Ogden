import {
  createDefaultState,
  DEFAULT_DRIVING_CONFIG,
  DEFAULT_FILTER,
  DEFAULT_PROGRESS,
  DRIVING_LIMITS,
  PRESET_TAGS,
  type BackupPayloadV1,
  type PersistedStateV1,
  type TagColorKey,
  type TagDefinition,
  type WordAnnotation,
  type WordProgress
} from "../types/state";

export const STORAGE_KEY = "ogden_pwa_state_v1";

const VALID_COLORS = new Set<TagColorKey>([
  "emerald",
  "rose",
  "amber",
  "sky",
  "violet",
  "teal"
]);

function sanitizeTags(raw: unknown): TagDefinition[] {
  const map = new Map<string, TagDefinition>();
  for (const preset of PRESET_TAGS) {
    map.set(preset.id, { ...preset });
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Partial<TagDefinition>;
      if (typeof obj.id !== "string" || !obj.id.trim()) continue;
      if (typeof obj.name !== "string" || !obj.name.trim()) continue;
      const existing = map.get(obj.id);
      const color: TagColorKey = VALID_COLORS.has(obj.color as TagColorKey)
        ? (obj.color as TagColorKey)
        : existing?.color ?? "sky";
      map.set(obj.id, {
        id: obj.id,
        name: existing?.preset ? existing.name : obj.name.trim().slice(0, 16),
        color,
        preset: Boolean(existing?.preset),
        createdAt: typeof obj.createdAt === "number" ? obj.createdAt : Date.now()
      });
    }
  }
  return Array.from(map.values());
}

function sanitizeAnnotations(
  raw: unknown,
  validTagIds: Set<string>
): Record<string, WordAnnotation> {
  const result: Record<string, WordAnnotation> = {};
  if (!raw || typeof raw !== "object") return result;
  for (const [wordId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const obj = value as Partial<WordAnnotation>;
    const tags = Array.isArray(obj.tags)
      ? Array.from(new Set(obj.tags.filter((t): t is string => typeof t === "string" && validTagIds.has(t))))
      : [];
    const reviewCount = typeof obj.reviewCount === "number" && obj.reviewCount >= 0 ? Math.floor(obj.reviewCount) : 0;
    const lastReviewedAt = typeof obj.lastReviewedAt === "number" ? obj.lastReviewedAt : undefined;
    if (tags.length > 0 || reviewCount > 0) {
      result[wordId] = { tags, reviewCount, lastReviewedAt };
    }
  }
  return result;
}

export function sanitizeState(raw: unknown): PersistedStateV1 {
  const fallback = createDefaultState();
  if (!raw || typeof raw !== "object") return fallback;
  const obj = raw as Partial<PersistedStateV1>;

  const tags = sanitizeTags(obj.tags);
  const validTagIds = new Set(tags.map((t) => t.id));
  const annotations = sanitizeAnnotations(obj.annotations, validTagIds);

  const rawFilter = (obj.activeFilter ?? {}) as Partial<PersistedStateV1["activeFilter"]>;
  const activeFilter = {
    ...DEFAULT_FILTER,
    category: rawFilter.category ?? "all",
    includeTags: Array.isArray(rawFilter.includeTags)
      ? rawFilter.includeTags.filter((id) => validTagIds.has(id))
      : [],
    includeMode: rawFilter.includeMode === "all" ? ("all" as const) : ("any" as const),
    excludeTags: Array.isArray(rawFilter.excludeTags)
      ? rawFilter.excludeTags.filter((id) => validTagIds.has(id))
      : [],
    untaggedOnly: Boolean(rawFilter.untaggedOnly),
    order: rawFilter.order === "shuffle" ? ("shuffle" as const) : ("sequential" as const),
    shuffleSeed: typeof rawFilter.shuffleSeed === "number" ? rawFilter.shuffleSeed : undefined,
    query:
      typeof rawFilter.query === "string" && rawFilter.query.trim()
        ? rawFilter.query.trim().slice(0, 64)
        : undefined
  };

  const clampInt = (val: unknown, min: number, max: number, fallbackVal: number): number => {
    if (typeof val !== "number" || !Number.isFinite(val)) return fallbackVal;
    return Math.min(max, Math.max(min, Math.round(val)));
  };

  const clampTenth = (val: unknown, min: number, max: number, fallbackVal: number): number => {
    if (typeof val !== "number" || !Number.isFinite(val)) return fallbackVal;
    return Math.min(max, Math.max(min, Number((Math.round(val * 10) / 10).toFixed(1))));
  };

  const clampSpeechRate = (val: unknown, fallbackVal: number): number => {
    if (typeof val !== "number" || !Number.isFinite(val)) return fallbackVal;
    return Math.min(
      DRIVING_LIMITS.speechRate.max,
      Math.max(
        DRIVING_LIMITS.speechRate.min,
        Number((Math.round(val * 10) / 10).toFixed(1))
      )
    );
  };

  const rawDriving = (obj.driving ?? {}) as Partial<PersistedStateV1["driving"]> & {
    speechRate?: unknown;
  };
  // 旧版仅有一个 speechRate，迁移时作为中英文共同初始语速
  const legacySpeechRate = clampSpeechRate(
    rawDriving.speechRate,
    DEFAULT_DRIVING_CONFIG.enSpeechRate
  );
  const wordRepeats = clampInt(
    rawDriving.wordRepeats,
    DRIVING_LIMITS.wordRepeats.min,
    DRIVING_LIMITS.wordRepeats.max,
    DEFAULT_DRIVING_CONFIG.wordRepeats
  );
  const clampRepeats = (val: unknown, fallbackVal: number) =>
    clampInt(val, DRIVING_LIMITS.wordRepeats.min, DRIVING_LIMITS.wordRepeats.max, fallbackVal);
  const exampleRepeats = clampRepeats(rawDriving.exampleRepeats, wordRepeats);
  const driving = {
    ...DEFAULT_DRIVING_CONFIG,
    wordRepeats,
    enSpeechRate: clampSpeechRate(rawDriving.enSpeechRate, legacySpeechRate),
    zhSpeechRate: clampSpeechRate(rawDriving.zhSpeechRate, legacySpeechRate),
    thinkSeconds: clampTenth(
      rawDriving.thinkSeconds,
      DRIVING_LIMITS.thinkSeconds.min,
      DRIVING_LIMITS.thinkSeconds.max,
      DEFAULT_DRIVING_CONFIG.thinkSeconds
    ),
    revealSeconds: clampTenth(
      rawDriving.revealSeconds,
      DRIVING_LIMITS.revealSeconds.min,
      DRIVING_LIMITS.revealSeconds.max,
      DEFAULT_DRIVING_CONFIG.revealSeconds
    ),
    autoNextWord: typeof rawDriving.autoNextWord === "boolean" ? rawDriving.autoNextWord : true,
    autoStartOnEnter:
      typeof rawDriving.autoStartOnEnter === "boolean" ? rawDriving.autoStartOnEnter : true,
    speakZh: typeof rawDriving.speakZh === "boolean" ? rawDriving.speakZh : true,
    speakExample: typeof rawDriving.speakExample === "boolean" ? rawDriving.speakExample : true,
    loopQueue: typeof rawDriving.loopQueue === "boolean" ? rawDriving.loopQueue : true,
    advancedConfig:
      typeof rawDriving.advancedConfig === "boolean" ? rawDriving.advancedConfig : false,
    speakWord: typeof rawDriving.speakWord === "boolean" ? rawDriving.speakWord : true,
    speakSpell: typeof rawDriving.speakSpell === "boolean" ? rawDriving.speakSpell : true,
    spellRepeats: clampRepeats(rawDriving.spellRepeats, DEFAULT_DRIVING_CONFIG.spellRepeats),
    zhRepeats: clampRepeats(rawDriving.zhRepeats, wordRepeats),
    speakCore: typeof rawDriving.speakCore === "boolean" ? rawDriving.speakCore : true,
    coreRepeats: clampRepeats(rawDriving.coreRepeats, DEFAULT_DRIVING_CONFIG.coreRepeats),
    exampleRepeats,
    speakExampleZh:
      typeof rawDriving.speakExampleZh === "boolean" ? rawDriving.speakExampleZh : true,
    exampleZhRepeats: clampRepeats(rawDriving.exampleZhRepeats, exampleRepeats),
    quickTagIds: (() => {
      const raw = (rawDriving as { quickTagIds?: unknown; quickTagId?: unknown }).quickTagIds;
      if (Array.isArray(raw)) {
        return Array.from(
          new Set(
            raw.filter((id): id is string => typeof id === "string" && validTagIds.has(id))
          )
        );
      }
      const legacy = (rawDriving as { quickTagId?: unknown }).quickTagId;
      if (typeof legacy === "string" && validTagIds.has(legacy)) return [legacy];
      return [...DEFAULT_DRIVING_CONFIG.quickTagIds];
    })()
  };

  const cursors: PersistedStateV1["cursors"] = {};
  if (obj.cursors && typeof obj.cursors === "object") {
    for (const [k, v] of Object.entries(obj.cursors)) {
      if (v && typeof v === "object" && typeof v.wordId === "string") {
        cursors[k] = {
          wordId: v.wordId,
          fallbackIndex: typeof v.fallbackIndex === "number" ? Math.max(0, v.fallbackIndex) : 0,
          updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : Date.now()
        };
      }
    }
  }

  const rawProgress = (obj.progress ?? {}) as Partial<WordProgress>;
  const progress: WordProgress = {
    currentFilterKey:
      typeof rawProgress.currentFilterKey === "string"
        ? rawProgress.currentFilterKey
        : DEFAULT_PROGRESS.currentFilterKey,
    currentWordId: typeof rawProgress.currentWordId === "string" ? rawProgress.currentWordId : "",
    currentIndex:
      typeof rawProgress.currentIndex === "number" && rawProgress.currentIndex >= 0
        ? Math.floor(rawProgress.currentIndex)
        : 0,
    queueTotal:
      typeof rawProgress.queueTotal === "number" && rawProgress.queueTotal >= 0
        ? Math.floor(rawProgress.queueTotal)
        : 0,
    learnedCount:
      typeof rawProgress.learnedCount === "number" && rawProgress.learnedCount >= 0
        ? Math.floor(rawProgress.learnedCount)
        : 0,
    masteredCount:
      typeof rawProgress.masteredCount === "number" && rawProgress.masteredCount >= 0
        ? Math.floor(rawProgress.masteredCount)
        : 0,
    wrongCount:
      typeof rawProgress.wrongCount === "number" && rawProgress.wrongCount >= 0
        ? Math.floor(rawProgress.wrongCount)
        : 0,
    starredCount:
      typeof rawProgress.starredCount === "number" && rawProgress.starredCount >= 0
        ? Math.floor(rawProgress.starredCount)
        : 0,
    updatedAt: typeof rawProgress.updatedAt === "number" ? rawProgress.updatedAt : 0
  };

  // 若旧版备份仅有 progress 而无对应 cursors 项，自动补齐断点以便还原词位
  if (
    progress.currentFilterKey &&
    progress.currentWordId &&
    !cursors[progress.currentFilterKey]
  ) {
    cursors[progress.currentFilterKey] = {
      wordId: progress.currentWordId,
      fallbackIndex: progress.currentIndex,
      updatedAt: progress.updatedAt || Date.now()
    };
  }

  return {
    schemaVersion: 1,
    theme: obj.theme === "light" || obj.theme === "dark" ? obj.theme : "system",
    tags,
    annotations,
    activeFilter,
    cursors,
    progress,
    driving,
    lastMode: obj.lastMode === "driving" ? "driving" : "study",
    autoSpeakOnCard:
      typeof obj.autoSpeakOnCard === "boolean"
        ? obj.autoSpeakOnCard
        : fallback.autoSpeakOnCard
  };
}

export function loadState(): PersistedStateV1 {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    return sanitizeState(JSON.parse(raw));
  } catch {
    return createDefaultState();
  }
}

export function saveState(state: PersistedStateV1): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 忽略隐私模式或配额异常
  }
}

export function buildBackupJson(state: PersistedStateV1): string {
  const payload: BackupPayloadV1 = {
    app: "ogden-850-pwa",
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    state
  };
  return JSON.stringify(payload, null, 2);
}

export function parseBackupJson(jsonText: string): PersistedStateV1 {
  const parsed = JSON.parse(jsonText) as Partial<BackupPayloadV1> | Partial<PersistedStateV1>;
  if (parsed && typeof parsed === "object" && "state" in parsed && parsed.state) {
    return sanitizeState(parsed.state);
  }
  return sanitizeState(parsed);
}

/** 合并导入：保留本地已有标签与学习进度，合并对方分享的标签定义与词条标注。 */
export function mergeStates(current: PersistedStateV1, incoming: PersistedStateV1): PersistedStateV1 {
  const mergedTags = current.tags.map((t) => ({ ...t }));
  const idMap = new Map<string, string>();
  const nameToId = new Map<string, string>(mergedTags.map((t) => [t.name, t.id]));
  const existingIds = new Set(mergedTags.map((t) => t.id));

  for (const tag of incoming.tags) {
    if (existingIds.has(tag.id)) {
      idMap.set(tag.id, tag.id);
    } else if (nameToId.has(tag.name)) {
      idMap.set(tag.id, nameToId.get(tag.name)!);
    } else {
      mergedTags.push({ ...tag });
      idMap.set(tag.id, tag.id);
      nameToId.set(tag.name, tag.id);
      existingIds.add(tag.id);
    }
  }

  const mergedAnnotations: Record<string, WordAnnotation> = {};
  const allWordIds = new Set([
    ...Object.keys(current.annotations),
    ...Object.keys(incoming.annotations)
  ]);

  for (const wordId of allWordIds) {
    const a = current.annotations[wordId];
    const b = incoming.annotations[wordId];
    const tagSet = new Set<string>(a?.tags ?? []);
    for (const rawTagId of b?.tags ?? []) {
      const mapped = idMap.get(rawTagId);
      if (mapped) tagSet.add(mapped);
    }
    mergedAnnotations[wordId] = {
      tags: Array.from(tagSet),
      reviewCount: Math.max(a?.reviewCount ?? 0, b?.reviewCount ?? 0),
      lastReviewedAt: Math.max(a?.lastReviewedAt ?? 0, b?.lastReviewedAt ?? 0) || undefined
    };
  }

  const mergedCursors: PersistedStateV1["cursors"] = { ...current.cursors };
  for (const [key, incomingCursor] of Object.entries(incoming.cursors)) {
    const existingCursor = mergedCursors[key];
    if (!existingCursor || incomingCursor.updatedAt > existingCursor.updatedAt) {
      mergedCursors[key] = { ...incomingCursor };
    }
  }

  return {
    ...current,
    tags: mergedTags,
    annotations: mergedAnnotations,
    cursors: mergedCursors,
    progress:
      incoming.progress.updatedAt > current.progress.updatedAt
        ? { ...incoming.progress }
        : current.progress
  };
}

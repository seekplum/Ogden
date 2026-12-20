import type { FilterQuery, ViewCursor, WordAnnotation } from "../types/state";
import type { WordEntry } from "../types/vocab";

/** 基于 Mulberry32 的确定性伪随机数生成器，保证同一 shuffleSeed 乱序结果完全一致。 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function deterministicShuffle<T>(items: T[], seed: number): T[] {
  const result = items.slice();
  const rand = mulberry32(seed);
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }
  return result;
}

/** 生成筛选条件稳定签名，用作每个独立筛选视图的断点键。 */
export function getFilterSignature(filter: FilterQuery): string {
  const inc = [...filter.includeTags].sort().join(",");
  const exc = [...filter.excludeTags].sort().join(",");
  return [
    `cat=${filter.category}`,
    `inc=${inc}`,
    `mode=${filter.includeMode}`,
    `exc=${exc}`,
    `untagged=${filter.untaggedOnly ? 1 : 0}`,
    `order=${filter.order}`,
    filter.query?.trim() ? `q=${filter.query.trim().toLowerCase()}` : "",
    filter.order === "shuffle" ? `seed=${filter.shuffleSeed ?? 1}` : ""
  ]
    .filter(Boolean)
    .join("|");
}

/** 关键词搜索：在单词、中文/英文释义、核心画面、例句及同义词文本中做不区分大小写的包含匹配。 */
export function wordMatchesQuery(word: WordEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const fields: (string | undefined)[] = [
    word.word,
    word.zh,
    word.en,
    word.core,
    word.example,
    word.exampleZh
  ];
  for (const syn of word.synonyms) {
    fields.push(syn.word, syn.def, syn.vs, syn.use);
  }
  return fields.some((f) => typeof f === "string" && f.toLowerCase().includes(q));
}

export function matchesFilter(
  word: WordEntry,
  annotation: WordAnnotation | undefined,
  filter: FilterQuery
): boolean {
  if (filter.query && !wordMatchesQuery(word, filter.query)) {
    return false;
  }

  if (filter.category !== "all" && word.category !== filter.category) {
    return false;
  }

  const tags = annotation?.tags ?? [];

  if (filter.untaggedOnly) {
    return tags.length === 0;
  }

  if (filter.excludeTags.length > 0) {
    for (const ex of filter.excludeTags) {
      if (tags.includes(ex)) return false;
    }
  }

  if (filter.includeTags.length > 0) {
    if (filter.includeMode === "all") {
      return filter.includeTags.every((t) => tags.includes(t));
    }
    return filter.includeTags.some((t) => tags.includes(t));
  }

  return true;
}

/**
 * 构建当前生效的单词队列。
 * pinnedWordId 用于在当前词刚被打标（如标为已掌握）且筛选条件包含排除该标签时，
 * 避免卡片瞬间消失跳词；切到下一词后该词即自然移出队列。
 */
export function buildQueue(
  allWords: WordEntry[],
  annotations: Record<string, WordAnnotation>,
  filter: FilterQuery,
  pinnedWordId?: string | null
): WordEntry[] {
  const filtered = allWords.filter(
    (w) => w.id === pinnedWordId || matchesFilter(w, annotations[w.id], filter)
  );
  if (filter.order === "shuffle") {
    return deterministicShuffle(filtered, filter.shuffleSeed ?? 1);
  }
  return filtered;
}

/** 根据保存的 ViewCursor 优先按 wordId 锚定，找不到时就近回退到 fallbackIndex。 */
export function resolveCursorIndex(queue: WordEntry[], cursor?: ViewCursor): number {
  if (queue.length === 0) return 0;
  if (!cursor) return 0;
  const exact = queue.findIndex((w) => w.id === cursor.wordId);
  if (exact >= 0) return exact;
  return Math.max(0, Math.min(cursor.fallbackIndex, queue.length - 1));
}

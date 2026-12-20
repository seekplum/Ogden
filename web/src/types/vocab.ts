export type WordCategory = "op" | "gt" | "pt" | "qg" | "qo";

export interface SynonymDetail {
  word: string;
  def: string;
  vs: string;
  use: string;
  wordAudio: string;
  useAudio?: string;
}

export interface WordAudio {
  word: string;
  zh: string;
  example: string;
  en: string;
  spell?: string;
  exampleZh?: string;
  core?: string;
}

export interface WordEntry {
  id: string;
  index: number;
  word: string;
  category: WordCategory;
  ipa: {
    us: string;
    uk: string;
  };
  zh: string;
  en: string;
  core: string;
  example: string;
  exampleZh: string;
  audio: WordAudio;
  synonyms: SynonymDetail[];
}

export interface CategoryMeta {
  code: WordCategory | "all";
  en: string;
  zh: string;
  shortZh: string;
}

export const CATEGORIES: CategoryMeta[] = [
  { code: "all", en: "All", zh: "全部", shortZh: "全部" },
  { code: "op", en: "Operations", zh: "操作词", shortZh: "操作词" },
  { code: "gt", en: "General Things", zh: "通用词", shortZh: "通用词" },
  { code: "pt", en: "Picturable", zh: "图示词", shortZh: "图示词" },
  { code: "qg", en: "Qualities", zh: "性质词", shortZh: "性质词" },
  { code: "qo", en: "Opposites", zh: "反义对", shortZh: "反义对" }
];

export const CATEGORY_MAP: Record<WordCategory, CategoryMeta> = {
  op: CATEGORIES[1],
  gt: CATEGORIES[2],
  pt: CATEGORIES[3],
  qg: CATEGORIES[4],
  qo: CATEGORIES[5]
};

/** 按单词长度分段字号档位，避免 representative 等长词在窄屏卡片与播放页溢出。 */
export function getWordLengthTier(word: string): "" | "size-5" | "size-4" | "size-3" | "size-2" | "size-1" {
  const len = word.length;
  if (len <= 4) return "";
  if (len <= 6) return "size-5";
  if (len <= 8) return "size-4";
  if (len <= 10) return "size-3";
  if (len <= 12) return "size-2";
  return "size-1";
}

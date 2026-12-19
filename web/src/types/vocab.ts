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

import type { WordCategory } from "./vocab";

export type PresetTagId = "mastered" | "wrong" | "starred";

export type TagColorKey = "emerald" | "rose" | "amber" | "sky" | "violet" | "teal";

export interface TagDefinition {
  id: string;
  name: string;
  color: TagColorKey;
  preset: boolean;
  createdAt: number;
}

export interface WordAnnotation {
  tags: string[];
  reviewCount: number;
  lastReviewedAt?: number;
}

export type OrderMode = "sequential" | "shuffle";

export interface FilterQuery {
  category: "all" | WordCategory;
  includeTags: string[];
  includeMode: "any" | "all";
  excludeTags: string[];
  untaggedOnly: boolean;
  order: OrderMode;
  shuffleSeed?: number;
  /** 关键词搜索：匹配单词、释义、例句、同义词等文本字段 */
  query?: string;
}

export interface ViewCursor {
  wordId: string;
  fallbackIndex: number;
  updatedAt: number;
}

export interface DrivingConfig {
  wordRepeats: number;
  enSpeechRate: number;
  zhSpeechRate: number;
  thinkSeconds: number;
  revealSeconds: number;
  autoNextWord: boolean;
  autoStartOnEnter: boolean;
  speakZh: boolean;
  speakExample: boolean;
  loopQueue: boolean;
  quickTagIds: string[];
  /** 高级配置：开启后各朗读环节可独立开关与设置重复次数 */
  advancedConfig: boolean;
  speakWord: boolean;
  speakSpell: boolean;
  spellRepeats: number;
  zhRepeats: number;
  speakCore: boolean;
  coreRepeats: number;
  exampleRepeats: number;
  speakExampleZh: boolean;
  exampleZhRepeats: number;
}

export interface WordProgress {
  currentFilterKey: string;
  currentWordId: string;
  currentIndex: number;
  queueTotal: number;
  learnedCount: number;
  masteredCount: number;
  wrongCount: number;
  starredCount: number;
  updatedAt: number;
}

export const DRIVING_LIMITS = {
  wordRepeats: { min: 1, max: 10 },
  thinkSeconds: { min: 0, max: 5 },
  revealSeconds: { min: 0, max: 5 },
  speechRate: { min: 0.5, max: 3.0 }
} as const;

export type ThemeMode = "system" | "light" | "dark";
export type AppMode = "study" | "driving";

export interface PersistedStateV1 {
  schemaVersion: 1;
  theme: ThemeMode;
  tags: TagDefinition[];
  annotations: Record<string, WordAnnotation>;
  activeFilter: FilterQuery;
  cursors: Record<string, ViewCursor>;
  progress: WordProgress;
  driving: DrivingConfig;
  lastMode: AppMode;
  autoSpeakOnCard: boolean;
}

export interface BackupPayloadV1 {
  app: "ogden-850-pwa";
  schemaVersion: 1;
  exportedAt: string;
  state: PersistedStateV1;
}

export const TAG_COLORS: { key: TagColorKey; label: string; hex: string }[] = [
  { key: "emerald", label: "翠绿", hex: "#10b981" },
  { key: "rose", label: "珊瑚红", hex: "#f43f5e" },
  { key: "amber", label: "琥珀黄", hex: "#f59e0b" },
  { key: "sky", label: "天蓝", hex: "#0ea5e9" },
  { key: "violet", label: "紫罗兰", hex: "#8b5cf6" },
  { key: "teal", label: "青碧", hex: "#14b8a6" }
];

export const PRESET_TAGS: TagDefinition[] = [
  { id: "mastered", name: "已掌握", color: "emerald", preset: true, createdAt: 1 },
  { id: "wrong", name: "背错", color: "rose", preset: true, createdAt: 2 },
  { id: "starred", name: "重点", color: "amber", preset: true, createdAt: 3 }
];

export const DEFAULT_FILTER: FilterQuery = {
  category: "all",
  includeTags: [],
  includeMode: "any",
  excludeTags: [],
  untaggedOnly: false,
  order: "sequential"
};

export const DEFAULT_DRIVING_CONFIG: DrivingConfig = {
  wordRepeats: 2,
  enSpeechRate: 1.0,
  zhSpeechRate: 1.0,
  thinkSeconds: 3,
  revealSeconds: 1,
  autoNextWord: true,
  autoStartOnEnter: true,
  speakZh: true,
  speakExample: true,
  loopQueue: true,
  quickTagIds: ["starred"],
  advancedConfig: false,
  speakWord: true,
  speakSpell: true,
  spellRepeats: 1,
  zhRepeats: 2,
  speakCore: true,
  coreRepeats: 1,
  exampleRepeats: 2,
  speakExampleZh: true,
  exampleZhRepeats: 2
};

export const DEFAULT_PROGRESS: WordProgress = {
  currentFilterKey: "cat=all|inc=|mode=any|exc=|untagged=0|order=sequential",
  currentWordId: "",
  currentIndex: 0,
  queueTotal: 0,
  learnedCount: 0,
  masteredCount: 0,
  wrongCount: 0,
  starredCount: 0,
  updatedAt: 0
};

export function createDefaultState(): PersistedStateV1 {
  return {
    schemaVersion: 1,
    theme: "system",
    tags: PRESET_TAGS.map((t) => ({ ...t })),
    annotations: {},
    activeFilter: { ...DEFAULT_FILTER },
    cursors: {},
    progress: { ...DEFAULT_PROGRESS },
    driving: { ...DEFAULT_DRIVING_CONFIG },
    lastMode: "study",
    autoSpeakOnCard: true
  };
}

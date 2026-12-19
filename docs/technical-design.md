# Ogden Basic English 850 词学习 PWA 技术方案

本文档基于仓库现有的 Ogden Basic English 850 词静态词库，给出面向 **Android 手机支架常亮驾驶场景**、**碎片时间高频续学**与**零门槛公开分享**的纯静态 PWA（Progressive Web App）重构技术方案，覆盖核心问题拆解、架构选型、数据清洗、状态持久化、驾驶自动播状态机、混合发音引擎与分阶段落地计划。

---

## 一、背景与核心问题拆解

仓库当前包含从 `https://ogden.munch.love/` 获取的原始页面 [ogden.html](../reference/ogden.html) 与三份词库数据文件。原页面具备基础卡片浏览能力，但在高频日常背词场景下存在三个明显短板：

1. **无法免手自动续播**：开车等双手受限场景下无法定时自动朗读、翻面并切换下一词。
2. **缺少断点记忆**：退出页面后再次进入会重置进度，无法满足上厕所、接水等 1～3 分钟碎片间隙“秒开即续”的需求。
3. **缺少个人标注与筛选复用**：无法为单词打上“已掌握 / 背错 / 重点”或自定义标签，也无法基于筛选结果复用完整的卡片浏览与自动播放流程。

### 第一性原理分析

抛开“做原生 App 还是做微信小程序”的外壳争论，现有网页在底层存在两个本质缺口：

- **数据层缺口：无状态静态展示 vs. 个人学习状态层**
  原页面在 `localStorage` 中仅保存了主题色 `ogdenTheme`，没有任何学习进度或标注数据。需求 2（断点续学）与需求 3（标签筛选与流程复用）的本质，是在只读词库之上叠加一层极轻量的本地 State 层：`{ 当前筛选条件, 排序策略, 锚定词位, word -> tags[] }`，并让所有交互视图统一消费筛选后的词列。
- **交互层缺口：同一界面承载了两种互斥模态**
  - **碎片视觉模态（1～3 分钟）**：核心指标是秒开（<1s）、自动回到上次词位、单手大拇指一键翻面与打标。
  - **驾驶免手听觉模态（15～60 分钟）**：核心不是机械定时翻页，而是“读英文 → 思考留白 → 翻面并读释义/例句 → 切换下一词”的节奏化音频流，并辅以大字高对比度视觉余光扫读与防熄屏能力。
- **既有发音链路的隐性风险**
  经核查 [ogden.html](../reference/ogden.html#L28739-L28790)，原页发音依次请求原站服务端 TTS 接口与 Google Translate TTS，且每次动态创建 `new Audio(url)`。脱离原站独立公开部署后，服务端相对路径将失效，Google Translate TTS 在国内网络及弱网环境下极易超时断流。

### 目标边界与场景约束

结合已确认的使用条件，方案围绕以下三个核心约束展开：

- **主力终端**：Android 手机（Chrome 等现代 Chromium 内核浏览器）。
- **驾驶姿态**：手机固定在车载支架上**亮屏常亮**使用，无需强依赖熄屏后台常驻。
- **分发与托管**：非个人硬编码工具，支持公开链接分享；依托部署机器托管纯静态 PWA 与全量预生成音频，用户各自学习数据保存在本地浏览器中彼此隔离。

---

## 二、载体对比与架构选型

在选定最终形态前，对四种常见载体在核心指标与长期维护成本上进行横向评估。

| 方案载体 | 碎片秒开与断点 | 标签与筛选复用 | 驾驶自动播（支架亮屏） | 锁屏后台 / 蓝牙切歌 | 公开分享与维护成本 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. 纯静态 PWA Web 应用** | 极快，添加到主屏幕全屏直达 | 极灵活，本地持久化 + JSON 导入导出 | 极好（`Wake Lock` 常亮 + 状态机） | 亮屏下支持 `MediaSession`；锁屏受限于浏览器休眠 | **最低**（零审核、零服务器成本、链接即分享） |
| **2. 微信小程序** | 较快（微信下拉入口） | 灵活（可结合云开发同步） | 好 | 强（`BackgroundAudioManager` 原生后台） | 中等（需备案、审核、HTTPS 音频托管与持续合规） |
| **3. 原生 / 跨端 App** | 极快 | 极灵活 | 极好 | 最强（原生音频会话、系统级保活） | 高（安装包分发信任成本高、多端打包与签名维护重） |
| **4. PWA + 离线音频导出** | 极快 | 极灵活 | 极好 | 最强（借壳系统音乐/播客 App 播放） | 较低（可作为 PWA 的后续增强能力平滑叠加） |

### 选型结论

在 **Android + 支架常亮 + 公开分享** 三个约束同时成立的前提下，**纯静态部署的 PWA Web 应用**是最优解：

1. **零分享门槛**：一个 HTTPS 链接即可覆盖 Android、iOS 与桌面端，支持一键“添加到主屏幕”实现近似原生 App 的全屏体验，避免用户安装未知来源 APK，也免去小程序备案与审核流程。
2. **与 Android Chrome 能力高度契合**：Android Chrome 对 PWA 安装、`Screen Wake Lock API`（防熄屏）、`MediaSession API`（蓝牙/方向盘按键控制）及 Service Worker 离线缓存支持成熟。
3. **零后端逻辑与隐私隔离**：词库与全量音频均作为只读静态资源直接托管在部署机器上（Nginx 提供 HTTPS 静态服务）；每位用户的学习进度、自定义标签与驾驶配置完全保存在各自设备的浏览器存储中，无需数据库与账号体系。

---

## 三、整体架构与数据底座

应用采用“静态词库底座 + 本地响应式状态层 + 双交互视图 + 浏览器硬件/离线能力”的四层前端架构，不引入任何后端数据库或鉴权服务。

```mermaid
flowchart TB
    subgraph Static["静态资源层（部署机器托管 / Service Worker 缓存）"]
        D1["words.json (850 词合并底座)"]
        D2["全量离线 MP3 音频库 (单词/例句/释义/同义词)"]
    end

    subgraph State["本地状态与筛选引擎层（localStorage）"]
        S1["标签与标注存储 (WordAnnotations)"]
        S2["视图断点存储 (SessionCursors)"]
        S3["组合筛选与排序管道 (FilterPipeline)"]
        S4["JSON 备份导入导出"]
    end

    subgraph Engine["交互与播放引擎层"]
        E1["碎片刷卡控制器"]
        E2["驾驶自动播节拍状态机"]
        E3["静态 MP3 主播放 + Web Speech 兜底引擎"]
    end

    subgraph Platform["浏览器与系统能力层"]
        P1["Screen Wake Lock API (支架常亮)"]
        P2["MediaSession API (蓝牙/方向盘控制)"]
        P3["Service Worker + Manifest (PWA 离线安装)"]
    end

    Static --> S3
    S1 --> S3
    S2 <--> E1
    S2 <--> E2
    S3 --> E1
    S3 --> E2
    E1 --> E3
    E2 --> E3
    E2 --> P1
    E2 --> P2
    Static -.离线缓存.-> P3
```

### 原始词库资产盘点与校验发现

经脚本实测核查仓库根目录下的现有数据文件，词库整体完整度极高，但存在一处需在构建期清洗的语法问题：

| 文件 | 大小 | 词条数 | 结构与核查结果 |
| :--- | :--- | :--- | :--- |
| [ogden-data.json](../data/raw/ogden-data.json) | 234 KB | 850（唯一，无重复） | 含 `w`、`c`、`zh`、`en`、`ex`、`exz`、`s`、`core` 共 8 个字段。分类分布：`op` 操作词 100、`gt` 通用词 400、`pt` 图示词 200、`qg` 性质词 100、`qo` 反义对 50。 |
| [ogden-ipa-data.json](../data/raw/ogden-ipa-data.json) | 47 KB | 850（100% 对齐） | 按单词映射 `{ uk, us }` 音标，无缺失词条。 |
| [ogden-syns-detail.json](../data/raw/ogden-syns-detail.json) | 205 KB | 850（清洗后 100% 对齐） | 按单词映射同义词辨析 `{ def, vs, use }`。**实测发现 8 处双反斜杠转义错误（`\\"`），导致标准 JSON 解析失败**。 |
| [ogden.html](../reference/ogden.html) | 828 KB | — | 原站参考页面，归档至 `reference/` 作为视觉风格与文案对照。 |
| [Vocabineer.txt](../data/raw/Vocabineer.txt) | 39 KB | — | 纯文本参考词表，归档至 `data/raw/`。 |

<!-- prettier-ignore -->
> [!IMPORTANT]
> 原始抓取文件统一归档在 `data/raw/` 与 `reference/` 中且保持只读不改。构建预处理脚本 `scripts/build_vocab.py` 读取三份原始 JSON，自动修复 `ogden-syns-detail.json` 中 8 处 `\\"` 转义缺陷，执行 850 词完整性与字段校验，输出标准化词库产物 `web/src/data/words.json` 供前端加载。

### 统一词条只读模型

预处理脚本合并后的单条词库结构定义如下（TypeScript）：

```ts
export type WordCategory = "op" | "gt" | "pt" | "qg" | "qo";

export interface SynonymDetail {
  word: string;
  def: string;
  vs: string;
  use: string;
}

export interface WordEntry {
  id: string; // 规范化主键，直接使用原词 w（已验证 850 词全局唯一）
  index: number; // Ogden 原始顺序 0..849
  word: string; // 单词原文
  category: WordCategory; // 5 大词类
  ipa: {
    uk: string;
    us: string;
  };
  zh: string; // 中文释义
  en: string; // 英文释义
  core: string; // 核心画面 / 本义说明
  example: string; // 英文例句
  exampleZh: string; // 例句中文翻译
  synonyms: SynonymDetail[]; // 同义词与辨析明细
}
```

---

## 四、学习状态层与组合筛选设计

为了同时满足“碎片时间毫秒级恢复”与“任意标签组合筛选复用”，所有学习状态统一保存在浏览器本地，并与只读词库解耦。

### 存储介质选型

850 个单词的标签映射、学习统计与筛选断点总计体积不足 50 KB，因此采用 **`localStorage`（同步读写 + `schemaVersion` 版本迁移）** 作为主状态存储：

- **首屏零闪烁**：应用启动渲染前即可同步还原上次筛选条件与精确词位，满足“上厕所、接水间隙点开即背”的秒开体验。
- **防写入抖动与损坏**：每次切词、打标即时写入（850 词规模序列化耗时 < 1ms），并包裹 `try/catch` 兜底配额异常，启动时对持久化结构执行容错校验。

### 状态数据结构

```ts
export type PresetTagId = "mastered" | "wrong" | "starred";

export interface TagDefinition {
  id: string; // 预设固定 ID 或自定义 nanoid
  name: string; // 显示名称，如“已掌握”“背错”“重点”“易混介词”
  color: string; // 标签主题色标识
  preset: boolean; // 预设标签不可删除，自定义标签可增删改
  createdAt: number;
}

export interface WordAnnotation {
  tags: string[]; // 关联的 tagId 列表
  reviewCount: number; // 累计浏览/播报次数
  lastReviewedAt?: number;
}

export type OrderMode = "sequential" | "shuffle";

export interface FilterQuery {
  category: "all" | WordCategory;
  includeTags: string[]; // 命中任一或全部（默认任一，可切换）
  includeMode: "any" | "all";
  excludeTags: string[]; // 例如默认快捷排除 mastered
  untaggedOnly: boolean; // 仅看未标记单词
  order: OrderMode;
  shuffleSeed?: number; // 乱序固定种子，确保退出重进顺序不漂移
}

export interface ViewCursor {
  wordId: string; // 锚定单词 ID（优先于下标，避免动态打标导致漂移）
  fallbackIndex: number; // 锚定词被移出队列时的就近回退位置
  updatedAt: number;
}

export interface DrivingConfig {
  wordRepeats: 1 | 2; // 英文单词朗读遍数
  speechRate: number; // 0.75 ~ 1.25
  thinkSeconds: number; // 读完英文后的思考留白秒数 (1 ~ 8s)
  revealSeconds: number; // 翻面读完中文/例句后的切词停顿 (1 ~ 5s)
  speakZh: boolean; // 是否朗读中文释义
  speakExample: boolean; // 是否朗读英文例句
  loopQueue: boolean; // 播完当前词列后是否循环
}

export interface PersistedStateV1 {
  schemaVersion: 1;
  theme: "system" | "light" | "dark";
  tags: TagDefinition[];
  annotations: Record<string, WordAnnotation>;
  activeFilter: FilterQuery;
  cursors: Record<string, ViewCursor>; // key 为 activeFilter 的稳定签名
  driving: DrivingConfig;
  lastMode: "study" | "driving";
}
```

### 标签体系与组合筛选管道

1. **标签管理**
   - 内置三个预设标签：`已掌握`（`mastered`）、`背错`（`wrong`）、`重点`（`starred`）。
   - 支持在标签管理抽屉中创建、重命名、配色、删除自定义标签（删除标签时同步清理词条引用）。
2. **组合筛选与流程复用**
   - 任意时刻，当前生效词列均由纯函数 `buildQueue(words, annotations, activeFilter)` 生成，支持 `词类 × 包含标签 × 排除标签 × 未标记 × 顺序/固定种子乱序` 任意叠加。
   - **碎片刷卡模式**与**驾驶自动模式**共享同一套 `activeFilter` 与当前队列，用户筛选出“操作词 + 背错”后，既可手动刷卡，也可一键切入驾驶自动播。
3. **精准断点与防漂移机制**
   - **按视图签名记忆断点**：每个筛选组合维护独立 `ViewCursor`，在“全部词表”背到第 137 词后切去复习“背错词表”，切回“全部词表”仍停在第 137 词。
   - **乱序种子持久化**：选择乱序模式时生成并保存 `shuffleSeed`（基于 Mulberry32 确定性洗牌），退出重进不会重新打乱顺序；用户点击“重新洗牌”时才刷新种子。
   - **实时打标防跳词**：若当前筛选条件包含“排除已掌握”，用户在当前词点击`已掌握`时，采用“延后移出当前会话队列”或“锚定下一词 `fallbackIndex`”策略，避免页面突然跳词造成视觉迷失。

### 数据备份、迁移与词单分享

提供本地 JSON 一键导出与导入，支持两种导入模式：

- **覆盖恢复**：用于本人换机或重装浏览器后的完整备份恢复。
- **合并导入**：用于导入他人分享的自定义标签词单（合并标签定义与词条标注，不覆盖本人已有的“已掌握”进度）。

---

## 五、双交互模态与驾驶自动播状态机

应用围绕两种核心场景提供独立优化的视图，并支持顶部一键切换。

### 1. 碎片刷卡模式（单手竖屏优化）

延续原站极简、高可读性的明暗双主题卡片视觉风格，并针对手机单手握持重新规划交互热区：

- **顶部紧凑栏**：当前筛选摘要胶囊（点击展开筛选抽屉）、进度指示（如 `137 / 850`）、一键进入“驾驶模式”入口。
- **中部主卡片区**：
  - 正面：大字号单词、英/美音标、词类徽章、点击单词或喇叭即时发音。
  - 背面：中文释义、核心画面（`core`）、英文释义、双语例句（支持点击例句朗读）、同义词辨析折叠卡片（消费清洗后的 `ogden-syns-detail.json`）。
  - 手势：轻触翻面、左右滑动切上一词/下一词；桌面端同时保留 `←` `→` `Space` 键盘快捷键。
- **底部拇指操作区**：
  - 左侧/右侧大面积切词按钮；
  - 常驻快捷打标条：`已掌握`、`背错`、`重点` 与 `+ 标签`（点按即切换选中态并即时持久化）。

### 2. 驾驶自动模式（免手支架常亮优化）

进入驾驶模式后，界面切换为高对比度深色优先布局，降低夜间反光并提升余光可读性：

- **视觉排版**：超大字号单词与中文释义，顶部显示醒目进度条与当前阶段提示（如“思考中 3s…”、“朗读例句”）。
- **盲操作底部热区**：仅保留三个超大按钮，便于等红灯或安全停靠时无需细看即可点按：
  - 左：标为 `重点 / 背错`（可配置快捷标签）
  - 中：超大 `暂停 / 继续` 主按钮
  - 右：`下一词`（或标为 `已掌握`）
- **节奏参数面板**：通过折叠抽屉调节朗读遍数、语速、思考停顿时长、翻面停顿时长、是否播报中文与例句。

### 3. 驾驶自动节拍状态机

为避免 `setInterval` 造成语音重叠、切词错乱或暂停后恢复漂移，驾驶模式采用显式异步状态机驱动，所有异步步骤绑定递增的 `runToken`（一旦暂停、切词或退出，旧回调立即失效）：

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> SPEAK_WORD : 点击开始 / 蓝牙播放
    SPEAK_WORD --> THINK_PAUSE : 英文朗读完毕 (1~2遍)
    THINK_PAUSE --> REVEAL_BACK : 思考倒计时结束
    REVEAL_BACK --> NEXT_PAUSE : 中文/例句播报完毕
    NEXT_PAUSE --> ADVANCE : 切词停顿结束
    ADVANCE --> SPEAK_WORD : 切换至下一词
    ADVANCE --> IDLE : 队列结束且未开启循环

    SPEAK_WORD --> PAUSED : 暂停 / 蓝牙暂停
    THINK_PAUSE --> PAUSED : 暂停
    REVEAL_BACK --> PAUSED : 暂停
    NEXT_PAUSE --> PAUSED : 暂停
    PAUSED --> SPEAK_WORD : 继续播放（从当前词起播）
```

关键鲁棒性设计：

- **非阻塞打标**：驾驶播报期间用户点击“标为重点/背错”，仅更新状态并给出轻微视觉/震动反馈，不打断当前词的朗读与节拍。
- **单步超时守护**：语音引擎每次朗读均设置上限超时（例如按文本长度估算 + 4 秒冗余），防止部分 Android 机型 `SpeechSynthesis` 丢失 `onend` 事件导致流程永久挂起。
- **页面可见性感知**：监听 `visibilitychange`，当页面被切到后台又回到前台时自动校验并重新申请 `Wake Lock`。

### 4. 浏览器系统能力接入

- **屏幕常亮（`Screen Wake Lock API`）**：
  - 进入驾驶模式并开始播放时调用 `navigator.wakeLock.request("screen")`。
  - 暂停超过阈值或退出驾驶模式时主动调用 `sentinel.release()` 省电。
  - 若当前浏览器不支持，界面显示简短提示，不影响播放主流程。
- **蓝牙与车机按键（`MediaSession API`）**：
  - 播放期间更新 `navigator.mediaSession.metadata`（标题为当前单词，副标题为音标与进度）。
  - 注册 `play`、`pause`、`previoustrack`、`nexttrack` 回调映射到状态机控制。
  - 若使用纯 `Web Speech API` 时部分机型无法激活系统媒体会话，可在驾驶播放期间配合极低音量/静音短音频占位激活音频焦点（按真机测试结果决定是否启用）。

---

## 六、发音引擎与全量离线音频设计（已定案：方案 B）

彻底移除原站依赖服务端实时代理 `/api/tts` 与跨境 Google Translate TTS 的脆弱链路。因为 Ogden 850 词及其衍生文本属于**完全封闭、永不增长的固定语料**，已确定采用**方案 B：全量离线预生成静态 MP3 + 部署机器同域托管**，并在极端未缓存断网时自动降级浏览器 `Web Speech API`。

### 1. 全量音频语料规模与音色选型

结合中国大陆用户日常听音习惯（美剧、主流背词 App 与日常交流均以美音辨识度最高），英文统一采用**单美式口音（`en-US`）**，选用与原站同源的微软神经女声 `en-US-JennyNeural`，中文释义选用 `zh-CN-XiaoxiaoNeural`。基于仓库实际数据统计，全量 6 个维度共计 **7,618 条去重音频**（其中核心 3 维主词/中文/例句共 **2,545 条**，按 24–32 kbps 单声道 MP3 估算，全量总计约 **36 MB**）：

| 语料维度 | 去重条数 | 平均长度 | 预估体积 | 对应音色（微软神经语音） |
| :--- | :---: | :---: | :---: | :--- |
| **主词单词（`w`）** | 850 | 5.2 字符 | ~2.5 MB | `en-US-JennyNeural` |
| **英文例句（`ex`）** | 850 | 20.2 字符 | ~5.5 MB | `en-US-JennyNeural` |
| **英文释义（`en`）** | 850 | 21.2 字符 | ~5.5 MB | `en-US-JennyNeural` |
| **去重同义词（`s`）** | 2,083 | 7.1 字符 | ~6.0 MB | `en-US-JennyNeural` |
| **同义词例句（`use`）** | 2,447 | 22.4 字符 | ~14.0 MB | `en-US-JennyNeural` |
| **中文释义（`zh`）** | 850 | 2.7 字 | ~3.0 MB | `zh-CN-XiaoxiaoNeural` |
| **合计（去重）** | **7,618** | — | **~36 MB** | 音质清晰自然、体积轻量 |

<!-- prettier-ignore -->
> [!TIP]
> **语速调节无需多份生成**：所有 MP3 统一按标准语速 `+0%` 生成，前端播放时直接通过 `HTMLAudioElement.playbackRate` 实现 `0.75x ~ 1.25x` 无级调速，存储体积不膨胀且切换语速零网络开销。

### 2. 音频文件寻址与离线生成管线

- **确定性寻址路径（避免空格/标点/大小写冲突）**：
  - 统一按规范化文本计算短哈希 `key = sha1(normalizedText).slice(0, 12)`，输出路径为：
    - 英文美音：`/audio/us/<key>.mp3`
    - 中文释义：`/audio/zh/<key>.mp3`
  - 预处理脚本直接将 `audioKey` 内嵌至 `words.json`（及独立 `audio-manifest.json` 供生成脚本消费），去重后的同义词与例句天然共享同一份 MP3。
- **批量生成脚本（`scripts/generate_audio.py`）**：
  - 使用 Python + `edge-tts`，支持在本地或直接在部署机器上执行；
  - **工程健壮性**：按优先级顺序生成（先主词 → 中文释义 → 英文例句 → 英文释义 → 同义词 → 同义词例句），内置并发限流（默认 4 并发避免触发限频）、指数退避重试、**断点续跑**（已存在且字节数 > 512B 的文件自动跳过）以及最终完整性校验报告。
- **Git 仓库解耦**：
  - `audio/` 二进制文件目录加入 `.gitignore`，不提交进 Git 仓库，避免仓库膨胀；代码仓库仅维护 `scripts/generate_audio.py` 与词库脚本，生成的 MP3 持久存放在部署机器站点静态目录中。

### 3. 三级播放降级链与统一接口

前端所有视图统一调用 `SpeechEngine`，内部执行三级容错链路：

1. **L1（优先）**：命中 Service Worker 本地 `CacheFirst` 离线缓存的 MP3（断网/地库秒播，毫秒级延迟）。
2. **L2（常规）**：从部署机器同域请求静态 `/audio/{accent}/{key}.mp3`，播放后自动写入 Service Worker 缓存。
3. **L3（极端兜底）**：当用户断网且当前词条音频尚未缓存，或静态音频加载失败时，自动无缝回退到浏览器内置 `Web Speech API`（`speechSynthesis`）朗读，保证驾驶模式永不卡死。

```ts
export interface SpeakOptions {
  lang: "en-US" | "en-GB" | "zh-CN";
  rate?: number; // 0.75 ~ 1.25，作用于 audio.playbackRate / utterance.rate
  audioUrl?: string; // 预生成静态 MP3 路径，如 "/audio/us/a1b2c3d4e5f6.mp3"
  signal?: AbortSignal; // 与状态机 runToken 联动，支持即时打断
}

export interface SpeechEngine {
  speak(text: string, options: SpeakOptions): Promise<void>;
  prefetch(audioUrls: string[]): void; // 驾驶模式下提前预取未来 2~3 个词的 MP3
  stop(): void;
}
```

### 4. Android Chrome 播放细节优化

1. **驾驶模式静默预取**：播报第 `i` 个词时，后台通过 `fetch` 提前预取第 `i+1`、`i+2` 个词的单词/中文/例句 MP3 进浏览器与 Service Worker 缓存，彻底消灭高速弱网切换间隙卡顿。
2. **原生 `MediaSession` 激活**：由于主轨道全部是真实 `HTMLAudioElement` 播放 MP3，Android 系统可稳定识别音频焦点并响应车载蓝牙/方向盘按键，显著优于纯 `Web Speech API`。
3. **手势解锁与队列清理**：在用户点击“开始驾驶”或“朗读”的同步事件内复用单例 `<audio>` 对象解锁自动播放权限；切词或暂停时立即 `audio.pause()` 并 `speechSynthesis.cancel()`，杜绝叠音。

---

## 七、PWA、部署与工程目录规划

### 推荐目录结构

保留仓库根目录现有原始文件不变，新增独立前端工程目录与数据处理脚本：

```text
Ogden/
├── .gitignore
├── pyproject.toml                # uv 管理的 Python 工具依赖配置（edge-tts）
├── data/
│   ├── raw/                      # 原始词库数据与参考词表（只读归档）
│   │   ├── ogden-data.json
│   │   ├── ogden-ipa-data.json
│   │   ├── ogden-syns-detail.json
│   │   └── Vocabineer.txt
│   └── audio-manifest.json       # build_vocab.py 产出的全量音频生成清单
├── reference/
│   └── ogden.html                # 原站抓取参考页
├── docs/
│   ├── technical-design.md       # 本文档
│   └── deploy-and-audio.md       # 部署机器独立部署与离线音频生成指南
├── deploy/
│   ├── nginx.conf                # 接入现有 nginx-proxy 的 vhost 配置模板
│   └── deploy.sh                 # 在部署机器本机部署、生成音频与线上校验的统一脚本
├── scripts/
│   ├── build_vocab.py            # 清洗修复 JSON 并合并生成 web/src/data/words.json
│   └── generate_audio.py         # 基于 edge-tts 断点续跑批量生成美音+中文全量 MP3
└── web/                          # 独立静态 PWA 前端工程（Vite + React + TypeScript）
    ├── index.html
    ├── package.json
    ├── vite.config.ts            # 集成 vite-plugin-pwa
    ├── public/
    │   ├── icons/                # PWA 图标（SVG/PNG）
    │   └── audio/                # [gitignore] 本地调试生成的离线 MP3 目录，不入 Git
    └── src/
        ├── main.tsx
        ├── types/                # WordEntry、PersistedState 等类型定义
        ├── data/                 # 合并校验后的词库 JSON
        ├── store/                # 状态持久化、筛选管道、断点与导入导出
        ├── engine/               # 驾驶节拍状态机、发音引擎、WakeLock、MediaSession
        ├── components/           # 刷卡视图、驾驶视图、筛选与标签抽屉、设置面板
        └── styles/               # 沿用原站高颜值明暗变量与移动端响应式样式
```

### 技术栈选型

- **构建与语言**：`Vite` + `React` + `TypeScript`（组件状态清晰、移动端首包轻量）。
- **PWA 插件**：`vite-plugin-pwa`（基于 Workbox 自动生成 `manifest.webmanifest` 与 Service Worker）。
- **样式方案**：原生 CSS Variables（直接复用 [ogden.html](../reference/ogden.html) 的 5 大词类配色 `--op`、`--gt`、`--pt`、`--qg`、`--qo` 与暗黑主题色盘）+ 移动端安全区适配（`env(safe-area-inset-*)`）。

### Service Worker 离线缓存策略

- **Precache（预缓存）**：HTML、JS、CSS、图标及合并后的 `words.json`（总计 < 600 KB），首次打开后即可完全离线运行。
- **Runtime Cache（运行时缓存）**：对 `/audio/*.mp3` 使用 `CacheFirst` 策略并设置容量上限，用户播过一次的单词音频即永久缓存在本地，不拖慢首屏加载。
- **版本更新**：采用 `prompt` 或静默更新策略，有新版本静态资源时提示用户一键刷新，绝不影响本地 `localStorage` 学习数据。

### 部署机器静态部署方案

利用自有部署机器同域托管前端构建产物与全量离线 MP3，彻底避开第三方平台的文件数量上限、跨站 CORS 与免费额度限制。线上已有 Docker `nginx-proxy` 统一终结 HTTPS（通配符证书），直接采用“宿主机 `/var/www` 只读挂载进 `nginx-proxy`，各子业务放在 `/var/www/apps/<业务>`（本应用为 `/var/www/apps/ogden`）+ 标准 vhost 托管静态目录”的单层方案，不新增额外应用容器。详细操作步骤见 [deploy-and-audio.md](deploy-and-audio.md)。

1. **服务器目录布局**（代码仓库与运行期静态产物解耦）：
   ```text
   /var/www/apps/ogden/
   ├── dist/                # Vite 构建产物（deploy.sh 本机同步覆盖）
   └── audio/               # 全量预生成 MP3（us/、zh/），一次生成长期复用
   ```
   项目源码整体同步至部署机器独立目录，Python 依赖由根目录 `pyproject.toml` 配合 `uv` 管理。
2. **Nginx 挂载与 HTTPS 网关复用**：
   - 为现有 `nginx-proxy` 容器增加一行只读挂载：`/var/www:/var/www:ro`（统一共享 `/var/www` 下全部子业务目录，`/var/www/letsencrypt` 等基础设施目录保持独立）；
   - 在 `/root/packages/develop-deploy/conf/nginx/vhosts.d/<部署域名>.conf` 中复用部署机器上现有的通配符证书与 `include.d/force_ssl.conf`、`include.d/acme_renew.conf`，直接通过 `root /var/www/apps/ogden/dist;` 和 `alias /var/www/apps/ogden/audio/;` 托管静态文件。
3. **HTTP 缓存头分层策略**：
   - `index.html`、`sw.js`、`manifest.webmanifest`、`registerSW.js`：`Cache-Control: no-cache`（确保新版本发布即时生效）；
   - `/assets/*`、`/icons/*` 与 `/audio/*.mp3`：`Cache-Control: public, max-age=31536000, immutable`（配合 `Accept-Ranges: bytes` 支持分段加载与永久缓存，节省部署机器出网带宽）。
4. **本机发布与音频生成流**（在部署机器仓库根目录执行，所有操作统一通过 [deploy.sh](../deploy/deploy.sh) 完成，支持按步骤选择执行）：
   - 首次部署：依次执行 `./deploy/deploy.sh check`、`./deploy/deploy.sh vocab build sync vhost`、`./deploy/deploy.sh audio --audio-scope core`、`./deploy/deploy.sh audio --audio-scope all --audio-bg`、`./deploy/deploy.sh verify`，也可使用 `./deploy/deploy.sh all` 跑完整流程；
   - 日常迭代：`./deploy/deploy.sh pull build sync`（仅更新 `/var/www/apps/ogden/dist/` 并保留 `audio/`，即刻生效，无需重启或重载 `nginx-proxy`）；
   - 音频生成：`./deploy/deploy.sh audio --audio-scope all --audio-concurrency 4 --audio-bg`（自动执行 `uv sync`、断点续跑并后台写日志，支持 `--audio-limit` 抽样试听及音色参数覆盖）。

---

## 八、分阶段实施计划与验收标准

为控制开发风险并确保每个里程碑都可独立运行验证，按五个阶段推进：

1. **阶段 1：数据管线、音频生成脚本与工程初始化**
   - 编写 `scripts/build_vocab.py`，修复 `ogden-syns-detail.json` 的 8 处转义错误，合并 850 词并计算确定性 `audioKey`，输出校验通过的 `words.json`。
   - 编写 `scripts/generate_audio.py`（支持并发限流、重试、断点续跑与分口音参数），在部署机器或本地开始后台跑全量 MP3 生成。
   - 初始化 `web/` 前端工程与 PWA 基础配置。
   - **验收**：脚本零报错产出 850 条完整词条；抽样验证生成脚本产出 MP3 可正常播放；`pnpm run build` 通过。
2. **阶段 2：本地状态层、标签系统与组合筛选**
   - 实现 `localStorage` 状态存储、预设与自定义标签管理、组合筛选管道、确定性乱序洗牌、按视图签名记忆断点与 JSON 导入导出。
   - **验收**：刷新页面或关闭重开后精确回到上次筛选与单词；对队列筛选后标签操作无跳词错乱；导出后清空存储再导入可无损还原。
3. **阶段 3：碎片刷卡 UI 与三级发音引擎**
   - 实现移动端优先的卡片正反面展示、明暗主题切换、手势翻页、底部快捷打标条与筛选抽屉。
   - 接入 `SpeechEngine`（静态 MP3 主轨道 + 预取 + `Web Speech API` 极端断网兜底）。
   - **验收**：390×844 移动端视口下单手可达核心按钮，无横向溢出；单词、中文、例句与同义词点读稳定，连续点击无叠音。
4. **阶段 4：驾驶自动模式与系统能力集成**
   - 实现驾驶大字深色 UI、异步节拍状态机（含可调思考/切词停顿与单步超时保护）、`Screen Wake Lock`、`MediaSession` 与未来 2～3 词音频预取。
   - **验收**：连续自动播放 20 词无状态卡死或叠音；播放过程中随时暂停、手动切词、盲点打标均不破坏状态机一致性。
5. **阶段 5：PWA 离线化与部署机器上线发布**
   - 完善 `manifest.webmanifest`、图标、Service Worker 离线缓存与页脚版权来源标注。
   - 提供部署机器的 Nginx 配置模板与发布脚本，同步前端产物与全量 MP3 音频上线。
   - **验收**：HTTPS 域名下 Chrome PWA 安装与 `Wake Lock` 验证通过；断网后已缓存单词可正常刷卡、播放与恢复进度。

---

## 九、风险评估与待确认事项

### 主要风险与缓解措施

- **HTTPS 强依赖**：`Service Worker` 与 `Screen Wake Lock API` 仅在 HTTPS（或 `localhost`）下生效；部署机器对外提供公开分享链接时必须绑定已配置有效 SSL 证书的域名。
- **Android 锁屏后台限制**：本方案针对“支架亮屏”场景设计；若用户中途手动锁屏，浏览器仍可能挂起定时器与语音。后续如需支持锁屏盲听，可基于同一套筛选词列与已有 MP3 扩展“服务端/前端拼接单条听背音频导出”能力。
- **`edge-tts` 批量生成限频**：全量双口音约 15,000 条文本，脚本内置并发限制（4~6）、失败指数退避重试与断点续跑，并优先生成核心 3 维（单词/例句/中文），避免单次中断前功尽弃。
- **内容版权与署名规范**：Charles Kay Ogden 的 Basic English 850 基础词表属于公共领域，但当前 JSON 中的中文释义、核心画面与例句源自原站整理。公开分享版本必须在应用“关于 / 页脚”明确标注词表来源与原站参考致谢。

### 已确认的关键架构决策

1. **发音策略**：采用全量离线预生成 MP3（方案 B），英文统一美式口音（`en-US-JennyNeural`），中文采用 `zh-CN-XiaoxiaoNeural`，全量 7,618 条去重音频约 36 MB（核心 3 维 2,545 条），直接由部署机器的 `nginx-proxy` 只读挂载托管，断网未命中缓存时降级 `Web Speech API`。
2. **工程架构**：采用 `web/` 目录下的 `Vite + React + TypeScript + vite-plugin-pwa` 前端架构；原始词库与参考页归档至 `data/raw/` 与 `reference/`。

export interface SpeakOptions {
  lang: "en-US" | "zh-CN";
  rate?: number;
  audioUrl?: string;
  signal?: AbortSignal;
}

export type SpeakResult = "completed" | "cancelled" | "blocked";
type StaticPlayResult = "played" | "blocked" | "failed";

const PREFETCHED = new Set<string>();
// 极短静音 WAV，用于在用户手势内对同一个 audio 元素完成移动端自动播放解锁
const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/**
 * 三级发音引擎：
 * 1. Service Worker CacheFirst 缓存的离线 MP3
 * 2. 同域静态托管 MP3 (/audio/us/*.mp3, /audio/zh/*.mp3)
 * 3. 极端断网或音频缺失时自动降级浏览器 Web Speech API
 */
class HybridSpeechEngine {
  private audioEl: HTMLAudioElement | null = null;
  private activeReject: (() => void) | null = null;
  private voicesLoaded = false;
  /** 播放代号：每次 stop() 或新的 speak() 递增，旧任务据此判定已被抢占，避免串台续播。 */
  private runId = 0;
  private unlocked = false;
  private unlockPromise: Promise<void> | null = null;
  private playing = false;

  constructor() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      const check = () => {
        if (window.speechSynthesis.getVoices().length > 0) {
          this.voicesLoaded = true;
        }
      };
      check();
      window.speechSynthesis.addEventListener?.("voiceschanged", check);
    }
  }

  private getAudio(): HTMLAudioElement {
    if (!this.audioEl) {
      this.audioEl = new Audio();
      this.audioEl.preload = "auto";
    }
    return this.audioEl;
  }

  /** 在用户手势点击回调中调用，用静音片段提前解锁同一个 audio 元素的自动播放权限。 */
  unlock(): void {
    if (this.unlocked || this.unlockPromise || this.activeReject || this.playing) return;
    try {
      const audio = this.getAudio();
      audio.muted = true;
      audio.src = SILENT_WAV_DATA_URI;
      const playPromise = audio.play();
      this.unlockPromise = Promise.resolve(playPromise)
        .then(() => {
          this.unlocked = true;
        })
        .catch(() => {
          // 解锁失败时保持未解锁状态，后续由用户手势内的直接播放继续尝试
        })
        .finally(() => {
          audio.pause();
          audio.removeAttribute("src");
          audio.muted = false;
          this.unlockPromise = null;
        });
    } catch {
      this.unlockPromise = null;
    }
  }

  stop(): void {
    this.runId += 1;
    if (this.activeReject) {
      const reject = this.activeReject;
      this.activeReject = null;
      reject();
    }
    this.playing = false;
    // 静音解锁探测本身很短，进行中时不要打断同一 audio 元素，避免解锁被 stop() 取消
    if (this.audioEl && !this.unlockPromise) {
      this.audioEl.onended = null;
      this.audioEl.onerror = null;
      this.audioEl.pause();
      this.audioEl.removeAttribute("src");
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // 忽略
      }
    }
  }

  prefetch(urls: (string | undefined)[]): void {
    if (typeof fetch === "undefined") return;
    for (const url of urls) {
      if (!url || PREFETCHED.has(url)) continue;
      PREFETCHED.add(url);
      fetch(url, { mode: "same-origin" }).catch(() => {
        PREFETCHED.delete(url);
      });
    }
  }

  /**
   * 返回本次朗读结果：
   * - completed：正常播完（静态 MP3 或兜底 Web Speech）
   * - cancelled：被新的朗读抢占、主动中断或文本为空
   * - blocked：静态音频存在但被浏览器自动播放策略拦截，此时不降级系统语音
   */
  async speak(text: string, options: SpeakOptions): Promise<SpeakResult> {
    const cleanText = text.trim();
    if (!cleanText) return "cancelled";
    if (options.signal?.aborted) return "cancelled";

    this.stop();
    const myRun = this.runId;
    const isCancelled = () => options.signal?.aborted || this.runId !== myRun;

    const rate = Math.min(3.0, Math.max(0.5, options.rate ?? 1.0));

    if (options.audioUrl) {
      const result = await this.playStaticAudio(options.audioUrl, rate, options.signal);
      if (isCancelled()) return "cancelled";
      if (result === "played") return "completed";
      if (result === "blocked") return "blocked";
    }

    if (isCancelled()) return "cancelled";
    await this.speakWithWebSpeech(cleanText, options.lang, rate, options.signal);
    return isCancelled() ? "cancelled" : "completed";
  }

  private async playStaticAudio(
    url: string,
    rate: number,
    signal?: AbortSignal
  ): Promise<StaticPlayResult> {
    if (this.unlockPromise) await this.unlockPromise;
    if (signal?.aborted) return "failed";

    return new Promise<StaticPlayResult>((resolve) => {
      const audio = this.getAudio();
      let settled = false;
      const finish = (result: StaticPlayResult) => {
        if (settled) return;
        settled = true;
        this.playing = false;
        window.clearTimeout(timer);
        audio.onended = null;
        audio.onerror = null;
        signal?.removeEventListener("abort", onAbort);
        if (this.activeReject === onAbort) this.activeReject = null;
        resolve(result);
      };

      const onAbort = () => {
        audio.pause();
        finish("failed");
      };
      this.activeReject = onAbort;
      this.playing = true;
      signal?.addEventListener("abort", onAbort, { once: true });

      // 单步超时守护：防止极端网络阻塞状态机
      const timer = window.setTimeout(() => {
        audio.pause();
        finish("failed");
      }, 14000);

      audio.muted = false;
      audio.onended = () => finish("played");
      audio.onerror = () => finish("failed");
      audio.src = url;
      audio.playbackRate = rate;
      audio.currentTime = 0;

      const playPromise = audio.play();
      if (playPromise) {
        playPromise
          .then(() => {
            this.unlocked = true;
          })
          .catch((err: unknown) => {
            const name = (err as { name?: string } | null)?.name;
            // 浏览器自动播放策略拦截：说明音频本身可用，不应降级为系统语音
            finish(name === "NotAllowedError" ? "blocked" : "failed");
          });
      }
    });
  }

  private speakWithWebSpeech(
    text: string,
    lang: "en-US" | "zh-CN",
    rate: number,
    signal?: AbortSignal
  ): Promise<void> {
    return new Promise<void>((resolve) => {
      if (signal?.aborted || typeof window === "undefined" || !("speechSynthesis" in window)) {
        resolve();
        return;
      }

      const synth = window.speechSynthesis;
      let settled = false;

      // 估算朗读上限超时，防止部分 Android 机型丢失 onend 事件
      const estimatedMs = Math.max(4500, Math.min(18000, text.length * 260 + 4000));
      const finish = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        if (this.activeReject === onAbort) this.activeReject = null;
        resolve();
      };

      const onAbort = () => {
        try {
          synth.cancel();
        } catch {
          // 忽略
        }
        finish();
      };
      this.activeReject = onAbort;
      signal?.addEventListener("abort", onAbort, { once: true });

      const timer = window.setTimeout(() => {
        try {
          synth.cancel();
        } catch {
          // 忽略
        }
        finish();
      }, estimatedMs);

      try {
        synth.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = lang;
        utterance.rate = rate;

        if (this.voicesLoaded || synth.getVoices().length > 0) {
          const voices = synth.getVoices();
          const preferred =
            voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ??
            voices.find((v) => v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
          if (preferred) utterance.voice = preferred;
        }

        utterance.onend = finish;
        utterance.onerror = finish;
        synth.speak(utterance);
      } catch {
        finish();
      }
    });
  }
}

export const speechEngine = new HybridSpeechEngine();

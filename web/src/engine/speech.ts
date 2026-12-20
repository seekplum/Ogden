export interface SpeakOptions {
  lang: "en-US" | "zh-CN";
  rate?: number;
  audioUrl?: string;
  signal?: AbortSignal;
}

const PREFETCHED = new Set<string>();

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

  /** 在用户手势点击回调中调用，提前解锁移动端浏览器的自动播放策略。 */
  unlock(): void {
    try {
      const probe = new Audio();
      probe.muted = true;
      const p = probe.play();
      if (p) {
        p.catch(() => {}).finally(() => {
          probe.pause();
        });
      }
    } catch {
      // 忽略
    }
  }

  stop(): void {
    this.runId += 1;
    if (this.activeReject) {
      const reject = this.activeReject;
      this.activeReject = null;
      reject();
    }
    if (this.audioEl) {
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

  /** 返回 true 表示本次朗读正常播完；false 表示被新的朗读抢占、主动中断或文本为空。 */
  async speak(text: string, options: SpeakOptions): Promise<boolean> {
    const cleanText = text.trim();
    if (!cleanText) return false;
    if (options.signal?.aborted) return false;

    this.stop();
    const myRun = this.runId;
    const isCancelled = () => options.signal?.aborted || this.runId !== myRun;

    const rate = Math.min(3.0, Math.max(0.5, options.rate ?? 1.0));

    if (options.audioUrl) {
      const ok = await this.playStaticAudio(options.audioUrl, rate, options.signal);
      if (isCancelled()) return false;
      if (ok) return true;
    }

    if (isCancelled()) return false;
    await this.speakWithWebSpeech(cleanText, options.lang, rate, options.signal);
    return !isCancelled();
  }

  private playStaticAudio(url: string, rate: number, signal?: AbortSignal): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      if (signal?.aborted) {
        resolve(false);
        return;
      }
      const audio = this.getAudio();
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        audio.onended = null;
        audio.onerror = null;
        signal?.removeEventListener("abort", onAbort);
        if (this.activeReject === onAbort) this.activeReject = null;
        resolve(ok);
      };

      const onAbort = () => {
        audio.pause();
        finish(false);
      };
      this.activeReject = onAbort;
      signal?.addEventListener("abort", onAbort, { once: true });

      // 单步超时守护：防止极端网络阻塞状态机
      const timer = window.setTimeout(() => {
        audio.pause();
        finish(false);
      }, 14000);

      audio.muted = false;
      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);
      audio.src = url;
      audio.playbackRate = rate;
      audio.currentTime = 0;

      const playPromise = audio.play();
      if (playPromise) {
        playPromise.catch(() => finish(false));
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

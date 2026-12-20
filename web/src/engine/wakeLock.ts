export class ScreenWakeLockController {
  private sentinel: WakeLockSentinel | null = null;
  private wanted = false;
  private onChange?: (active: boolean) => void;
  private retryTimer: number | null = null;
  private acquirePromise: Promise<boolean> | null = null;
  private destroyed = false;

  constructor(onChange?: (active: boolean) => void) {
    this.onChange = onChange;
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.handleVisibility);
    }
  }

  get isSupported(): boolean {
    return (
      typeof navigator !== "undefined" && "wakeLock" in navigator && Boolean(navigator.wakeLock)
    );
  }

  private isVisible(): boolean {
    return typeof document !== "undefined" && document.visibilityState === "visible";
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private scheduleRetry(): void {
    if (this.destroyed || !this.wanted || !this.isSupported || !this.isVisible()) return;
    if (this.retryTimer !== null) return;
    // 浏览器策略或系统节电可能临时释放/拒绝常亮锁，可见期间周期性重试
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      if (this.destroyed || !this.wanted || !this.isVisible()) return;
      if (!this.sentinel || this.sentinel.released) void this.acquire();
    }, 3000);
  }

  private handleVisibility = () => {
    if (!this.wanted || this.destroyed) return;
    if (!this.isVisible()) return;
    if (!this.sentinel || this.sentinel.released) {
      void this.acquire();
    }
  };

  async enable(): Promise<boolean> {
    this.wanted = true;
    return this.acquire();
  }

  private acquire(): Promise<boolean> {
    if (this.acquirePromise) return this.acquirePromise;
    this.acquirePromise = this.doAcquire().finally(() => {
      this.acquirePromise = null;
    });
    return this.acquirePromise;
  }

  private async doAcquire(): Promise<boolean> {
    if (!this.isSupported) {
      this.onChange?.(false);
      return false;
    }
    if (this.destroyed || !this.wanted) return false;
    if (this.sentinel && !this.sentinel.released) {
      this.onChange?.(true);
      return true;
    }
    if (!this.isVisible()) {
      return false;
    }
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      if (this.destroyed || !this.wanted) {
        try {
          await sentinel.release();
        } catch {
          // 忽略
        }
        this.onChange?.(false);
        return false;
      }
      if (this.sentinel && !this.sentinel.released) {
        try {
          await sentinel.release();
        } catch {
          // 忽略
        }
        this.onChange?.(true);
        return true;
      }
      this.sentinel = sentinel;
      this.clearRetry();
      sentinel.addEventListener("release", () => {
        if (this.sentinel !== sentinel) return;
        this.sentinel = null;
        this.onChange?.(false);
        if (this.wanted && !this.destroyed) {
          this.handleVisibility();
          this.scheduleRetry();
        }
      });
      this.onChange?.(true);
      return true;
    } catch {
      this.sentinel = null;
      this.onChange?.(false);
      if (this.wanted && !this.destroyed) this.scheduleRetry();
      return false;
    }
  }

  async disable(): Promise<void> {
    this.wanted = false;
    this.clearRetry();
    if (this.sentinel) {
      const s = this.sentinel;
      this.sentinel = null;
      try {
        await s.release();
      } catch {
        // 忽略
      }
    }
    this.onChange?.(false);
  }

  destroy(): void {
    this.destroyed = true;
    this.clearRetry();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleVisibility);
    }
    void this.disable();
  }
}

export class ScreenWakeLockController {
  private sentinel: WakeLockSentinel | null = null;
  private wanted = false;
  private onChange?: (active: boolean) => void;

  constructor(onChange?: (active: boolean) => void) {
    this.onChange = onChange;
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.handleVisibility);
    }
  }

  get isSupported(): boolean {
    return typeof navigator !== "undefined" && "wakeLock" in navigator && Boolean(navigator.wakeLock);
  }

  private handleVisibility = () => {
    if (document.visibilityState === "visible" && this.wanted && !this.sentinel) {
      void this.acquire();
    }
  };

  async enable(): Promise<boolean> {
    this.wanted = true;
    return this.acquire();
  }

  private async acquire(): Promise<boolean> {
    if (!this.isSupported) {
      this.onChange?.(false);
      return false;
    }
    try {
      if (this.sentinel && !this.sentinel.released) {
        this.onChange?.(true);
        return true;
      }
      const sentinel = await navigator.wakeLock.request("screen");
      this.sentinel = sentinel;
      sentinel.addEventListener("release", () => {
        if (this.sentinel === sentinel) {
          this.sentinel = null;
          this.onChange?.(false);
        }
      });
      this.onChange?.(true);
      return true;
    } catch {
      this.sentinel = null;
      this.onChange?.(false);
      return false;
    }
  }

  async disable(): Promise<void> {
    this.wanted = false;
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
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleVisibility);
    }
    void this.disable();
  }
}

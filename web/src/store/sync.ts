import { mergeStates, sanitizeState } from "./storage";
import type { PersistedStateV1 } from "../types/state";

export const SYNC_ENDPOINT_KEY = "ogden_sync_endpoint_v1";

export type SyncStatus = "off" | "pulling" | "synced" | "error";

export class SyncHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function getSyncEndpoint(): string | null {
  try {
    const raw = localStorage.getItem(SYNC_ENDPOINT_KEY);
    return raw ? normalizeSyncEndpoint(raw) : null;
  } catch {
    return null;
  }
}

export function saveSyncEndpoint(endpoint: string | null): void {
  try {
    if (endpoint) {
      localStorage.setItem(SYNC_ENDPOINT_KEY, endpoint);
    } else {
      localStorage.removeItem(SYNC_ENDPOINT_KEY);
    }
  } catch {
    // 忽略隐私模式或配额异常
  }
}

/** 接受完整同步地址（…/sync/<token>），统一去掉末尾斜杠；兼容漏写 /sync/ 前缀的 /<token> 形式。 */
export function normalizeSyncEndpoint(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (
      !url.pathname.startsWith("/sync/") &&
      /^\/[A-Za-z0-9_-]{8,128}\/?$/.test(url.pathname)
    ) {
      url.pathname = `/sync${url.pathname}`;
    }
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** 拉取远端状态；远端尚无数据（404）时返回 null。 */
export async function pullRemoteState(
  endpoint: string,
): Promise<PersistedStateV1 | null> {
  const res = await fetch(endpoint, {
    headers: { accept: "application/json" },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new SyncHttpError(res.status, `拉取失败（HTTP ${res.status}）`);
  }
  const data: unknown = await res.json();
  return sanitizeState(data);
}

export async function pushRemoteState(
  endpoint: string,
  state: PersistedStateV1,
): Promise<void> {
  const res = await fetch(endpoint, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(state),
  });
  if (!res.ok) {
    throw new SyncHttpError(res.status, `推送失败（HTTP ${res.status}）`);
  }
}

/**
 * 同步合并：沿用 mergeStates 的词条标注/断点/进度合并，
 * 标量字段（主题、筛选、播放配置等）跟随 updatedAt 较新的一方。
 */
export function mergeForSync(
  local: PersistedStateV1,
  remote: PersistedStateV1,
): PersistedStateV1 {
  const merged = mergeStates(local, remote);
  if (remote.progress.updatedAt <= local.progress.updatedAt) return merged;
  return {
    ...merged,
    theme: remote.theme,
    activeFilter: remote.activeFilter,
    driving: remote.driving,
    lastMode: remote.lastMode,
    autoSpeakOnCard: remote.autoSpeakOnCard,
  };
}

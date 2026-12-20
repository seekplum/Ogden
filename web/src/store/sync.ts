import { mergeStates, sanitizeState } from "./storage";
import type { PersistedStateV1 } from "../types/state";

export const SYNC_ENDPOINT_KEY = "ogden_sync_endpoint_v1";

/** 默认同步服务地址；自建 Worker 的用户可改为自己的 workers.dev 域名，或直接粘贴完整同步地址。 */
export const DEFAULT_SYNC_HOST = "https://ogden-sync.seekplum.workers.dev";

const SYNC_TOKEN_RE = /^[A-Za-z0-9_-]{8,128}$/;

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

/** 从 ?sync= 参数值解析：默认 Worker 的地址只携带 token，其他同步服务携带完整地址。 */
function endpointFromShareParam(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (SYNC_TOKEN_RE.test(trimmed)) return tokenToEndpoint(trimmed);
  return normalizeSyncEndpoint(trimmed);
}

/** 从当前页面 URL 的 ?sync= 参数解析同步地址，用于分享链接一键连接。 */
export function getSyncEndpointFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = new URLSearchParams(window.location.search).get("sync");
    return raw ? endpointFromShareParam(raw) : null;
  } catch {
    return null;
  }
}

/** 生成带同步参数的分享链接：打开即自动连接该同步地址。 */
export function buildSyncShareUrl(endpoint: string): string {
  const url = new URL(window.location.href);
  url.hash = "";
  url.search = "";
  // 默认同步服务只携带 token，链接更短；自定义 KV/同步地址才带完整域名
  const prefix = `${DEFAULT_SYNC_HOST}/sync/`;
  const shareValue = endpoint.startsWith(prefix)
    ? endpoint.slice(prefix.length)
    : endpoint;
  url.searchParams.set("sync", shareValue);
  return url.toString();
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

/** 生成随机同步 token（16 位 hex）。 */
export function generateSyncToken(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** token → 默认 Worker 同步地址；非法 token 返回 null。 */
export function tokenToEndpoint(token: string): string | null {
  const t = token.trim();
  return SYNC_TOKEN_RE.test(t) ? `${DEFAULT_SYNC_HOST}/sync/${t}` : null;
}

/**
 * 解析用户粘贴的同步输入：仅接受完整 URL/地址（加入已有同步房间）。
 * token 一律由 generateSyncToken 随机生成，不允许自定义。
 */
export function resolveSyncInput(input: string): { endpoint: string | null } {
  const trimmed = input.trim();
  if (!trimmed) return { endpoint: null };
  // 兼容「复制同步链接」生成的 ?sync= 分享链接：先取出其中的同步地址
  try {
    const url = new URL(trimmed);
    const nested = url.searchParams.get("sync");
    if (nested) {
      const endpoint = endpointFromShareParam(nested);
      if (endpoint) return { endpoint };
    }
  } catch {
    // 不是合法 URL，继续按裸地址解析
  }
  const endpoint =
    normalizeSyncEndpoint(trimmed) ??
    (!trimmed.includes("://") ? normalizeSyncEndpoint(`https://${trimmed}`) : null);
  return { endpoint };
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

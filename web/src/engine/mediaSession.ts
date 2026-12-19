import type { WordEntry } from "../types/vocab";

export interface MediaSessionHandlers {
  onPlay: () => void;
  onPause: () => void;
  onNext: () => void;
  onPrev: () => void;
}

export function bindMediaSession(handlers: MediaSessionHandlers): () => void {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) {
    return () => {};
  }

  const ms = navigator.mediaSession;
  const actions: [MediaSessionAction, MediaSessionActionHandler][] = [
    ["play", handlers.onPlay],
    ["pause", handlers.onPause],
    ["nexttrack", handlers.onNext],
    ["previoustrack", handlers.onPrev]
  ];

  for (const [action, handler] of actions) {
    try {
      ms.setActionHandler(action, handler);
    } catch {
      // 部分浏览器不支持特定 action
    }
  }

  return () => {
    for (const [action] of actions) {
      try {
        ms.setActionHandler(action, null);
      } catch {
        // 忽略
      }
    }
  };
}

export function updateMediaSessionMetadata(
  word: WordEntry | null,
  index: number,
  total: number,
  playing: boolean
): void {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  const ms = navigator.mediaSession;
  ms.playbackState = playing ? "playing" : "paused";

  if (!word || typeof MediaMetadata === "undefined") return;
  try {
    ms.metadata = new MediaMetadata({
      title: `${word.word}  ${word.ipa.us}`,
      artist: word.zh,
      album: `Ogden 850 · ${index + 1} / ${total}`,
      artwork: [
        { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }
      ]
    });
  } catch {
    // 忽略
  }
}

#!/usr/bin/env python3
"""基于 edge-tts 断点续跑批量生成 Ogden 全量离线 MP3 音频（方案 B）。

支持本地或云主机上运行：
  uv sync
  uv run python scripts/generate_audio.py --out /var/www/apps/ogden/audio --concurrency 4
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_MANIFEST = ROOT / "data" / "audio-manifest.json"
DEFAULT_OUT = ROOT / "web" / "public" / "audio"
CORE_PRIORITIES = {
    "1_word",
    "2_zh",
    "3_example",
    "4_en",
    "7_spell",
    "8_example_zh",
    "9_core",
}
MIN_VALID_BYTES = 256


def load_manifest(
    path: Path,
    scope: str,
    limit: int | None,
    us_voice: str | None = None,
    zh_voice: str | None = None,
) -> list[dict]:
    with path.open("r", encoding="utf-8") as f:
        payload = json.load(f)
    items: list[dict] = payload["items"]
    if scope == "core":
        items = [it for it in items if it["priority"] in CORE_PRIORITIES]
    if limit is not None and limit > 0:
        items = items[:limit]
    if us_voice or zh_voice:
        overridden: list[dict] = []
        for it in items:
            copy = dict(it)
            if copy.get("bucket") == "us" and us_voice:
                copy["voice"] = us_voice
            elif copy.get("bucket") == "zh" and zh_voice:
                copy["voice"] = zh_voice
            overridden.append(copy)
        items = overridden
    return items


def is_valid_audio(path: Path) -> bool:
    return path.exists() and path.stat().st_size >= MIN_VALID_BYTES


async def list_voices(proxy: str | None) -> int:
    try:
        import edge_tts  # type: ignore[import-not-found]  # pylint: disable=import-outside-toplevel
    except ImportError:
        print(
            "缺少依赖 edge-tts，请先在项目根目录执行: uv sync，并使用 uv run python scripts/generate_audio.py 运行",
            file=sys.stderr,
            flush=True,
        )
        return 2

    kwargs = {"proxy": proxy} if proxy else {}
    voices = await edge_tts.list_voices(**kwargs)
    for locale in ("en-US", "zh-CN"):
        print(f"=== {locale} ===", flush=True)
        matched = [v for v in voices if v.get("Locale") == locale]
        matched.sort(key=lambda x: x.get("ShortName", ""))
        for v in matched:
            name = v.get("ShortName", "")
            gender = v.get("Gender", "")
            print(f"  {name:<30} {gender}", flush=True)
    return 0


async def generate_one(
    edge_tts,
    item: dict,
    out_dir: Path,
    semaphore: asyncio.Semaphore,
    retries: int,
    proxy: str | None = None,
    force: bool = False,
) -> tuple[bool, str]:
    target = out_dir / item["relPath"]
    if not force and is_valid_audio(target):
        return True, "skip"

    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_suffix(".mp3.part")

    async with semaphore:
        for attempt in range(1, retries + 1):
            try:
                kwargs: dict = {
                    "text": item["text"],
                    "voice": item["voice"],
                    "rate": "+0%",
                }
                if proxy:
                    kwargs["proxy"] = proxy
                communicate = edge_tts.Communicate(**kwargs)
                await communicate.save(str(tmp_path))
                if not is_valid_audio(tmp_path):
                    raise RuntimeError("生成的音频文件为空或过小")
                tmp_path.replace(target)
                return True, "ok"
            except Exception as exc:  # noqa: BLE001
                if tmp_path.exists():
                    tmp_path.unlink(missing_ok=True)
                if attempt == retries:
                    return False, f"{item['relPath']} ({item['text'][:30]}): {exc}"
                backoff = min(2.0**attempt, 20.0)
                await asyncio.sleep(backoff)

    return False, item["relPath"]


async def run_batch(  # pylint: disable=too-many-locals
    items: list[dict],
    out_dir: Path,
    concurrency: int,
    retries: int,
    proxy: str | None = None,
    force: bool = False,
) -> int:
    try:
        import edge_tts  # type: ignore[import-not-found]  # pylint: disable=import-outside-toplevel
    except ImportError:
        print(
            "缺少依赖 edge-tts，请先在项目根目录执行: uv sync，并使用 uv run python scripts/generate_audio.py 运行",
            file=sys.stderr,
            flush=True,
        )
        return 2

    total = len(items)
    pending = items if force else [it for it in items if not is_valid_audio(out_dir / it["relPath"])]
    skipped = total - len(pending)
    print(
        f"[generate_audio] 目标总数: {total}，已存在跳过: {skipped}，待生成: {len(pending)}"
        f"{'（强制覆盖）' if force else ''}",
        flush=True,
    )

    if not pending:
        print("[generate_audio] 全部音频已就绪，无需生成。", flush=True)
        return 0

    semaphore = asyncio.Semaphore(max(1, concurrency))
    started = time.monotonic()
    failed: list[str] = []

    tasks = [
        asyncio.create_task(generate_one(edge_tts, item, out_dir, semaphore, retries, proxy=proxy, force=force))
        for item in pending
    ]

    for done, coro in enumerate(asyncio.as_completed(tasks), 1):
        ok, detail = await coro
        if not ok:
            failed.append(detail)
        if done % 50 == 0 or done == len(pending):
            elapsed = time.monotonic() - started
            rate = done / elapsed if elapsed > 0 else 0
            eta = (len(pending) - done) / rate if rate > 0 else 0
            print(
                f"[generate_audio] 进度 {done}/{len(pending)} "
                f"(失败 {len(failed)}, 速率 {rate:.1f}/s, 预计剩余 {eta:.0f}s)",
                flush=True,
            )

    if failed:
        print(
            f"[generate_audio] 完成但有 {len(failed)} 条失败，可重新运行命令断点续跑：",
            file=sys.stderr,
            flush=True,
        )
        for line in failed[:20]:
            print(f"  - {line}", file=sys.stderr, flush=True)
        return 1

    print(f"[generate_audio] 全部生成完成，输出目录: {out_dir}", flush=True)
    return 0


def verify_audio(items: list[dict], out_dir: Path) -> int:
    missing = [it["relPath"] for it in items if not is_valid_audio(out_dir / it["relPath"])]
    total_bytes = sum(
        (out_dir / it["relPath"]).stat().st_size for it in items if is_valid_audio(out_dir / it["relPath"])
    )
    print(
        f"[verify] 已就绪 {len(items) - len(missing)}/{len(items)}，"
        f"缺失 {len(missing)}，已占用 {total_bytes / (1024 * 1024):.2f} MB",
        flush=True,
    )
    if missing:
        for rel in missing[:10]:
            print(f"  - 缺失: {rel}", flush=True)
        return 1
    return 0


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Ogden 全量离线 MP3 生成器 (edge-tts)")
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST, help="音频清单路径")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="MP3 输出根目录")
    parser.add_argument(
        "--scope",
        choices=["all", "core"],
        default="all",
        help="生成范围：all=全量(含同义词辨析)，core=核心维度(单词/中文/例句/英文释义/拼写/例句中文/核心画面)",
    )
    parser.add_argument(
        "--us-voice",
        type=str,
        default=None,
        help="临时覆盖英文音色（默认 en-US-JennyNeural）",
    )
    parser.add_argument(
        "--zh-voice",
        type=str,
        default=None,
        help="临时覆盖中文音色（默认 zh-CN-XiaoxiaoNeural）",
    )
    parser.add_argument("--proxy", type=str, default=None, help="可选 HTTP/HTTPS 代理地址")
    parser.add_argument(
        "--force",
        action="store_true",
        help="强制覆盖已存在的音频（更换音色后重跑使用）",
    )
    parser.add_argument("--list-voices", action="store_true", help="列出可用的 en-US 与 zh-CN 音色")
    parser.add_argument("--concurrency", type=int, default=4, help="并发数（建议 3~6 防限频）")
    parser.add_argument("--retries", type=int, default=5, help="单条失败重试次数")
    parser.add_argument("--limit", type=int, default=None, help="仅处理前 N 条用于抽样测试")
    parser.add_argument("--verify-only", action="store_true", help="仅校验音频完整度不生成")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if args.list_voices:
        return asyncio.run(list_voices(args.proxy))
    items = load_manifest(
        args.manifest,
        args.scope,
        args.limit,
        us_voice=args.us_voice,
        zh_voice=args.zh_voice,
    )
    if args.verify_only:
        return verify_audio(items, args.out)
    return asyncio.run(
        run_batch(
            items,
            args.out,
            args.concurrency,
            args.retries,
            proxy=args.proxy,
            force=args.force,
        )
    )


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""清洗合并 Ogden 850 词原始词库，输出前端消费词库与全量离线音频生成清单。"""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw"
WORDS_OUT = ROOT / "web" / "src" / "data" / "words.json"
MANIFEST_OUT = ROOT / "data" / "audio-manifest.json"

US_VOICE = "en-US-JennyNeural"
ZH_VOICE = "zh-CN-XiaoxiaoNeural"


def normalize_en(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip())


def normalize_zh_for_tts(text: str) -> str:
    cleaned = re.sub(r"\s+", " ", text.strip())
    return re.sub(r"[,;；]+", "，", cleaned)


def make_audio_entry(bucket: str, text: str, priority: str) -> dict[str, str]:
    voice = US_VOICE if bucket == "us" else ZH_VOICE
    tts_text = normalize_en(text) if bucket == "us" else normalize_zh_for_tts(text)
    digest = hashlib.sha1(f"{bucket}:{tts_text}".encode(), usedforsecurity=False).hexdigest()[:12]
    rel_path = f"{bucket}/{digest}.mp3"
    return {
        "key": f"{bucket}/{digest}",
        "bucket": bucket,
        "voice": voice,
        "text": tts_text,
        "priority": priority,
        "relPath": rel_path,
    }


def load_raw_datasets() -> tuple[list[dict], dict[str, dict], dict[str, dict]]:
    with (RAW_DIR / "ogden-data.json").open("r", encoding="utf-8") as f:
        words = json.load(f)

    with (RAW_DIR / "ogden-ipa-data.json").open("r", encoding="utf-8") as f:
        ipa_map = json.load(f)

    # 原始 ogden-syns-detail.json 存在 8 处双反斜杠转义错误 (\\")，需先清洗再解析
    syns_raw = (RAW_DIR / "ogden-syns-detail.json").open("r", encoding="utf-8").read()
    fixed_count = syns_raw.count('\\\\"')
    syns_map = json.loads(syns_raw.replace('\\\\"', '\\"'))

    print(f"[build_vocab] 已读取原始词条 {len(words)} 条，修复同义词转义异常 {fixed_count} 处")
    return words, ipa_map, syns_map


def main() -> None:  # pylint: disable=too-many-locals
    raw_words, ipa_map, syns_map = load_raw_datasets()

    seen_ids: set[str] = set()
    audio_by_key: dict[str, dict[str, str]] = {}
    merged_words: list[dict] = []

    def register_audio(bucket: str, text: str, priority: str) -> str:
        entry = make_audio_entry(bucket, text, priority)
        key = entry["key"]
        existing = audio_by_key.get(key)
        if existing is None or entry["priority"] < existing["priority"]:
            audio_by_key[key] = entry
        return f"/audio/{entry['relPath']}"

    for idx, item in enumerate(raw_words):
        word = item["w"]
        if word in seen_ids:
            raise ValueError(f"发现重复词条: {word}")
        seen_ids.add(word)

        ipa_item = ipa_map.get(word)
        if not ipa_item:
            raise ValueError(f"缺失音标数据: {word}")

        syn_details_map = syns_map.get(word)
        if syn_details_map is None:
            raise ValueError(f"缺失同义词辨析数据: {word}")

        synonyms: list[dict] = []
        syn_names = item.get("s") or list(syn_details_map.keys())
        for syn_word in syn_names:
            detail = syn_details_map.get(syn_word, {})
            use_text = (detail.get("use") or "").strip()
            syn_entry: dict[str, str] = {
                "word": syn_word,
                "def": (detail.get("def") or "").strip(),
                "vs": (detail.get("vs") or "").strip(),
                "use": use_text,
                "wordAudio": register_audio("us", syn_word, "5_syn_word"),
            }
            if use_text:
                syn_entry["useAudio"] = register_audio("us", use_text, "6_syn_use")
            synonyms.append(syn_entry)

        # 拼写朗读文本：仅保留字母并以逗号分隔，便于 TTS 逐个读字母
        spell_text = ", ".join(ch for ch in word if ch.isalpha())
        core_text = (item.get("core") or "").strip()
        example_zh_text = (item.get("exz") or "").strip()

        audio_entry: dict[str, str] = {
            "word": register_audio("us", word, "1_word"),
            "zh": register_audio("zh", item["zh"], "2_zh"),
            "example": register_audio("us", item["ex"], "3_example"),
            "en": register_audio("us", item["en"], "4_en"),
        }
        if spell_text:
            audio_entry["spell"] = register_audio("us", spell_text, "7_spell")
        if example_zh_text:
            audio_entry["exampleZh"] = register_audio("zh", example_zh_text, "8_example_zh")
        if core_text:
            audio_entry["core"] = register_audio("zh", core_text, "9_core")

        merged_words.append(
            {
                "id": word,
                "index": idx,
                "word": word,
                "category": item["c"],
                "ipa": {
                    "us": ipa_item.get("us") or ipa_item.get("uk") or "",
                    "uk": ipa_item.get("uk") or ipa_item.get("us") or "",
                },
                "zh": item["zh"],
                "en": item["en"],
                "core": core_text,
                "example": item["ex"],
                "exampleZh": example_zh_text,
                "audio": audio_entry,
                "synonyms": synonyms,
            }
        )

    if len(merged_words) != 850:
        raise ValueError(f"词条数异常: 期望 850，实际 {len(merged_words)}")

    manifest_items = sorted(
        audio_by_key.values(),
        key=lambda x: (x["priority"], x["key"]),
    )

    WORDS_OUT.parent.mkdir(parents=True, exist_ok=True)
    with WORDS_OUT.open("w", encoding="utf-8") as f:
        json.dump(merged_words, f, ensure_ascii=False, separators=(",", ":"))

    MANIFEST_OUT.parent.mkdir(parents=True, exist_ok=True)
    with MANIFEST_OUT.open("w", encoding="utf-8") as f:
        json.dump(
            {
                "version": 1,
                "voices": {"us": US_VOICE, "zh": ZH_VOICE},
                "total": len(manifest_items),
                "items": manifest_items,
            },
            f,
            ensure_ascii=False,
            indent=2,
        )

    priority_counts: dict[str, int] = {}
    for entry in manifest_items:
        p = entry["priority"]
        priority_counts[p] = priority_counts.get(p, 0) + 1

    print(f"[build_vocab] 已输出词库: {WORDS_OUT} ({WORDS_OUT.stat().st_size / 1024:.1f} KB)")
    print(f"[build_vocab] 已输出音频清单: {MANIFEST_OUT} (共 {len(manifest_items)} 条去重音频)")
    for p, count in sorted(priority_counts.items()):
        print(f"  - {p}: {count}")


if __name__ == "__main__":
    main()

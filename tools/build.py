# -*- coding: utf-8 -*-
"""Builds what the survey needs from the recordings.

  python tools/build.py media                 compress every clip into docs/media and write docs/manifest.json
  python tools/build.py add NAME FOLDER       add all clips of one more signer (one subfolder per word)
  python tools/build.py backend               write private/Code-siap-tempel.gs for Google Apps Script

private/sample.json is the full list: which signer and which original file each
clip is. The public docs/manifest.json only has the word and a coded file name,
so raters cannot tell whose recording they judge. Video ids never change, so
answers already given stay attached to the right clip.
"""

from __future__ import annotations

import hashlib
import json
import random
import re
import secrets
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
MEDIA = DOCS / "media"
PRIVATE = ROOT / "private"
MANIFEST = DOCS / "manifest.json"
SAMPLE = PRIVATE / "sample.json"
SETTINGS = PRIVATE / "settings.json"
PER_WORD = 3
FIRST_SIGNER = "Jason"


def load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def save(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def word_key(word: str) -> str:
    """"Terima Kasih" and "Terimakasih" are the same word."""
    return re.sub(r"[\s_-]+", "", word).casefold()


def find_words(dataset: Path) -> dict[str, list[Path]]:
    """One folder per word, plus loose files such as Apa_041.mp4."""
    words: dict[str, list[Path]] = {}
    for path in dataset.rglob("*.mp4"):
        word = path.parent.name if path.parent != dataset else re.sub(r"_\d+$", "", path.stem)
        words.setdefault(word, []).append(path)
    return {w: sorted(words[w], key=lambda p: p.name.casefold()) for w in sorted(words, key=str.casefold)}


def media_name(number: int, label: str) -> str:
    return f"media/{number + 1:03d}-{hashlib.sha256(label.encode('utf-8')).hexdigest()[:8]}.mp4"


def item(number: int, word: str, signer: str, path: str) -> dict:
    label = f"{signer}-{path}"
    return {"id": number, "word": word, "signer": signer, "file": label, "path": path, "src": media_name(number, label)}


def first_sample() -> dict:
    """Three random clips per word from the first signer's dataset, or the sample drawn earlier."""
    dataset = load(SETTINGS)["datasetDir"]
    if MANIFEST.exists() and "file" in load(MANIFEST)["items"][0]:
        old = load(MANIFEST)  # Drawn before sample.json existed: keep it exactly.
        items = [{**item(i["id"], i["word"], FIRST_SIGNER, i["file"]), "src": i["src"]} for i in old["items"]]
        sample_id, seed = old["sampleId"], old["seed"]
    else:
        seed = secrets.randbelow(2**31)
        rng = random.Random(seed)
        items = []
        for word, files in find_words(Path(dataset)).items():
            for file in sorted(rng.sample(files, PER_WORD), key=lambda p: p.name.casefold()):
                items.append(item(len(items), word, FIRST_SIGNER, file.relative_to(dataset).as_posix()))
        sample_id = secrets.token_hex(6)
    return {"sampleId": sample_id, "seed": seed, "orderSeed": secrets.randbelow(2**31),
            "signers": {FIRST_SIGNER: dataset}, "items": items}


def sample() -> dict:
    if not SAMPLE.exists():
        save(SAMPLE, first_sample())
    return load(SAMPLE)


def add_signer(name: str, folder: str) -> None:
    data = sample()
    if name in data["signers"]:
        sys.exit(f"{name} is already in the sample.")
    root = (ROOT / folder).resolve()
    words = {word_key(i["word"]): i["word"] for i in data["items"]}
    found = find_words(root)
    unknown = [w for w in found if word_key(w) not in words]
    missing = set(words) - {word_key(w) for w in found}
    if unknown or missing:
        sys.exit(f"Words do not match. Unknown: {unknown}. Missing: {sorted(words[k] for k in missing)}")
    data["signers"][name] = root.relative_to(ROOT).as_posix() if root.is_relative_to(ROOT) else str(root)
    for word, files in found.items():
        for file in files:
            data["items"].append(item(len(data["items"]), words[word_key(word)], name, file.relative_to(root).as_posix()))
    save(SAMPLE, data)
    print(f"Added {sum(len(f) for f in found.values())} clips of {name}. Now run: media, then backend.")


def ordered(data: dict) -> list[dict]:
    """Grouped by word; inside a word the signers are mixed in a fixed random order."""
    rng = random.Random(data["orderSeed"])
    groups: dict[str, list[dict]] = {}
    for clip in data["items"]:
        groups.setdefault(clip["word"], []).append(clip)
    result = []
    for word in sorted(groups, key=str.casefold):
        clips = sorted(groups[word], key=lambda c: c["id"])
        rng.shuffle(clips)
        result += clips
    return result


def ffmpeg() -> str:
    found = shutil.which("ffmpeg")
    if found:
        return found
    import imageio_ffmpeg

    return imageio_ffmpeg.get_ffmpeg_exe()


def compress(source: Path, target: Path) -> None:
    if target.exists():
        return
    temporary = target.with_suffix(".part.mp4")
    # 720p keeps finger shapes clear. Sound and metadata (place, device) are dropped.
    subprocess.run(
        [ffmpeg(), "-v", "error", "-y", "-i", str(source), "-an", "-map_metadata", "-1",
         "-vf", "scale=-2:720,fps=30", "-c:v", "libx264", "-preset", "slow", "-crf", "25",
         "-pix_fmt", "yuv420p", "-profile:v", "main", "-movflags", "+faststart", str(temporary)],
        check=True,
    )
    temporary.replace(target)


def build_media() -> None:
    data = sample()
    folder = {name: (ROOT / path) for name, path in data["signers"].items()}
    jobs = [(folder[i["signer"]] / i["path"], DOCS / i["src"]) for i in data["items"]]
    MEDIA.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda job: compress(*job), jobs))
    wanted = {target.name for _, target in jobs}
    for stale in MEDIA.glob("*.mp4"):
        if stale.name not in wanted:
            stale.unlink()
    save(MANIFEST, {
        "sampleId": data["sampleId"],
        "videoCount": len(data["items"]),
        "items": [{"id": i["id"], "word": i["word"], "src": i["src"]} for i in ordered(data)],
    })
    size = sum(p.stat().st_size for p in MEDIA.glob("*.mp4"))
    print(f"{len(data['items'])} clips, {size / 1e6:.0f} MB")


def build_backend() -> None:
    settings, data = load(SETTINGS), sample()
    private = {
        "codes": settings["accessCodes"],
        "adminPassword": settings["adminPassword"],
        "sampleId": data["sampleId"],
        # Indexed by video id: [word, label, signer]
        "videos": [[i["word"], i["file"], i["signer"]] for i in sorted(data["items"], key=lambda i: i["id"])],
    }
    logic = (ROOT / "backend" / "Code.gs").read_text(encoding="utf-8")
    target = PRIVATE / "Code-siap-tempel.gs"
    target.write_text(
        "// RAHASIA: berisi kode peserta dan sandi. Jangan diunggah ke GitHub.\n"
        f"const PRIVATE = {json.dumps(private, ensure_ascii=False)};\n\n{logic}",
        encoding="utf-8",
    )
    print(f"Wrote {target}")


if __name__ == "__main__":
    command = sys.argv[1]
    if command == "add":
        add_signer(sys.argv[2], sys.argv[3])
    else:
        {"media": build_media, "backend": build_backend}[command]()

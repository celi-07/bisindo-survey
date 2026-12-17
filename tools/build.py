# -*- coding: utf-8 -*-
"""Builds what the survey needs from the dataset.

  python tools/build.py media     pick clips (once) and compress them into docs/media
  python tools/build.py backend   write private/Code-siap-tempel.gs for Google Apps Script

The sample is drawn once and kept in docs/manifest.json. Delete that file only
before real ratings begin, because it draws a new sample.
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
QUIZ = DOCS / "quiz.json"
QUIZ_KEY = PRIVATE / "quiz-key.json"
SETTINGS = PRIVATE / "settings.json"
PER_WORD = 3


def load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def save(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def find_words(dataset: Path) -> dict[str, list[Path]]:
    """One folder per word, plus loose files such as Apa_041.mp4."""
    words: dict[str, list[Path]] = {}
    for path in dataset.rglob("*.mp4"):
        word = path.parent.name if path.parent != dataset else re.sub(r"_\d+$", "", path.stem)
        words.setdefault(word, []).append(path)
    return {w: sorted(words[w], key=lambda p: p.name.casefold()) for w in sorted(words, key=str.casefold)}


def draw_sample(dataset: Path) -> dict:
    seed = secrets.randbelow(2**31)
    rng = random.Random(seed)
    items = []
    for word, files in find_words(dataset).items():
        for file in sorted(rng.sample(files, PER_WORD), key=lambda p: p.name.casefold()):
            relative = file.relative_to(dataset).as_posix()
            tag = hashlib.sha256(relative.encode("utf-8")).hexdigest()[:8]
            number = len(items)
            items.append({"id": number, "word": word, "file": relative, "src": f"media/{number + 1:03d}-{tag}.mp4"})
    return {"sampleId": secrets.token_hex(6), "seed": seed, "videosPerWord": PER_WORD, "videoCount": len(items), "items": items}


def draw_quiz(dataset: Path, manifest: dict) -> None:
    """Quiz clips are never among the rated clips, and their names give nothing away."""
    rated = {item["file"] for item in manifest["items"]}
    words = find_words(dataset)
    questions, key = [], {}
    # The quiz words stay in private/settings.json: this repository is public.
    for word, others in load(SETTINGS)["quizWords"].items():
        spare = [p for p in words[word] if p.relative_to(dataset).as_posix() not in rated]
        options = [word, *others]
        secrets.SystemRandom().shuffle(options)
        identity = "q" + secrets.token_hex(4)
        questions.append({"id": identity, "src": f"media/{identity}.mp4", "options": options})
        key[identity] = {"word": word, "file": secrets.choice(spare).relative_to(dataset).as_posix()}
    save(QUIZ, questions)
    save(QUIZ_KEY, key)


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
    dataset = Path(load(SETTINGS)["datasetDir"])
    if not MANIFEST.exists():
        save(MANIFEST, draw_sample(dataset))
    manifest = load(MANIFEST)
    if not QUIZ.exists() or not QUIZ_KEY.exists():
        draw_quiz(dataset, manifest)
    key = load(QUIZ_KEY)
    jobs = [(dataset / i["file"], DOCS / i["src"]) for i in manifest["items"]]
    jobs += [(dataset / key[q["id"]]["file"], DOCS / q["src"]) for q in load(QUIZ)]
    MEDIA.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda job: compress(*job), jobs))
    wanted = {target.name for _, target in jobs}
    for stale in MEDIA.glob("*.mp4"):
        if stale.name not in wanted:
            stale.unlink()
    size = sum(p.stat().st_size for p in MEDIA.glob("*.mp4"))
    print(f"{len(manifest['items'])} clips + {len(key)} quiz clips, {size / 1e6:.0f} MB")


def build_backend() -> None:
    settings, manifest = load(SETTINGS), load(MANIFEST)
    private = {
        "codes": settings["accessCodes"],
        "adminPassword": settings["adminPassword"],
        "sampleId": manifest["sampleId"],
        "videos": [[i["word"], i["file"]] for i in manifest["items"]],
        "quizKey": {k: v["word"] for k, v in load(QUIZ_KEY).items()},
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
    {"media": build_media, "backend": build_backend}[sys.argv[1]]()

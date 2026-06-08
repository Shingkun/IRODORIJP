#!/usr/bin/env python3
"""Build the static asset manifest for the IRODORI A1 study site."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from pypdf import PdfReader


PROJECT_ROOT = Path(__file__).resolve().parents[1]
SOURCE_DIR = Path(os.environ.get("IRODORI_SOURCE_DIR", PROJECT_ROOT / "source-materials"))
PUBLIC_DIR = PROJECT_ROOT / "public"
PDF_DIR = PUBLIC_DIR / "materials" / "pdfs"
AUDIO_DIR = PUBLIC_DIR / "materials" / "audio"
PAGE_IMAGE_DIR = PUBLIC_DIR / "materials" / "pages"
DATA_DIR = PUBLIC_DIR / "data"
MANIFEST_PATH = DATA_DIR / "manifest.json"
MANIFEST_JS_PATH = DATA_DIR / "manifest.js"
PDFTOPPM = Path(os.environ.get("PDFTOPPM", "pdftoppm"))
PDFTOTEXT = Path(os.environ.get("PDFTOTEXT", "pdftotext"))
PAGE_IMAGE_DPI = 200
PAGE_IMAGE_QUALITY = 92

CODE_RE = re.compile(r"(?<!\d)(\d{2})[-－](\d{2})(?!\d)")
AUDIO_CODE_RE = re.compile(r"X_\[(\d{2}-\d{2})\]")
CATEGORY_RE = re.compile(r"X_\[\d{2}-\d{2}\]_(.+)\.mp3$")
MPEG_BITRATES = {
    (3, 1): [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0],
    (3, 2): [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0],
    (3, 3): [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0],
    (2, 1): [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0],
    (2, 2): [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
    (2, 3): [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
}
MPEG_SAMPLE_RATES = {
    3: [44100, 48000, 32000, 0],
    2: [22050, 24000, 16000, 0],
    0: [11025, 12000, 8000, 0],
}
MPEG_SAMPLES_PER_FRAME = {
    (3, 1): 384,
    (3, 2): 1152,
    (3, 3): 1152,
    (2, 1): 384,
    (2, 2): 1152,
    (2, 3): 576,
    (0, 1): 384,
    (0, 2): 1152,
    (0, 3): 576,
}


def natural_key(path: Path) -> tuple[str, int]:
    match = re.search(r"(\d+)", path.name)
    return (path.name, int(match.group(1)) if match else -1)


def copy_if_needed(source: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists() and target.stat().st_size == source.stat().st_size:
        return
    shutil.copy2(source, target)


def render_pdf_pages(pdf_path: Path, page_count: int) -> list[str]:
    lesson_dir = PAGE_IMAGE_DIR / pdf_path.stem
    lesson_dir.mkdir(parents=True, exist_ok=True)
    render_info_path = lesson_dir / "render-info.json"
    render_info = {
        "dpi": PAGE_IMAGE_DPI,
        "quality": PAGE_IMAGE_QUALITY,
        "pageCount": page_count,
    }
    previous_info = {}
    if render_info_path.exists():
        try:
            previous_info = json.loads(render_info_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            previous_info = {}
    should_rerender = previous_info != render_info

    image_paths = []
    for page_number in range(1, page_count + 1):
        output_prefix = lesson_dir / f"page-{page_number:03d}"
        output_file = output_prefix.with_suffix(".jpg")
        if should_rerender or not output_file.exists():
            subprocess.run(
                [
                    str(PDFTOPPM),
                    "-jpeg",
                    "-jpegopt",
                    f"quality={PAGE_IMAGE_QUALITY}",
                    "-r",
                    str(PAGE_IMAGE_DPI),
                    "-f",
                    str(page_number),
                    "-l",
                    str(page_number),
                    "-singlefile",
                    str(pdf_path),
                    str(output_prefix),
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        image_paths.append(f"./materials/pages/{pdf_path.stem}/{output_file.name}")
    render_info_path.write_text(json.dumps(render_info, indent=2) + "\n", encoding="utf-8")
    return image_paths


def extract_pdf_codes(pdf_path: Path) -> list[str]:
    reader = PdfReader(str(pdf_path))
    codes: set[str] = set()
    for page in reader.pages:
        text = page.extract_text() or ""
        for lesson, item in CODE_RE.findall(text):
            codes.add(f"{lesson}-{item}")
    return sorted(codes)


def extract_pdf_marks(pdf_path: Path, audio_index: dict[str, dict[str, str]]) -> list[dict[str, object]]:
    bbox_pages = extract_pdf_marks_with_poppler(pdf_path, audio_index)
    if bbox_pages:
        return bbox_pages

    reader = PdfReader(str(pdf_path))
    pages: list[dict[str, object]] = []
    for page_number, page in enumerate(reader.pages, start=1):
        width = float(page.mediabox.width)
        height = float(page.mediabox.height)
        marks = []
        seen: set[tuple[str, int, int]] = set()

        def visitor(text, cm, tm, font_dict, font_size):
            for lesson, item in CODE_RE.findall(text):
                code = f"{lesson}-{item}"
                if code not in audio_index:
                    continue
                x = float(tm[4])
                y = float(tm[5])
                if x <= 0 or y <= 0 or x > width or y > height:
                    continue
                key = (code, round(x), round(y))
                if key in seen:
                    continue
                seen.add(key)
                marks.append(
                    {
                        "code": code,
                        "x": round(x, 2),
                        "y": round(y, 2),
                        "origin": "bottom-left",
                    }
                )

        page.extract_text(visitor_text=visitor)
        pages.append(
            {
                "page": page_number,
                "width": round(width, 2),
                "height": round(height, 2),
                "marks": sorted(marks, key=lambda item: (item["y"], item["x"]), reverse=True),
            }
        )
    return pages


def extract_pdf_marks_with_poppler(
    pdf_path: Path,
    audio_index: dict[str, dict[str, str]],
) -> list[dict[str, object]]:
    with tempfile.NamedTemporaryFile(suffix=".html", delete=False) as temp_file:
        bbox_path = Path(temp_file.name)

    try:
        subprocess.run(
            [str(PDFTOTEXT), "-bbox", str(pdf_path), str(bbox_path)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        html = bbox_path.read_text(encoding="utf-8", errors="ignore")
    finally:
        if bbox_path.exists():
            bbox_path.unlink()

    page_re = re.compile(
        r'<page\s+width="(?P<width>[\d.]+)"\s+height="(?P<height>[\d.]+)">(?P<body>.*?)</page>',
        re.S,
    )
    word_re = re.compile(
        r'<word\s+xMin="(?P<x_min>[\d.]+)"\s+yMin="(?P<y_min>[\d.]+)"\s+'
        r'xMax="(?P<x_max>[\d.]+)"\s+yMax="(?P<y_max>[\d.]+)">(?P<text>.*?)</word>',
        re.S,
    )

    pages = []
    for page_number, page_match in enumerate(page_re.finditer(html), start=1):
        width = float(page_match.group("width"))
        height = float(page_match.group("height"))
        marks = []
        seen: set[tuple[str, int, int]] = set()
        for word_match in word_re.finditer(page_match.group("body")):
            text = re.sub(r"\s+", "", word_match.group("text"))
            code_match = CODE_RE.fullmatch(text)
            if not code_match:
                continue
            code = f"{code_match.group(1)}-{code_match.group(2)}"
            if code not in audio_index:
                continue
            x_min = float(word_match.group("x_min"))
            y_min = float(word_match.group("y_min"))
            x_max = float(word_match.group("x_max"))
            y_max = float(word_match.group("y_max"))
            key = (code, round(x_min), round(y_min))
            if key in seen:
                continue
            seen.add(key)
            marks.append(
                {
                    "code": code,
                    "x": round(x_min, 2),
                    "y": round(y_min, 2),
                    "width": round(x_max - x_min, 2),
                    "height": round(y_max - y_min, 2),
                    "origin": "top-left",
                }
            )
        pages.append(
            {
                "page": page_number,
                "width": round(width, 2),
                "height": round(height, 2),
                "marks": sorted(marks, key=lambda item: (item["y"], item["x"])),
            }
        )
    return pages


def audio_label(filename: str) -> tuple[str, str]:
    category_match = CATEGORY_RE.search(filename)
    category = category_match.group(1).strip() if category_match else "audio"
    label = category.replace("_", " ").replace("-", " ")
    return label, category


def skip_id3(data: bytes) -> int:
    if len(data) < 10 or data[:3] != b"ID3":
        return 0
    size = 0
    for value in data[6:10]:
        size = (size << 7) | (value & 0x7F)
    return 10 + size


def mp3_duration_seconds(audio_path: Path) -> int | None:
    data = audio_path.read_bytes()
    offset = skip_id3(data)
    samples = 0
    cursor = offset

    while cursor + 4 <= len(data):
        header = int.from_bytes(data[cursor:cursor + 4], "big")
        if header & 0xFFE00000 != 0xFFE00000:
            cursor += 1
            continue

        version = (header >> 19) & 0b11
        layer = (header >> 17) & 0b11
        bitrate_index = (header >> 12) & 0b1111
        sample_rate_index = (header >> 10) & 0b11
        padding = (header >> 9) & 0b1

        if version == 1 or layer == 0:
            cursor += 1
            continue

        bitrate = MPEG_BITRATES.get((version, layer), [0] * 16)[bitrate_index] * 1000
        sample_rate = MPEG_SAMPLE_RATES.get(version, [0] * 4)[sample_rate_index]
        samples_per_frame = MPEG_SAMPLES_PER_FRAME.get((version, layer), 0)
        if not bitrate or not sample_rate or not samples_per_frame:
            cursor += 1
            continue

        if layer == 1:
            frame_length = int(((12 * bitrate / sample_rate) + padding) * 4)
        else:
            coefficient = 144 if version == 3 else 72
            frame_length = int((coefficient * bitrate / sample_rate) + padding)
        if frame_length <= 4:
            cursor += 1
            continue

        samples += samples_per_frame
        cursor += frame_length

    if not samples:
        return None
    return max(1, round(samples / sample_rate))


def build_audio_index() -> dict[str, dict[str, str]]:
    audio_index: dict[str, dict[str, str]] = {}
    for audio_path in sorted((SOURCE_DIR / "X_A1_Audio").glob("*.mp3")):
        code_match = AUDIO_CODE_RE.search(audio_path.name)
        if not code_match:
            continue
        copy_if_needed(audio_path, AUDIO_DIR / audio_path.name)
        code = code_match.group(1)
        label, category = audio_label(audio_path.name)
        audio_index[code] = {
            "code": code,
            "file": f"./materials/audio/{audio_path.name}",
            "label": label,
            "category": category,
            "duration": mp3_duration_seconds(audio_path),
        }
    return audio_index


def lesson_title(lesson_id: str, pdf_path: Path) -> str:
    lesson_no = int(lesson_id[1:])
    return f"L{lesson_no:02d} 第 {lesson_no} 課"


def build_manifest() -> dict[str, object]:
    if not SOURCE_DIR.exists():
        raise FileNotFoundError(f"Source directory not found: {SOURCE_DIR}")

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    PDF_DIR.mkdir(parents=True, exist_ok=True)
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    PAGE_IMAGE_DIR.mkdir(parents=True, exist_ok=True)

    audio_index = build_audio_index()
    used_audio_codes: set[str] = set()
    lessons = []

    for pdf_path in sorted(SOURCE_DIR.glob("FT_X_L*.pdf"), key=natural_key):
        lesson_match = re.search(r"L(\d{2})", pdf_path.stem)
        if not lesson_match:
            continue
        lesson_number = lesson_match.group(1)
        lesson_id = f"L{lesson_number}"
        copy_if_needed(pdf_path, PDF_DIR / pdf_path.name)

        reader = PdfReader(str(pdf_path))
        page_count = len(reader.pages)
        page_images = render_pdf_pages(pdf_path, page_count)
        pdf_marks = []
        for page in extract_pdf_marks(pdf_path, audio_index):
            pdf_marks.append(
                {
                    **page,
                    "marks": [
                        mark
                        for mark in page["marks"]
                        if mark["code"].startswith(f"{lesson_number}-")
                    ],
                }
            )
        mark_codes = {
            mark["code"]
            for page in pdf_marks
            for mark in page["marks"]
            if mark["code"].startswith(f"{lesson_number}-")
        }
        text_codes = {
            code
            for code in extract_pdf_codes(pdf_path)
            if code.startswith(f"{lesson_number}-") and code in audio_index
        }
        lesson_codes = sorted(mark_codes | text_codes)
        audio_items = [audio_index[code] for code in lesson_codes]
        used_audio_codes.update(lesson_codes)

        lessons.append(
            {
                "id": lesson_id,
                "title": lesson_title(lesson_id, pdf_path),
                "pdf": f"./materials/pdfs/{pdf_path.name}",
                "pageCount": page_count,
                "audioItems": audio_items,
                "pdfMarks": [
                    {
                        **page,
                        "image": page_images[index],
                    }
                    for index, page in enumerate(pdf_marks)
                ],
            }
        )

    extras = [
        audio_index[code]
        for code in sorted(set(audio_index) - used_audio_codes)
    ]

    manifest = {
        "course": {
            "id": "irodori-a1-zh-tw",
            "title": "IRODORI 生活的日語 入門 A1",
            "language": "繁體中文",
        },
        "lessons": lessons,
        "extras": extras,
        "stats": {
            "lessonCount": len(lessons),
            "lessonAudioCount": sum(len(lesson["audioItems"]) for lesson in lessons),
            "extraAudioCount": len(extras),
            "totalAudioCount": len(audio_index),
        },
    }

    MANIFEST_PATH.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    MANIFEST_JS_PATH.write_text(
        "window.IRODORI_MANIFEST = "
        + json.dumps(manifest, ensure_ascii=False, indent=2)
        + ";\n",
        encoding="utf-8",
    )
    return manifest


def main() -> None:
    manifest = build_manifest()
    stats = manifest["stats"]
    print(f"Lessons: {stats['lessonCount']}")
    print(f"Lesson audio: {stats['lessonAudioCount']}")
    print(f"Extra audio: {stats['extraAudioCount']}")
    print(f"Total audio: {stats['totalAudioCount']}")
    print(f"Manifest: {MANIFEST_PATH}")


if __name__ == "__main__":
    main()

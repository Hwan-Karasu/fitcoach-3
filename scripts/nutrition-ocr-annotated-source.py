"""Extract candidate images and source annotations from the pinned Open Food Facts dataset."""

import argparse
from collections import defaultdict
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re

from PIL import Image, ImageOps
from pyarrow.parquet import ParquetFile


REVISION = "7d3245ca596f0c8f41dc740ca0fa5987b1e0fd4d"
SOURCE = f"https://huggingface.co/datasets/openfoodfacts/nutrient-detection-layout/tree/{REVISION}"
RUSSIAN = re.compile(r"пищев|белк|углевод|калори|энергетическ|жиры", re.I)
ENGLISH = re.compile(r"\b(?:nutrition(?:al)?|proteins?|(?:total\s+)?carbohydrates?|total\s+fat|per\s+serving)\b", re.I)
CORE = re.compile(r"^(?:ENERGY_KCAL|PROTEINS|FAT|CARBOHYDRATES|SERVING_SIZE)(?:_(?:100G|SERVING))?$")


def annotations(row, tag_names):
    result = defaultdict(list)
    for word, box, code in zip(row["tokens"], row["bboxes"], row["ner_tags"], strict=True):
        action, _, name = tag_names[code].partition("-")
        if not CORE.fullmatch(name):
            continue
        if action == "B" or not result[name]:
            result[name].append({"text": "", "boxes1000": []})
        entry = result[name][-1]
        entry["text"] += word
        entry["boxes1000"].append(box)
    for entries in result.values():
        for entry in entries:
            entry["text"] = entry["text"].strip()
    return dict(result)


def candidate(row):
    meta = row["meta"]
    if not meta["checked"] or meta["no_nutrition_table"] or not any(row["ner_tags"]):
        return None
    text = "".join(row["tokens"])
    if len(RUSSIAN.findall(text)) >= 2:
        return "ru"
    if len(ENGLISH.findall(text)) >= 2 or (meta["usda_table"] and ENGLISH.search(text)):
        return "en"
    return None


def extract(paths, output, english_limit):
    images = output / "images"
    images.mkdir(parents=True, exist_ok=True)
    found = []
    counts = defaultdict(int)
    seen = set()
    for path in paths:
        parquet = ParquetFile(path)
        features = json.loads(parquet.schema_arrow.metadata[b"huggingface"])["info"]["features"]
        tag_names = features["ner_tags"]["feature"]["names"]
        index = 0
        for batch in parquet.iter_batches(batch_size=32):
            for row in batch.to_pylist():
                current = index
                index += 1
                language = candidate(row)
                meta = row["meta"]
                barcode = meta["barcode"].zfill(14)
                if language is None or barcode in seen or (language == "en" and counts["en"] >= english_limit):
                    continue
                values = annotations(row, tag_names)
                if not any(name.startswith(("ENERGY_KCAL", "PROTEINS", "FAT", "CARBOHYDRATES")) for name in values):
                    continue
                identifier = f"off-{meta['barcode']}-{meta['image_id']}"
                if not re.fullmatch(r"off-\d+-\d+", identifier):
                    continue
                data = row["image"]["bytes"]
                with Image.open(BytesIO(data)) as image:
                    extension = {"JPEG": "jpg", "PNG": "png"}.get(image.format)
                    size = ImageOps.exif_transpose(image).size
                if extension is None:
                    continue
                filename = f"{identifier}.{extension}"
                (images / filename).write_bytes(data)
                found.append({"id": identifier, "photo": filename, "languageCandidate": language, "barcode": meta["barcode"],
                              "url": meta["image_url"], "size": size, "sha256": sha256(data).hexdigest(),
                              "source": {"dataset": SOURCE, "shard": path.name, "row": current, "split": meta["split"],
                                         "license": "CC-BY-SA-3.0", "credit": "Open Food Facts contributors"},
                              "format": "nutrition-text" if meta["nutrition_text"] else "nutrition-facts" if meta["usda_table"] else "table",
                              "sourceAnnotations": values})
                seen.add(barcode)
                counts[language] += 1
    (output / "annotated-candidates.json").write_text(json.dumps(found, indent=2, ensure_ascii=False), encoding="utf-8")
    print(dict(counts))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path, help="directory with the three shards from the pinned revision")
    parser.add_argument("output", type=Path)
    parser.add_argument("--english-limit", type=int, default=80)
    args = parser.parse_args()
    shards = ("test-00000-of-00001.parquet", "train-00000-of-00002.parquet", "train-00001-of-00002.parquet")
    extract([args.dataset / shard for shard in shards], args.output, args.english_limit)


if __name__ == "__main__":
    main()

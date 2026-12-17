"""Prepare identical, hash-checked original images and crops for the Android OCR benchmark."""

import argparse
import hashlib
import json
from pathlib import Path
import shutil

from PIL import Image, ImageOps


MANIFEST = Path(__file__).parents[1] / "docs/research/nutrition-label-benchmark.json"


def describe(path):
    with Image.open(path) as image:
        size = ImageOps.exif_transpose(image).size
    return {"size": list(size), "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}


def prepare(source, destination, labels):
    destination.mkdir(parents=True, exist_ok=True)
    jobs = []
    for label in labels:
        name = label["id"]
        original = source / f"{name}.jpg"
        crop = destination / f"{name}-crop.jpg"
        if describe(original) != label["original"]:
            raise ValueError(f"Original differs from manifest: {original}")
        with Image.open(original) as image:
            oriented = ImageOps.exif_transpose(image)
            left, top, right, bottom = label["cropBox"]
            if not (0 <= left < right <= oriented.width and 0 <= top < bottom <= oriented.height):
                raise ValueError(f"Crop outside image: {name}")
            oriented.crop((left, top, right, bottom)).convert("RGB").save(crop, quality=95, subsampling=0)
        if describe(crop) != label["cropped"]:
            raise ValueError(f"Crop differs from manifest: {crop}")
        original_name = f"{name}-original.jpg"
        shutil.copyfile(original, destination / original_name)
        jobs.extend({"file": file, "repeat": repeat} for file in (original_name, crop.name) for repeat in range(4))
    (destination / "jobs.json").write_text(json.dumps(jobs), encoding="utf-8")


def prepare_inventory(source, destination, labels, repeats, edits=None):
    destination.mkdir(parents=True, exist_ok=True)
    seen_ids, seen_hashes, seen_codes = set(), set(), set()
    jobs = []
    for label in labels:
        name = label["photo"]
        if Path(name).name != name or Path(name).suffix.lower() not in {".jpg", ".png"}:
            raise ValueError(f"Invalid fixture filename: {name}")
        image = source / name
        fingerprint = describe(image)
        if fingerprint != {"size": label["size"], "sha256": label["sha256"]}:
            raise ValueError(f"Image differs from inventory: {image}")
        barcode = label.get("barcode", "").zfill(14) if label.get("barcode") else None
        if label["id"] in seen_ids or fingerprint["sha256"] in seen_hashes or barcode in seen_codes:
            raise ValueError(f"Duplicate label: {name}")
        seen_ids.add(label["id"])
        seen_hashes.add(fingerprint["sha256"])
        if barcode is not None:
            seen_codes.add(barcode)
        shutil.copyfile(image, destination / name)
        edit = {}
        if edits is not None:
            rotation, (left, top, right, bottom) = edits[label["id"]]
            if rotation not in (0, 90, 180, 270) or not (0 <= left < right <= 1 and 0 <= top < bottom <= 1):
                raise ValueError(f"Invalid rotation or crop: {name}")
            width, height = fingerprint["size"]
            edit = {"edit": {"width": width, "height": height, "rotation": rotation,
                             "crop": {"left": left, "top": top, "right": right, "bottom": bottom}}}
        jobs.extend({"file": name, "repeat": repeat, **edit} for repeat in range(repeats))
    (destination / "jobs.json").write_text(json.dumps(jobs), encoding="utf-8")
    print(f"Verified {len(seen_ids)} distinct photos and prepared {len(jobs)} scan jobs")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--inventory", type=Path, help="catalog of photos to process at the collected resolution")
    parser.add_argument("--edits", type=Path, help="subset of inventory IDs with clockwise rotations and normalized crops")
    parser.add_argument("--repeats", type=int, default=1, choices=range(1, 5), help="scans per photo when using --inventory")
    args = parser.parse_args()
    if args.inventory is None:
        if args.edits is not None:
            parser.error("--edits requires --inventory")
        prepare(args.source, args.destination, json.loads(MANIFEST.read_text(encoding="utf-8")))
    else:
        labels = json.loads(args.inventory.read_text(encoding="utf-8"))
        edits = None
        if args.edits is not None:
            edits = json.loads(args.edits.read_text(encoding="utf-8"))
            labels = [label for label in labels if label["id"] in edits]
            if not edits or set(edits) != {label["id"] for label in labels}:
                parser.error("--edits must select known inventory IDs")
        prepare_inventory(args.source, args.destination, labels, args.repeats, edits)


if __name__ == "__main__":
    main()

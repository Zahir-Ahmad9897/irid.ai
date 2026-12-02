"""Prepare aligned 112x112 faces once; every model then reads the same pixels.

InsightFace verification bins (already aligned):
    python scripts/01_prepare_data.py bin  path/to/lfw.bin      --name lfw
    python scripts/01_prepare_data.py bin  path/to/cfp_fp.bin   --name cfp_fp
    python scripts/01_prepare_data.py bin  path/to/agedb_30.bin --name agedb_30
    python scripts/01_prepare_data.py bin  path/to/calfw.bin    --name calfw
    python scripts/01_prepare_data.py bin  path/to/cplfw.bin    --name cplfw

Identity folders (aligned here with SCRFD + backend align_face):
    python scripts/01_prepare_data.py folder RFW/test/data/African --name rfw_african \
        --group African --pairs RFW/test/txts/African/African_pairs.txt
    python scripts/01_prepare_data.py folder lfw-deepfunneled --name lfw_ids --min-images 1
"""
import argparse
from pathlib import Path

import _common  # noqa: F401

from fqa import data

parser = argparse.ArgumentParser()
parser.add_argument("format", choices=["bin", "folder"])
parser.add_argument("src", type=Path)
parser.add_argument("--name", required=True)
parser.add_argument("--group", default="")
parser.add_argument("--pairs", type=Path)
parser.add_argument("--align", choices=["scrfd", "none"], default="scrfd")
parser.add_argument("--min-images", type=int, default=1)
args = parser.parse_args()

if args.format == "bin":
    ds = data.prepare_bin(args.src, args.name)
else:
    ds = data.prepare_folder(args.src, args.name, align=args.align, group=args.group,
                             pairs_file=args.pairs, min_images=args.min_images)
print(f"{args.name}: {len(ds.faces)} faces, {len(ds.pairs)} protocol pairs, "
      f"{len(ds.identity_names)} identities, {int((~ds.valid).sum())} invalid")

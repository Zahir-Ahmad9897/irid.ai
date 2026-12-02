"""Dataset preparation and loading.

A prepared dataset is two files in work/data:
  <name>.faces.npy  uint8 (N, 112, 112, 3) BGR aligned faces (memory-mapped on load)
  <name>.meta.npz   pairs (P,2) int, issame (P,) bool, labels (N,) int (-1 = unknown),
                    groups (N,) str, valid (N,) bool, identity_names (K,) str

Supported sources:
  * InsightFace verification .bin (lfw, cfp_fp, agedb_30, calfw, cplfw): already aligned.
  * Identity folders root/<identity>/<image> (LFW, RFW/<race>), aligned here with
    SCRFD + the backend's own align_face, optionally with an LFW/RFW-style pairs file.
"""

from __future__ import annotations

import importlib.util
import pickle
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import cv2
import numpy as np

from . import paths

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".bmp"}


@dataclass
class Dataset:
    name: str
    faces: np.ndarray          # memmap (N,112,112,3)
    pairs: np.ndarray          # (P,2)
    issame: np.ndarray         # (P,)
    labels: np.ndarray         # (N,)
    groups: np.ndarray         # (N,)
    valid: np.ndarray          # (N,)
    identity_names: np.ndarray

    @property
    def has_pairs(self) -> bool:
        return len(self.pairs) > 0

    @property
    def has_labels(self) -> bool:
        return bool((self.labels >= 0).any())


def load(name: str) -> Dataset:
    faces = np.load(paths.faces_path(name), mmap_mode="r")
    meta = np.load(paths.meta_path(name), allow_pickle=False)
    return Dataset(name, faces, meta["pairs"], meta["issame"], meta["labels"], meta["groups"],
                   meta["valid"], meta["identity_names"])


def _save(name: str, faces: np.ndarray, *, pairs=None, issame=None, labels=None, groups=None,
          valid=None, identity_names=None, source: str = "") -> None:
    paths.ensure_dirs()
    n = len(faces)
    np.save(paths.faces_path(name), faces)
    np.savez(
        paths.meta_path(name),
        pairs=np.zeros((0, 2), np.int64) if pairs is None else np.asarray(pairs, np.int64),
        issame=np.zeros(0, bool) if issame is None else np.asarray(issame, bool),
        labels=np.full(n, -1, np.int64) if labels is None else np.asarray(labels, np.int64),
        groups=np.full(n, "", "<U32") if groups is None else np.asarray(groups, "<U32"),
        valid=np.ones(n, bool) if valid is None else np.asarray(valid, bool),
        identity_names=np.zeros(0, "<U128") if identity_names is None else np.asarray(identity_names, "<U128"),
        source=np.asarray(source),
    )


# --------------------------------------------------------------------------- .bin

def prepare_bin(bin_path: Path, name: str) -> Dataset:
    with open(bin_path, "rb") as handle:
        bins, issame = pickle.load(handle, encoding="bytes")
    issame = np.asarray(issame, bool)
    if len(bins) != 2 * len(issame):
        raise ValueError(f"{bin_path}: {len(bins)} images for {len(issame)} pairs (expected 2x).")
    from .progress import bar

    faces = np.empty((len(bins), 112, 112, 3), np.uint8)
    for i, raw in enumerate(bar(bins, desc=f"decoding {name}", unit="img")):
        image = cv2.imdecode(np.frombuffer(bytes(raw), np.uint8), cv2.IMREAD_COLOR)  # BGR
        if image is None:
            raise ValueError(f"{bin_path}: image {i} could not be decoded.")
        if image.shape[:2] != (112, 112):
            image = cv2.resize(image, (112, 112), interpolation=cv2.INTER_LINEAR)
        faces[i] = image
    pairs = np.stack([np.arange(0, len(bins), 2), np.arange(1, len(bins), 2)], axis=1)
    _save(name, faces, pairs=pairs, issame=issame, source=f"bin:{bin_path.name}")
    return load(name)


# ------------------------------------------------------------------- folders

def _backend_align():
    path = paths.REPO_ROOT / "backend" / "src" / "align.py"
    spec = importlib.util.spec_from_file_location("ssms_align", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.align_face


class _Aligner:
    """SCRFD (buffalo_l det_10g) + backend align_face; same detector as production."""

    def __init__(self) -> None:
        from insightface.app import FaceAnalysis

        self.app = FaceAnalysis(name="buffalo_l", allowed_modules=["detection"], providers=["CPUExecutionProvider"])
        self.app.prepare(ctx_id=-1, det_size=(640, 640))
        self.align_face = _backend_align()

    def __call__(self, image: np.ndarray) -> Optional[np.ndarray]:
        faces = self.app.get(image)
        if not faces:
            return None
        h, w = image.shape[:2]
        cx, cy = w / 2, h / 2

        def centrality(face) -> float:  # largest face near the centre (the labelled subject)
            x1, y1, x2, y2 = face.bbox
            area = (x2 - x1) * (y2 - y1)
            offset = ((x1 + x2) / 2 - cx) ** 2 + ((y1 + y2) / 2 - cy) ** 2
            return area - 2.0 * offset

        best = max(faces, key=centrality)
        return self.align_face(image, best.kps.astype(np.float32))


def _read_pairs(pairs_file: Path):
    """LFW/RFW pairs format: 'name i j' (same) or 'name1 i name2 j' (different)."""
    out = []
    for line in pairs_file.read_text().splitlines():
        parts = line.split()
        if len(parts) == 3:
            out.append(((parts[0], int(parts[1])), (parts[0], int(parts[2])), True))
        elif len(parts) == 4:
            out.append(((parts[0], int(parts[1])), (parts[2], int(parts[3])), False))
        # other lines (LFW header with fold counts) are ignored
    return out


def prepare_folder(root: Path, name: str, *, align: str = "scrfd", group: str = "",
                   pairs_file: Optional[Path] = None, min_images: int = 1) -> Dataset:
    identities = sorted(d for d in root.iterdir() if d.is_dir())
    records = []  # (identity_index, file)
    names = []
    for identity in identities:
        files = sorted(f for f in identity.iterdir() if f.suffix.lower() in IMAGE_EXTS)
        if len(files) < min_images:
            continue
        names.append(identity.name)
        records.extend((len(names) - 1, f) for f in files)

    aligner = _Aligner() if align == "scrfd" else None
    faces = np.zeros((len(records), 112, 112, 3), np.uint8)
    valid = np.zeros(len(records), bool)
    index_of = {}
    from .progress import bar

    progress = bar(records, desc=f"aligning {name}", unit="img")
    for i, (label, file) in enumerate(progress):
        index_of[file.stem] = i
        image = cv2.imdecode(np.fromfile(str(file), np.uint8), cv2.IMREAD_COLOR)
        if image is None:
            continue
        if aligner is None:
            if image.shape[:2] != (112, 112):
                raise ValueError(f"{file} is not 112x112; use --align scrfd.")
            aligned = image
        else:
            aligned = aligner(image)
        if aligned is not None:
            faces[i], valid[i] = aligned, True
        if (i + 1) % 200 == 0:
            progress.set_postfix(failures=int((~valid[:i + 1]).sum()), refresh=False)

    labels = np.array([label for label, _ in records], np.int64)
    pairs, issame, dropped = [], [], 0
    if pairs_file is not None:
        for (n1, i1), (n2, i2), same in _read_pairs(pairs_file):
            a, b = index_of.get(f"{n1}_{i1:04d}"), index_of.get(f"{n2}_{i2:04d}")
            if a is None or b is None or not (valid[a] and valid[b]):
                dropped += 1
                continue
            pairs.append((a, b))
            issame.append(same)
        print(f"  {name}: {len(pairs)} pairs kept, {dropped} dropped (missing image or alignment failure)")

    _save(name, faces, pairs=pairs or None, issame=issame or None, labels=labels,
          groups=np.full(len(records), group, "<U32"), valid=valid, identity_names=names,
          source=f"folder:{root}")
    print(f"  {name}: {len(records)} images, {len(names)} identities, "
          f"{int((~valid).sum())} alignment failures (excluded from every model equally)")
    return load(name)

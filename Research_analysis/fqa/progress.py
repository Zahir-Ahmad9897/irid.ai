"""One progress-bar style for every long-running step: percent done, elapsed, time left."""

from __future__ import annotations

from tqdm import tqdm

FORMAT = "{desc}: {percentage:3.0f}%|{bar}| {n_fmt}/{total_fmt} [{elapsed} elapsed, {remaining} left]"


def bar(iterable=None, *, total=None, desc: str = "", unit: str = "it", **kwargs) -> tqdm:
    return tqdm(iterable, total=total, desc=desc, unit=unit, dynamic_ncols=True,
                bar_format=FORMAT, smoothing=0.1, **kwargs)

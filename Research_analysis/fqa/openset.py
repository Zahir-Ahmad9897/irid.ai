"""Attendance decision replay (RQ6), mirroring backend/src/recognizer.py.

Policies
  closed       roster-only search: best roster identity, mark if score >= tau
               (backend `_identify_embedding` with person_ids = roster)
  open         search the whole organisation gallery; mark only if the top identity is
               on the roster and score >= tau
  open_margin  `open` plus top - runner_up >= margin (backend `_identify_in_roster`,
               `meets_margin` with the same 1e-9 tolerance)

Probe types
  genuine      another image of a roster member (should be marked as that member)
  section      an enrolled student who is NOT on this roster (must not be marked)
  visitor      a person never enrolled anywhere (must not be marked)

Exhaustive search is used; production uses Qdrant top-100 with a conservative upper
bound, which is equivalent whenever the runner-up is inside the window.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .data import Dataset
from .models import l2n

MARGIN_TOLERANCE = 1e-9


@dataclass
class Protocol:
    enrolled: np.ndarray          # identity ids in the organisation gallery
    template_idx: np.ndarray      # image indices used as templates
    template_owner: np.ndarray    # column (0..len(enrolled)-1) of each template
    probe_idx: np.ndarray         # image indices used as probes
    probe_owner: np.ndarray       # column of the enrolled identity, or -1 for visitors


def build_protocol(ds: Dataset, templates_per_id: int = 1, visitor_fraction: float = 0.2,
                   seed: int = 0) -> Protocol:
    rng = np.random.default_rng(seed)
    valid = np.flatnonzero(ds.valid)
    labels = ds.labels[valid]
    ids, counts = np.unique(labels, return_counts=True)
    multi = ids[counts > templates_per_id]           # need a template plus at least one probe
    rng.shuffle(multi)
    n_vis = int(len(multi) * visitor_fraction)
    visitors, enrolled = np.sort(multi[:n_vis]), np.sort(multi[n_vis:])
    column = {identity: c for c, identity in enumerate(enrolled)}

    t_idx, t_own, p_idx, p_own = [], [], [], []
    for identity in enrolled:
        images = valid[labels == identity]
        images = images[rng.permutation(len(images))]
        t_idx += list(images[:templates_per_id]); t_own += [column[identity]] * templates_per_id
        p_idx += list(images[templates_per_id:]); p_own += [column[identity]] * (len(images) - templates_per_id)
    for identity in visitors:
        images = valid[labels == identity]
        p_idx += list(images); p_own += [-1] * len(images)
    return Protocol(enrolled, np.array(t_idx), np.array(t_own), np.array(p_idx), np.array(p_own))


def identity_scores(gallery_emb: np.ndarray, probe_emb: np.ndarray, proto: Protocol) -> np.ndarray:
    """(n_probes, n_enrolled): best template score per identity (multi-template max,
    as rank_identities does)."""
    g = l2n(gallery_emb[proto.template_idx])
    p = l2n(probe_emb[proto.probe_idx])
    raw = p @ g.T
    n_id = len(proto.enrolled)
    out = np.full((len(p), n_id), -np.inf, np.float32)
    for col in range(raw.shape[1]):
        owner = proto.template_owner[col]
        out[:, owner] = np.maximum(out[:, owner], raw[:, col])
    return out


def simulate(scores: np.ndarray, proto: Protocol, *, roster_size: int = 40, trials: int = 300,
             probes_per_type: int = 100, thresholds=None, margins=(0.0, 0.02, 0.05, 0.08, 0.10),
             seed: int = 0) -> list[dict]:
    """Return one row per (policy, threshold, margin) with outcome rates."""
    rng = np.random.default_rng(seed)
    thresholds = np.round(np.arange(0.20, 0.71, 0.01), 2) if thresholds is None else np.asarray(thresholds)
    n_id = scores.shape[1]
    order = np.argsort(-scores, axis=1)
    top1, top2 = order[:, 0], order[:, 1]
    s1 = scores[np.arange(len(scores)), top1]
    s2 = scores[np.arange(len(scores)), top2]
    probes_by_owner: dict[int, np.ndarray] = {}
    for i, owner in enumerate(proto.probe_owner):
        probes_by_owner.setdefault(int(owner), []).append(i)
    probes_by_owner = {k: np.array(v) for k, v in probes_by_owner.items()}
    visitors = probes_by_owner.get(-1, np.zeros(0, int))

    # Collect, per trial, the probes and the closed-set (roster-only) decision inputs.
    rows_probe, rows_type, rows_truth, rows_inroster, rows_closed_id, rows_closed_s = [], [], [], [], [], []
    from .progress import bar

    for _ in bar(range(trials), desc="simulating classes", unit="trial", leave=False):
        roster = rng.choice(n_id, min(roster_size, n_id), replace=False)
        in_roster = np.zeros(n_id, bool); in_roster[roster] = True
        genuine = np.array([rng.choice(probes_by_owner[r]) for r in roster if r in probes_by_owner])
        outside = np.flatnonzero(~in_roster)
        section_owners = rng.choice(outside, min(probes_per_type, len(outside)), replace=False)
        section = np.array([rng.choice(probes_by_owner[o]) for o in section_owners if o in probes_by_owner])
        visitor = rng.choice(visitors, min(probes_per_type, len(visitors)), replace=False) if len(visitors) else np.zeros(0, int)
        for kind, chosen in (("genuine", genuine), ("section", section), ("visitor", visitor)):
            if len(chosen) == 0:
                continue
            sub = scores[chosen][:, roster]
            best = np.argmax(sub, axis=1)
            rows_probe.append(chosen); rows_type += [kind] * len(chosen)
            rows_truth.append(proto.probe_owner[chosen])
            rows_inroster.append(in_roster[top1[chosen]])
            rows_closed_id.append(roster[best]); rows_closed_s.append(sub[np.arange(len(chosen)), best])

    probe = np.concatenate(rows_probe); kind = np.array(rows_type); truth = np.concatenate(rows_truth)
    top_in_roster = np.concatenate(rows_inroster)
    closed_id, closed_s = np.concatenate(rows_closed_id), np.concatenate(rows_closed_s)
    open_id, open_s, gap = top1[probe], s1[probe], s1[probe] - s2[probe]

    results = []
    for policy in ("closed", "open", "open_margin"):
        for m in (margins if policy == "open_margin" else (0.0,)):
            for t in thresholds:
                if policy == "closed":
                    marked, who = closed_s >= t, closed_id
                else:
                    marked = top_in_roster & (open_s >= t)
                    if policy == "open_margin":
                        marked &= gap >= m - MARGIN_TOLERANCE
                    who = open_id
                g = kind == "genuine"
                row = {"policy": policy, "threshold": float(t), "margin": float(m),
                       "correct_mark_rate": float(np.mean(marked[g] & (who[g] == truth[g]))),
                       "wrong_person_mark_rate": float(np.mean(marked[g] & (who[g] != truth[g]))),
                       "miss_rate": float(np.mean(~marked[g]))}
                for k in ("section", "visitor"):
                    sel = kind == k
                    row[f"false_mark_rate_{k}"] = float(np.mean(marked[sel])) if sel.any() else float("nan")
                    row[f"n_{k}"] = int(sel.sum())
                row["n_genuine"] = int(g.sum())
                results.append(row)
    return results

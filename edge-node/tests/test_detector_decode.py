import numpy as np
import pytest

from ssms_edge.detector import STRIDES, anchor_centers, decode_scrfd, nms, preprocess

IN = (64, 64)  # strides 8/16/32 -> 8x8, 4x4, 2x2 cells x 2 anchors = 128, 32, 8 rows


def _empty():
    outs = {}
    for stride in STRIDES:
        n = (IN[1] // stride) * (IN[0] // stride) * 2
        outs[stride] = [np.zeros((n, 1), np.float32), np.zeros((n, 4), np.float32), np.zeros((n, 10), np.float32)]
    return outs


def _flatten(outs, batched=False, shuffle=False):
    flat = [outs[s][0] for s in STRIDES] + [outs[s][1] for s in STRIDES] + [outs[s][2] for s in STRIDES]
    if batched:
        flat = [a[None] for a in flat]
    if shuffle:
        flat = flat[::-1]
    return flat


def _plant(outs, stride, row, score, dist, kps_dist):
    outs[stride][0][row, 0] = score
    outs[stride][1][row] = np.asarray(dist, np.float32) / stride
    outs[stride][2][row] = np.asarray(kps_dist, np.float32) / stride


def test_anchor_centers_layout():
    c = anchor_centers(2, 3, 8)
    assert c.shape == (12, 2)
    # row-major cells, 2 adjacent anchors per cell, (x, y)
    assert c[0].tolist() == c[1].tolist() == [0, 0]
    assert c[2].tolist() == [8, 0] and c[6].tolist() == [0, 8]


@pytest.mark.parametrize("batched,shuffle", [(False, False), (True, False), (False, True)])
def test_decode_single_face(batched, shuffle):
    outs = _empty()
    # stride 8, cell (x=3, y=2) -> row (2*8+3)*2 + 1 = 39, anchor centre (24, 16)
    kps = [-6, -4, 6, -4, 0, 2, -4, 8, 4, 8]
    _plant(outs, 8, 39, 0.95, [10, 8, 12, 14], kps)
    boxes, scores, k = decode_scrfd(_flatten(outs, batched, shuffle), IN, (1.0, 1.0), 0.5, 0.4)
    assert scores.tolist() == pytest.approx([0.95])
    assert boxes[0].tolist() == pytest.approx([14, 8, 36, 30])
    expected = np.array(kps, np.float32).reshape(5, 2) + [24, 16]
    assert np.allclose(k[0], expected)


def test_decode_rescales_to_original_frame():
    outs = _empty()
    _plant(outs, 16, 0, 0.9, [0, 0, 16, 16], [0] * 10)  # centre (0,0) -> box [0,0,16,16]
    boxes, _, k = decode_scrfd(_flatten(outs), IN, (0.5, 0.25), 0.5, 0.4)
    assert boxes[0].tolist() == pytest.approx([0, 0, 32, 64])
    assert k.shape == (1, 5, 2)


def test_threshold_and_nms():
    outs = _empty()
    _plant(outs, 8, 39, 0.95, [10, 8, 12, 14], [0] * 10)
    _plant(outs, 8, 38, 0.80, [10, 8, 12, 14], [0] * 10)  # same cell, other anchor: duplicate box
    _plant(outs, 32, 0, 0.7, [0, 0, 20, 20], [0] * 10)    # separate face
    _plant(outs, 32, 7, 0.3, [5, 5, 5, 5], [0] * 10)      # below threshold
    boxes, scores, _ = decode_scrfd(_flatten(outs), IN, (1, 1), 0.5, 0.4)
    assert scores.tolist() == pytest.approx([0.95, 0.7])


def test_no_faces():
    boxes, scores, kps = decode_scrfd(_flatten(_empty()), IN)
    assert boxes.shape == (0, 4) and scores.shape == (0,) and kps.shape == (0, 5, 2)


def test_input_size_mismatch_raises():
    with pytest.raises(ValueError):
        decode_scrfd(_flatten(_empty()), (128, 128))


def test_nms_keeps_highest():
    boxes = np.array([[0, 0, 10, 10], [1, 1, 10, 10], [50, 50, 60, 60]], np.float32)
    assert nms(boxes, np.array([0.6, 0.9, 0.5]), 0.4) == [1, 2]


def test_preprocess_letterbox_top_left():
    img = np.full((100, 200, 3), 255, np.uint8)
    blob, (sx, sy) = preprocess(img, (64, 64))
    assert blob.shape == (1, 3, 64, 64)
    assert sx == pytest.approx(64 / 200) and sy == pytest.approx(32 / 100)
    assert blob[0, 0, 0, 0] == pytest.approx((255 - 127.5) / 128)   # content
    assert blob[0, 0, 63, 0] == pytest.approx(-127.5 / 128)          # zero padding below

import numpy as np

from ssms_edge.context import context_crop, context_square


def test_centered_square_side_and_bbox():
    frame = np.zeros((1080, 1920, 3), np.uint8)
    box = [900, 500, 1000, 620]  # w=100, h=120 -> side 384
    x0, y0, side = context_square(box, 1920, 1080)
    assert side == 384 and (x0, y0) == (950 - 192, 560 - 192)
    img, bbox = context_crop(frame, box)
    assert img.shape == (256, 256, 3)
    f = 256 / 384
    assert bbox == [round((900 - x0) * f), round((500 - y0) * f), round((1000 - x0) * f), round((620 - y0) * f)]
    # face box is centred in the context image
    assert abs((bbox[0] + bbox[2]) / 2 - 128) <= 1 and abs((bbox[1] + bbox[3]) / 2 - 128) <= 1


def test_square_shifted_inside_frame_at_corner():
    x0, y0, side = context_square([0, 0, 100, 100], 1920, 1080)
    assert (x0, y0, side) == (0, 0, 320)
    x0, y0, side = context_square([1850, 1000, 1920, 1080], 1920, 1080)
    assert x0 + side <= 1920 and y0 + side <= 1080 and side == 256


def test_square_shrinks_to_frame_and_stays_square():
    frame = np.zeros((480, 640, 3), np.uint8)
    img, bbox = context_crop(frame, [220, 140, 420, 340])  # 3.2*200 = 640 > 480
    x0, y0, side = context_square([220, 140, 420, 340], 640, 480)
    assert side == 480 and y0 == 0 and 0 <= x0 <= 160
    assert img.shape == (256, 256, 3)
    x1, y1, x2, y2 = bbox
    assert 0 <= x1 < x2 <= 256 and 0 <= y1 < y2 <= 256


def test_context_pixels_come_from_the_region():
    frame = np.zeros((600, 800, 3), np.uint8)
    frame[250:350, 350:450] = 255  # the face box itself is white
    img, bbox = context_crop(frame, [350, 250, 450, 350])
    x1, y1, x2, y2 = bbox
    assert img[(y1 + y2) // 2, (x1 + x2) // 2].min() == 255
    assert img[5, 5].max() == 0


def test_degenerate_box():
    assert context_crop(np.zeros((10, 10, 3), np.uint8), [5, 5, 5, 9]) is None

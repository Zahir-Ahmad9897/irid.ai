import unittest
from unittest.mock import patch

import numpy as np
from fastapi import HTTPException

from api.core.image_io import decode_image_file


class ImageDecodeLimitTests(unittest.TestCase):
    def test_rejects_oversized_dimensions(self):
        oversized = np.zeros((4097, 1, 3), dtype=np.uint8)
        header = patch("api.core.image_io.Image.open")
        opened = header.start()
        opened.return_value.__enter__.return_value.size = (4097, 1)
        self.addCleanup(header.stop)
        with patch("api.core.image_io.cv2.imdecode", return_value=oversized):
            with self.assertRaises(HTTPException) as caught:
                decode_image_file(b"valid")
        self.assertEqual(caught.exception.status_code, 413)

    def test_rejects_excessive_decoded_pixel_count(self):
        oversized = np.zeros((4000, 4001, 3), dtype=np.uint8)
        header = patch("api.core.image_io.Image.open")
        opened = header.start()
        opened.return_value.__enter__.return_value.size = (4001, 4000)
        self.addCleanup(header.stop)
        with patch("api.core.image_io.cv2.imdecode", return_value=oversized):
            with self.assertRaises(HTTPException) as caught:
                decode_image_file(b"valid")
        self.assertEqual(caught.exception.status_code, 413)

    def test_rejects_malformed_payload(self):
        with patch("api.core.image_io.Image.open", side_effect=ValueError("bad header")):
            with self.assertRaises(HTTPException) as caught:
                decode_image_file(b"not-an-image")
        self.assertEqual(caught.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()

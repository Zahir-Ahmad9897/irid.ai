"""Bounded image decoding (raw bytes and base64) into OpenCV BGR arrays."""
import base64
import binascii
import io

import cv2
import numpy as np
from PIL import Image, ImageFile, UnidentifiedImageError
from fastapi import HTTPException, status

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB
MAX_IMAGE_WIDTH = 4096
MAX_IMAGE_HEIGHT = 4096
MAX_IMAGE_PIXELS = 16_000_000
ImageFile.LOAD_TRUNCATED_IMAGES = False


def decode_image_file(file_bytes: bytes) -> np.ndarray:
    """Decodes uploaded raw byte array into an OpenCV BGR image matrix."""
    if len(file_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"Upload exceeds maximum size of {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.",
        )
    # Inspect headers before OpenCV allocates a decoded matrix. This prevents a
    # highly-compressed image from expanding into an unbounded pixel buffer.
    try:
        with Image.open(io.BytesIO(file_bytes)) as header:
            width, height = header.size
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                            detail="Invalid image file format or corrupted payload.") from exc
    if width > MAX_IMAGE_WIDTH or height > MAX_IMAGE_HEIGHT or width * height > MAX_IMAGE_PIXELS:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                            detail=(f"Decoded image dimensions exceed the limit of {MAX_IMAGE_WIDTH}x{MAX_IMAGE_HEIGHT} "
                                    f"and {MAX_IMAGE_PIXELS:,} pixels."))
    # Decode only after the encoded-size and header checks.
    image = cv2.imdecode(np.frombuffer(file_bytes, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid image file format or corrupted payload.",
        )
    height, width = image.shape[:2]
    if width > MAX_IMAGE_WIDTH or height > MAX_IMAGE_HEIGHT or width * height > MAX_IMAGE_PIXELS:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=(f"Decoded image dimensions exceed the limit of {MAX_IMAGE_WIDTH}x{MAX_IMAGE_HEIGHT} "
                    f"and {MAX_IMAGE_PIXELS:,} pixels."),
        )
    return image


def decode_base64_image(encoded: str) -> np.ndarray:
    """Strictly decode a bounded base64 image payload into an OpenCV matrix."""
    try:
        file_bytes = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid base64 image payload.",
        ) from exc
    return decode_image_file(file_bytes)

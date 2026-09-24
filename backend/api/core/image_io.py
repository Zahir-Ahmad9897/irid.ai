"""Bounded image decoding (raw bytes and base64) into OpenCV BGR arrays."""
import base64
import binascii

import cv2
import numpy as np
from fastapi import HTTPException, status

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB
MAX_IMAGE_PIXELS = 20_000_000


def decode_image_file(file_bytes: bytes) -> np.ndarray:
    """Decodes uploaded raw byte array into an OpenCV BGR image matrix."""
    if len(file_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"Upload exceeds maximum size of {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.",
        )
    image = cv2.imdecode(np.frombuffer(file_bytes, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid image file format or corrupted payload.",
        )
    if image.shape[0] * image.shape[1] > MAX_IMAGE_PIXELS:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Decoded image dimensions are too large.",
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

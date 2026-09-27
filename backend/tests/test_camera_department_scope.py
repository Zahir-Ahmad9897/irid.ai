import os

import numpy as np
import pytest

os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost/test")

from api.core.errors import DomainError
from api.services import recognition


def test_department_admin_cannot_use_another_departments_camera(monkeypatch):
    monkeypatch.setattr(recognition.cameras, "get_enabled_camera", lambda *_: {
        "name": "Other department", "department_id": "department-b",
        "purpose": "interior", "source_type": "browser",
    })

    with pytest.raises(DomainError) as raised:
        recognition.recognize_faces(
            recognizer=object(), image=np.zeros((2, 2, 3)),
            user={"organization_id": "org-a", "organization_role": "department_admin",
                  "department_ids": ["department-a"], "sub": "admin-a"},
            mode="video", stream_id="stream123", camera_id="camera-b",
        )

    assert raised.value.status_code == 403
    assert raised.value.detail == "Camera is outside your department scope."

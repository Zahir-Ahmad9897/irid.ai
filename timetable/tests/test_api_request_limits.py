import pytest
from pydantic import ValidationError

from timetable.api import GenerateRequest


def payload(batch_count):
    return {
        'config': {},
        'departments': [],
        'teachers': [],
        'rooms': [],
        'batches': [{'id': str(index)} for index in range(batch_count)],
        'sections': [],
        'courses': [],
    }


def test_organization_wide_request_accepts_twenty_active_batches():
    request = GenerateRequest(**payload(20))
    assert len(request.batches) == 20


def test_request_preserves_gateway_verified_organization_pool_policy():
    data = payload(1)
    data['enforce_ownership'] = False

    request = GenerateRequest(**data)

    assert request.model_dump()['enforce_ownership'] is False


def test_request_batch_count_remains_bounded():
    with pytest.raises(ValidationError):
        GenerateRequest(**payload(65))

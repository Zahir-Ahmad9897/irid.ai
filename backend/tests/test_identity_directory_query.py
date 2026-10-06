from pathlib import Path


def test_org_identity_directory_is_latest_first_without_silent_row_cap():
    source = (Path(__file__).parents[1] / "api" / "repositories" / "identities.py").read_text()
    query = source.split("def list_active_identities", 1)[1].split("def list_deletion_events", 1)[0]
    assert "ORDER BY b.enrolled_at DESC" in query
    assert "LIMIT 500" not in query
    assert "b.person_id::text AS person_id" in query

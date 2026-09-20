import asyncio

from app.llm import normalize_result
from app.workflow import bounded_snapshot, build_workflow, evidence_ids, snapshot_hash


REQUEST = {
    "workflowType": "course_review",
    "document": {"clos": []},
    "roster": [{"id": "student-1"}],
    "file": {"id": "file-1", "revision": 3, "state": "draft"},
    "policy": {"id": "policy-1", "version": 2},
}


class FakeReviewer:
    async def review(self, role, task, snapshot):
        return {
            "agent": role,
            "status": "completed",
            "findings": [],
            "recommendations": [],
            "confidenceNotes": task,
        }


def test_snapshot_exposes_bounded_metadata():
    snapshot = bounded_snapshot(REQUEST)
    assert snapshot["rosterSize"] == 1
    assert "roster" not in snapshot
    assert snapshot["courseFile"] == {"id": "file-1", "revision": 3, "state": "draft"}


def test_evidence_identifiers_are_deterministic():
    assert evidence_ids(REQUEST) == [
        "obe-file:file-1:revision:3",
        "policy:policy-1:version:2",
    ]
    assert snapshot_hash(REQUEST) == snapshot_hash(REQUEST)


def test_course_review_skips_accreditation():
    graph = build_workflow(FakeReviewer())
    state = asyncio.run(
        graph.ainvoke({"request": REQUEST, "evidence_ids": evidence_ids(REQUEST), "agents": []})
    )
    assert [agent["status"] for agent in state["agents"]] == [
        "completed",
        "completed",
        "completed",
        "not_requested",
    ]
    assert state["preflight"]["passed"] is True
    assert state["verification"]["passed"] is True


def test_normalization_preserves_human_approval_and_role_fields():
    result = normalize_result(
        "continuous_improvement",
        {"findings": ["gap"], "recommendations": ["review mapping"]},
    )
    assert result["recommendations"] == [
        {
            "message": "review mapping",
            "requiresHumanApproval": True,
            "code": "GROK_CQI_1",
        }
    ]

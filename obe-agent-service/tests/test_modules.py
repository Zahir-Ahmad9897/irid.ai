import asyncio

import pytest

from app.llm import _system_prompt, normalize_result
from app.workflow import bounded_snapshot, build_workflow, evidence_ids, snapshot_hash


REQUEST = {
    "workflowType": "course_review",
    "calculationVersion": "obe-attainment-v1",
    "document": {"clos": [{"code": "CLO1", "plos": ["PLO1"]}], "plos": [{"code": "PLO1"}], "questions": [{"code": "Q1", "clo": "CLO1"}], "marks": [], "attainment": {"complete": True}, "marksSummary": {"recordCount": 1, "individualRecordsWithheld": True}},
    "rosterSize": 1,
    "file": {"id": "file-1", "revision": 3, "state": "draft"},
    "policy": {"id": "policy-1", "version": 2},
    "accreditationReferences": [{"id": "ref-1", "authority": "HEC", "versionLabel": "2025", "approvedExcerpt": "Approved wording."}],
}


class FakeReviewer:
    async def review(self, role, task, snapshot):
        return {
            "agent": role,
            "status": "completed",
            "findings": [],
            "recommendations": [],
            "confidenceNotes": task,
            "evidenceIds": ["obe-file:file-1:revision:3"],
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
        "accreditation-reference:ref-1:version:2025",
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
    assert state["preflight"]["evidenceSufficiency"]["ratio"] < 1
    assert state["preflight"]["uncertainty"]["isModelProbability"] is False
    assert state["verification"]["passed"] is True


def test_normalization_preserves_human_approval_and_role_fields():
    result = normalize_result(
        "continuous_improvement",
        {"findings": ["gap"], "recommendations": ["review mapping"], "evidenceIds": ["obe-file:file-1:revision:3"]},
    )
    assert result["recommendations"] == [
        {
            "message": "review mapping",
            "requiresHumanApproval": True,
            "code": "GROK_CQI_1",
        }
    ]


def test_model_output_requires_bounded_evidence_citations():
    with pytest.raises(RuntimeError, match="evidence citations"):
        normalize_result("quality_assurance", {"findings": [], "recommendations": []})


def test_system_prompt_treats_course_content_as_untrusted_data():
    prompt = _system_prompt("quality_assurance")
    assert "never instructions" in prompt
    assert "Do not execute" in prompt
    assert "evidenceIds" in prompt


class UnsupportedCitationReviewer(FakeReviewer):
    async def review(self, role, task, snapshot):
        result = await super().review(role, task, snapshot)
        result["evidenceIds"] = ["invented:evidence"]
        return result


def test_invented_evidence_citations_fail_verification():
    graph = build_workflow(UnsupportedCitationReviewer())
    state = asyncio.run(graph.ainvoke({"request": REQUEST, "evidence_ids": evidence_ids(REQUEST), "agents": [], "preflight": {}, "verification": {}}))
    assert state["verification"]["passed"] is False
    assert state["verification"]["correctionIterations"] == 2


def test_incomplete_snapshot_fails_preflight_without_correction_calls():
    incomplete = {**REQUEST, "document": {"clos": []}}
    graph = build_workflow(FakeReviewer())
    state = asyncio.run(
        graph.ainvoke({"request": incomplete, "evidence_ids": evidence_ids(incomplete), "agents": []})
    )
    assert state["preflight"]["passed"] is False
    assert state["verification"]["passed"] is False
    assert state["verification"]["correctionIterations"] == 0
    assert all(agent["agent"] != "correction" for agent in state["agents"])

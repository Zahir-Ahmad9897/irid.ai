"""Bounded LangGraph harness for evidence-grounded, human-reviewed OBE advice."""

import hashlib
import json
from typing import Any, Protocol, TypedDict

from langgraph.graph import END, START, StateGraph


class Reviewer(Protocol):
    async def review(self, role: str, task: str, snapshot: dict[str, Any]) -> dict[str, Any]: ...


class AgentState(TypedDict):
    request: dict[str, Any]
    evidence_ids: list[str]
    agents: list[dict[str, Any]]
    preflight: dict[str, Any]
    verification: dict[str, Any]


def bounded_snapshot(request: dict[str, Any]) -> dict[str, Any]:
    return {
        "workflowType": request["workflowType"],
        "courseFile": {
            "id": request["file"].get("id"),
            "revision": request["file"].get("revision"),
            "state": request["file"].get("state"),
        },
        "policy": request.get("policy"),
        "rosterSize": len(request["roster"]),
        "document": request["document"],
    }


def build_workflow(reviewer: Reviewer):
    async def preflight_node(state: AgentState) -> dict[str, Any]:
        document = state["request"]["document"]
        required = ("clos", "plos", "questions", "marks")
        missing = [key for key in required if not isinstance(document.get(key), list)]
        return {"preflight": {"passed": not missing, "missingFields": missing, "mode": "deterministic"}}

    def specialist_node(role: str, task: str):
        async def node(state: AgentState) -> dict[str, Any]:
            if role == "accreditation" and state["request"]["workflowType"] != "accreditation_review":
                skipped = {
                    "agent": role,
                    "status": "not_requested",
                    "findings": [],
                    "recommendations": [],
                    "gaps": [],
                    "readiness": None,
                    "evidenceIds": state["evidence_ids"],
                }
                return {"agents": [*state["agents"], skipped]}

            snapshot = bounded_snapshot(state["request"])
            snapshot["priorAgentResults"] = state["agents"]
            result = await reviewer.review(role, task, snapshot)
            result["evidenceIds"] = state["evidence_ids"]
            return {"agents": [*state["agents"], result]}

        return node

    async def verification_node(state: AgentState) -> dict[str, Any]:
        evidence = set(state["evidence_ids"])
        unsupported = []
        contradictions = []
        for result in state["agents"]:
            cited = set(result.get("evidenceIds", []))
            if not cited.issubset(evidence):
                unsupported.append(result.get("agent", "unknown"))
            if result.get("readiness") == "ready_for_human_review" and result.get("gaps"):
                contradictions.append("Accreditation readiness conflicts with reported gaps.")
        return {"verification": {
            "passed": state["preflight"]["passed"] and not unsupported and not contradictions,
            "unsupportedAgents": unsupported,
            "contradictions": contradictions,
            "requiresHumanReview": True,
            "correctionIterations": state.get("verification", {}).get("correctionIterations", 0),
            "maxCorrectionIterations": 2,
        }}

    async def correction_node(state: AgentState) -> dict[str, Any]:
        iteration = state["verification"]["correctionIterations"] + 1
        snapshot = bounded_snapshot(state["request"])
        snapshot["verificationFailures"] = state["verification"]
        snapshot["priorAgentResults"] = state["agents"]
        result = await reviewer.review("correction", "Correct only unsupported or contradictory claims. Do not add new facts.", snapshot)
        result["evidenceIds"] = state["evidence_ids"]
        unsupported = set(state["verification"].get("unsupportedAgents", []))
        retained = [agent for agent in state["agents"] if agent.get("agent") not in unsupported]
        if state["verification"].get("contradictions"):
            retained = [agent for agent in retained if agent.get("agent") != "accreditation"]
        return {"agents": [*retained, result], "verification": {**state["verification"], "correctionIterations": iteration}}

    def after_verification(state: AgentState) -> str:
        if not state["preflight"]["passed"]:
            return "end"
        if state["verification"]["passed"] or state["verification"]["correctionIterations"] >= state["verification"]["maxCorrectionIterations"]:
            return "end"
        return "correct"

    builder = StateGraph(AgentState)
    builder.add_node("preflight", preflight_node)
    builder.add_node("evidence", specialist_node("evidence", "Identify authoritative evidence, cite only supplied evidence IDs, and report missing evidence or provenance risks."))
    builder.add_node("quality_assurance", specialist_node("quality_assurance", "Check CLO/PLO mappings, assessment completeness, internal consistency, and unsupported claims."))
    builder.add_node("continuous_improvement", specialist_node("continuous_improvement", "Propose bounded CQI actions for weak outcomes without changing academic records."))
    builder.add_node("accreditation", specialist_node("accreditation", "Assess evidence readiness only. Do not claim HEC or PEC certification."))
    builder.add_node("verification", verification_node)
    builder.add_node("correction", correction_node)
    builder.add_edge(START, "preflight")
    builder.add_edge("preflight", "evidence")
    builder.add_edge("evidence", "quality_assurance")
    builder.add_edge("quality_assurance", "continuous_improvement")
    builder.add_edge("continuous_improvement", "accreditation")
    builder.add_edge("accreditation", "verification")
    builder.add_conditional_edges("verification", after_verification, {"end": END, "correct": "correction"})
    builder.add_edge("correction", "verification")
    return builder.compile()


def evidence_ids(request: dict[str, Any]) -> list[str]:
    file = request["file"]
    identifiers = [f"obe-file:{file.get('id')}:revision:{file.get('revision')}"]
    policy = request.get("policy") or {}
    if policy.get("id"):
        identifiers.append(f"policy:{policy['id']}:version:{policy.get('version')}")
    return identifiers


def snapshot_hash(request: dict[str, Any]) -> str:
    payload = json.dumps(bounded_snapshot(request), sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()

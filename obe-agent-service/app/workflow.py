"""LangGraph orchestration for governed OBE specialist reviews."""

from typing import Any, Protocol, TypedDict

from langgraph.graph import END, START, StateGraph


class Reviewer(Protocol):
    async def review(self, role: str, task: str, snapshot: dict[str, Any]) -> dict[str, Any]: ...


class AgentState(TypedDict):
    request: dict[str, Any]
    evidence_ids: list[str]
    agents: list[dict[str, Any]]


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

    builder = StateGraph(AgentState)
    builder.add_node("evidence", specialist_node("evidence", "Identify the authoritative evidence, missing evidence, and provenance risks."))
    builder.add_node("quality_assurance", specialist_node("quality_assurance", "Check CLO/PLO mappings, assessment completeness, internal consistency, and unsupported claims."))
    builder.add_node("continuous_improvement", specialist_node("continuous_improvement", "Propose bounded CQI actions for weak outcomes without changing academic records."))
    builder.add_node("accreditation", specialist_node("accreditation", "Assess evidence readiness only. Do not claim HEC or PEC certification."))
    builder.add_edge(START, "evidence")
    builder.add_edge("evidence", "quality_assurance")
    builder.add_edge("quality_assurance", "continuous_improvement")
    builder.add_edge("continuous_improvement", "accreditation")
    builder.add_edge("accreditation", END)
    return builder.compile()


def evidence_ids(request: dict[str, Any]) -> list[str]:
    file = request["file"]
    identifiers = [f"obe-file:{file.get('id')}:revision:{file.get('revision')}"]
    policy = request.get("policy") or {}
    if policy.get("id"):
        identifiers.append(f"policy:{policy['id']}:version:{policy.get('version')}")
    return identifiers

"""FastAPI composition root and HTTP route adapter."""

from datetime import datetime, timezone
from typing import Any

from fastapi import Depends, FastAPI, HTTPException

from app.config import Settings
from app.llm import GovernedLLM
from app.schemas import WorkflowRequest
from app.security import internal_secret_guard
from app.workflow import build_workflow, evidence_ids, snapshot_hash


def create_app(settings: Settings) -> FastAPI:
    app = FastAPI(title="irid.ai governed OBE agent service", version=settings.agent_version)
    graph = build_workflow(GovernedLLM(settings))
    require_internal_secret = internal_secret_guard(settings.shared_secret)

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {
            "status": "healthy",
            "graph": "langgraph",
            "modelConfigured": settings.model_configured,
            "version": settings.agent_version,
            "promptVersion": settings.prompt_version,
        }

    @app.post("/v1/obe/workflows", dependencies=[Depends(require_internal_secret)])
    async def run_workflow(body: WorkflowRequest) -> dict[str, Any]:
        if body.workflowType not in {"course_review", "accreditation_review"}:
            raise HTTPException(status_code=400, detail="Unsupported OBE workflow type.")

        request = body.model_dump()
        try:
            state = await graph.ainvoke(
                {"request": request, "evidence_ids": evidence_ids(request), "agents": [], "preflight": {}, "verification": {}}
            )
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

        agents = state["agents"]
        return {
            "version": settings.agent_version,
            "orchestrator": "langgraph",
            "modelProvider": settings.llm_provider,
            "model": settings.llm_model,
            "promptVersion": settings.prompt_version,
            "calculationVersion": body.calculationVersion,
            "policyVersion": body.policy.get("version") if body.policy else None,
            "workflowType": body.workflowType,
            "generatedAt": datetime.now(timezone.utc).isoformat(),
            "inputHash": snapshot_hash(request),
            "preflight": state["preflight"],
            "verification": state["verification"],
            "agents": agents,
            "summary": {
                "findingCount": sum(len(agent["findings"]) for agent in agents),
                "recommendationCount": sum(len(agent["recommendations"]) for agent in agents),
                "requiresHumanApproval": True,
                "verified": state["verification"]["passed"],
            },
        }

    return app

"""Read-only historical processing runs; legacy execution is retired."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request

from app.domain.pipeline import PipelineRunPage, PipelineRunState
from app.repositories.pipeline import PipelineRepository

router = APIRouter(prefix="/api/v1/pipeline", tags=["processing history"])


def repository(request: Request) -> PipelineRepository:
    return PipelineRepository(request.app.state.sessions)


Repository = Annotated[PipelineRepository, Depends(repository)]


@router.get("/runs", response_model=PipelineRunPage)
def list_pipeline_runs(
    repo: Repository,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
) -> PipelineRunPage:
    return repo.list_runs(page=page, page_size=page_size)


@router.get("/runs/{run_id}", response_model=PipelineRunState)
def get_pipeline_run(run_id: int, repo: Repository) -> PipelineRunState:
    return repo.get_run(run_id)

import logging

from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from backend.investigation import router as investigation_router
from backend.schemas import ErrorResponse
from services.errors import InvestigationAlreadyExists, InvestigationNotFound


logger = logging.getLogger(__name__)

app = FastAPI(
    title="Nodin API",
    description="Локальный API для расследования доменов и поиска общих сущностей",
    responses={500: {"model": ErrorResponse, "description": "Внутренняя ошибка сервера"}},
)

app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])

LOCAL_ORIGINS = {
    f"http://{host}:{port}"
    for host in ("localhost", "127.0.0.1")
    for port in (3000, 8000, 5173, 4173)
}


@app.middleware("http")
async def check_origin(request: Request, call_next):
    origin = request.headers.get("origin")
    if request.method not in ("GET", "HEAD", "OPTIONS") and origin is not None and origin not in LOCAL_ORIGINS:
        return JSONResponse(status_code=403, content={"detail": "Недопустимый Origin"})
    return await call_next(request)


app.include_router(investigation_router, prefix="/api")


@app.exception_handler(InvestigationNotFound)
async def not_found_handler(request: Request, exc: InvestigationNotFound):
    return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"detail": str(exc)})


@app.exception_handler(InvestigationAlreadyExists)
async def conflict_handler(request: Request, exc: InvestigationAlreadyExists):
    return JSONResponse(status_code=status.HTTP_409_CONFLICT, content={"detail": str(exc)})


@app.exception_handler(Exception)
async def unexpected_error_handler(request: Request, exc: Exception):
    logger.error("Ошибка %s %s", request.method, request.url.path, exc_info=exc)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "Внутренняя ошибка сервера"},
    )

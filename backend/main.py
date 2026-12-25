

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.investigation import router as investigation_router
from backend.main_page import router as main_router

app = FastAPI(title="DNS Graph API")

api_router = APIRouter(prefix="/api")
api_router.include_router(main_router)
api_router.include_router(investigation_router, prefix="/investigations")


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


app.include_router(api_router)


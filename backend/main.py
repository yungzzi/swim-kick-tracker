import json
import sqlite3
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import auth, service
from .config import ROOT, Settings
from .database import Database, read_records
from .schemas import (LOCAL_TZ, ClearMutation, Credentials, ImportCommit, ImportPreview,
                      Mutation, RecordMutation)
from .security import SecurityMiddleware


def create_app(settings=None):
    settings = settings or Settings.from_env()
    database = Database(settings)

    @asynccontextmanager
    async def lifespan(app):
        database.initialize()
        yield

    app = FastAPI(title="Swim Kick Tracker", version="3.0.0", lifespan=lifespan,
                  docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings, app.state.database = settings, database
    router = APIRouter(prefix=settings.base_path)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=[urlsplit(settings.public_url).hostname])
    app.add_middleware(SecurityMiddleware, settings=settings)

    @app.exception_handler(ValueError)
    async def invalid_value(request, error):
        return JSONResponse({"detail": str(error)}, status_code=422)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request, error):
        # Never echo password/request contents in validation responses or logs.
        return JSONResponse({"detail": "输入格式不正确：请核对字段、距离精度和日期时间"}, status_code=422)

    @app.exception_handler(service.Conflict)
    async def conflict(request, error):
        return JSONResponse({"detail": str(error)}, status_code=409)

    @app.exception_handler(service.MissingRecord)
    async def missing(request, error):
        return JSONResponse({"detail": str(error)}, status_code=404)

    @app.exception_handler(sqlite3.OperationalError)
    @app.exception_handler(OSError)
    async def database_unavailable(request, error):
        return JSONResponse({"detail": "数据库暂时不可用，未确认保存，请稍后刷新核对"}, status_code=503)

    def session(request: Request):
        return auth.require_session(request)

    @router.get("/api/health")
    def health():
        with database.transaction() as connection:
            connection.execute("SELECT revision FROM metadata WHERE id=1").fetchone()
        return {"status": "ok", "version": "3.0.0"}

    @router.post("/api/login")
    def login(credentials: Credentials, request: Request, response: Response):
        token, details = auth.login(database, credentials.username, credentials.password,
                                   request.client.host if request.client else "unknown")
        response.set_cookie(settings.cookie_name, token, max_age=settings.session_days * 86400,
                            httponly=True, secure=settings.secure, samesite="strict", path="/")
        return details

    @router.get("/api/session")
    def current_session(current=Depends(session)):
        return {key: current[key] for key in ("username", "csrf_token", "expires_at")}

    @router.post("/api/logout")
    def logout(response: Response, current=Depends(session)):
        with database.transaction(write=True) as connection:
            connection.execute("DELETE FROM sessions WHERE token_hash=?", (current["token_hash"],))
        response.delete_cookie(settings.cookie_name, httponly=True, secure=settings.secure,
                               samesite="strict", path="/")
        return {"ok": True}

    @router.get("/api/state")
    def get_state(group_by: Literal["all", "day", "week", "month", "year"] = "all",
                  current=Depends(session)):
        with database.transaction() as connection:
            return service.state(connection, group_by)

    @router.post("/api/records", status_code=201)
    def add_record(body: RecordMutation, current=Depends(session)):
        if "id" not in body.record.model_fields_set:
            body.record.id = body.request_id
        return service.mutate(database, body, "新增记录", body.record.stored())

    @router.put("/api/records/{record_id}")
    def edit_record(record_id: str, body: RecordMutation, current=Depends(session)):
        body.record.id = record_id
        return service.mutate(database, body, "编辑记录", body.record.stored(), record_id)

    @router.delete("/api/records/{record_id}")
    def delete_record(record_id: str, body: Mutation, current=Depends(session)):
        return service.mutate(database, body, "删除记录", record_id=record_id)

    @router.post("/api/clear")
    def clear(body: ClearMutation, current=Depends(session)):
        database.backup("before-clear")
        return service.mutate(database, body, "清空记录")

    @router.post("/api/undo")
    def undo(body: Mutation, current=Depends(session)):
        return service.mutate(database, body, "撤销")

    @router.post("/api/import/preview")
    def preview(body: ImportPreview, current=Depends(session)):
        try:
            _, details = service.import_document(body.document)
        except (KeyError, TypeError, ArithmeticError) as error:
            raise HTTPException(422, "备份记录字段缺失或数值无效") from error
        with database.transaction() as connection:
            details["revision"] = connection.execute("SELECT revision FROM metadata WHERE id=1").fetchone()[0]
            details["current"] = service.totals(read_records(connection))
        return details

    @router.post("/api/import")
    def import_records(body: ImportCommit, current=Depends(session)):
        try:
            records, details = service.import_document(body.document)
        except (KeyError, TypeError, ArithmeticError) as error:
            raise HTTPException(422, "备份记录字段缺失或数值无效") from error
        if details["preview_hash"] != body.preview_hash:
            raise HTTPException(409, "导入内容与预览不一致，请重新预览")
        database.backup("before-import")
        return service.mutate(database, body, "导入数据", records)

    @router.get("/api/export")
    def export(current=Depends(session)):
        with database.transaction() as connection:
            payload = {"app": "swim_kick_counter", "version": 2, "timezone": "Asia/Shanghai",
                       "exportedAt": datetime.now(LOCAL_TZ).isoformat(timespec="seconds"),
                       "records": [service.exported_record(r) for r in read_records(connection)]}
        name = f"swim-data-backup-{datetime.now(LOCAL_TZ):%Y-%m-%d}.json"
        return Response(json.dumps(payload, ensure_ascii=False, indent=2), media_type="application/json",
                        headers={"Content-Disposition": f'attachment; filename="{name}"'})

    @router.get("/")
    def index():
        return FileResponse(ROOT / "frontend" / "index.html")

    app.include_router(router)
    if (ROOT / "frontend" / "assets").exists():
        app.mount(settings.base_path + "/assets", StaticFiles(directory=ROOT / "frontend" / "assets"), name="assets")
    return app


app = create_app()

import hashlib
import secrets
import time

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import HTTPException

PASSWORDS = PasswordHasher()


def token_hash(value):
    return hashlib.sha256(value.encode()).hexdigest()


def login(database, username, password, client):
    now = int(time.time())
    with database.transaction(write=True) as connection:
        connection.execute("DELETE FROM login_attempts WHERE attempted_at<?", (now - 900,))
        attempts = connection.execute("SELECT COUNT(*) FROM login_attempts WHERE client=?", (client,)).fetchone()[0]
        if attempts >= 10:
            raise HTTPException(429, "尝试次数过多，请在 15 分钟后重试", headers={"Retry-After": "900"})
        connection.execute("INSERT INTO login_attempts VALUES(?,?)", (client, now))
        user = connection.execute("SELECT * FROM users WHERE id=1").fetchone()
    if not user:
        raise HTTPException(503, "尚未初始化账号，请由管理员在服务器创建账号")
    try:
        valid = PASSWORDS.verify(user["password_hash"], password)
    except VerificationError:
        valid = False
    if not valid or not secrets.compare_digest(user["username"].encode(), username.encode()):
        raise HTTPException(401, "账号或密码不正确")
    token = secrets.token_urlsafe(32)
    csrf = secrets.token_urlsafe(32)
    expiry = now + database.settings.session_days * 86400
    with database.transaction(write=True) as connection:
        # Password reset may have happened while the expensive hash was being verified.
        current = connection.execute("SELECT password_hash FROM users WHERE id=1").fetchone()
        if current[0] != user["password_hash"]:
            raise HTTPException(401, "账号已更新，请重新登录")
        connection.execute("DELETE FROM sessions WHERE expires_at<=?", (now,))
        connection.execute("INSERT INTO sessions VALUES(?,1,?,?)", (token_hash(token), csrf, expiry))
        connection.execute("DELETE FROM login_attempts WHERE client=?", (client,))
    return token, {"username": user["username"], "csrf_token": csrf, "expires_at": expiry}


def require_session(request):
    settings = request.app.state.settings
    token = request.cookies.get(settings.cookie_name, "")
    if not token or len(token) > 128:
        raise HTTPException(401, "请先登录")
    with request.app.state.database.transaction() as connection:
        session = connection.execute(
            "SELECT sessions.*,users.username FROM sessions JOIN users ON users.id=sessions.user_id "
            "WHERE token_hash=? AND expires_at>?", (token_hash(token), int(time.time())),
        ).fetchone()
    if not session:
        raise HTTPException(401, "登录已过期，请重新登录")
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        received = request.headers.get("x-csrf-token", "")
        if not secrets.compare_digest(received.encode(), session["csrf_token"].encode()):
            raise HTTPException(403, "请求验证失败，请刷新后重试")
    return dict(session)

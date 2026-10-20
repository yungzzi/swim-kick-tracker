import pytest
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app
from backend.manage import set_owner

PASSWORD = "test-password-12345"


@pytest.fixture
def client(tmp_path):
    settings = Settings(tmp_path / "data")
    app = create_app(settings)
    with TestClient(app, base_url=settings.public_url) as client:
        set_owner(app.state.database, "owner", PASSWORD)
        client.headers["Origin"] = settings.public_url
        yield client


@pytest.fixture
def logged(client):
    response = client.post("/api/login", json={"username": "owner", "password": PASSWORD})
    assert response.status_code == 200
    client.headers["X-CSRF-Token"] = response.json()["csrf_token"]
    return client

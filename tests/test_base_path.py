from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app
from backend.manage import set_owner


@pytest.mark.parametrize('base_path', ['/', 'swim', '/swim/', '//swim', '/a/../b',
                                      '/a?b', '/a#b', '/a%2fb', '/a b', '/a\\b'])
def test_invalid_base_path_is_rejected(tmp_path, base_path):
    with pytest.raises(ValueError, match='SWIM_BASE_PATH'):
        Settings(tmp_path, base_path=base_path)


@pytest.mark.parametrize('prefix', ['/swim-kick-tracker', '/tools/swim'])
def test_prefixed_routes_keep_authentication_csrf_and_sessions(tmp_path, prefix):
    settings = Settings(tmp_path, 'https://example.test', base_path=prefix)
    app = create_app(settings)
    with TestClient(app, base_url=settings.public_url) as client:
        set_owner(app.state.database, 'owner', 'test-password-12345')
        redirect = client.get(prefix, follow_redirects=False)
        assert redirect.status_code == 307
        assert redirect.headers['location'] == settings.public_url + prefix + '/'
        home = client.get(prefix + '/')
        assert home.status_code == 200
        assert 'href="./assets/app.css"' in home.text
        assert client.get(prefix + '/assets/app.css').status_code == 200
        assert client.get(prefix + '/assets/app.js').status_code == 200
        assert client.get(prefix + '/api/health').json()['status'] == 'ok'
        for route in ('/', '/api/state', '/api/login', '/assets/app.js'):
            assert client.get(route).status_code == 404
        assert client.get(prefix + '/api/state').status_code == 401
        credentials = {'username': 'owner', 'password': 'test-password-12345'}
        assert client.post(prefix + '/api/login', json=credentials).status_code == 403
        client.headers['Origin'] = settings.public_url
        login = client.post(prefix + '/api/login', json=credentials)
        assert login.status_code == 200
        cookie = login.headers['set-cookie']
        assert '__Host-swim_session=' in cookie and 'Path=/' in cookie and 'Secure' in cookie
        assert client.get(prefix + '/api/session').status_code == 200
        body = {'revision': 0, 'request_id': uuid4().hex,
                'record': {'distance': '150', 'datetime': '2026-10-18T10:00'}}
        assert client.post(prefix + '/api/records', json=body).status_code == 403
        client.headers['X-CSRF-Token'] = login.json()['csrf_token']
        assert client.post(prefix + '/api/records', json=body,
                           headers={'Origin': settings.public_url + prefix}).status_code == 403
        assert client.post(prefix + '/api/records', json=body,
                           headers={'Origin': 'https://evil.test'}).status_code == 403
        assert client.get(prefix + '/api/health', headers={'Host': 'evil.test'}).status_code == 400
        assert client.post(prefix + '/api/records', json=body).status_code == 201
        assert client.get(prefix + '/api/export').json()['records'][0]['distance'] == '150.00'
        token = client.cookies.get(settings.cookie_name)
        with TestClient(create_app(settings), base_url=settings.public_url) as restarted:
            restarted.cookies.set(settings.cookie_name, token)
            assert restarted.get(prefix + '/api/state').json()['summary']['distance'] == '150.00'
        assert client.post(prefix + '/api/logout', json={}).status_code == 200
        assert client.get(prefix + '/api/state').status_code == 401


def test_base_path_environment_is_separate_from_origin(tmp_path, monkeypatch):
    monkeypatch.setenv('SWIM_DATA_DIR', str(tmp_path))
    monkeypatch.setenv('SWIM_PUBLIC_URL', 'https://example.test')
    monkeypatch.setenv('SWIM_BASE_PATH', '/swim-kick-tracker')
    settings = Settings.from_env()
    assert settings.base_path == '/swim-kick-tracker'
    assert settings.public_url == 'https://example.test'
    with pytest.raises(ValueError):
        Settings(tmp_path, 'https://example.test/swim-kick-tracker')

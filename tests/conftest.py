import json

import pytest

from backend import config, db, seed, service


@pytest.fixture()
def conn(tmp_path):
    c = db.connect(str(tmp_path / "t.db"))
    db.init_db(c)
    seed.seed(c, config.ROUTE_JSON)
    yield c
    c.close()


@pytest.fixture()
def route(conn):
    return service.load_route(conn, 1)


@pytest.fixture()
def client(tmp_path):
    from fastapi.testclient import TestClient
    from backend.main import create_app
    return TestClient(create_app(str(tmp_path / "api.db")))

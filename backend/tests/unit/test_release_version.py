from app.main import create_app
from app.releases.version import START_VERSION, next_version, parse_version


def test_release_versions_start_at_01_00_00_and_roll_over():
    assert START_VERSION == "01.00.00"
    assert next_version("01.00.00") == "01.00.01"
    assert next_version("01.00.99") == "01.01.00"
    assert next_version("01.01.99") == "01.02.00"
    assert next_version("01.99.99") == "02.00.00"
    assert parse_version("02.00.00") == (2, 0, 0)


def test_release_routes_are_in_openapi():
    paths = create_app().openapi()["paths"]
    assert "/api/v1/releases/current" in paths
    assert "/api/v1/releases/next" in paths

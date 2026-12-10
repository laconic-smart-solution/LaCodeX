"""File API: CRUD, concurrency control and security (traversal, cross-user)."""

import pytest

pytestmark = pytest.mark.integration


async def test_file_lifecycle(client, api):
    u = await api.create_user("files")
    p = await api.project(u)
    h, pid = u["headers"], p["id"]

    r = await client.post("/files", json={"project_id": pid, "path": "src/app.py", "content": "print(1)\n"}, headers=h)
    assert r.status_code == 201, r.text
    etag = r.json()["etag"]
    assert (await client.post("/files", json={"project_id": pid, "path": "src/app.py"}, headers=h)).status_code == 409
    assert (await client.post("/files", json={"project_id": pid, "path": "docs", "type": "directory"},
                              headers=h)).status_code == 201

    read = (await client.get("/files/content", params={"project_id": pid, "path": "src/app.py"}, headers=h)).json()
    assert read["content"] == "print(1)\n" and read["etag"] == etag

    ok = await client.put("/files/content", json={"project_id": pid, "path": "src/app.py", "content": "print(2)\n",
                                                  "if_match": etag}, headers=h)
    assert ok.status_code == 200
    stale = await client.put("/files/content", json={"project_id": pid, "path": "src/app.py", "content": "x",
                                                     "if_match": etag}, headers=h)
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "ETAG_MISMATCH"

    tree = (await client.get("/files/tree", params={"project_id": pid}, headers=h)).json()
    names = [c["name"] for c in tree["root"]["children"]]
    assert names == ["docs", "src"]

    found = (await client.get("/files/search", params={"project_id": pid, "q": "print"}, headers=h)).json()
    assert found["results"][0]["path"] == "src/app.py" and found["results"][0]["line"] == 1

    up = await client.post("/files/upload", data={"project_id": pid, "directory": "docs"},
                           files={"file": ("readme.md", b"# hi", "text/markdown")}, headers=h)
    assert up.status_code == 201 and up.json()["path"] == "docs/readme.md"
    dl = await client.get("/files/download", params={"project_id": pid, "path": "docs/readme.md"}, headers=h)
    assert dl.content == b"# hi"

    mv = await client.post("/files/rename", json={"project_id": pid, "from_path": "docs/readme.md",
                                                  "to_path": "README.md"}, headers=h)
    assert mv.status_code == 200 and mv.json()["path"] == "README.md"
    assert (await client.delete("/files", params={"project_id": pid, "path": "src"}, headers=h)).status_code == 409
    assert (await client.delete("/files", params={"project_id": pid, "path": "src", "recursive": True},
                                headers=h)).status_code == 204
    meta = await client.get("/files/metadata", params={"project_id": pid, "path": "src/app.py"}, headers=h)
    assert meta.status_code == 400


async def test_binary_and_large_files(client, api, container):
    u = await api.create_user("bin")
    p = await api.project(u)
    up = await client.post("/files/upload", data={"project_id": p["id"]},
                           files={"file": ("img.bin", b"\x00\x01\x02", "application/octet-stream")}, headers=u["headers"])
    assert up.status_code == 201
    r = await client.get("/files/content", params={"project_id": p["id"], "path": "img.bin"}, headers=u["headers"])
    assert r.status_code == 422 and r.json()["error"]["code"] == "BINARY_FILE"


@pytest.mark.parametrize("path", [
    "../../../Windows/win.ini", "..\\..\\secret", "C:\\Windows\\win.ini", "/etc/passwd", "\\\\host\\share",
    "a/../../b", "CON", "file.txt:hidden", "../dev-other/projects/x/a.txt",
])
async def test_path_traversal_rejected(client, api, path):
    u = await api.create_user("trav")
    p = await api.project(u)
    for method, kwargs in [
        ("get", {"url": "/files/content", "params": {"project_id": p["id"], "path": path}}),
        ("put", {"url": "/files/content", "json": {"project_id": p["id"], "path": path, "content": "x"}}),
        ("get", {"url": "/files/download", "params": {"project_id": p["id"], "path": path}}),
        ("delete", {"url": "/files", "params": {"project_id": p["id"], "path": path}}),
    ]:
        r = await getattr(client, method)(headers=u["headers"], **kwargs)
        assert r.status_code == 400, (method, path, r.text)
        assert r.json()["error"]["code"] == "INVALID_PATH"


async def test_cannot_touch_other_users_files(client, api, container):
    victim = await api.create_user("victim")
    attacker = await api.create_user("attacker")
    vp = await api.project(victim, "Secret")
    await client.put("/files/content", json={"project_id": vp["id"], "path": "creds.txt", "content": "top secret"},
                     headers=victim["headers"])
    # Using the victim's project id with the attacker's token is rejected as not found.
    for r in [
        await client.get("/files/content", params={"project_id": vp["id"], "path": "creds.txt"},
                         headers=attacker["headers"]),
        await client.get("/files/tree", params={"project_id": vp["id"]}, headers=attacker["headers"]),
        await client.put("/files/content", json={"project_id": vp["id"], "path": "x", "content": "y"},
                         headers=attacker["headers"]),
    ]:
        assert r.status_code == 404
    # Reaching across workspaces from the attacker's own project fails the path checks.
    ap = await api.project(attacker)
    r = await client.get("/files/content", headers=attacker["headers"],
                         params={"project_id": ap["id"], "path": "../../../dev-victim/projects/secret/creds.txt"})
    assert r.status_code == 400

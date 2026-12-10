import os
import subprocess
import sys

import pytest

from app.core.errors import PathSecurityError
from app.security.paths import SandboxPath


@pytest.fixture
def sandbox(tmp_path):
    root = tmp_path / "ws" / "projects" / "demo"
    root.mkdir(parents=True)
    (root / "src").mkdir()
    (root / "src" / "a.py").write_text("x = 1")
    (tmp_path / "ws" / "secret.txt").write_text("secret")
    return SandboxPath(root)


@pytest.mark.parametrize("good", ["src/a.py", "src\\a.py", "./src/a.py", "src//a.py", "new/dir/file.txt", ""])
def test_valid_relative_paths(sandbox, good):
    p = sandbox.resolve(good)
    assert str(p).startswith(str(sandbox.root))


@pytest.mark.parametrize("bad", [
    "../secret.txt", "src/../../secret.txt", "..\\secret.txt", "src/..",
    "C:\\Windows\\System32\\drivers\\etc\\hosts", "C:/Windows", "/etc/passwd", "\\\\server\\share\\x",
    "//server/share", "c:relative", "src/a.py:stream", "CON", "nul.txt", "src/COM1", "LPT9.log",
    "bad\x00name", "trailing.", "trailing ", "a<b", "x" * 300,
])
def test_rejects_unsafe_paths(sandbox, bad):
    with pytest.raises(PathSecurityError):
        sandbox.resolve(bad)


def test_must_exist(sandbox):
    with pytest.raises(PathSecurityError):
        sandbox.resolve("missing.txt", must_exist=True)


@pytest.mark.skipif(sys.platform != "win32", reason="junctions are Windows-only")
def test_junction_escape_is_blocked(sandbox, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "data.txt").write_text("nope")
    link = sandbox.root / "escape"
    subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(outside)], check=True, capture_output=True)
    with pytest.raises(PathSecurityError):
        sandbox.resolve("escape/data.txt")


def test_symlink_inside_is_blocked(sandbox):
    link = sandbox.root / "link.py"
    try:
        os.symlink(sandbox.root / "src" / "a.py", link)
    except OSError:
        pytest.skip("symlink creation not permitted")
    with pytest.raises(PathSecurityError):
        sandbox.resolve("link.py")


@pytest.mark.skipif(sys.platform != "win32", reason="Windows MAX_PATH behaviour")
def test_os_path_reaches_files_beyond_max_path(tmp_path):
    from app.claude.sessions import EXTENDED_PREFIX, os_path

    deep = tmp_path
    while len(str(deep)) < 280:
        deep = deep / ("d" * 40)
    target = os_path(deep / "t.jsonl")
    assert str(target).startswith(EXTENDED_PREFIX)
    os.makedirs(target.parent, exist_ok=True)
    target.write_text("x")
    assert os_path(deep / "t.jsonl").is_file()
    assert os_path(tmp_path / "short") == tmp_path / "short"

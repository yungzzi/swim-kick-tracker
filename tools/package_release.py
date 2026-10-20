"""Create a server-only archive. Explicit allowlist excludes history, data and local secrets."""
import argparse
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FILES = ("README.md", "使用说明.md", "requirements.txt", "requirements.lock", ".env.example")
DIRECTORIES = ("backend", "frontend", "deploy", "docs")


def package(destination):
    destination = Path(destination).resolve()
    destination.parent.mkdir(parents=True, exist_ok=True)
    sources = [ROOT / name for name in FILES]
    for directory in DIRECTORIES:
        sources.extend(path for path in (ROOT / directory).rglob("*")
                       if path.is_file() and "__pycache__" not in path.parts
                       and path.suffix not in (".pyc", ".pyo"))
    for source in sources:
        if source.is_symlink() or not source.resolve().is_relative_to(ROOT):
            raise ValueError("发布来源包含工作区外路径或符号链接")
        if not source.is_file():
            raise ValueError(f"缺少发布文件：{source.relative_to(ROOT)}")
    with tarfile.open(destination, "w:gz") as archive:
        for source in sorted(set(sources)):
            info = archive.gettarinfo(str(source), arcname=source.relative_to(ROOT).as_posix())
            info.uid = info.gid = 0
            info.uname = info.gname = "root"
            info.mode = 0o644
            with source.open("rb") as handle:
                archive.addfile(info, handle)
    return destination


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path,
                        default=ROOT / "artifacts" / "swim-kick-tracker-3.0.0.tar.gz")
    print(package(parser.parse_args().output))

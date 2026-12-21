"""Verify and expand the two upstream trees offline. Never execute upstream code."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import tarfile
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent
ARCHIVE = ROOT / "freefall-sources.tar.gz"
DEST = ROOT / "local"
MANIFEST = json.loads((ROOT / "manifest.json").read_text())


def git_object(kind, content):
    header = f"{kind} {len(content)}\0".encode()
    return hashlib.sha1(header + content).digest()


def tree(directory):
    entries = []
    for item in directory.iterdir():
        if item.is_symlink():
            raise ValueError(f"unexpected link: {item}")
        name = item.name.encode()
        if item.is_dir():
            mode, digest, key = b"40000", tree(item), name + b"/"
        elif item.is_file():
            mode = b"100755" if item.stat().st_mode & 0o111 else b"100644"
            digest, key = git_object("blob", item.read_bytes()), name
        else:
            raise ValueError(item)
        entries.append((key, mode + b" " + name + b"\0" + digest))
    return git_object("tree", b"".join(data for _, data in sorted(entries)))


def check(folder):
    for pin, v in MANIFEST["versions"].items():
        root = folder / pin
        count = sum(p.is_file() for p in root.rglob("*"))
        if count != v["files"] or tree(root).hex() != v["tree"]:
            raise ValueError(f"{pin}: snapshot differs from the manifest")
        print(pin, count, "files,", v["tree"])


def extract(folder):
    files = {}
    with tarfile.open(ARCHIVE, "r:gz") as source:
        for member in source:
            path = PurePosixPath(member.name)
            if (path.is_absolute() or len(path.parts) < 2 or ".." in path.parts
                    or ".git" in path.parts or path.parts[0] not in MANIFEST["versions"]):
                raise ValueError(member.name)
            if member.isfile():
                data = source.extractfile(member).read()
            elif member.islnk() and member.linkname in files:
                data = files[member.linkname]
            else:
                raise ValueError(member.name)
            files[member.name] = data
            target = folder / path
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("xb") as out:
                out.write(data)
            target.chmod(0o755 if member.mode & 0o111 else 0o644)


def local_index():
    """Give readers a clickable offline copy of just the code map."""
    source = (ROOT / "README.md").read_text()
    links = source.split("| 问题 |", 1)[1].split("## 与已编入", 1)[0]
    prefix = "https://github.com/walidboulanouar/freefall/blob/"
    for pin, v in MANIFEST["versions"].items():
        links = links.replace(prefix + v["commit"] + "/", pin + "/")
    for path in re.findall(r"\]\(([^)#]+)", links):
        if not (DEST / path).is_file():
            raise ValueError(path)
    intro = ("# Freefall 离线源码导航\n\n[版本与核对说明](../README.md) · "
             "[67d3757](67d3757/README.md) · [8fc22dd](8fc22dd/README.md)\n\n"
             "下表直接打开本机 67d3757 的源码。行号对应此快照。\n\n| 问题 |")
    (DEST / "README.md").write_text(intro + links.rstrip() + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["expand", "verify"])
    args = parser.parse_args()
    if hashlib.sha256(ARCHIVE.read_bytes()).hexdigest() != MANIFEST["sha256"]:
        raise ValueError("Archive checksum mismatch")
    if args.command == "expand" and not DEST.exists():
        with TemporaryDirectory(dir=ROOT) as tmp:
            folder = Path(tmp) / "trees"
            extract(folder)
            check(folder)
            folder.rename(DEST)
    else:
        check(DEST)
    if args.command == "expand":
        local_index()

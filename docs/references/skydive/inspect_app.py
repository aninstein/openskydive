"""Offline ARM64 reference for the pinned Skydive build. Does not run the app."""
from pathlib import Path
from tempfile import TemporaryDirectory
from bisect import bisect_right
import argparse
import hashlib
import json
import plistlib
import re
import shutil
import subprocess
import sys

HERE = Path(__file__).resolve().parent
LOCAL = HERE / "local"
VERSION = "26.1217.1002610"
BINARIES = {
    "Skydive": ("MacOS/Skydive", "E019DD73-15A3-34E9-A16D-E2254CE0B79A"),
    "SkydiveHelper": ("SharedSupport/SkydiveHelper.app/Contents/MacOS/SkydiveHelper", "A6953819-B25A-3DA1-9AB1-45D3785FF613"),
    "LiveKitWebRTC": ("Frameworks/LiveKitWebRTC.framework/Versions/A/LiveKitWebRTC", "15DB18B4-2AF6-A7E9-95C7-6F75FABD257A"),
}


def run(*args):
    return subprocess.check_output(args, text=True)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def index(path, target, name):
    desc = run("otool", "-l", path)
    text = re.search(r"sectname __text\s+segname __TEXT\s+addr (\S+)\s+size (\S+)", desc)
    base, size = (int(x, 16) for x in text.groups())
    cmd = ["xcrun", "llvm-objdump", "--macho"]
    starts = [int(x, 16) for x in run(*cmd, "--function-starts=addrs", path).splitlines()
              if re.fullmatch(r"[\da-fA-F]+", x) and base <= int(x, 16) < base + size]
    if not starts or sorted(set(starts)) != starts:
        raise ValueError("unexpected LC_FUNCTION_STARTS")
    out = target / (name + ".asm")
    rows = []
    count = unknown = 0
    with out.open("wb") as f:
        subprocess.run([*cmd, "--disassemble", "--disassemble-zeroes", "--no-show-raw-insn",
                        path.name], cwd=path.parent, stdout=f, check=True)
    with out.open("rb") as f:
        offset = 0
        for line_no, line in enumerate(f, 1):
            raw = line.partition(b":")[0].strip()
            if len(raw) <= 16 and re.fullmatch(rb"[0-9a-fA-F]+", raw):
                addr = int(raw, 16)
                if addr != base + count * 4:
                    raise ValueError(f"{name} discontinuity at {addr:x}, expected {base+count*4:x}")
                if len(rows) < len(starts) and addr == starts[len(rows)]:
                    rows.append((addr, line_no, offset))
                count += 1
                unknown += int(b"<unknown>" in line or b".long\t" in line)
            offset += len(line)
    if count * 4 != size or len(rows) != len(starts):
        raise ValueError(f"incomplete __text or function index in {name}")
    with (target / (name + ".tsv")).open("w") as table:
        table.write("start_hex\tend_exclusive_hex\tfirst_line\tbyte_offset\tend_offset\n")
        for (addr, num, start), (end, _, stop) in zip(rows, rows[1:] + [(base+size, 0, offset)]):
            table.write(f"{addr:x}\t{end:x}\t{num}\t{start}\t{stop}\n")
    return dict(start=hex(base), endExclusive=hex(base + size), textBytes=size,
                slots=count, unknownMarkers=unknown, functionStarts=len(starts),
                sha256=sha(path), assemblySha256=sha(out))


def build(app):
    root = app.expanduser().resolve() / "Contents"
    version = plistlib.loads((root / "Info.plist").read_bytes())["CFBundleShortVersionString"]
    if version != VERSION:
        raise ValueError("Unrecognized release. Revalidate evidence and addresses before refreshing.")
    if LOCAL.exists():
        raise SystemExit("local/ exists. Use verify or move the old copy before refreshing.")
    report = {"version": version, "binaries": {}, "shaders": {}}
    with TemporaryDirectory() as tmp:
        target = Path(tmp) / "local"
        target.mkdir(mode=0o700)
        for name, (relative, uuid) in BINARIES.items():
            src = root / relative
            if uuid not in run("xcrun", "dwarfdump", "--uuid", src):
                raise ValueError(f"UUID mismatch for {name}")
            info = index(src, target, name)
            report["binaries"][name] = dict(uuid=uuid, **info)
            print(name, info["slots"], info["functionStarts"], flush=True)
        for shader in sorted((root / "Resources").rglob("*.metal")):
            shutil.copyfile(shader, target / shader.name)
            report["shaders"][shader.name] = sha(shader)
        with (target / "Skydive.objc.txt").open("wb") as f:
            subprocess.run(["xcrun", "llvm-objdump", "--macho", "--objc-meta-data", "Skydive"],
                           cwd=root / "MacOS", check=True, stdout=f)
        (target / "manifest.json").write_text(json.dumps(report, indent=2) + "\n")
        verify(target)
        excerpts(target)
        shutil.move(str(target), LOCAL)


def excerpts(folder):
    """Index complete LC_FUNCTION_STARTS intervals touched by the evidence."""
    directory = folder / "paths"
    directory.mkdir(exist_ok=True)
    rows = [row.split("\t") for row in (folder / "Skydive.tsv").read_text().splitlines()[1:]]
    starts = [int(row[0], 16) for row in rows]
    page = ["# Skydive 本地代码导航", "", "[阅读说明](../README.md) · [主程序](Skydive.asm) · [Helper](SkydiveHelper.asm) · [WebRTC](LiveKitWebRTC.asm)", "",
            "| 观察点 | 首个证据地址 | 对应汇编区间 | 主程序起始行 |", "| --- | --- | --- | ---: |"]
    with (folder / "Skydive.asm").open("rb") as src:
        for part in (HERE / "evidence.txt").read_text().split("\n[")[1:]:
            title, data = part.split("]\n", 1)
            addresses = re.findall(r"^([a-f0-9]+):", data, re.M)
            for pos in sorted({bisect_right(starts, int(a, 16))-1 for a in addresses}):
                start, stop, line, offset, end = rows[pos]
                address = next(a for a in addresses if int(start,16) <= int(a,16) < int(stop,16))
                src.seek(int(offset))
                path = directory / (start + ".asm")
                path.write_bytes(src.read(int(end) - int(offset)))
                page.append(f"| {title} | `0x{address}` | [{start} … {stop}](paths/{start}.asm) | {line} |")
    (folder / "README.md").write_text("\n".join(page) + "\n")


def verify(folder):
    report = json.loads((folder / "manifest.json").read_text())
    expected = json.loads((HERE / "build.json").read_text())
    if report["shaders"] != expected["shaders"] or set(report["binaries"]) != set(BINARIES):
        raise ValueError("Unexpected shader or binary set")
    for name, record in report["binaries"].items():
        if any(record[k] != expected["binaries"][name][k] for k in
               ("uuid", "sha256", "start", "endExclusive", "slots", "functionStarts")):
            raise ValueError(f"Wrong build for {name}")
        asm = folder / (name + ".asm")
        if sha(asm) != record["assemblySha256"]:
            raise ValueError(name)
        rows = (folder / (name + ".tsv")).read_text().splitlines()[1:]
        if len(rows) != record["functionStarts"]:
            raise ValueError("Wrong number of index entries")
        previous = None
        with asm.open("rb") as f:
            for row in rows:
                start, stop, _, begin, end = row.split("\t")
                if previous is not None and previous != (start, begin):
                    raise ValueError(f"Discontinuous index at {start}")
                f.seek(int(begin))
                if f.readline().strip().split(b":", 1)[0].decode() != start:
                    raise ValueError(f"Invalid offset for {start}")
                previous = (stop, end)
            if previous != (record["endExclusive"][2:], str(asm.stat().st_size)):
                raise ValueError("Unexpected end of index")
    for name, digest in report["shaders"].items():
        if sha(folder / name) != digest:
            raise ValueError(name)
    evidence = {s for s in (HERE / "evidence.txt").read_bytes().splitlines() if re.match(rb"^[0-9a-f]{9}:", s)}
    missing = evidence.copy()
    with (folder / "Skydive.asm").open("rb") as f:
        for line in f:
            missing.discard(line.rstrip(b"\n"))
    if missing:
        raise ValueError(f"{len(missing)} evidence lines differ, e.g. {next(iter(missing))!r}")
    print(f"{len(evidence)} evidence lines matched")


def lookup(name, addr):
    lines = (LOCAL / (name + ".tsv")).read_text().splitlines()[1:]
    idx = bisect_right([int(row.split("\t", 1)[0], 16) for row in lines], addr) - 1
    start, stop, first, offset, end = lines[idx].split("\t")
    if idx < 0 or addr >= int(stop, 16):
        raise SystemExit("address outside indexed code")
    print(f"{name}.asm:{first} [0x{start}, 0x{stop})", file=sys.stderr)
    with (LOCAL / (name + ".asm")).open("rb") as f:
        f.seek(int(offset))
        sys.stdout.buffer.write(f.read(int(end) - int(offset)))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("operation", choices=["build", "verify", "show", "excerpts"])
    ap.add_argument("address", nargs="?", type=lambda v: int(v, 16))
    ap.add_argument("--binary", choices=BINARIES, default="Skydive")
    ap.add_argument("--app", type=Path, default=Path.home() / ".codex/skydive/Skydive.app")
    args = ap.parse_args()
    if args.operation == "build":
        build(args.app)
    elif args.operation == "verify":
        verify(LOCAL)
    elif args.operation == "excerpts":
        verify(LOCAL)
        excerpts(LOCAL)
    elif args.address is not None:
        lookup(args.binary, args.address)
    else:
        ap.error("show needs a hexadecimal address")

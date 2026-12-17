"""Compare source sequences against local Git checkouts. No network access."""
import re
import subprocess
import sys
from pathlib import Path

EXTENSIONS = {'.swift', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.rs',
              '.c', '.cpp', '.h', '.m', '.mm', '.sh', '.css', '.html', '.go'}
TOKENS = re.compile(r'[\w$]+|=>|==|!=|&&|\|\||->|[^\s\w]')
IGNORED = {'.git', 'bin', 'node_modules', '.build', 'dist', '.venv'}


def source_files(root):
    for file in sorted(root.rglob('*')):
        if not file.is_file() or file.is_symlink() or file.suffix not in EXTENSIONS:
            continue
        if IGNORED.intersection(file.relative_to(root).parts):
            continue
        yield file


def windows(file, width):
    lines = (line.strip() for line in file.read_text(errors='replace').splitlines())
    # Skip whole-line comments but keep inline text and literal content.
    lines = [line for line in lines if line and not line.startswith(('//', '# ', '/*', '* '))]
    items = TOKENS.findall(' '.join(lines)) if width == 50 else [' '.join(line.split()) for line in lines]
    return zip(*(items[n:] for n in range(width)))


def compare(local, reference, width):
    index = {}
    for path in local:
        for key in windows(path, width):
            index.setdefault(key, set()).add(path)
    matches = set()
    pairs = set()
    for other in reference:
        for key in windows(other, width):
            if key in index:
                matches.add(key)
                pairs.update((file, other) for file in index[key])
    print(f'  width={width}: {len(matches)} shared unique windows out of {len(index)}')
    for path, other in sorted(pairs)[:12]:
        print(f'    {path.name} <-> {other.name}')


if __name__ == '__main__':
    root = Path(__file__).resolve().parents[1]
    local = list(source_files(root))
    print(f'{len(local)} local source files (including tests, examples and vendored voice)')
    for arg in sys.argv[1:]:
        repo = Path(arg).resolve()
        sha = subprocess.check_output(['git', '-C', str(repo), 'rev-parse', 'HEAD'], text=True).strip()
        remote = list(source_files(repo))
        print(f'{repo.name} {sha} ({len(remote)} source files)')
        for length in (6, 50):
            compare(local, remote, length)

#!/usr/bin/env python3
"""Read-only public-source inventory; classify before opening any file."""
import argparse
import hashlib
import os
import sys
from pathlib import Path, PurePosixPath

SOURCE_SUFFIXES = {'.mjs', '.js', '.ts', '.tsx', '.jsx', '.html', '.css',
                   '.svg', '.woff2', '.sh', '.ps1', '.bat', '.cmd', '.md', '.example'}
ROOT_FILES = {'AGENTS.md', 'CLAUDE.md', 'RULES.md', 'SKILL.md', 'README.md',
              'boot-services-c.sh', 'start-gw-c.sh', 'setup.bat'}
TREES = {'runner', 'bridge', 'memories', 'docs', 'skills'}
PRIVATE_PARTS = {'tmp', 'logs', 'outbox', 'node_modules', 'backups', 'backup',
                 'profiles', 'profile', 'sessions', 'cookies', 'credentials',
                 '__pycache__', '.git', '.venv'}
PRIVATE_NAMES = {'machine.json', 'account.json', 'acc-sets.json', 'l1-params.json',
                 'sessions.json', 'config.json'}
BUILD_JSON = {'package.json', 'package-lock.json', 'tsconfig.json',
              'tsconfig.app.json', 'tsconfig.node.json', 'components.json'}


def public_path(relative):
    """Default-deny data formats, private directories, backups and unknown roots."""
    path = PurePosixPath(relative)
    if path.is_absolute() or not path.parts or '..' in path.parts:
        return False
    parts = path.parts
    lower = [part.lower() for part in parts]
    name = lower[-1]
    if any(part in PRIVATE_PARTS or part.startswith('.') for part in lower):
        return False
    if any(part.startswith('backup-') or '.bak' in part for part in lower):
        return False
    if name.startswith(('config', '.env', 'cl-combo-')) or name in PRIVATE_NAMES:
        return False
    if len(parts) == 1:
        return relative in ROOT_FILES
    if parts[0] not in TREES:
        return False
    if path.suffix.lower() == '.json':
        if relative == 'runner/assets/s7-listbody.json':
            return True
        if name.endswith(('.example.json', '.schema.json')):
            return True
        return name in BUILD_JSON and (relative.startswith('runner/panel/web/') or parts[0] == 'bridge')
    if parts[0] == 'skills' and path.suffix.lower() == '.py':
        return True
    return path.suffix.lower() in SOURCE_SUFFIXES


def public_files(root):
    for name in sorted(ROOT_FILES):
        path = root / name
        if path.is_file() and not path.is_symlink() and public_path(name):
            yield name
    for tree in sorted(TREES):
        start = root / tree
        if not start.is_dir() or start.is_symlink():
            continue
        for parent, dirs, files in os.walk(start, followlinks=False):
            dirs[:] = sorted(d for d in dirs if not (Path(parent) / d).is_symlink()
                             and d.lower() not in PRIVATE_PARTS and not d.startswith('.')
                             and not d.lower().startswith('backup-') and '.bak' not in d.lower())
            for name in sorted(files):
                path = Path(parent) / name
                relative = path.relative_to(root).as_posix()
                if not path.is_symlink() and public_path(relative):
                    yield relative


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', required=True, type=Path)
    parser.add_argument('--paths-only', action='store_true')
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    if not (root / 'RULES.md').is_file() or not (root / 'runner').is_dir():
        parser.error('root must be the chrome-auto-memory repository')
    for relative in sorted(set(public_files(root))):
        if args.paths_only:
            print(relative)
        else:
            digest = hashlib.md5((root / relative).read_bytes()).hexdigest()
            print(f'{digest} {relative}')
    return 0


if __name__ == '__main__':
    sys.exit(main())

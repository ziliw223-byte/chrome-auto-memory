"""Issue one 52-week schedule. Never overwrite an existing administrator table."""
import argparse
import csv
import hashlib
import json
import os
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path

def period_dates(start, index):
    midnight = start.replace(hour=0, minute=0, second=0, microsecond=0)
    sunday = midnight - timedelta(days=(midnight.weekday() + 1) % 7)
    return (start if index == 0 else sunday + timedelta(weeks=index),
            sunday + timedelta(weeks=index + 1))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("start", help="ISO datetime with Beijing offset +08:00")
    parser.add_argument("admin_csv", type=Path)
    parser.add_argument("manifest", type=Path)
    args = parser.parse_args()
    start = datetime.fromisoformat(args.start)
    if start.utcoffset() != timedelta(hours=8) or start.microsecond:
        parser.error("use a Beijing datetime with seconds and +08:00")
    repo = Path(__file__).resolve().parents[2]
    if args.admin_csv.resolve().is_relative_to(repo) or args.manifest.exists():
        parser.error("keep the administrator table outside the repository and choose a new manifest")
    start_ms = int(start.astimezone(timezone.utc).timestamp()) * 1000
    weeks = [None]
    with open(os.open(args.admin_csv, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w', encoding='utf-8-sig', newline='') as output:
        rows = csv.writer(output)
        rows.writerow(['期号','开始（北京时间）','截止（北京时间，不含）','本期密码'])
        for index in range(52):
            password = '免密'
            if index:
                alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
                password = ''.join(secrets.choice(alphabet) for _ in range(32))
                salt = secrets.token_hex(16)
                digest = hashlib.sha256(f'{start_ms}:{index+1}:{salt}:{password}'.encode()).hexdigest()
                weeks.append({'salt':salt, 'digest':digest})
            rows.writerow([index+1, *period_dates(start, index), password])
    with args.manifest.open('x', encoding='utf8') as output:
        json.dump({'version':1,'startMs':start_ms,'weeks':weeks}, output, indent=2)
        output.write('\n')

if __name__ == '__main__':
    main()

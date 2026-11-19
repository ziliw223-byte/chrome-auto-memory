#!/usr/bin/env python3
"""Build the production skin from a customer's own current HTML snapshot.

This creates a review directory only. Deployment, backups, hash comparisons and
sync-guard checks are separate; customer accounts and backend files are excluded.
"""
from pathlib import Path
import argparse
import hashlib
import importlib.util
import json
import re
import shutil
import sys

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
ATELIER = HERE.parent
PAGES = 'home jz1 l4 l5 l6 l7 l1params scql first second third fourth fifth sixth'.split()


def without_private_links(text):
    # Apply markup changes outside scripts; template strings are business code.
    pattern = r'<a\b[^>]*href="(?:ctrl\.html|cust-watch\.html)"[^>]*>[\s\S]*?</a>'
    return re.sub(pattern, '', text)


def build(original, output):
    assert not output.exists(), 'Review output already exists'
    spec = importlib.util.spec_from_file_location('integrator', HERE / 'integrate.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    css = (HERE / 'suite.css').read_text()
    js = (HERE / 'suite.js').read_text()
    # Use the same account workspace controller as machine1; backend enforces local account scope.
    output.mkdir(parents=True)
    report = []
    for name in PAGES:
        source = original / (name + '.html')
        raw = source.read_bytes()
        text = raw.decode('utf-8-sig')
        business = [s for s in module.scripts(text) if 'data-suite-controller' not in s]
        if 'SUITE-DESIGN-START' in text:
            result = re.sub(r'(<script data-suite-controller>)[\s\S]*?(</script>)', lambda m: m[1] + '\n' + js + '\n' + m[2], text)
        else:
            result = module.transform(text, name, css, js, original)
        parts = []
        pos = 0
        for match in module.SCRIPT_RE.finditer(result):
            parts.extend([without_private_links(result[pos:match.start()]), match[0]])
            pos = match.end()
        parts.append(without_private_links(result[pos:]))
        result = ''.join(parts)
        kept = [s for s in module.scripts(result) if 'data-suite-controller' not in s]
        assert kept == business, 'Business script bytes changed: ' + name
        old_ids = re.findall(r'\bid="([^"]+)"', module.SCRIPT_RE.sub('', text))
        new_ids = re.findall(r'\bid="([^"]+)"', module.SCRIPT_RE.sub('', result))
        assert set(old_ids) <= set(new_ids), 'Original controls removed: ' + name
        assert "connect-src 'none'" not in result
        assert 'assets/trial.js' not in result
        assert len(re.findall('data-suite-showcase-loader', result)) == 1
        assert source.read_bytes() == raw, 'Snapshot changed during build'
        (output / source.name).write_text(result)
        report.append({'page': source.name, 'before_md5': hashlib.md5(raw).hexdigest(),
                       'after_sha256': hashlib.sha256(result.encode()).hexdigest(),
                       'business_scripts_unchanged': True, 'script_count': len(business)})
    show = output / 'atelier'
    show.mkdir()
    text = (ATELIER / 'index.html').read_text()
    text, count = re.subn(r'<button\b[^>]*data-page="ctrl"[\s\S]*?</button>', '', text)
    assert count == 1
    text = text.replace('15 个工作页 + 投放账户工作区', '14 个工作页 + 投放账户工作区', 1)
    (show / 'index.html').write_text(text)
    for name in ['exhibit.js', 'exhibit.css', 'showcase-trigger.js', 'brand-mark.svg']:
        dest = show / 'assets' / name
        dest.parent.mkdir(exist_ok=True)
        shutil.copy2(ATELIER / 'assets' / name, dest)
    shutil.copy2(ATELIER / 'dimensions.html', show / 'dimensions.html')
    shutil.copytree(ATELIER / 'previews', show / 'previews')
    shutil.copytree(ATELIER / 'story', show / 'story')
    shutil.copytree(ATELIER / 'reels', show / 'reels')
    (output / 'production-build.json').write_text(json.dumps(report, indent=2))
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--original', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(build(args.original, args.output), indent=2))

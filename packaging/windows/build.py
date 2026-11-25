"""Build a portable x64 preview from committed public application files from the current commit."""
import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
NODE = "node-v22.22.1-win-x64"
NODE_SHA = "877cb93829e14fffbbc7903e7d8037336c9a79f3ea43c5d0b8c2379b79da56de"


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def application_file(name):
    p = Path(name)
    if p.parent == Path("runner"):
        return p.suffix == ".mjs" and "selftest" not in p.name and p.name != "cust-watch.mjs"
    if name.startswith(("runner/panel/", "runner/assets/")):
        return ("web" not in p.parts and "source" not in p.parts
                and "selftest" not in name and "cust-watch" not in name
                and (p.suffix in {".html", ".js", ".mjs", ".css", ".png", ".jpeg", ".svg", ".woff2"}
                     or p.name in {"STAGESHOW-LICENSE", "s7-listbody.json"}))
    return False


def add_html_parser(bundle, work, ref):
    lock = json.loads(git("show", ref + ":runner/package-lock.json"))["packages"]
    for name in ("parse5", "entities"):
        dep = lock["node_modules/" + name]
        npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
        subprocess.run([npm, "pack", dep["resolved"], "--ignore-scripts", "--prefer-offline", "--silent"],
                       cwd=work, check=True, stdout=subprocess.DEVNULL)
        tgz = (work / (name + "-" + dep["version"] + ".tgz")).read_bytes()
        digest = "sha512-" + base64.b64encode(hashlib.sha512(tgz).digest()).decode()
        if digest != dep["integrity"]:
            raise ValueError(name + " archive integrity mismatch")
        with tarfile.open(fileobj=io.BytesIO(tgz), mode="r:gz") as archive:
            for member in archive.getmembers():
                rel = Path(member.name)
                if not member.isfile() or rel.is_absolute() or ".." in rel.parts or rel.parts[0] != "package":
                    continue
                rel = rel.relative_to("package")
                if str(rel) in {"package.json", "LICENSE"} or (rel.parts[0] == "dist" and rel.suffix == ".js"):
                    bundle.writestr("runner/node_modules/" + name + "/" + rel.as_posix(), archive.extractfile(member).read())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("node_zip", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--exe-only", action="store_true", help="Update the fixed test EXE in the output directory")
    args = parser.parse_args()
    node_zip = args.node_zip
    if hashlib.sha256(node_zip.read_bytes()).hexdigest() != NODE_SHA:
        raise SystemExit("Node archive SHA-256 mismatch")
    ref = git("rev-parse", "HEAD").decode().strip()
    schedule = git("show", ref+":packaging/windows/weekly-policy.json")
    if hashlib.sha256(schedule).hexdigest() != "41555239b926217ddd32dfc95fc96343ecbcac749320f46b5456bc8580416cef":
        raise SystemExit("Annual authorization schedule fingerprint mismatch")
    policy = json.dumps(json.loads(schedule), separators=(",", ":")).encode()
    tracked = git("ls-tree", "-rz", "--name-only", ref, "runner").decode().split("\0")
    files = sorted(filter(application_file, tracked))
    subprocess.run(["node", "runner/private-files.mjs", "--assert-public"],
                   cwd=ROOT, input="\n".join(files)+"\n", text=True, check=True)
    with tempfile.TemporaryDirectory() as td:
        work = Path(td)
        with ZipFile(work/"payload.zip", "w", ZIP_DEFLATED) as bundle:
            public = git("archive", "--format=tar", ref, "--", *files)
            with tarfile.open(fileobj=io.BytesIO(public)) as archive:
                for name in files:
                    content = archive.extractfile(name).read()
                    if name == "runner/weekly-license.mjs":
                        anchor = b"export const packagedSchedule = null;"
                        if content.count(anchor) != 1:
                            raise SystemExit("Missing Windows authorization build marker")
                        content = content.replace(anchor, b"export const packagedSchedule = " + policy + b";")
                    bundle.writestr(name, content)
            add_html_parser(bundle, work, ref)
            with ZipFile(node_zip) as nz:
                for name in ("node.exe", "LICENSE"):
                    bundle.writestr("runtime/"+name, nz.read(NODE+"/"+name))
            bundle.writestr("EDITION", "windows-customer\n")
            bundle.writestr("VERSION", ref+"\n")
        (work/"launcher_windows.go").write_bytes(git("show", ref+":packaging/windows/launcher_windows.go"))
        exe = work/"跑书工作台.exe"
        subprocess.run(["go","build","-trimpath",f"-ldflags=-s -w -H=windowsgui -X main.packageVersion={ref}","-o",str(exe),"launcher_windows.go"],
                       cwd=work, env={**os.environ,"GOOS":"windows","GOARCH":"amd64","CGO_ENABLED":"0"},check=True)
        out = args.output.resolve()
        out.mkdir(parents=True, exist_ok=True)
        if args.exe_only:
            dest = out / exe.name
            with tempfile.TemporaryDirectory(dir=out) as staging:
                staged = Path(staging) / exe.name
                shutil.copyfile(exe, staged)
                os.replace(staged, dest)
            print(dest, hashlib.sha256(dest.read_bytes()).hexdigest())
            return
        dest = out/("YifenWorkbench-customer-win-x64-"+ref[:7]+".zip")
        with ZipFile(work/"release.zip","w",ZIP_STORED) as release:
            release.write(exe,exe.name)
            release.writestr("试用说明.txt", git("show", ref+":packaging/windows/试用说明.txt"))
        shutil.copyfile(work/"release.zip",dest)
        print(dest, hashlib.sha256(dest.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()

"""Writes latest.json for the app next to this file. Run after source/build.sh:
python3 publish.py "First change" "Second change"
"""
import hashlib, json, pathlib, re, sys
here = pathlib.Path(__file__).parent
exe = (here / "Print Bench.exe").read_bytes()
version = re.search(r'const version = "([\d.]+)"', (here / "source/main.go").read_text())[1]
(here / "latest.json").write_text(json.dumps({
    "version": version, "file": "Print Bench.exe",
    "sha256": hashlib.sha256(exe).hexdigest(), "size": len(exe), "notes": sys.argv[1:]}, indent=1) + "\n")
print("latest.json is for", version)

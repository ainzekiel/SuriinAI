"""Build a server archive or an extension bound to one public HTTPS origin."""
import argparse
import json
import os
from pathlib import Path
import re
import tempfile
from urllib.parse import urlsplit
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web-application"

def server_files():
    model = WEB / "xlmr_v7_seed42_fp32_testing"
    if not (model / "model.onnx").is_file():
        raise SystemExit(f"Copy the v7 seed-42 FP32 export to {model} before packaging.")
    yield from (ROOT / name for name in (
        "package.json", "package-lock.json", "scripts/supabase-bridge.js", "lib/records.js"))
    yield from (WEB / name for name in (
        "serve.py", "app.py", "activity_audit.py", "staff_activation.py", "bridge_runtime.py", "supabase_store.py", "requirements.txt",
        "notification_service.py", "email_notifications.py", "smtp_settings.py",
        "sec_utils.py", "sec_api.py", "intelligence_api.py"))
    for directory, suffixes in [
        ("templates", {".html"}), ("static", {".js",".css",".png",".svg",".ico",".woff",".woff2"}),
        ("lib", {".py"}), ("scrapers", {".py"})
    ]:
        for path in sorted((WEB / directory).rglob("*")):
            if path.is_file() and path.suffix in suffixes:
                yield path
    for name in ("model.onnx","task_metadata.json","config.json","special_tokens_map.json",
                 "tokenizer_config.json","tokenizer.json","sentencepiece.bpe.model"):
        yield model / name

def public_origin(value):
    url = urlsplit(value)
    if (url.scheme != "https" or not url.hostname or url.username or url.password
            or url.path not in ("", "/") or url.query or url.fragment
            or not re.fullmatch(r"[a-zA-Z0-9.-]+(?::[0-9]+)?", url.netloc)):
        raise ValueError("Supply an HTTPS origin, such as https://suriin.example.org.")
    return "https://" + url.netloc.lower()

def build_extension(archive, origin):
    base = ROOT / "chrome-extension"
    manifest = json.loads((base / "manifest.json").read_text(encoding="utf-8-sig"))
    manifest["host_permissions"] = [origin + "/*"]
    archive.writestr("manifest.json", json.dumps(manifest, indent=2))
    archive.writestr("web-origins.js", "globalThis.SuriinWebOrigins = Object.freeze([" + json.dumps(origin) + "]);\n")
    for path in sorted(base.iterdir()):
        if path.suffix not in {".js", ".css", ".html"} or path.name == "web-origins.js":
            continue
        if path.suffix in {".js",".html"}:
            archive.writestr(path.name, path.read_text(encoding="utf-8-sig").replace("http://127.0.0.1:5000", origin).replace("http://localhost:5000",origin))
        else:
            archive.write(path, path.name)
    for name in sorted(set(manifest["icons"].values()) | set(manifest["action"]["default_icon"].values())):
        archive.write(base / name, name)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kind", choices=["server", "extension"])
    parser.add_argument("destination", type=Path)
    parser.add_argument("--origin")
    args = parser.parse_args()
    if args.kind == "extension" and not args.origin:
        parser.error("--origin is required for an extension release")
    origin = public_origin(args.origin) if args.origin else None
    dest = args.destination.resolve()
    dest.parent.mkdir(parents=True, exist_ok=True)
    handle, name = tempfile.mkstemp(dir=dest.parent, suffix=".part")
    os.close(handle)
    tmp = Path(name)
    try:
        with ZipFile(tmp, "w", ZIP_DEFLATED, compresslevel=1) as archive:
            if args.kind == "server":
                for path in server_files():
                    archive.write(path, path.relative_to(ROOT))
            else:
                build_extension(archive, origin)
        with ZipFile(tmp) as archive:
            if archive.testzip():
                raise RuntimeError("Archive integrity check failed")
            count = len(archive.namelist())
        tmp.replace(dest)
        print(f"{dest} ({count} files, {dest.stat().st_size:,} bytes)")
    finally:
        tmp.unlink(missing_ok=True)

if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Verify Was a Sender Mobile's Capacitor assets and optionally inspect the APK."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import zipfile
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
ANDROID_NS = "{http://schemas.android.com/apk/res/android}"
EXPECTED_PERMISSIONS = {
    "android.permission.INTERNET",
    "android.permission.ACCESS_NETWORK_STATE",
}


def fail(message: str) -> None:
    detail = f"VERIFY FAILED: {message}"
    print(detail, file=sys.stderr)
    if os.environ.get("GITHUB_ACTIONS") == "true":
        annotation = detail.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
        print(f"::error title=Android package verification::{annotation}", file=sys.stderr)
    raise SystemExit(1)


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify_project() -> str:
    config_path = ROOT / "capacitor.config.json"
    config = json.loads(config_path.read_text(encoding="utf-8"))
    if config.get("appId") != "com.wasasender.mobile":
        fail("Capacitor appId must be com.wasasender.mobile")
    if config.get("appName") != "Was a Sender Mobile" or config.get("webDir") != "www":
        fail("Capacitor appName/webDir mismatch")
    if config.get("server", {}).get("cleartext") is not True or config.get("android", {}).get("allowMixedContent") is not True:
        fail("local HTTP worker support must be enabled in Capacitor")

    html_paths = [
        ROOT / "index.html",
        ROOT / "www/index.html",
        ROOT / "android/app/src/main/assets/public/index.html",
    ]
    for path in html_paths:
        if not path.is_file():
            fail(f"missing web asset: {path.relative_to(ROOT)}")
    hashes = {sha256(path) for path in html_paths}
    if len(hashes) != 1:
        fail("index.html, www/index.html and Android public asset hashes differ")
    html = html_paths[0].read_text(encoding="utf-8")
    if "const LICENSE_KEY = 'was_lic'" not in html:
        fail("WAS1 was_lic boot gate is missing from the bundled HTML")
    if "viewport-fit=cover" not in html or "user-scalable=no" in html.lower():
        fail("viewport/safe-area settings are missing or locked")
    if 'src="vendor/xlsx.full.min.js"' not in html or 'src="vendor/fflate.umd.js"' not in html:
        fail("offline spreadsheet/ZIP vendor scripts are missing")
    if "function isLocalHttpHost" not in html or "this.request('/session/status',{method:'GET'" not in html:
        fail("local HTTP worker validation or connection test is missing")
    tool_ids = set(re.findall(r"\{id:'((?:e|g|a|l)\d)',c:", html))
    if len(tool_ids) != 20:
        fail(f"expected 20 mobile tools, found {len(tool_ids)}")

    for relative in (
        "vendor/xlsx.full.min.js",
        "vendor/XLSX-LICENSE.txt",
        "vendor/fflate.umd.js",
        "vendor/FFLATE-LICENSE.txt",
    ):
        source_asset = ROOT / relative
        web_asset = ROOT / "www" / relative
        android_asset = ROOT / "android/app/src/main/assets/public" / relative
        if not source_asset.is_file() or not web_asset.is_file() or not android_asset.is_file():
            fail(f"missing offline asset copy: {relative}")
        expected_asset_hash = sha256(source_asset)
        if sha256(web_asset) != expected_asset_hash or sha256(android_asset) != expected_asset_hash:
            fail(f"offline asset copies differ: {relative}")

    manifest_path = ROOT / "android/app/src/main/AndroidManifest.xml"
    manifest = ET.parse(manifest_path).getroot()
    permissions = {
        node.attrib.get(ANDROID_NS + "name", "")
        for node in manifest.findall("uses-permission")
    }
    if permissions != EXPECTED_PERMISSIONS:
        fail(f"manifest permission set mismatch: {sorted(permissions)}")
    app = manifest.find("application")
    activity = app.find("activity") if app is not None else None
    if app is None or app.attrib.get(ANDROID_NS + "usesCleartextTraffic") != "true":
        fail("Android must allow HTTP for a user-configured local worker")
    if app.attrib.get(ANDROID_NS + "networkSecurityConfig") != "@xml/network_security_config":
        fail("Android local-worker network security config is missing")
    network_security = ET.parse(ROOT / "android/app/src/main/res/xml/network_security_config.xml").getroot()
    base = network_security.find("base-config")
    domains = {node.text for node in network_security.findall("./domain-config/domain")}
    if base is None or base.attrib.get("cleartextTrafficPermitted") != "true":
        fail("Android cleartext policy must support dynamic private LAN IPs")
    if not {"localhost", "127.0.0.1", "10.0.2.2", "10.0.3.2"}.issubset(domains):
        fail("Android network security config lacks explicit local worker hosts")
    if activity is None or activity.attrib.get(ANDROID_NS + "screenOrientation") != "portrait":
        fail("MainActivity must be portrait locked")
    strings = ET.parse(ROOT / "android/app/src/main/res/values/strings.xml").getroot()
    app_name = next(
        (node.text for node in strings.findall("string") if node.attrib.get("name") == "app_name"),
        None,
    )
    if app_name != "Was a Sender Mobile":
        fail("Android launcher label mismatch")
    return next(iter(hashes))


def verify_apk(apk_path: Path, expected_html_hash: str) -> None:
    if not apk_path.is_file():
        fail(f"APK does not exist: {apk_path}")
    key_pattern = re.compile(rb"WAS1-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{4}")
    access_key_pattern = re.compile(rb"\bAKIA[0-9A-Z]{16}\b")
    forbidden_literals = (
        b"SUPABASE_SERVICE_ROLE_KEY",
        b"WAS_LICENSE_ADMIN_TOKEN",
        b"LICENSE_ADMIN_TOKEN=",
        b"AWS_SECRET_ACCESS_KEY",
        b"AWS_SESSION_TOKEN",
        b"-----BEGIN PRIVATE KEY-----",
        b"-----BEGIN RSA PRIVATE KEY-----",
        b"-----BEGIN EC PRIVATE KEY-----",
        b"github_pat_",
        b"ghp_",
        b"sk_live_",
        b"sk_test_",
    )
    try:
        with zipfile.ZipFile(apk_path) as apk:
            html_asset = "assets/public/index.html"
            if html_asset not in apk.namelist():
                fail(f"APK lacks {html_asset}")
            if hashlib.sha256(apk.read(html_asset)).hexdigest() != expected_html_hash:
                fail("APK's HTML differs from the checked-in WAS1 gate asset")
            for name in apk.namelist():
                data = apk.read(name)
                if key_pattern.search(data) or access_key_pattern.search(data):
                    fail(f"key-like credential found in APK entry {name}")
                for marker in forbidden_literals:
                    if marker in data:
                        fail(f"sensitive marker {marker.decode(errors='replace')} found in {name}")
    except zipfile.BadZipFile as error:
        fail(f"invalid APK archive: {error}")
    print(f"APK security/asset scan PASS: {apk_path.resolve()}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--apk", type=Path, help="optional assembled APK to scan")
    args = parser.parse_args()
    html_hash = verify_project()
    print(f"Capacitor/source checks PASS; synchronized HTML sha256={html_hash}")
    if args.apk:
        verify_apk(args.apk if args.apk.is_absolute() else ROOT / args.apk, html_hash)


if __name__ == "__main__":
    main()

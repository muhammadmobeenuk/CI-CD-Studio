import glob
import os
import subprocess
import sys
import tempfile
from pathlib import Path


def resolve_chromium():
    env_path = os.environ.get("CHROMIUM_PATH")
    if env_path and Path(env_path).exists():
        return env_path
    if os.name == "nt":
        local_pw = Path(os.environ.get("LOCALAPPDATA", "")) / "ms-playwright"
        if local_pw.exists():
            matches = sorted(local_pw.glob("chromium-*/chrome-win64/chrome.exe"), reverse=True)
            if matches:
                return str(matches[0])
    else:
        for candidate in ("/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"):
            if Path(candidate).exists():
                return candidate
    return ""


def write_sitecustomize(shim_dir: Path):
    # Remap legacy hardcoded /usr/bin/chromium in inherited browser test scripts when running
    # on Windows or inside Playwright containers where Chromium lives elsewhere.
    code = """
import os
from pathlib import Path
try:
    from playwright.sync_api._generated import BrowserType
    _orig_launch = BrowserType.launch

    def _patched_launch(self, *args, **kwargs):
        exe = kwargs.get("executable_path")
        if exe == "/usr/bin/chromium" and not Path(exe).exists():
            alt = os.environ.get("CHROMIUM_PATH", "").strip()
            if alt and Path(alt).exists():
                kwargs["executable_path"] = alt
            else:
                kwargs.pop("executable_path", None)
        return _orig_launch(self, *args, **kwargs)

    BrowserType.launch = _patched_launch
except Exception:
    pass
"""
    (shim_dir / "sitecustomize.py").write_text(code.lstrip(), encoding="utf-8")


def main():
    repo_root = Path(__file__).resolve().parent.parent
    suites = sorted(glob.glob(str(repo_root / "tests" / "browser-*.py")))
    if not suites:
        print("No browser-*.py suites found.", file=sys.stderr)
        return 1

    chromium = resolve_chromium()
    passed = 0
    failed = []

    with tempfile.TemporaryDirectory(prefix="repx-pw-shim-") as tmp:
        shim_dir = Path(tmp)
        write_sitecustomize(shim_dir)
        env = os.environ.copy()
        if chromium:
            env["CHROMIUM_PATH"] = chromium
        prev_pp = env.get("PYTHONPATH", "")
        env["PYTHONPATH"] = f"{shim_dir}{os.pathsep}{prev_pp}" if prev_pp else str(shim_dir)

        print(f"Running {len(suites)} inherited Python Playwright browser suites (chromium={chromium or 'playwright-default'})...", flush=True)
        for suite in suites:
            rel = Path(suite).relative_to(repo_root)
            proc = subprocess.run([sys.executable, str(suite)], cwd=str(repo_root), env=env, capture_output=True, text=True)
            if proc.returncode == 0:
                passed += 1
                print(f"PASS  {rel}", flush=True)
            else:
                failed.append((str(rel), proc.returncode, (proc.stdout + "\n" + proc.stderr).strip()))
                print(f"FAIL  {rel} (exit={proc.returncode})", flush=True)

    print(f"\nBrowser suite totals: {passed}/{len(suites)} passed, {len(failed)} failed.", flush=True)
    for rel, code, out in failed:
        print(f"\n--- {rel} (exit {code}) ---\n{out}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())

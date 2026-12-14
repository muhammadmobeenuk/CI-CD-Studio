"""Responsive, zoom, state, and accessibility matrix for Local Dashboard and Mission Control."""
from __future__ import annotations

import functools
import http.server
import json
import os
import socketserver
import sys
import tempfile
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ARTIFACT_DIR = Path(os.environ.get("MATRIX_SCREENSHOT_DIR") or (Path(tempfile.gettempdir()) / "repx-responsive-matrix"))

VIEWPORTS = [
    (320, 568),
    (360, 640),
    (390, 844),
    (768, 1024),
    (1024, 768),
    (1280, 720),
    (1366, 768),
    (1440, 900),
    (1536, 864),
    (1920, 1080),
    (2560, 1440),
    (3440, 1440),
    (3840, 2160),
]

ZOOM_LEVELS = [1.0, 1.25, 1.5, 2.0]

STATES = {
    "normal": {
        "session": {"controls": True, "repository": "muhammadmobeenuk/RepX-AI"},
        "overview": {
            "active": True,
            "state": "RUNNING",
            "mode": "LOCAL",
            "budget": {
                "configuredUnits": 100,
                "allocatedUnits": 12.5,
                "remainingAllocation": 87.5,
                "dailyLimit": 50,
                "dailyReserved": 5.0,
                "dailyRemaining": 45.0,
                "usageBasis": "estimated_from_duration",
                "providerVerified": False,
            },
        },
    },
    "empty": {
        "session": {"controls": False, "repository": "muhammadmobeenuk/RepX-AI"},
        "overview": {"active": False, "state": "IDLE", "mode": "IDLE", "runs": []},
    },
    "failed": {
        "session": {"controls": True, "repository": "muhammadmobeenuk/RepX-AI"},
        "overview": {"active": False, "state": "FAILED", "mode": "FAILED", "error": "Stage test failed with exit code 1"},
    },
    "recovery": {
        "session": {"controls": False, "repository": "muhammadmobeenuk/RepX-AI"},
        "overview": {
            "active": False,
            "state": "RECOVERY_REQUIRED",
            "mode": "RECOVERY_REQUIRED",
            "error": "TERMINATION_UNCONFIRMED",
            "budget": {
                "configuredUnits": 10,
                "allocatedUnits": 0.312,
                "remainingAllocation": 9.688,
                "dailyLimit": 5,
                "dailyReserved": 0.312,
                "dailyRemaining": 4.688,
                "lifecycleState": "RECOVERY_REQUIRED",
                "providerBillingAvailable": False,
                "confirmedProviderConsumption": None,
                "unconfirmedSettlement": {"totalUnits": 0.312, "count": 1, "items": []},
                "providerEntitlement": {"tier": "COLAB_PRO", "shapes": ["SHAPE_HIGHMEM"], "checkedAt": "2026-12-14T21:00:00Z"},
            },
        },
    },
}


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def start_static_server(directory: Path):
    handler = functools.partial(QuietHandler, directory=str(directory))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, port


def check_page_health(page, label: str, errors: list[str]):
    overflow = page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth + 1")
    if overflow:
        sw = page.evaluate("document.documentElement.scrollWidth")
        cw = page.evaluate("document.documentElement.clientWidth")
        raise AssertionError(f"[{label}] Horizontal overflow detected: scrollWidth={sw} > clientWidth={cw}")

    a11y = page.evaluate("""() => {
        const hasHeader = !!document.querySelector('header, [role="banner"]');
        const hasNav = !!document.querySelector('nav, [role="navigation"]');
        const hasMain = !!document.querySelector('main, [role="main"]');
        const hasH1 = !!document.querySelector('h1');
        const badButtons = [];
        for (const btn of document.querySelectorAll('button')) {
            const rect = btn.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            const text = (btn.innerText || btn.textContent || '').trim();
            const aria = (btn.getAttribute('aria-label') || btn.getAttribute('title') || '').trim();
            if (!text && !aria) badButtons.push(btn.id || btn.className || 'unnamed-button');
        }
        return { hasHeader, hasNav, hasMain, hasH1, badButtons };
    }""")
    assert a11y["hasHeader"], f"[{label}] Missing <header> landmark"
    assert a11y["hasNav"], f"[{label}] Missing <nav> landmark"
    assert a11y["hasMain"], f"[{label}] Missing <main> landmark"
    assert a11y["hasH1"], f"[{label}] Missing <h1> heading"
    assert not a11y["badButtons"], f"[{label}] Icon-only buttons missing accessible name: {a11y['badButtons']}"
    assert not errors, f"[{label}] Page errors: {errors}"


def run_matrix():
    servers = []
    apps = [
        ("mission-control", ROOT, "/index.html"),
        ("local-dashboard", ROOT / "local", "/shell.html"),
        ("command-centre", ROOT / "centre", "/index.html"),
    ]
    save_screenshots = os.environ.get("SAVE_MATRIX_SCREENSHOTS") == "1"
    if save_screenshots:
        ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)

    try:
        with sync_playwright() as p:
            exe = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE") or os.environ.get("CHROMIUM_PATH")
            if not exe:
                for cand in [
                    Path("/usr/bin/chromium"),
                    Path(os.path.expandvars(r"%LOCALAPPDATA%\ms-playwright\chromium-1243\chrome-win64\chrome.exe")),
                ]:
                    if cand.exists():
                        exe = str(cand)
                        break
            launch_opts = {"args": ["--no-sandbox"]}
            if exe and Path(exe).exists():
                launch_opts["executable_path"] = exe
            browser = p.chromium.launch(**launch_opts)

            for app_name, serve_dir, path in apps:
                httpd, port = start_static_server(serve_dir)
                servers.append(httpd)
                base_url = f"http://127.0.0.1:{port}"
                context = browser.new_context(viewport={"width": 1440, "height": 900})
                page = context.new_page()
                errors: list[str] = []
                bad_responses: list[str] = []
                page.on("pageerror", lambda e: errors.append(str(e)))
                page.on("console", lambda msg: errors.append(f"console.{msg.type}: {msg.text}") if msg.type == "error" else None)
                page.on("response", lambda res: (bad_responses.append(f"{res.status} {res.url}"), errors.append(f"HTTP {res.status} {res.url}")) if res.status >= 400 and not res.url.endswith("/favicon.ico") else None)

                current_state = {"name": "normal"}

                def handle_api(route):
                    url = route.request.url
                    st = STATES[current_state["name"]]
                    if "/api/session" in url:
                        route.fulfill(status=200, content_type="application/json", body=json.dumps(st["session"]))
                    elif "/api/package" in url:
                        route.fulfill(status=200, content_type="application/json", body=json.dumps({"version": "21.0.0"}))
                    elif "/api/overview" in url or "/api/autopilot/overview" in url:
                        route.fulfill(status=200, content_type="application/json", body=json.dumps(st["overview"]))
                    else:
                        route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "items": []}))

                if app_name in ("local-dashboard", "command-centre"):
                    def handle_local_aliases(route):
                        u = route.request.url
                        if u.endswith("/local.css"):
                            css = "\n".join([
                                (ROOT / "local" / "shell.css").read_text(encoding="utf-8"),
                                (ROOT / "local" / "premium.css").read_text(encoding="utf-8"),
                                (ROOT / "local" / "operations.css").read_text(encoding="utf-8"),
                            ])
                            route.fulfill(status=200, content_type="text/css", body=css)
                        elif u.endswith("/local.js"):
                            js = "\n".join([
                                (ROOT / "local" / "main.js").read_text(encoding="utf-8"),
                                (ROOT / "local" / "premium.js").read_text(encoding="utf-8"),
                                (ROOT / "local" / "operations.js").read_text(encoding="utf-8"),
                            ])
                            route.fulfill(status=200, content_type="application/javascript", body=js)
                        elif u.endswith("/centre.css"):
                            route.fulfill(status=200, content_type="text/css", body=(ROOT / "centre" / "style.css").read_text(encoding="utf-8"))
                        elif u.endswith("/centre.js"):
                            route.fulfill(status=200, content_type="application/javascript", body=(ROOT / "centre" / "ui.js").read_text(encoding="utf-8"))
                        elif u.endswith("/favicon.svg"):
                            fav = ROOT / "favicon.svg"
                            if fav.exists():
                                route.fulfill(status=200, content_type="image/svg+xml", body=fav.read_text(encoding="utf-8"))
                            else:
                                route.fulfill(status=204, body="")
                        else:
                            route.continue_()
                    page.route("**/*", handle_local_aliases)
                page.route("**/api/**", handle_api)
                page.goto(f"{base_url}{path}", wait_until="domcontentloaded")
                page.wait_for_timeout(300)

                # 1. All 13 viewports at 100% zoom
                for w, h in VIEWPORTS:
                    page.set_viewport_size({"width": w, "height": h})
                    page.wait_for_timeout(80)
                    check_page_health(page, f"{app_name}@{w}x{h}", errors)
                    if save_screenshots and (w, h) in [(390, 844), (1440, 900)]:
                        page.screenshot(path=str(ARTIFACT_DIR / f"matrix-{app_name}-{w}x{h}.png"), full_page=False)
                    if app_name == "local-dashboard" and (w, h) == (390, 844):
                        page.locator("#drawer").click()
                        page.wait_for_timeout(80)
                        assert page.locator(".navRail.open").is_visible(), "Mobile drawer did not open"
                        page.keyboard.press("Escape")
                        page.wait_for_timeout(80)
                        check_page_health(page, f"{app_name}@390x844-drawer", errors)

                # 2. Zoom levels at 1280x720 and 390x844 (simulated via effective CSS viewport width/height)
                for w, h in [(1280, 720), (390, 844)]:
                    for zoom in ZOOM_LEVELS:
                        eff_w = max(320, int(round(w / zoom)))
                        eff_h = max(320, int(round(h / zoom)))
                        page.set_viewport_size({"width": eff_w, "height": eff_h})
                        page.wait_for_timeout(60)
                        check_page_health(page, f"{app_name}@{w}x{h}-zoom{int(zoom*100)}({eff_w}x{eff_h})", errors)

                # 3. States at 1440x900
                page.set_viewport_size({"width": 1440, "height": 900})
                for state_name in STATES:
                    current_state["name"] = state_name
                    page.reload(wait_until="domcontentloaded")
                    page.wait_for_timeout(150)
                    check_page_health(page, f"{app_name}@state-{state_name}", errors)
                    if app_name == "local-dashboard" and state_name == "recovery":
                        page.wait_for_function(
                            "document.getElementById('ovBudgetLifecycle')?.textContent.includes('RECOVERY_REQUIRED')",
                            timeout=5000,
                        )

                assert not bad_responses, f"[{app_name}] HTTP >=400 responses: {bad_responses}"
                context.close()
            browser.close()
    finally:
        for httpd in servers:
            httpd.shutdown()

    print(
        f"Responsive matrix PASS: {len(apps)} apps x {len(VIEWPORTS)} viewports x {len(ZOOM_LEVELS)} zoom levels x {len(STATES)} states",
        flush=True,
    )


if __name__ == "__main__":
    run_matrix()

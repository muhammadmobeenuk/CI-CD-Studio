# Local integration test: separate read-only repository sessions with test-only responses.
from playwright.sync_api import sync_playwright
from pathlib import Path
import subprocess, os
root=Path(__file__).resolve().parents[1]
proc=subprocess.Popen(['node',str(root/'tests/portfolio-browser-fixture.mjs')],cwd=root,stdout=subprocess.PIPE,text=True)
try:
 assert proc.stdout.readline().strip()=='READY', 'Fixture servers did not start'
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
  page=b.new_page(viewport={'width':1440,'height':1000}); errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  page.goto('http://127.0.0.1:8787/');page.locator('#portfolioLinks a').nth(1).wait_for();page.wait_for_function("document.getElementById('mode').textContent==='LIVE CONNECTION'")
  assert 'Test-only muhammadmobeenuk/RepX-AI' in page.locator('#rows').inner_text()
  page.locator('#portfolioLinks a').nth(1).click();page.wait_for_url('http://127.0.0.1:8788/');page.wait_for_function("document.getElementById('mode').textContent==='LIVE CONNECTION'")
  assert page.locator('#workspaceName').inner_text()=='Second-project'
  assert 'Test-only test-owner/Second-project' in page.locator('#rows').inner_text()
  assert not page.locator('a[data-view=assurance]').is_visible()
  assert not page.locator('a[data-view=orchestration]').is_visible()
  assert page.locator('a[aria-label="GitHub Actions"]').get_attribute('href')=='https://github.com/test-owner/Second-project/actions'
  for width in [320,390,768,1024,1440]:
   page.set_viewport_size({'width':width,'height':1000});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
  page.locator('#portfolioLinks a').first.click();page.wait_for_url('http://127.0.0.1:8787/');page.wait_for_function("document.getElementById('mode').textContent==='LIVE CONNECTION'")
  assert page.locator('a[data-view=assurance]').is_visible();assert not errors,errors
  b.close()
 print('Portfolio: real local navigation both ways, isolated repository records, locked specialized UI, five responsive widths, zero JS errors PASS')
finally:
 proc.terminate();proc.wait(timeout=10)

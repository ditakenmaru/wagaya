"""「あなたの番」：数に入る相談のカードに札、相談の見出しの下に件数、ホームの「あなたの番」がタブの数字と同じ（見本モード）。python3 -m http.server 8765 を起動してから実行"""
import os, re, tempfile
from playwright.sync_api import sync_playwright
PORT = os.environ.get('WAGAYA_PORT', '8765')
SHOT_DIR = os.environ.get('WAGAYA_SHOT_DIR', tempfile.gettempdir())
fails = 0
def ok(c, m):
    global fails
    if not c: fails += 1
    print('ok' if c else 'NG', m)
def check(pg, label, want_q, other_q):
    pg.goto('http://localhost:%s/index.html?demo=1%s' % (PORT, label)); pg.wait_for_timeout(1500)
    chip = pg.locator('.statchip', has_text='あなたの番')
    n_home = int(re.sub(r'\D', '', chip.inner_text()) or 0) if chip.count() else -1
    tab = pg.locator("nav.tabbar button[aria-label^=\"相談・連絡\"]")
    tab.first.click(); pg.wait_for_timeout(500)
    badge = pg.evaluate("""() => { const b = [...document.querySelectorAll("nav.tabbar button")].find(x => (x.getAttribute("aria-label")||"").startsWith("相談・連絡")); const m = b && b.textContent.match(/\\d+/); return m ? +m[0] : 0; }""")
    ok(n_home == badge, label + ' ホームの「あなたの番」%d とタブの数字 %d が同じ' % (n_home, badge))
    ok(pg.locator('.dcard', has_text=want_q).locator('[data-dec-turn]').count() == 1, label + ' 答える相談に札')
    ok(pg.locator('.dcard', has_text=other_q).locator('[data-dec-turn]').count() == 0, label + ' 答えた相談に札なし')
    ok('あなたが答える相談 1件' in pg.locator('[data-dec-turnline]').inner_text(), label + ' 見出しの下に件数')
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 390, 'height': 844})
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    check(pg, '', '来年の旅行', '週末の朝ごはん')
    pg.locator('[data-sec="decide"]').scroll_into_view_if_needed(); pg.wait_for_timeout(300)
    pg.locator('[data-sec="decide"]').screenshot(path=os.path.join(SHOT_DIR, 'dec_turn.png'))
    check(pg, '&wife=1', '週末の朝ごはん', '来年の旅行')
    ok(not errs, 'JSエラーなし ' + str(errs))
    b.close()
print('FAIL', fails) if fails else print('ALL OK')
raise SystemExit(1 if fails else 0)

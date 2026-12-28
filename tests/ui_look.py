"""見た目はガラス（v141。見本モード）：最初からガラスの印が付き、カードが半透明になり、上のバーの色もガラスの地の色。メニューに見た目の切り替えは無い。"""
import os
from playwright.sync_api import sync_playwright
PORT = os.environ.get('WAGAYA_PORT', '8765'); URL = 'http://localhost:%s/?demo=1' % PORT
fails = 0
def ok(c, m):
    global fails
    print(('ok ' if c else 'NG ') + m); fails += 0 if c else 1
with sync_playwright() as p:
    b = p.chromium.launch(); errs = []
    pg = b.new_page(viewport={'width': 390, 'height': 844}); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(1800)
    card = '[style*="background: var(--card)"]'
    ok(pg.evaluate('document.documentElement.getAttribute("data-look")') == 'glass', '最初からガラス')
    ok('rgba' in pg.eval_on_selector(card, 'e=>getComputedStyle(e).backgroundColor'), 'カードが半透明')
    ok(pg.eval_on_selector(card, 'e=>getComputedStyle(e).backdropFilter') in ('none', ''), 'カードはぼかさない')
    ok(pg.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--card').trim().toUpperCase()") == '#FFFFFF', '--card そのものは変えない')
    ok(pg.evaluate("document.querySelector('meta[name=\"theme-color\"]').content") == '#DCE7FA', '上のバーの色はガラスの地')
    ok(pg.evaluate("document.querySelectorAll('[data-look-pick]').length") == 0, 'メニューに見た目の切り替えは無い')
    pg.evaluate("localStorage.setItem('demo.look',JSON.stringify('std'))"); pg.reload(); pg.wait_for_timeout(1200)
    ok(pg.evaluate('document.documentElement.getAttribute("data-look")') == 'glass', '前に標準を選んだ端末でもガラス')
    ok(not errs, 'エラーなし %s' % errs)
    b.close()
print('ALL OK' if not fails else '%d NG' % fails)

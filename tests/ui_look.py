"""見た目の切り替え（v138。見本モード）：メニューで「ガラス」にすると html[data-look] が付き、カードが半透明になる。
読み直しても残る。「標準」で戻る。選択の玉（--card）は透けない。"""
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
    pg.goto(URL); pg.wait_for_timeout(2000)
    card = '[style*="background: var(--card)"]'
    solid = pg.eval_on_selector(card, 'e=>getComputedStyle(e).backgroundColor')
    ok(pg.evaluate('document.documentElement.getAttribute("data-look")') is None, '最初は標準')
    ok(pg.evaluate("document.querySelectorAll('[data-look-pick] button').length") == 4, 'メニューに見た目の切り替えが4つ')
    pg.evaluate("[...document.querySelectorAll('[data-look-pick] button')].find(b=>b.textContent.trim()==='ガラス').click()")
    pg.wait_for_timeout(300)
    ok(pg.evaluate('document.documentElement.getAttribute("data-look")') == 'glass', 'ガラスにすると印が付く')
    glass = pg.eval_on_selector(card, 'e=>getComputedStyle(e).backgroundColor')
    ok(glass != solid and 'rgba' in glass, 'カードが半透明になる（%s→%s）' % (solid, glass))
    ok(pg.eval_on_selector(card, 'e=>getComputedStyle(e).backdropFilter') in ('none', ''), 'カードはぼかさない')
    ok(pg.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--card').trim().toUpperCase()") == '#FFFFFF', '--card そのものは変えない')
    ok(pg.evaluate("document.querySelector('[data-look-pick] button[aria-pressed=\"true\"]').textContent.trim()") == 'ガラス', '選んだ方が押された状態')
    pg.reload(); pg.wait_for_timeout(1500)
    ok(pg.evaluate('document.documentElement.getAttribute("data-look")') == 'glass', '読み直しても残る')
    ok(pg.evaluate("document.querySelector('meta[name=\"theme-color\"]').content") == '#DCE7FA', '上のバーの色もそろう')
    pg.evaluate("[...document.querySelectorAll('[data-look-pick] button')].find(b=>b.textContent.trim()==='標準').click()")
    pg.wait_for_timeout(300)
    ok(pg.evaluate('document.documentElement.getAttribute("data-look")') is None and pg.eval_on_selector(card, 'e=>getComputedStyle(e).backgroundColor') == solid, '標準で元に戻る')
    for name, key, tc in [('手ざわり', 'tactile', '#F4EFE6'), ('双葉', 'sprout', '#F4F6F1')]:
        pg.evaluate("[...document.querySelectorAll('[data-look-pick] button')].find(b=>b.textContent.trim()==='%s').click()" % name); pg.wait_for_timeout(300)
        ok(pg.evaluate('document.documentElement.getAttribute("data-look")') == key and pg.evaluate("document.querySelector('meta[name=\"theme-color\"]').content") == tc, '%sに切り替わる' % name)
        ok(pg.eval_on_selector(card, 'e=>getComputedStyle(e).backgroundColor+getComputedStyle(e).borderTopWidth') != solid + '0px', '%sでカードが変わる（色か縁）' % name)
    pg.evaluate("localStorage.setItem('demo.look',JSON.stringify('foo'))"); pg.reload(); pg.wait_for_timeout(1200)
    ok(pg.evaluate('document.documentElement.getAttribute("data-look")') is None, '不正な値なら標準で出る')
    ok(not errs, 'エラーなし %s' % errs)
    b.close()
print('ALL OK' if not fails else '%d NG' % fails)

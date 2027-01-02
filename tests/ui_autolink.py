"""文の中の https:// がリンクになる（v110。見本モード）。python3 -m http.server 8765 を立ててから実行"""
import os
from playwright.sync_api import sync_playwright
PORT = os.environ.get('WAGAYA_PORT', '8765')
fails = 0
def ok(c, m):
    global fails
    if not c: fails += 1
    print('ok' if c else 'NG', m)
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 390, 'height': 844}); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:%s/index.html?demo=1' % PORT); pg.wait_for_timeout(1500)
    # 相談の説明（dc.note）に入れて描画させる：見本モードの状態は画面から作る
    pg.locator('[data-dec-menu]:visible').first.click(); pg.wait_for_timeout(300)
    pg.locator('button:text-is("編集"):visible').first.click(); pg.wait_for_timeout(300)
    ta = pg.locator('#ed-qnote')
    ok(ta.count() == 1, '相談の編集画面が開く')
    ta.fill('見てね https://example.com/a/b?x=1. と <b>太字</b> と javascript:alert(1) と（https://example.org/z）')
    pg.get_by_role('button', name='保存する').click(); pg.wait_for_timeout(600)
    links = pg.locator('a.autolink')
    n = links.count()
    ok(n == 2, 'URLが2つリンクになる（%d）' % n)
    h = [links.nth(i).get_attribute('href') for i in range(n)]
    ok(h == ['https://example.com/a/b?x=1', 'https://example.org/z'], '末尾の句読点・閉じ括弧はリンクに含めない %s' % h)
    ok(links.first.get_attribute('target') == '_blank' and 'noopener' in (links.first.get_attribute('rel') or ''), '別タブで開き、noopener が付く')
    ok(pg.locator('a[href^="javascript"]').count() == 0, 'javascript: はリンクにしない')
    ok(pg.locator('.dcard b').count() == 0, 'HTMLは解釈せず文字のまま')
    ok('<b>太字</b>' in pg.inner_text('body'), '<b> がそのまま見える')
    ok(not errs, 'JSエラーなし ' + str(errs))
    b.close()
print('FAIL', fails) if fails else print('ALL OK')
raise SystemExit(1 if fails else 0)

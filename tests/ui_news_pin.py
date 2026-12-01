"""ニュースのピン留めと過去のニュース（見本モード）。python3 -m http.server 8765 を起動してから実行"""
import os
from playwright.sync_api import sync_playwright
PORT = os.environ.get('WAGAYA_PORT', '8765')
fails = 0
def ok(c, m):
    global fails
    if not c: fails += 1
    print('ok' if c else 'NG', m)
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 390, 'height': 844})
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:%s/index.html?demo=1' % PORT); pg.wait_for_timeout(1800)
    pg.locator('#w-news').scroll_into_view_if_needed(); pg.wait_for_timeout(800)
    pins = pg.locator('#w-news article.tcard [data-news-pin]')
    ok(pins.count() == 2, 'ニュースのカードにピンのボタンが出る（2枚）')
    first = pg.locator('#w-news article.tcard').first.inner_text()
    ok('見本のニュース' in first and '2日前' not in first, '最初は新しい順')
    pg.locator('#w-news article.tcard').nth(1).locator('[data-news-pin]').scroll_into_view_if_needed()
    pg.locator('#w-news article.tcard').nth(1).locator('[data-news-pin]').click(); pg.wait_for_timeout(300)
    ok('2日前' in pg.locator('#w-news article.tcard').first.inner_text(), 'ピンしたカードが先頭に来る')
    ok(pg.locator('#w-news article.tcard').first.locator('[data-news-pin]').get_attribute('aria-pressed') == 'true', 'ピン留め中は押された状態')
    t = pg.locator('[data-news-archive]')
    ok(t.count() == 1 and '1件' in t.inner_text(), '「過去のニュース（1件）」が出る')
    ok(pg.get_by_text('見本の古いニュース').count() == 0, '閉じている時は中身を出さない')
    t.scroll_into_view_if_needed(); t.click(); pg.wait_for_timeout(300)
    ok(pg.locator('[data-news-past]').count() == 1, '開くと古いニュースが並ぶ')
    t.screenshot(path='/tmp/news_arch.png')
    pg.locator('[data-news-past] [data-news-pin]').click(); pg.wait_for_timeout(300)
    ok(pg.locator('[data-news-past]').count() == 0 and pg.locator('#w-news article.tcard').count() == 3, '古いニュースをピンすると上のカードへ移る')
    ok('古いニュース' in pg.locator('#w-news article.tcard').first.inner_text(), 'ピンは先頭')
    pg.locator('#w-news article.tcard').first.locator('[data-news-pin]').click(); pg.wait_for_timeout(300)
    ok(pg.locator('#w-news article.tcard').count() == 2 and pg.locator('[data-news-archive]').count() == 1, 'ピンを外すと7日より古いものは過去へ戻る')
    ok(not errs, 'JSエラーなし ' + str(errs))
    b.close()
print('FAIL', fails) if fails else print('ALL OK')
raise SystemExit(1 if fails else 0)

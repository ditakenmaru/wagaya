"""ニュースのピン留めと過去のニュース（見本モード）。v131 から人1は調べものの「ピックアップ」で見る。python3 -m http.server 8765 を起動してから実行"""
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
    pg.locator('button[aria-label^="ニュース"]').first.click(); pg.wait_for_timeout(1500)
    sec = pg.locator('[data-sec="research"]')
    rows = sec.locator('[data-rs-pickrow]')
    ok(rows.count() == 2 and sec.locator('[data-rs-pickpin]').count() == 2, 'ピックアップに2件、ピンのボタンつき')
    ok('見本のニュース' in rows.first.inner_text() and '2日前' not in rows.first.inner_text(), '最初は新しい順')
    rows.nth(1).locator('[data-rs-pickpin]').click(); pg.wait_for_timeout(300)
    ok('2日前' in rows.first.inner_text(), 'ピンした物が先頭に来る')
    ok(rows.first.locator('[data-rs-pickpin]').get_attribute('aria-pressed') == 'true', 'ピン留め中は押された状態')
    ok(pg.get_by_text('見本の古いニュース').count() == 0, '「すべて」では過去のニュースを出さない')
    sec.locator('[data-rs-chip]', has_text='ピックアップ').click(); pg.wait_for_timeout(300)
    ok(rows.count() == 3 and sec.locator('[data-rs-act]').count() == 0, '「ピックアップ」を選ぶと過去のニュースも出て、調べものは隠れる')
    rows.first.locator('[data-rs-pick]').click(); pg.wait_for_timeout(500)
    ok(pg.locator('section[role="dialog"]').count() >= 1 or pg.get_by_text('見本モードです').count() >= 1, '押すと詳細が開く')
    ok(not pg.locator('#sec-news').is_visible(), '別のセクション「ニュース」は出さない')
    ok(not errs, 'JSエラーなし ' + str(errs))
    b.close()
print('FAIL', fails) if fails else print('ALL OK')
raise SystemExit(1 if fails else 0)

"""取り込む（v128。見本モード＝架空の中身）。ニュースタブの調べもの・テーマの情報を開くと「取り込む」＋ひとこと。取り込み済みと取り消し。人2には無い。python3 -m http.server 8765 を立ててから実行"""
import os
from playwright.sync_api import sync_playwright
PORT = os.environ.get('WAGAYA_PORT', '8765'); bad = 0
def ok(c, m):
    global bad
    print(('ok ' if c else 'NG ') + m); bad += 0 if c else 1
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 390, 'height': 844}); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:%s/index.html?demo=1' % PORT); pg.wait_for_timeout(1500)
    pg.locator('.topbtn[data-topbtn="ニュース"]').click(); pg.wait_for_timeout(1500)
    card = pg.locator('[data-rs-act]').first
    ok(card.locator('[data-rs-takebtn]').count() == 0, '閉じている時は取り込むボタンを出さない')
    card.locator('button[aria-expanded]').first.click(); pg.wait_for_timeout(500)
    ok(card.locator('[data-rs-takebtn]').count() == 1, '開くと「取り込む」が出る')
    card.locator('[data-rs-takenote]').fill('週末に試す'); card.locator('[data-rs-takebtn]').click(); pg.wait_for_timeout(600)
    ok(card.locator('[data-rs-took]').count() == 1 and '取り込み済み' in card.inner_text() and '週末に試す' in card.inner_text(), '取り込み済みとひとことが出る')
    pg.screenshot(path='/tmp/v128_take.png')
    card.locator('[data-rs-untake]').click(); pg.wait_for_timeout(600)
    ok(card.locator('[data-rs-takebtn]').count() == 1, '取り消すと元に戻る')
    info = pg.locator('[data-rs-info]').first
    if info.count():
        info.locator('button[aria-expanded]').first.click(); pg.wait_for_timeout(400)
        ok(info.locator('[data-rs-takebtn]').count() == 1, 'テーマの情報の行にも「取り込む」')
    ok(not errs, 'エラーなし ' + str(errs))
    p2 = b.new_page(viewport={'width': 390, 'height': 844}); p2.goto('http://localhost:%s/index.html?demo=1&wife=1' % PORT); p2.wait_for_timeout(1500)
    ok(p2.locator('[data-rs-takebtn]').count() == 0, '人2には無い')
print('ALL OK' if not bad else 'NG %d' % bad)

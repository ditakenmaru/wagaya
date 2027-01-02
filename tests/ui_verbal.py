"""口頭で決まった（v109。見本モード）。python3 -m http.server 8765 を立ててから実行"""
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
    n = pg.locator('[data-dec-menu]:visible').count()
    pg.locator('[data-dec-menu]:visible').first.click(); pg.wait_for_timeout(300)   # v152：「…」の中へ
    vb = pg.locator('button:text-is("口頭で決まった"):visible')
    ok(n >= 1 and vb.count() == 1, '相談中のカードの「…」に「口頭で決まった」が出る（カード%d枚）' % n)
    vb.first.click(); pg.wait_for_timeout(400)
    ta = pg.locator('#ed-text')
    ok(ta.count() == 1 and ta.input_value() == '', '一言の欄が空で開く')
    ok('通知' in pg.inner_text('body'), '相手に通知が行くことを画面に書く')
    pg.get_by_role('button', name='口頭で決まりにする').click(); pg.wait_for_timeout(300)
    ok(pg.locator('#ed-text').count() == 1, '空のままでは決まりにならない')
    ta.fill('見本：土曜に見学へ行く')
    pg.get_by_role('button', name='口頭で決まりにする').click(); pg.wait_for_timeout(600)
    pg.locator('button:has-text("過去の相談")').first.click(); pg.wait_for_timeout(400)
    body = pg.inner_text('body')
    ok(pg.locator('#ed-text').count() == 0, '決まりにしたら編集画面が閉じる')
    ok('見本：土曜に見学へ行く' in body and '口頭で決めた' in body, '決まったことと「口頭で決めた」の印が出る')
    ok(pg.locator('[data-dec-menu]:visible').count() == n - 1, '決まった相談は一覧から外れる（口頭ボタンも出ない）')
    ok(not errs, 'JSエラーなし ' + str(errs))
    b.close()
print('FAIL', fails) if fails else print('ALL OK')
raise SystemExit(1 if fails else 0)

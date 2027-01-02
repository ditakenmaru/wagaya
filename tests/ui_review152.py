"""v152 の見直し（Impeccable の critique から）：写真の「…」、相談の「…」、予定のマスは点だけ、土日は赤にしない（見本モード）。
python3 -m http.server 8765 を立ててから実行（別のポートなら WAGAYA_PORT）"""
import os
from playwright.sync_api import sync_playwright

PORT = os.environ.get('WAGAYA_PORT', '8765')
fails = []
def ok(c, m):
    print(('ok ' if c else 'NG ') + m)
    if not c: fails.append(m)

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 390, 'height': 844}); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:%s/index.html?demo=1' % PORT); pg.wait_for_timeout(1800)
    # 写真のカード：丸ボタンは「…」1つ。押すと3つの操作
    ok(pg.locator('[data-photo-menu]').count() == 1 and pg.get_by_role('button', name='写真を足す').count() == 0, '写真の操作は「…」1つにまとまっている')
    pg.locator('[data-photo-menu]').click(); pg.wait_for_timeout(300)
    ok(pg.get_by_role('button', name='写真を足す').count() == 1 and pg.get_by_role('button', name='今日の気づきを残す').count() == 1, '「…」を押すと写真を足す・気づきを残すが出る')
    pg.locator('.actsheet').get_by_role('button', name='やめる').click(); pg.wait_for_timeout(300)
    ok(pg.locator('.actsheet').count() == 0, '「やめる」で閉じる')
    # ホームの最初の画面に「つぎの担当」の名前が入る
    box = pg.get_by_text('つぎの担当').first.bounding_box()
    ok(box is not None and box['y'] + 160 < 844, '「つぎの担当」が最初の画面に見える（y=%s）' % (box and int(box['y'])))
    # 相談：見える操作は少なく、残りは「…」の中
    pg.get_by_role('button', name='相談・連絡').first.click(); pg.wait_for_timeout(800)
    card = pg.locator('article.dcard').first
    ok(card.get_by_role('button', name='Museに相談').count() == 0, '相談カードの「Museに相談」は閉じた「…」の中')
    card.locator('[data-dec-menu]').click(); pg.wait_for_timeout(300)
    sh = pg.locator('.actsheet')
    ok(sh.get_by_role('button', name='Museに相談').count() == 1 and sh.get_by_role('button', name='編集', exact=True).count() == 1, '「…」を開くと下からMuseに相談・編集が出る')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    ok(pg.locator('.actsheet').count() == 0, 'Escで閉じる')
    card.locator('[data-dec-menu]').click(); pg.wait_for_timeout(300)
    pg.locator('[data-act-backdrop]').click(position={'x': 20, 'y': 100}); pg.wait_for_timeout(300)
    ok(pg.locator('.actsheet').count() == 0, '外を押すと閉じる')
    # 予定：マスの中は点だけ。土日の数字は赤にしない
    pg.get_by_role('button', name='予定').first.click(); pg.wait_for_timeout(900)
    reds = pg.evaluate("() => [...document.querySelectorAll('[aria-label*=\"日曜\"] span')].filter(s => getComputedStyle(s).color === 'rgb(255, 59, 48)' || getComputedStyle(s).color === 'rgb(215, 0, 21)').length")
    ok(reds == 0, '日曜の数字が赤でない')
    ok(not errs, 'JSエラーなし ' + str(errs))
    b.close()
print('FAIL', fails) if fails else print('ALL OK')

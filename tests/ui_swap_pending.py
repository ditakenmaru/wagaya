"""担当替えを頼んで返事待ちの間は、頼んだ相手の名前で「頼み中」と出し、「むずかしい」で元に戻る（v106。見本モード）。
python3 -m http.server 8765 を立ててから実行する（ポートは環境変数 WAGAYA_PORT）。"""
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
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:%s/index.html?demo=1' % PORT); pg.wait_for_timeout(1800)
    # 見本：まま→とと「寝かしつけ」の依頼が返事待ち。頼まれ中の名前（とと）で出る
    lab = pg.locator('button[aria-label*="から頼み中"]')
    ok(lab.count() == 1, '返事待ちの担当は「頼み中」で出る')
    if lab.count():
        al = lab.first.get_attribute('aria-label')
        ok(al.startswith('担当：とと') and 'ままから頼み中' in al, '名前は頼んだ相手（とと）に変わる：' + al)
        ok('頼み中' in lab.first.inner_text(), '行に「頼み中」の札が出る')
    # 返事「むずかしい」で元（まま）に戻る
    pg.get_by_role('button', name='申し送り（未確認2件）').first.click(); pg.wait_for_timeout(500)
    btn = pg.get_by_role('button', name='今日はむずかしい')
    if btn.count():
        btn.first.scroll_into_view_if_needed(); btn.first.click(); pg.wait_for_timeout(600)
    ok(pg.locator('button[aria-label*="から頼み中"]').count() == 0, '「むずかしい」で「頼み中」が消える')
    ok(pg.locator('button[aria-label^="担当：まま"]').count() >= 1, '元の担当（まま）に戻る')
    ok(not errs, 'JSエラーなし ' + str(errs))
    b.close()
print('FAIL', fails) if fails else print('ALL OK')
raise SystemExit(1 if fails else 0)

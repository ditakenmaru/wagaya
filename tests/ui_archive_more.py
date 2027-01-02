"""相談・申し送り・お出かけ：消さずにアーカイブ（見本モード）。python3 -m http.server 8765 を起動してから実行"""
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
    # 相談
    sec = pg.locator('section[aria-labelledby="sec-decide"]'); sec.scroll_into_view_if_needed(); pg.wait_for_timeout(500)
    cards = sec.locator('article.dcard'); n0 = cards.count()
    ok(sec.locator('[data-dec-menu]').count() == n0, '相談：どのカードにも操作の「…」がある（v152）')
    sec.locator('[data-dec-menu]').first.click(); pg.wait_for_timeout(300)
    sh = pg.locator('.actsheet')
    ok(sh.get_by_role('button', name='消す', exact=True).count() == 0 and sh.get_by_role('button', name='アーカイブ', exact=True).count() == 1, '相談：「…」の中に「消す」はなく「アーカイブ」がある')
    sh.get_by_role('button', name='アーカイブ', exact=True).first.click(); pg.wait_for_timeout(600)
    ok(cards.count() == n0 - 1, '相談：1回押すだけでカードから消える')
    sec.locator('[data-dec-archive]').click(); pg.wait_for_timeout(300)
    ok(sec.get_by_text('アーカイブ（まだ決まっていません）').count() == 1 and sec.get_by_role('button', name='過去から戻す').count() == 1, '相談：過去の相談に入り、戻すボタンが出る')
    sec.get_by_role('button', name='過去から戻す').click(); pg.wait_for_timeout(500)
    ok(cards.count() == n0, '相談：戻すと元のカードに戻る')
    # お出かけ
    wk = pg.locator('section[aria-labelledby="sec-weekend"]'); wk.scroll_into_view_if_needed(); pg.wait_for_timeout(500)
    ok(wk.locator('[data-outings-past]').count() == 1, 'お出かけ：過去のお出かけの入口がある')
    wk.locator('[data-outings-past]').click(); pg.wait_for_timeout(300)
    ok(wk.get_by_text('見本：先月の公園').count() == 1, 'お出かけ：過去の一覧に出る')
    # 申し送り
    pg.get_by_role('button').filter(has_text='申し送り').first.click(); pg.wait_for_timeout(600)
    dlg = pg.locator('[role=dialog]:visible')
    dlg.get_by_role('button', name='過去の申し送り').click(); pg.wait_for_timeout(300)
    ok(dlg.get_by_text('見本：古い申し送り').count() == 1 and dlg.get_by_role('button', name='を戻す').count() == 1, '申し送り：過去の一覧に出て、自分の物は戻せる')
    dlg.get_by_role('button', name='を戻す').click(); pg.wait_for_timeout(500)
    ok(dlg.get_by_text('見本：古い申し送り').count() == 1 and dlg.get_by_role('button', name='アーカイブ', exact=True).count() >= 1, '申し送り：戻すと一覧に戻り、「アーカイブ」ボタンが出る')
    ok(not errs, 'JSエラーなし ' + str(errs))
    b.close()
print('FAIL' if fails else 'ALL OK'); raise SystemExit(1 if fails else 0)

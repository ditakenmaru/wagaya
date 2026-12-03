"""話題：消さずにアーカイブへ（見本モード）。python3 -m http.server 8765 を起動してから実行"""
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
    sec = pg.locator('section[aria-labelledby="sec-topics"]'); sec.scroll_into_view_if_needed(); pg.wait_for_timeout(600)
    n0 = sec.locator('article.tcard').count()
    sec.get_by_role('button', name='直す', exact=True).click(); pg.wait_for_timeout(300)
    ok(sec.get_by_role('button', name='アーカイブ', exact=True).count() == n0 and sec.get_by_text('直す・消す').count() == 0, 'カードに「消す」はなく「アーカイブ」がある')
    sec.get_by_role('button', name='直す', exact=True).first.click(); pg.wait_for_timeout(500)
    dlg = pg.locator('[role=dialog]:visible')
    ok(dlg.get_by_role('button', name='消す', exact=True).count() == 0 and dlg.get_by_role('button', name='アーカイブする').count() == 1, '編集シートに「消す」はなく「アーカイブする」がある')
    pg.get_by_role('button', name='アーカイブする').click(); pg.wait_for_timeout(700)
    ok(sec.locator('article.tcard').count() == n0 - 1, '1回押すだけで話題から消える（すぐ反映）')
    ok('（2件）' in sec.locator('[data-links-archive]').inner_text(), 'アーカイブの件数が増える')
    sec.locator('[data-links-archive]').click(); pg.wait_for_timeout(300)
    sec.get_by_role('button', name='話題に戻す').first.click(); pg.wait_for_timeout(500)
    ok(sec.locator('article.tcard').count() == n0, '「話題に戻す」で戻る')
    ok(not errs, 'JSエラーなし ' + str(errs))
    b.close()
print('FAIL' if fails else 'ALL OK'); raise SystemExit(1 if fails else 0)

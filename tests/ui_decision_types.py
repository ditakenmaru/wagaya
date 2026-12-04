"""相談のタイプ（選ぶ／書いて答える）と、ひとこと（見本モード）。python3 -m http.server 8765 を起動してから実行"""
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
    sec = pg.locator('section[aria-labelledby="sec-decide"]'); sec.scroll_into_view_if_needed(); pg.wait_for_timeout(600)
    cards = sec.locator('article.dcard'); n0 = cards.count()
    # 新規：先にタイプを選ぶ
    sec.get_by_role('button', name='相談を足す').click(); pg.wait_for_timeout(400)
    dlg = pg.locator('[role=dialog]:visible')
    ok(dlg.get_by_role('button', name='書いて答える').count() == 1 and dlg.get_by_role('button', name='選ぶ').count() == 1, '＋相談：最初にタイプ（選ぶ／書いて答える）を選ぶ')
    ok(dlg.locator('#ed-q').count() == 0, 'タイプを選ぶ前は入力欄が出ない')
    dlg.get_by_role('button', name='書いて答える').click(); pg.wait_for_timeout(300)
    ok(dlg.locator('#ed-q').count() == 1 and dlg.locator('#ed-opts').count() == 0, '書いて答える：選択肢の欄は出ない')
    dlg.locator('#ed-q').fill('次の旅行、どう思う？'); pg.wait_for_timeout(100)
    dlg.get_by_role('button', name='保存').click() if dlg.get_by_role('button', name='保存').count() else dlg.get_by_role('button', name='足す').click()
    pg.wait_for_timeout(600)
    ok(cards.count() == n0 + 1, '書いて答える相談が足される')
    c = sec.locator('article.dcard', has_text='次の旅行、どう思う？')
    ok(c.get_by_text('まだ書いていません').count() == 2, '2人ともまだ書いていない表示')
    ok(c.get_by_role('button', name='話したい').count() == 0, '書いて答える：選択肢のボタンは出ない')
    c.locator('textarea[aria-label="答えを書く"]').fill('行きたい。理由は…'); pg.wait_for_timeout(100)
    c.get_by_role('button', name='送る', exact=True).click(); pg.wait_for_timeout(500)
    c = sec.locator('article.dcard', has_text='次の旅行、どう思う？')
    ok(c.get_by_text('行きたい。理由は…').count() == 1 and c.get_by_text('まだ書いていません').count() == 1, '自分の答えが出て、相手は「まだ書いていません」')
    ok(c.get_by_role('button', name='これで決まりにする').count() == 0, '片方だけでは決まりにできない')
    # デモの見本：相手が書いた相談に自分が書いて決める
    d = sec.locator('article.dcard', has_text='見本：来年の旅行')
    ok(d.get_by_text('見本：2人で行きたいな').count() == 1, '相手の文章が見える')
    d.locator('textarea').fill('私も行きたい'); d.get_by_role('button', name='送る', exact=True).click(); pg.wait_for_timeout(500)
    d = sec.locator('article.dcard', has_text='見本：来年の旅行')
    ok(d.get_by_role('button', name='これで決まりにする').count() == 1, '2人が書くと決まりにできる')
    d.get_by_role('button', name='これで決まりにする').click(); pg.wait_for_timeout(400)
    ok(sec.locator('article.dcard', has_text='見本：来年の旅行').count() == 1 and pg.get_by_text('決まったことを一言書いてください').count() >= 1, '決まったことが空だと決まらない')
    d.get_by_label('決まったこと').fill('来春に行く'); d.get_by_role('button', name='これで決まりにする').click(); pg.wait_for_timeout(600)
    ok(sec.locator('article.dcard', has_text='見本：来年の旅行').count() == 0, '決まると一覧から（アーカイブへ）移る')
    # 選ぶ：ひとこと
    e = sec.locator('article.dcard', has_text='見本：週末の朝ごはん')
    ok(e.get_by_label('ひとこと（任意）').count() == 1, '選ぶ：答えを選んでいるとひとこと欄が出る')
    e.get_by_label('ひとこと（任意）').fill('パンの気分'); e.get_by_role('button', name='送る', exact=True).click(); pg.wait_for_timeout(500)
    e = sec.locator('article.dcard', has_text='見本：週末の朝ごはん')
    ok(e.get_by_text('パンの気分').count() >= 1, 'ひとことがカードに出る')
    ok(not errs, 'JSエラーなし ' + str(errs))
    b.close()
print('FAIL' if fails else 'ALL OK'); raise SystemExit(1 if fails else 0)

"""相談：送った人は答えなくてよい（文言）と、コメントは新しい順（最新が一番上）。見本モード。python3 -m http.server 8765 を起動して実行"""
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
    pg.goto('http://localhost:%s/index.html?demo=1' % PORT); pg.wait_for_timeout(1500)
    pg.get_by_text('＋ 相談').first.click(); pg.wait_for_timeout(300); pg.locator('[role=dialog]:visible').get_by_role('button', name='選ぶ').click(); pg.wait_for_timeout(250)
    pg.fill('#ed-q', '見本：順番の相談'); pg.get_by_role('button', name='保存').first.click(); pg.wait_for_timeout(600)
    card = pg.locator('.dcard', has_text='見本：順番の相談')
    ok(card.count() == 1, '相談カードができる')
    ok(card.get_by_text('答えなくても決められます').count() == 1, '送った人：答えなくても決められる、と出る')
    for t in ['一つ目', '二つ目', '三つ目']:
        card.get_by_role('button', name='コメントする', exact=True).first.click(); pg.wait_for_timeout(200)
        pg.fill('#dec-comment-input', t); pg.get_by_role('button', name='送信').first.click(); pg.wait_for_timeout(400)
        if card.get_by_role('button', name='コメントを閉じる').count() == 0 and card.get_by_text('コメント').count():
            pass
    txt = card.inner_text()
    i1, i2, i3 = txt.find('一つ目'), txt.find('二つ目'), txt.find('三つ目')
    ok(i3 >= 0 and i2 >= 0 and i3 < i2, 'コメント：最新（三つ目）が二つ目より上')
    ok(i1 < 0 and card.get_by_text('古いコメントをさらに見る（1件）').count() == 1, 'コメント：古い1件は「古いコメントをさらに見る」の中')
    card.get_by_text('古いコメントをさらに見る').click(); pg.wait_for_timeout(300)
    txt = card.inner_text(); i1, i2, i3 = txt.find('一つ目'), txt.find('二つ目'), txt.find('三つ目')
    ok(0 <= i3 < i2 < i1, 'コメント：開くと 三つ目→二つ目→一つ目')
    # 書く相談：送った人には書く欄を出さない
    pg.get_by_text('＋ 相談').first.click(); pg.wait_for_timeout(300); pg.locator('[role=dialog]:visible').get_by_role('button', name='書いて答える').click(); pg.wait_for_timeout(250)
    pg.fill('#ed-q', '見本：書く相談'); pg.get_by_role('button', name='保存').first.click(); pg.wait_for_timeout(600)
    wc = pg.locator('.dcard', has_text='見本：書く相談')
    ok(wc.count() == 1, '書く相談のカードができる')
    ok(wc.locator('textarea').count() == 0, '書く相談：送った人には自分の書く欄が出ない')
    ok(wc.get_by_text('まだ書いていません').count() == 1, '書く相談：送った人の行は出ず、相手の行だけ')
    ok(wc.get_by_role('button', name='コメントする', exact=True).count() == 1, '書く相談：コメントはできる')
    ok(not errs, 'エラーなし %s' % errs)
    b.close()
raise SystemExit(1 if fails else 0)

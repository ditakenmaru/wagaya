"""これから（ライフイベント。v122。見本モード＝架空の中身）。2人とも見えて足せる。v124から専用のタブ「これから」（ホームには出さない）。python3 -m http.server 8765 を立ててから実行"""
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
    for who, q in (('人1', ''), ('人2', '&wife=1')):
        pg = b.new_page(viewport={'width': 390, 'height': 844}); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto('http://localhost:%s/index.html?demo=1%s' % (PORT, q)); pg.wait_for_timeout(1800)
        ok(not pg.locator('#sec-life').is_visible(), who + ': ホームには出さない')
        pg.locator('nav.tabbar button[aria-label^="これから"]').first.click(); pg.wait_for_timeout(900)
        sec = pg.locator('[data-sec="life"]')
        ok(pg.locator('#sec-life').is_visible(), who + ': タブ「これから」に出る')
        ok(sec.locator('[data-life-event]').count() == 2, who + ': 12か月以内のイベントが2件（%d）' % sec.locator('[data-life-event]').count())
        ok(sec.locator('[data-life-prep]').count() == 2 and '準備 0/2' in sec.inner_text(), who + ': 準備が2件と数')
        ok(sec.locator('[data-life-nextrow]').count() == 2, who + ': 一番上に「次にやること」')
        if who == '人1':
            pg.screenshot(path='/tmp/life.png', full_page=False)
            sec.locator('[data-life-prep] button[aria-label="済にする"]').first.click(); pg.wait_for_timeout(400)
            ok('準備 1/2' in sec.inner_text() and sec.locator('[data-life-event]').first.locator('[data-life-prep]').count() == 1 and sec.locator('[data-life-done]').count() == 1, '済にすると数が変わり、済みはたたむ')
            ok(sec.locator('[data-life-nextrow]').count() == 1, '次にやることから済んだ物が消える')
            ok('2〜3歳' in sec.inner_text() and 'あと' in sec.inner_text(), '年の区切りに双子の年齢、行事に「あと○か月」')
            sec.locator('[data-life-more]').click(); pg.wait_for_timeout(300)
            ok(sec.locator('[data-life-event]').count() == 3 and '見本：小学校の入学' in sec.inner_text(), '「もっと先」で先のイベントも出る')
        # 準備を足す（2人とも）
        sec.locator('[data-life-addprep]').first.click(); pg.wait_for_timeout(400)
        pg.locator('#ed-lwhat').fill('見本：ビデオを頼むか決める'); pg.wait_for_timeout(100)
        pg.get_by_role('button', name='保存する').click(); pg.wait_for_timeout(500)
        ok('見本：ビデオを頼むか決める' in sec.inner_text() and sec.locator('[data-life-event]').first.locator('[data-life-prep]').count() == (2 if who == '人1' else 3), who + ': 準備を足せる')
        # イベントを足す
        sec.locator('[data-life-add]').click(); pg.wait_for_timeout(400)
        pg.locator('#ed-lwhat').fill('見本：運動会'); pg.wait_for_timeout(100)
        pg.get_by_role('button', name='保存する').click(); pg.wait_for_timeout(500)
        ok('見本：運動会' in sec.inner_text(), who + ': イベントを足せる（来月）')
        # 準備のあるイベントは消せない
        sec.locator('[data-life-event] > button').first.click(); pg.wait_for_timeout(400)
        dl = pg.locator('section[role="dialog"]').get_by_role('button', name='消す', exact=True)
        ok(dl.count() == 1, who + ': 編集に「消す」がある')
        dl.first.click(); pg.wait_for_timeout(400)
        ok('見本：七五三' in sec.inner_text(), who + ': 準備のあるイベントは消えない')
        ok(not errs, who + ': エラーなし %s' % errs)
        pg.close()
    b.close()
print(fails and '%d NG' % fails or 'ALL OK')
raise SystemExit(1 if fails else 0)

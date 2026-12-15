"""今年の目標と週の振り返り（v123。見本モード＝架空の中身）。人1だけの「じぶん」タブ。ホームの入口（じぶん・これから）。python3 -m http.server 8765 を立ててから実行"""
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
    pg.goto('http://localhost:%s/index.html?demo=1' % PORT); pg.wait_for_timeout(4500)
    links = pg.locator('[data-home-link]')
    ok(links.count() == 2 and pg.locator('[data-home-link="goals"]').count() == 1 and pg.locator('[data-home-link="life"]').count() == 1, '人1: ホームに入口が2つ（じぶん・これから）')
    ok('判断待ち 2件' in pg.locator('[data-home-link="goals"]').inner_text(), '入口に判断待ちの数')
    ok(not pg.locator('#sec-goals').is_visible(), 'ホームに目標の中身は出さない')
    pg.locator('[data-home-link="goals"]').click(); pg.wait_for_timeout(1000)
    sec = pg.locator('[data-sec="goals"]')
    ok(pg.locator('#sec-goals').is_visible(), '入口で「じぶん」の今年の目標へ移る')
    ok('見本：毎日を気持ちよく過ごす' in sec.inner_text() and sec.locator('[data-goal-small]').count() == 2, '大目標1つと小目標2つ')
    # 振り返り
    chk = sec.locator('[data-goal-check]')
    chk.get_by_role('button', name='4', exact=True).click(); pg.wait_for_timeout(300)
    ok(chk.get_by_role('button', name='4', exact=True).get_attribute('aria-pressed') == 'true', '振り返り：楽しく働けたを押せる')
    chk.locator('[aria-label="自分を追い詰めていない"]').get_by_role('button', name='はい').click(); pg.wait_for_timeout(200)
    chk.locator('[aria-label="休めた"]').get_by_role('button', name='はい').click(); pg.wait_for_timeout(300)
    ok(chk.locator('[role="img"]').count() == 4, '直近の週の並びに今週が足される')
    # 小目標を足す（3つまで）
    sec.get_by_role('button', name='＋ 小目標（3つまで）').click(); pg.wait_for_timeout(300)
    pg.locator('#ed-gwhat').fill('見本：家の仕組みを2人で回す'); pg.locator('#ed-gdue').fill('2月'); pg.wait_for_timeout(100)
    pg.get_by_role('button', name='保存する').click(); pg.wait_for_timeout(400)
    ok(sec.locator('[data-goal-small]').count() == 3 and sec.get_by_role('button', name='＋ 小目標（3つまで）').count() == 0, '小目標を足せる。3つで足すボタンが消える')
    # 状態を変える
    sec.locator('[data-goal-small]').first.click(); pg.wait_for_timeout(300)
    pg.locator('section[role="dialog"]').get_by_role('button', name='済', exact=True).click(); pg.get_by_role('button', name='保存する').click(); pg.wait_for_timeout(300)
    ok('済' in sec.locator('[data-goal-small]').first.inner_text(), '状態を「済」にできる')
    ok(pg.locator('[data-sec="asks"] [data-rs-ask]').count() == 3, '同じタブに判断待ち')
    pg.locator('[data-sec="goals"]').screenshot(path='/tmp/goals.png')
    pg.locator('button[aria-label^="ホーム"]').first.click(); pg.wait_for_timeout(600)
    ok('済1/3' in pg.locator('[data-home-link="goals"]').inner_text(), 'ホームの入口の数が変わる')
    ok(not errs, 'エラーなし %s' % errs)
    p2 = b.new_page(viewport={'width': 390, 'height': 844})
    p2.goto('http://localhost:%s/index.html?demo=1&wife=1' % PORT); p2.wait_for_timeout(3500)
    ok(p2.locator('[data-home-link="goals"]').count() == 0 and p2.locator('[data-home-link="life"]').count() == 1, '人2: 入口は「これから」だけ')
    ok(p2.locator('button[aria-label^="じぶん"]').count() == 0 and p2.locator('#sec-goals').count() == 0, '人2: 「じぶん」も目標も無い')
    b.close()
print(fails and '%d NG' % fails or 'ALL OK')
raise SystemExit(1 if fails else 0)

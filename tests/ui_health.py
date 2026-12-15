"""健康タブ（v115。見本モード＝架空の数字）。人1にだけ出る・ホームには出ない・人2には出ない。python3 -m http.server 8765 を立ててから実行"""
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
    # 人1
    pg = b.new_page(viewport={'width': 390, 'height': 844}); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:%s/index.html?demo=1' % PORT); pg.wait_for_timeout(1500)
    tab = pg.locator('button[aria-label="健康"]')
    ok(tab.count() == 1, '人1: 下のタブに「健康」が出る')
    ok(pg.locator('#sec-health').count() == 1 and not pg.locator('#sec-health').is_visible(), '人1: ホームには健康の中身を出さない')
    tab.first.click(); pg.wait_for_timeout(1200)
    ok(pg.locator('#sec-health').is_visible(), '人1: タブを開くと健康が出る')
    t = pg.inner_text('[data-sec="health"]')
    ok('5/5' in t and '4/7' in t, '人1: 歩数の日数と散歩の回数のカード（%s）' % t.replace('\n', ' ')[:80])
    ok('まだありません' in t and '7日' in t, '人1: 7日分の歩数と、今日はまだの表示')
    ok(pg.locator('[data-sec="health"] [role=group]').count() == 7, '人1: 7日分の棒')
    ok('ふりかえりと次の一手' in t and '昨日までの6日の平均は' in t and '散歩した日の平均' in t and '医療のアドバイスではありません' in t, '人1: 分析・今日・次の一手が出る（数字から決まる文）')
    ok(pg.locator('[data-sec="health"] input, [data-sec="health"] textarea').count() == 0, '入力欄は無い（見るだけ）')
    pg.screenshot(path='/tmp/health.png')
    ok(not errs, 'JSエラーなし ' + str(errs))
    # 人2（見本の妻の表示）
    pg2 = b.new_page(viewport={'width': 390, 'height': 844}); errs2 = []; pg2.on('pageerror', lambda e: errs2.append(str(e)))
    pg2.goto('http://localhost:%s/index.html?demo=1&wife=1' % PORT); pg2.wait_for_timeout(1500)
    ok(pg2.locator('button[aria-label="健康"]').count() == 0, '人2: 下のタブに健康が出ない')
    ok(pg2.locator('#sec-health').count() == 0, '人2: 健康の見出しも無い')
    ok(not errs2, '人2: JSエラーなし ' + str(errs2))
    b.close()
print('NG %d' % fails if fails else 'ALL OK')
raise SystemExit(1 if fails else 0)

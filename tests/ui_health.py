"""健康タブ（v118。見本モード＝架空の数字）。人1にだけ出る・ホームには出ない・人2には出ない。python3 -m http.server 8765 を立ててから実行"""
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
    tab = pg.locator(".topbtn[data-topbtn=\"健康\"]")
    ok(tab.count() == 1, '人1: 上のバーに「健康」が出る')
    ok(pg.locator('#sec-health').count() == 1 and not pg.locator('#sec-health').is_visible(), '人1: ホームには健康の中身を出さない')
    tab.first.click(); pg.wait_for_timeout(1200)
    ok(pg.locator('#sec-health').is_visible(), '人1: タブを開くと健康が出る')
    t = pg.inner_text('[data-sec="health"]')
    ok('5/5' in t and '4/7' in t, '人1: 歩数の日数と散歩の回数のカード（%s）' % t.replace('\n', ' ')[:80])
    ok('6,240' in t and '/ 8,000歩' in t and 'あと 1,760歩' in t, '人1: 今日の輪（歩数・目安・あと何歩）')
    ok(pg.locator('[data-sec="health"] circle[stroke-dasharray]').count() >= 3, '人1: 輪は SVG（今日と週の目標2つ）')
    img = pg.locator('[data-sec="health"] img')
    ok(img.count() == 1 and (img.get_attribute('src') or '').startswith('data:image/svg+xml'), '人1: 期間の図（SVG）が出る')
    for name in ['月', '6か月', '年', '週']:
        src0 = img.get_attribute('src'); pg.get_by_role('button', name=name, exact=True).click(); pg.wait_for_timeout(300)
        ok(pg.get_by_role('button', name=name, exact=True).get_attribute('aria-pressed') == 'true', '人1: 期間「%s」を選べる' % name)
    t = pg.inner_text('[data-sec="health"]')
    ok('1日の平均' in t and '移動平均' in t and '次の一手' in t, '人1: 平均と移動平均の凡例・次の一手')
    ok('最高' in t and '30日の達成' in t, '人1: 記録のカード')
    ok('曜日ごとの平均' in t and '伸びしろ' in t and '最少' in t, '人1: 曜日ごとの平均')
    ok('散歩と歩数' in t and '散歩した日' in t, '人1: 散歩した日としなかった日')
    pg.get_by_role('button', name='くわしく見る').click(); pg.wait_for_timeout(300); pg.get_by_role('button', name='データについて ›').click(); pg.wait_for_timeout(300)
    t = pg.inner_text('[data-sec="health"]')
    ok('直近30日の平均は' in t and '医療のアドバイスではありません' in t, '人1: くわしく見る・データについてで、分析と注記が開く')
    ok(pg.locator('[data-sec="health"] input, [data-sec="health"] textarea').count() == 0, '入力欄は無い（見るだけ）')
    pg.screenshot(path='/tmp/health.png')
    ok(not errs, 'JSエラーなし ' + str(errs))
    # 人2（見本の妻の表示）
    pg2 = b.new_page(viewport={'width': 390, 'height': 844}); errs2 = []; pg2.on('pageerror', lambda e: errs2.append(str(e)))
    pg2.goto('http://localhost:%s/index.html?demo=1&wife=1' % PORT); pg2.wait_for_timeout(1500)
    ok(pg2.locator(".topbtn[data-topbtn=\"健康\"]").count() == 0, '人2: 下のタブに健康が出ない')
    ok(pg2.locator('#sec-health').count() == 0, '人2: 健康の見出しも無い')
    ok(not errs2, '人2: JSエラーなし ' + str(errs2))
    b.close()
print('NG %d' % fails if fails else 'ALL OK')
raise SystemExit(1 if fails else 0)

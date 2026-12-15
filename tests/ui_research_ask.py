"""判断待ち（v121。v123から「じぶん」タブ。見本モード＝架空の中身）。調べものの種類「判断」に、やる／やらない／保留＋ひとことで返す。人1だけ。python3 -m http.server 8765 を立ててから実行"""
import os, json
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
    sent = []
    pg.goto('http://localhost:%s/index.html?demo=1' % PORT); pg.wait_for_timeout(4500)
    tab = pg.locator('button[aria-label^="じぶん"]').first
    ok('判断待ち 2件' in (tab.get_attribute('aria-label') or ''), '下のタブ「じぶん」に判断待ちの数（%s）' % tab.get_attribute('aria-label'))
    ok('判断待ち' not in (pg.locator('button[aria-label^="ニュース"]').first.get_attribute('aria-label') or ''), 'ニュースのタブには判断待ちの数を出さない')
    tab.click(); pg.wait_for_timeout(1000)
    sec = pg.locator('[data-sec="asks"]')
    ok(sec.locator('[data-rs-ask]').count() == 3, '判断のカードが3件（待ち2・返事済み1）')
    ok(sec.locator('[data-rs-askhead]').inner_text() == '判断待ち 2件', '見出しに待ちの数')
    ok(pg.locator('[data-sec="research"] [data-rs-ask]').count() == 0, '調べものには判断待ちを出さない')
    ok(sec.locator('[data-rs-ask]').first.locator('[data-rs-ans]').count() == 3, '待ちのカードに3つのボタン')
    last = sec.locator('[data-rs-ask="rdemoask3ccc"]')
    ok('保留' in last.locator('[data-rs-anslabel]').inner_text() and '来週もう一度' in last.inner_text(), '返事済みは返事とひとことを出す')
    pg.screenshot(path='/tmp/research_ask.png', full_page=False)
    # ひとことを書いて「やる」
    c1 = sec.locator('[data-rs-ask="rdemoask1aaa"]')
    c1.get_by_role('button', name='詳細とひとこと').click(); pg.wait_for_timeout(300)
    ok('見本の理由です' in c1.inner_text(), '詳細で要点が出る')
    c1.locator('[data-rs-asknote]').fill('見本：7時にする'); pg.wait_for_timeout(200)
    c1.locator('[data-rs-ans="やる"]').click(); pg.wait_for_timeout(600)
    ok(c1.locator('[data-rs-anslabel]').count() == 1 and 'やる' in c1.locator('[data-rs-anslabel]').inner_text() and '7時にする' in c1.inner_text(), '「やる」で返事済みの表示になり、ひとことも出る')
    ok(sec.locator('[data-rs-askhead]').inner_text() == '判断待ち 1件' and '判断待ち 1件' in (tab.get_attribute('aria-label') or ''), '待ちの数が減る')
    # 変える
    c1.get_by_role('button', name='変える').click(); pg.wait_for_timeout(300)
    ok(c1.locator('[data-rs-ans="やる"]').get_attribute('aria-pressed') == 'true', '「変える」で今の返事が押された状態のボタンに戻る')
    c1.locator('[data-rs-ans="保留"]').click(); pg.wait_for_timeout(500)
    ok('保留' in c1.locator('[data-rs-anslabel]').inner_text(), '返事を変えられる')
    ok(not errs, 'エラーなし %s' % errs)
    # 人2には出ない
    p2 = b.new_page(viewport={'width': 390, 'height': 844})
    p2.goto('http://localhost:%s/index.html?demo=1&wife=1' % PORT); p2.wait_for_timeout(2500)
    ok(p2.locator('[data-rs-ask]').count() == 0, '人2には判断待ちを出さない')
    b.close()
print(fails and '%d NG' % fails or 'ALL OK')
raise SystemExit(1 if fails else 0)

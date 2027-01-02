"""下のタブと上のバー（v124。見本モード）。下は2人とも ホーム・相談・連絡・ごはん・予定・これから。ニュース（2人）とじぶん（人1だけ）は上のバーの右。ロゴでホームへ。python3 -m http.server 8765 を立ててから実行"""
import os
from playwright.sync_api import sync_playwright
PORT = os.environ.get('WAGAYA_PORT', '8765')
fails = 0
def ok(c, m):
    global fails
    if not c: fails += 1
    print('ok' if c else 'NG', m)
TABS = ['ホーム', '相談・連絡', 'ごはん', '予定', 'これから']
with sync_playwright() as p:
    b = p.chromium.launch(); errs = []
    for q, who in [('', '人1'), ('&wife=1', '人2')]:
        pg = b.new_page(viewport={'width': 390, 'height': 844}); pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto('http://localhost:%s/index.html?demo=1%s' % (PORT, q)); pg.wait_for_timeout(3500)
        labs = [a.split('（')[0] for a in pg.locator('nav.tabbar button').evaluate_all('e=>e.map(x=>x.getAttribute("aria-label"))')]
        ok(labs == TABS, who + ': 下のタブは5つ %s' % labs)
        top = [a.split('（')[0] for a in pg.locator('.topbtn').evaluate_all('e=>e.map(x=>x.getAttribute("aria-label"))')]
        ok(top == (['ニュース', 'じぶん', '健康'] if who == '人1' else ['ニュース']), who + ': 上のバーの右 %s' % top)
        pg.locator('.topbtn[data-topbtn="ニュース"]').click(); pg.wait_for_timeout(800)
        ok(pg.locator('.topbtn[data-topbtn="ニュース"]').get_attribute('aria-current') == 'page' and pg.locator('nav.tabbar button[aria-current="page"]').count() == 0, who + ': ニュースを開くと上のアイコンが選ばれた状態')
        pg.locator('.brand').click(); pg.wait_for_timeout(800)
        ok((pg.locator('nav.tabbar button[aria-current="page"]').get_attribute('aria-label') or '').startswith('ホーム'), who + ': ロゴでホームへ戻る')
        if who == '人1':
            ok(pg.evaluate("() => [...document.querySelectorAll('.topdot')].every(d => getComputedStyle(d).backgroundColor !== 'rgb(255, 59, 48)')") and pg.locator('[data-home-link]').count() == 0, '人1: 上のバーの点は赤にしない（v152で青い点）。ホームにじぶん・これからの入口も出さない（v130）')
            box = pg.locator('.appbar').bounding_box()
            ok(box['height'] < 80, '上のバーが2段にならない（%d）' % box['height'])
    ok(not errs, 'エラーなし %s' % errs)
    b.close()
print(fails and '%d NG' % fails or 'ALL OK')
raise SystemExit(1 if fails else 0)

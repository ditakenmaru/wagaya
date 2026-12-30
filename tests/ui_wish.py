"""年間のやりたいこと（v151。見本モード、人1）：じぶんの中に集計と月を選ぶ図。月を押すとその月の項目、丸で済、空の月は例、足す・直す。妻の画面には出ない。"""
import os
from playwright.sync_api import sync_playwright
PORT = os.environ.get('WAGAYA_PORT', '8765'); URL = 'http://localhost:%s/?demo=1' % PORT
fails = 0
def ok(c, m):
    global fails
    print(('ok ' if c else 'NG ') + m); fails += 0 if c else 1
with sync_playwright() as p:
    b = p.chromium.launch(); errs = []
    pg = b.new_page(viewport={'width': 390, 'height': 844}); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(1500)
    pg.evaluate("[...document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||'').includes('じぶん')).click()"); pg.wait_for_timeout(1500)
    W = "[...document.querySelectorAll('[data-wish]')].find(d=>d.getClientRects().length)"
    ok(pg.evaluate(W + "?true:false"), 'じぶんにやりたいことがある')
    ok('1 / 3 件済' in pg.evaluate("(" + W + ").textContent"), '集計は 1 / 3 件済')
    ok(pg.evaluate("(" + W + ").querySelectorAll('[aria-label=\"月を選ぶ\"] button').length") == 12, '月の棒が12本')
    pg.evaluate("[...(" + W + ").querySelectorAll('[aria-label=\"月を選ぶ\"] button')][0].click()"); pg.wait_for_timeout(300)
    t = pg.evaluate("(" + W + ").textContent")
    ok('今年の写真' in t and '初詣' in t, '1月を押すと1月の項目')
    pg.evaluate("(" + W + ").querySelector('[data-wish-list] button[aria-pressed=false]').click()"); pg.wait_for_timeout(300)
    ok('2 / 3 件済' in pg.evaluate("(" + W + ").textContent"), '丸を押すと済になり集計が変わる')
    pg.evaluate("[...(" + W + ").querySelectorAll('[aria-label=\"月を選ぶ\"] button')][1].click()"); pg.wait_for_timeout(300)
    ok('例：' in pg.evaluate("(" + W + ").textContent"), '空の月は例を出す')
    pg.evaluate("(" + W + ").querySelector('[data-wish-ex]').click()"); pg.wait_for_timeout(500)
    ok(pg.evaluate("document.getElementById('ed-wwhat').value") != '', '例を押すと文が入ったシートが開く')
    pg.fill('#ed-wwhat', '見本：豆まき'); pg.evaluate("[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.includes('保存する')).click()"); pg.wait_for_timeout(500)
    tx = pg.evaluate("(" + W + ").textContent"); ok("見本：豆まき" in tx and "2月0 / 1" in tx, "足すと2月に入る")
    if pg.evaluate("[...document.querySelectorAll('[data-wish-year]')].some(b=>b.getClientRects().length)"):   # 12月だけ
        t0 = pg.evaluate("[...document.querySelectorAll('[data-wish-year]')].find(b=>b.getClientRects().length).closest('div').textContent")
        pg.evaluate("[...document.querySelectorAll('[data-wish-year]')].find(b=>b.getClientRects().length).click()"); pg.wait_for_timeout(300)
        t1 = pg.evaluate("[...document.querySelectorAll('[data-wish-year]')].find(b=>b.getClientRects().length).closest('div').textContent")
        ok(t0 != t1 and '年のやりたいこと' in t1, '12月は今年と来年を切り替えられる')
    ok(not errs, 'エラーなし %s' % errs)
    pw = b.new_page(viewport={'width': 390, 'height': 844}); pw.goto(URL + '&wife=1'); pw.wait_for_timeout(1500)
    ok(pw.evaluate("document.querySelectorAll('[data-wish]').length") == 0 and 'やりたいこと' not in pw.evaluate("document.body.innerText"), '妻の画面には出ない')
    b.close()
print('ALL OK' if not fails else '%d NG' % fails)

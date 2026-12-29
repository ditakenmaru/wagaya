"""行った（v149。見本モード）：今週末のカードの「行った」で過去のお出かけの先頭に移る（画面は動かさない）。次にリストを開くとその行が光る。元に戻すで今週末に戻る。過去の行は押すと詳細。"""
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
    btn = "[...document.querySelectorAll('[data-went]')].find(b=>b.getClientRects().length)"
    ok(pg.evaluate(btn + "?true:false"), '今週末のカードに「行った」がある')
    name = pg.evaluate("(" + btn + ").closest('article').querySelector('button').textContent.trim()")
    n0 = pg.evaluate("[...document.querySelectorAll('[data-went]')].filter(b=>b.getClientRects().length).length")
    pg.evaluate("(" + btn + ").click()"); pg.wait_for_timeout(500)
    ok(pg.evaluate("[...document.querySelectorAll('[data-went]')].filter(b=>b.getClientRects().length).length") == n0 - 1, '押すと今週末から消える')
    pg.evaluate("document.querySelector('[data-outings-past]').click()"); pg.wait_for_timeout(300)
    first = pg.evaluate("(()=>{const r=[...document.querySelectorAll('[data-past-id]')].find(r=>r.getClientRects().length);return r?r.textContent:''})()")
    ok(name in first, '過去のお出かけの先頭に入る（%s）' % name)
    ok('accent-soft' in (pg.evaluate("[...document.querySelectorAll('[data-past-id]')].find(r=>r.getClientRects().length).getAttribute('style')") or ''), '開いた時にその行が光る')
    ok(pg.evaluate("[...document.querySelectorAll('[data-past-id]')].find(r=>r.getClientRects().length).textContent.includes('戻す')"), '「行った」の行には戻すがある')
    pg.evaluate("[...document.querySelectorAll('[data-past-id]')].find(r=>r.getClientRects().length).querySelector('button').click()"); pg.wait_for_timeout(600)
    ok(pg.evaluate("[...document.querySelectorAll('[role=dialog]')].some(d=>d.getClientRects().length&&getComputedStyle(d).visibility!=='hidden'&&d.textContent.includes(%r))" % name), '過去の行を押すと詳細が開く')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(400)
    pg.evaluate("[...document.querySelectorAll('[data-past-id]')].find(r=>r.getClientRects().length).querySelectorAll('button')[1].click()"); pg.wait_for_timeout(500)
    ok(pg.evaluate("[...document.querySelectorAll('[data-went]')].filter(b=>b.getClientRects().length).length") == n0, '戻すと今週末に戻る')
    ok(not errs, 'エラーなし %s' % errs)
    b.close()
print('ALL OK' if not fails else '%d NG' % fails)

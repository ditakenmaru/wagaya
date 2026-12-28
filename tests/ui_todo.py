"""やることのチェック（v143。見本モード）：話題の説明の「- [ ]」がチェック欄になり、押すと済になって数が増え、説明の文の [x] に書き換わる。3件を超えたら「ほか N 件」、詳細では全件。"""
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
    pg.evaluate("window.V=()=>[...document.querySelectorAll('[data-todo]')].find(d=>d.getClientRects().length&&!d.closest('[role=dialog]'))")
    box = '[data-todo]'
    ok(pg.evaluate("document.querySelectorAll('[data-todo]').length") >= 1, 'チェックの塊が出る')
    txt = pg.evaluate("V().textContent")
    ok('2/6' in txt, '数は 2/6（%s）' % txt[:40])
    ok(pg.evaluate("V().querySelectorAll('button[aria-pressed]').length") == 3, 'カードには3件まで')
    ok('ほか 3 件と、それぞれの詳細を見る' in txt, '残りは「ほか 3 件と、それぞれの詳細を見る ›」')
    ok('- [' not in pg.evaluate("V().closest('article,div[style]').textContent"), '記号の - [ ] は文字で出ない')
    ok(pg.evaluate("getComputedStyle(V().querySelector('button[aria-pressed=true] path')).stroke") != 'rgb(255, 255, 255)', '済のチェックは白でない色（白い丸の上で見える）')
    pg.evaluate("V().querySelector('button[aria-pressed=false]').click()"); pg.wait_for_timeout(400)
    ok('3/6' in pg.evaluate("V().textContent"), '押すと 3/6')
    pg.evaluate("[...V().querySelectorAll('button')].find(b=>b.textContent.includes('ほか')).click()"); pg.wait_for_timeout(800)
    ok(pg.evaluate("[...document.querySelectorAll('[role=dialog] [data-todo]')].some(d=>d.querySelectorAll('button[aria-pressed]').length===6)"), '詳細では6件')
    ok(pg.evaluate("[...document.querySelectorAll('[role=dialog] [data-todo]')].some(d=>d.textContent.includes('3/6'))"), '詳細でも 3/6')
    ok(pg.evaluate("[...document.querySelectorAll('[role=dialog] [data-todo] button[aria-pressed] span span')].every(s=>getComputedStyle(s).webkitLineClamp==='none')"), '詳細では補足を切らない')
    bg = pg.evaluate("""(()=>{const d=document.createElement('div');d.className='dcard';d.setAttribute('style','background: linear-gradient(red, blue)');d.innerHTML='<button class=\"todo-row\" aria-pressed=\"false\"><span></span><span><span id=\"tl\">x</span></span></button>';document.body.appendChild(d);const c=getComputedStyle(document.getElementById('tl')).backgroundColor;d.remove();return c})()""")
    ok(bg in ('rgba(0, 0, 0, 0)', 'transparent'), '相談の色のカードで、まだの項目の名前が白く塗られない（%s）' % bg)
    ok(not errs, 'エラーなし %s' % errs)
    b.close()
print('ALL OK' if not fails else '%d NG' % fails)

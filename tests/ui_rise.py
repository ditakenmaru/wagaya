"""スクロールで出る（v137。見本モード）。上から下まで送ると全部見える／一気に下へ飛んで上に抜けた物も見える／動きを減らす設定では薄く出すだけ（v138。元：止めない。python3 -m http.server 8765 を立ててから実行"""
import os
from playwright.sync_api import sync_playwright
PORT = os.environ.get('WAGAYA_PORT', '8765'); bad = 0
def ok(c, m):
    global bad
    print(('ok ' if c else 'NG ') + m); bad += 0 if c else 1
URL = 'http://localhost:%s/index.html?demo=1' % PORT
with sync_playwright() as p:
    b = p.chromium.launch(); errs = []
    pg = b.new_page(viewport={'width': 390, 'height': 844}); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(2000)
    ok(pg.eval_on_selector_all('[data-rise], [data-rise] *', 'els=>els.filter(e=>e.__ra).length') > 3, '下にある物は出る前に待っている')
    for i in range(40): pg.mouse.wheel(0, 400); pg.wait_for_timeout(60)
    pg.wait_for_timeout(600)
    ok(pg.eval_on_selector_all('[data-rise], [data-rise] [style*="var(--card)"]', 'els=>els.every(e=>getComputedStyle(e).opacity==="1")'), '上から下まで送ると全部見える')
    pg2 = b.new_page(viewport={'width': 390, 'height': 844}); pg2.goto(URL); pg2.wait_for_timeout(2000)
    pg2.evaluate('scrollTo(0, document.body.scrollHeight)'); pg2.wait_for_timeout(700)
    ok(pg2.eval_on_selector_all('[data-rise], [data-rise] [style*="var(--card)"]', 'els=>els.filter(e=>e.getBoundingClientRect().bottom<0).every(e=>getComputedStyle(e).opacity==="1")'), '一気に下へ飛んでも、上に抜けた物は見える')
    pg3 = b.new_page(viewport={'width': 390, 'height': 844}, reduced_motion='reduce'); pg3.goto(URL); pg3.wait_for_timeout(1500)
    ok(pg3.eval_on_selector_all('[data-rise], [data-rise] *', 'els=>els.filter(e=>e.__ra).every(e=>e.__ra.length===1)'), '動きを減らす設定では、動かさず薄く出すだけ（v138）')
    for i in range(40): pg3.mouse.wheel(0, 400); pg3.wait_for_timeout(60)
    pg3.wait_for_timeout(400)
    ok(pg3.eval_on_selector_all('[data-rise], [data-rise] [style*="var(--card)"]', 'els=>els.every(e=>getComputedStyle(e).opacity==="1" && getComputedStyle(e).transform==="none")'), '動きを減らす設定でも、送ると全部見えて、ずれていない')
    ok(not errs, 'エラーなし ' + str(errs))
print('ALL OK' if not bad else 'NG %d' % bad)

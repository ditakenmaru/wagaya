"""判断の材料（v139・API 44。見本モード）：詳細のある判断待ちに「判断の材料を読む」が出て、押すと材料のシートが開き、見出し・箇条書き・リンクが出る。シートの中で返事でき、閉じられる。"""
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
    pg.evaluate("[...document.querySelectorAll('button')].find(b=>/メニュー/.test(b.getAttribute('aria-label')||''))?.click()"); pg.wait_for_timeout(500)
    pg.evaluate("[...document.querySelectorAll('[role=dialog] button')].find(b=>/判断待ち/.test(b.textContent))?.click()"); pg.wait_for_timeout(1500)
    n = pg.evaluate("document.querySelectorAll('[data-rs-detail]').length")
    ok(n >= 1, '詳細のある判断待ちに「判断の材料を読む」が出る（%d）' % n)
    pg.evaluate("document.querySelector('[data-rs-detail]').click()"); pg.wait_for_timeout(600)
    sh = '[data-rs-detailsheet]'
    ok(pg.evaluate("getComputedStyle(document.querySelector('%s')).visibility!=='hidden' && document.querySelector('%s h2').textContent.length>0" % (sh, sh)), '材料のシートが開く')
    ok(pg.evaluate("document.querySelectorAll('%s h3').length" % sh) >= 4, '見出しが出る')
    ok(pg.evaluate("[...document.querySelectorAll('%s p')].some(p=>p.textContent.startsWith('・'))" % sh), '箇条書きが出る')
    ok(pg.evaluate("[...document.querySelectorAll('%s a')].some(a=>a.href.startsWith('https://example.com'))" % sh), 'リンクが出る')
    pg.evaluate("[...document.querySelectorAll('%s button')].find(b=>b.textContent.trim()==='やる').click()" % sh); pg.wait_for_timeout(900)
    ok(pg.evaluate("[...document.querySelectorAll('[data-rs-anslabel]')].some(e=>e.textContent.includes('やる'))") and pg.evaluate("!document.querySelector('%s h2')" % sh), 'シートの中で返事でき、返事すると閉じてカードに返事が出る')
    pg.evaluate("document.querySelector('[data-rs-detail]') && document.querySelector('[data-rs-detail]').click()"); pg.wait_for_timeout(500)
    ok(not errs, 'エラーなし %s' % errs)
    b.close()
print('ALL OK' if not fails else '%d NG' % fails)

"""新着の札に「何が変わったか」が出る（v107。見本モード）。python3 -m http.server 8765 を立ててから実行"""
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
    ctx = b.new_context(viewport={'width': 390, 'height': 844})
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:%s/index.html?demo=1' % PORT); pg.wait_for_timeout(1200)
    lsp = pg.evaluate("""() => { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (/seenV$/.test(k)) return k.slice(0, -5); } return null; }""")
    ok(lsp is not None, '見本でも seen が保存される（接頭辞 %r）' % lsp)
    pg.evaluate("""(p) => { localStorage.setItem(p + 'seen', JSON.stringify({'topics:t2': 'x'})); localStorage.setItem(p + 'seenV', '2'); }""", lsp or '')
    pg.reload(); pg.wait_for_timeout(1500)
    labs = pg.locator('[data-new="1"]').all_inner_texts()
    print(labs)
    ok(any('新しいコメント' in t for t in labs), 'コメントが増えた話題の札に「新しいコメント」が出る')
    ok(not errs, 'JSエラーなし ' + str(errs))
    b.close()
print('FAIL', fails) if fails else print('ALL OK')
raise SystemExit(1 if fails else 0)

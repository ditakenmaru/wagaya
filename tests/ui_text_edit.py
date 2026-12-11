"""自分のコメント・日記を「編集」で直せる（v108。見本モード）。python3 -m http.server 8765 を立ててから実行"""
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
    pg = b.new_page(viewport={'width': 390, 'height': 844}); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:%s/index.html?demo=1' % PORT); pg.wait_for_timeout(1500)
    # コメント：自分の物だけに編集が出る
    pg.get_by_role('button', name='申し送り（未確認').first.click(); pg.wait_for_timeout(500)
    def cedit():
        pg.evaluate("""() => { document.querySelectorAll('[data-t-edit]').forEach(e => e.removeAttribute('data-t-edit'));
          var d = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '削除' && b.previousElementSibling && b.previousElementSibling.textContent.trim() === '編集');
          if (d) d.previousElementSibling.setAttribute('data-t-edit', '1'); }""")
        return pg.locator('[data-t-edit]')
    ed = cedit()
    ok(ed.is_visible(), '自分のコメントに「編集」が出る')
    ed.click(); pg.wait_for_timeout(400)
    ta = pg.locator('#ed-text')
    ok(ta.count() == 1 and len(ta.input_value()) > 0, '編集画面に今の文が入っている')
    ta.fill('直したコメント')
    pg.get_by_role('button', name='保存する').click(); pg.wait_for_timeout(500)
    ok('直したコメント' in pg.inner_text('body'), '直した文が画面に出る')
    # 空では保存しない
    cedit().click(); pg.wait_for_timeout(300)
    pg.locator('#ed-text').fill('  '); pg.get_by_role('button', name='保存する').click(); pg.wait_for_timeout(300)
    ok(pg.locator('#ed-text').count() == 1, '空のままだと閉じない')
    pg.locator('#ed-text').locator('xpath=ancestor::*[@role="dialog"][1]').get_by_role('button', name='閉じる', exact=True).click(); pg.wait_for_timeout(300)
    ok(pg.locator('#ed-text').count() == 0, '×で編集画面が閉じる')
    # 相手のコメントには編集を出さない：編集の数 ＝ 削除の数（自分の行だけ両方付く）
    n = pg.evaluate("() => [...document.querySelectorAll('button')].filter(b => b.textContent.trim() === '削除' && !(b.previousElementSibling && b.previousElementSibling.textContent.trim() === '編集')).length")
    ok(n == 0, '自分の行の削除には必ず編集が並ぶ')
    ok(not errs, 'JSエラーなし ' + str(errs))
    b.close()
print('FAIL', fails) if fails else print('ALL OK')
raise SystemExit(1 if fails else 0)

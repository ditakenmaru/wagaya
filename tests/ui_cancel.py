"""今日の流れの「今日はキャンセル」（v116。見本モード）。名札→担当を替える・キャンセル→今日はキャンセル→下に線を引いて出る→戻す。python3 -m http.server 8765 を立ててから実行"""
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
    sec = pg.locator('[data-sec="flow"]')
    sec.locator('button[aria-label^="担当："]').first.click(); pg.wait_for_timeout(500)
    name = pg.locator('#ed-title').locator('xpath=following-sibling::p').first.inner_text().strip('「」')
    ok(pg.get_by_text('担当を替える・キャンセル').count() >= 1, 'シートの見出しに「キャンセル」')
    btn = pg.get_by_role('button', name='今日はキャンセル')
    ok(btn.count() >= 1, '「今日はキャンセル」が出る')
    btn.first.click(); pg.wait_for_timeout(600)
    grp = pg.locator('[role=group][aria-label="今日キャンセルした担当"]')
    ok(grp.count() == 1 and name in grp.inner_text(), 'キャンセルした担当が下に出る（%s）' % name)
    ok(name not in ' '.join(sec.locator('button[aria-pressed]').all_inner_texts()), '今日の流れの行からは消える')
    grp.get_by_role('button').first.click(); pg.wait_for_timeout(600)
    ok(pg.locator('[role=group][aria-label="今日キャンセルした担当"]').count() == 0, '「戻す」で戻る')
    ok(name in ' '.join(sec.locator('button[aria-pressed]').all_inner_texts()), '行に戻る')
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    other = sec.locator('button[aria-label^="担当：まま"]')
    if other.count():
        other.first.click(); pg.wait_for_timeout(500)
        ok(pg.get_by_role('button', name='今日はキャンセル').count() == 0, '相手の担当は1人でキャンセルできない（片方で決めない）')
    ok(not errs, 'JSエラーなし ' + str(errs))
    b.close()
print('NG %d' % fails if fails else 'ALL OK')
raise SystemExit(1 if fails else 0)

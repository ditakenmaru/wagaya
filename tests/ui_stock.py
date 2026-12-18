"""家にあるか（在庫）・一度だけ・たまの家事（API 42・v129）を見本モードで確かめる。python3 -m http.server 8765 を立ててから実行。"""
import asyncio, os, sys, tempfile
from playwright.async_api import async_playwright

URL = 'http://localhost:%s/index.html?demo=1' % os.environ.get('WAGAYA_PORT', '8765')
fails = 0


def ok(c, m):
    global fails
    if not c:
        fails += 1
    print(('ok ' if c else 'NG ') + m)


async def tab(page, name):
    await page.locator('nav button:has-text("%s")' % name).first.click()
    await page.wait_for_timeout(700)


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        page = await (await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, has_touch=True, locale='ja-JP')).new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(URL); await page.wait_for_timeout(1500)
        ok(await page.locator('[data-stock]').count() == 0 and await page.locator('[data-chores]').count() == 0, 'ホームには家にあるか・たまの家事を出さない')
        # 家にあるか
        await tab(page, 'ごはん')
        st = page.locator('[data-stock]')
        await st.scroll_into_view_if_needed(); await page.wait_for_timeout(500)
        ok(await st.count() == 1 and '洗濯洗剤' in await st.inner_text(), 'ごはんのタブに家にあるか')
        t = await st.inner_text()
        ok(t.find('洗濯洗剤') < t.find('トイレットペーパー'), 'そろそろの物が上')
        await st.locator('button[aria-label="トイレットペーパーを「ない」にする"]').click(); await page.wait_for_timeout(1200)
        shop = await page.locator('#w-shop').inner_text()
        ok('トイレットペーパー' in shop.split('家にあるか')[0], '「ない」で買い物リストに入る')
        ok(await st.locator('button[aria-label="トイレットペーパーを「ない」にする"]').get_attribute('aria-pressed') == 'true', '「ない」が選ばれた状態')
        # 買ったにすると「ある」に戻るのは GAS のテスト（node tests/gas_test.js）で確かめる
        # 足す
        await st.locator('button:has-text("足す")').click(); await page.wait_for_timeout(500)
        await page.locator('#ed-kname').fill('見本の電池'); await page.locator('button:has-text("保存する")').click(); await page.wait_for_timeout(800)
        ok('見本の電池' in await st.inner_text(), '家にあるかを足せる')
        await page.screenshot(path=os.path.join(os.environ.get('SHOT_DIR', tempfile.gettempdir()), 'stock.png'))
        # 一度だけ
        await page.locator('#w-shop button:has-text("直す・消す")').click(); await page.wait_for_timeout(400)
        await page.locator('#w-shop button[aria-pressed]:has-text("大根")').first.click(); await page.wait_for_timeout(500)
        once = page.locator('button:has-text("一度だけ買う物")')
        ok(await once.count() == 1 and await once.get_attribute('aria-pressed') == 'false', '買い物の編集に「一度だけ」')
        await once.click(); await page.wait_for_timeout(200)
        ok(await once.get_attribute('aria-pressed') == 'true', '「一度だけ」を押せる')
        await page.locator('button:has-text("保存する")').click(); await page.wait_for_timeout(500)
        await page.locator('#w-shop button:has-text("完了")').click(); await page.wait_for_timeout(300)
        # たまの家事
        await tab(page, '予定')
        ch = page.locator('[data-chores]')
        await ch.scroll_into_view_if_needed(); await page.wait_for_timeout(500)
        t = await ch.inner_text()
        ok('エアコンのフィルター' in t and '目安を4日すぎ' in t and 'あと5日' in t, '目安を過ぎた・近い物を先に')
        ok('網戸の掃除' not in t and '先の物 2件' in t, '先の物はたたむ')
        await ch.locator('button:has-text("先の物")').click(); await page.wait_for_timeout(300)
        ok('網戸の掃除' in await ch.inner_text(), '開くと先の物も出る')
        await ch.locator('button[aria-label="エアコンのフィルターをやった"]').click(); await page.wait_for_timeout(800)
        t = await ch.inner_text()
        ok(t.find('換気扇の掃除') < t.find('エアコンのフィルター'), 'やったにすると先へ回る')
        await ch.locator('button:has-text("足す")').click(); await page.wait_for_timeout(400)
        await page.locator('#ed-ctask').fill('見本の排水口'); await page.locator('button[aria-pressed]:has-text("2週")').click()
        await page.locator('button:has-text("保存する")').click(); await page.wait_for_timeout(800)
        ok('見本の排水口' in await ch.inner_text() and 'まだ記録なし' in await ch.inner_text(), 'たまの家事を足せる（記録なしは先に出る）')
        await ch.scroll_into_view_if_needed()
        await page.screenshot(path=os.path.join(os.environ.get('SHOT_DIR', tempfile.gettempdir()), 'chores.png'))
        ok(not errs, 'エラーなし ' + str(errs))
        await b.close()
    print('ALL OK' if not fails else '%d NG' % fails)
    sys.exit(1 if fails else 0)

asyncio.run(main())

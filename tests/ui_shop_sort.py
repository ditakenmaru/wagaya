"""買い物リストの並び（既定は新しい順、「古い順」で足した順）を見本モードで確かめる。python3 -m http.server 8765 を立ててから実行。"""
import asyncio, os
from playwright.async_api import async_playwright

URL = 'http://localhost:%s/index.html?demo=1' % os.environ.get('WAGAYA_PORT', '8765')


async def names(page):
    return await page.evaluate("""() => Array.from(document.querySelectorAll('#w-shop [role=checkbox], #w-shop input[type=checkbox]')).length""")


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        page = await (await b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, locale='ja-JP')).new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(URL); await page.wait_for_timeout(1500)
        await page.locator('#w-shop').scroll_into_view_if_needed(); await page.wait_for_timeout(800)
        txt = lambda: page.locator('#w-shop').inner_text()
        # 手で足す：足した物が、リストの先頭に来る
        before = await txt()
        btn = page.locator('#w-shop button[aria-label^="並び"]')
        print('sort button:', await btn.inner_text(), '|', await btn.get_attribute('aria-label'))
        # 見本の「お店で買う」は、足した順に 大根→じゃがいも。新しい順（既定）ならじゃがいもが先
        t0 = await txt()
        print('新しい順（既定）: じゃがいも(後から足した)が大根より先:', 0 <= t0.find('じゃがいも') < t0.find('大根'))
        await page.locator('#w-shop input[placeholder^="品名"]').fill('テスト用の新しい品')
        await page.locator('#w-shop button:has-text("足す")').last.click(); await page.wait_for_timeout(700)
        t1 = await txt()
        print('手で足した物が、その分類の先頭:', 0 <= t1.find('テスト用の新しい品') < t1.find('じゃがいも'))
        await btn.click(); await page.wait_for_timeout(500)
        t2 = await txt()
        print('古い順に切替:', await btn.inner_text(), '| 足した物が最後側:', t2.find('じゃがいも') >= 0 if '牛乳' in t2 else None)
        print('古い順: 大根がじゃがいもより先:', 0 <= t2.find('大根') < t2.find('じゃがいも'))
        await page.reload(); await page.wait_for_timeout(1500)
        await page.locator('#w-shop').scroll_into_view_if_needed()
        print('端末に覚える（再読み込み後も古い順）:', await page.locator('#w-shop button[aria-label^="並び"]').inner_text())
        await page.screenshot(path='/tmp/shop_sort.png')
        print('errors:', errs)
        await b.close()

asyncio.run(main())

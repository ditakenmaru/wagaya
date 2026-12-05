"""ごはんの7日：今日が一番左・その先・転記の知らせ（見本モード）"""
import asyncio, os, datetime
from playwright.async_api import async_playwright
PORT = os.environ.get('WAGAYA_PORT', '8765')
DOW = ['日','月','火','水','木','金','土']
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); page = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(f'http://localhost:{PORT}/?demo=1'); await page.wait_for_timeout(1500)
        wk = page.locator('#w-week'); await wk.scroll_into_view_if_needed(); await page.wait_for_timeout(1200)
        sec = page.locator('section[aria-labelledby=sec-week]')
        chips = sec.get_by_role('group', name='曜日を選ぶ').get_by_role('button')
        n = await chips.count()
        first = await chips.nth(0).inner_text()
        t = datetime.date.today()
        print('7 chips:', n == 7)
        print('today is leftmost:', first.split()[0] == '今日' and str(t.day) in first, repr(first))
        last = await chips.nth(6).inner_text()
        d6 = t + datetime.timedelta(days=6)
        print('last chip = today+6:', DOW[(d6.weekday()+1) % 7] in last and str(d6.day) in last, repr(last))
        txt = await sec.inner_text()
        print('shows 今日の夕ごはん:', '今日の夕ごはん' in txt)
        # その先へ
        await sec.get_by_role('group', name='週を選ぶ').get_by_role('button', name='その先').click(); await page.wait_for_timeout(400)
        c1 = await sec.get_by_role('group', name='曜日を選ぶ').get_by_role('button').nth(0).inner_text()
        d7 = t + datetime.timedelta(days=7)
        print('next page starts today+7:', str(d7.day) in c1 and '今日' not in c1, repr(c1))
        print('title changed:', 'その先' in await sec.inner_text())
        await sec.get_by_role('group', name='週を選ぶ').get_by_role('button', name='今日から').click(); await page.wait_for_timeout(300)
        print('back: today first:', (await chips.nth(0).inner_text()).startswith('今日'))
        # 転記の知らせ：見本は報告なし＝出ない。古い報告を入れると出る
        print('no warn without report:', await page.locator('[data-calsync]').count() == 0)
        await page.goto(f'http://localhost:{PORT}/?demo=1&stale=1'); await page.wait_for_timeout(1500)
        w = page.locator('[data-calsync]')
        print('warn shown when stale:', await w.count() == 1 and '30時間' in await w.inner_text() and '止まっているかも' in await w.inner_text(), (await w.inner_text()) if await w.count() else '')
        await b.close()
        print('page errors:', errs or 'none')
asyncio.run(main())

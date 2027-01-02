"""言い間違いの辞書：登録→保存で直る（見本モード）"""
import asyncio, os
from playwright.async_api import async_playwright
PORT = os.environ.get('WAGAYA_PORT', '8765')
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); page = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(f'http://localhost:{PORT}/?demo=1'); await page.wait_for_timeout(1500)
        await page.evaluate("localStorage.removeItem('fixes')")
        await page.evaluate("() => document.querySelector('[data-photo-menu]').click()"); await page.wait_for_timeout(300)
        await page.evaluate("""() => { const b = [...document.querySelectorAll('button')].find(x => /気づき/.test(x.getAttribute('aria-label') || x.textContent || '') && !/閉じる/.test(x.getAttribute('aria-label') || '')); b.click(); }"""); await page.wait_for_timeout(500)
        dlg = page.locator('section[aria-labelledby=kizuki-title]')
        await dlg.get_by_role('button', name='言い間違いの辞書（0件）').click(); await page.wait_for_timeout(300)
        await dlg.get_by_label('間違って出る言葉（2文字以上）').fill('サッカー'); await dlg.get_by_label('間違って出る言葉（2文字以上）').blur()
        await dlg.get_by_label('本当の言葉（空にすると消します）').fill('坂'); await dlg.get_by_label('本当の言葉（空にすると消します）').blur()
        await dlg.get_by_role('button', name='登録する').click(); await page.wait_for_timeout(400)
        t = await dlg.inner_text()
        print('registered row shown:', 'サッカー → 坂' in t and '（1件）' in t)
        # 1文字は登録できない
        await dlg.get_by_label('間違って出る言葉（2文字以上）').fill('は'); await dlg.get_by_label('間違って出る言葉（2文字以上）').blur()
        await dlg.get_by_label('本当の言葉（空にすると消します）').fill('わ'); await dlg.get_by_label('本当の言葉（空にすると消します）').blur()
        await dlg.get_by_role('button', name='登録する').click(); await page.wait_for_timeout(300)
        print('1-char rejected:', '（1件）' in await dlg.inner_text())
        await dlg.locator('textarea').fill('今日はサッカーを2人で上った。'); await dlg.locator('textarea').blur(); await page.wait_for_timeout(300)
        await dlg.locator('button.btn-fill').first.click()
        await page.wait_for_timeout(700)
        body = await page.inner_text('body')
        print('saved text fixed:', '今日は坂を2人で上った。' in body and 'サッカーを2人' not in body)
        print('toast tells change:', 'サッカー→坂' in body)
        await b.close(); print('errors:', errs or 'none')
asyncio.run(main())

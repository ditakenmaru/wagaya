"""リキッドグラスとインフォグラフィックの動き（v142。見本モード）：後ろの色の玉3つが動く、バーは強いぼかし、今日の輪が0から描かれて%が数え上がり、最後は正しい値。動きを減らす設定では輪の動きも玉の動きも無し。"""
import os
from playwright.sync_api import sync_playwright
PORT = os.environ.get('WAGAYA_PORT', '8765'); URL = 'http://localhost:%s/?demo=1' % PORT
fails = 0
def ok(c, m):
    global fails
    print(('ok ' if c else 'NG ') + m); fails += 0 if c else 1
RING = "document.getAnimations().some(a=>a.effect&&a.effect.target&&a.effect.target.matches&&a.effect.target.matches('[data-draw]'))"
with sync_playwright() as p:
    b = p.chromium.launch(); errs = []
    pg = b.new_page(viewport={'width': 390, 'height': 844}); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(300)
    ok(pg.evaluate("document.querySelectorAll('.gbg i').length") == 3, '後ろの色の玉は3つ')
    ok(pg.evaluate("getComputedStyle(document.querySelector('.gbg i')).animationName") == 'gb1', '玉が動く')
    ok(pg.evaluate("getComputedStyle(document.querySelector('.gbg i')).animationPlayState") == 'running', 'ふだんは止めていない')
    ok('blur' in (pg.evaluate("getComputedStyle(document.querySelector('.tabbar')).backdropFilter") or ''), 'タブバーはぼかす')
    ok(pg.evaluate("getComputedStyle(document.querySelector('.tabbar')).isolation") == 'isolate', 'タブバーのつやはバーの中')
    pg.wait_for_timeout(500)
    has_ring = pg.evaluate("!!document.querySelector('[data-ring]')")
    ok(has_ring, 'ホームに今日の輪がある')
    if has_ring:
        pg.evaluate("document.querySelector('[data-ring]').scrollIntoView({block:'center'})"); pg.wait_for_timeout(150)
        pct0 = float(pg.evaluate("document.querySelector('[data-ring]').getAttribute('data-ring')") or 0)
        if pct0 > 0: ok(pg.evaluate(RING), '輪を0から描く')
        pg.wait_for_timeout(1600)
        want = pg.evaluate("document.querySelector('[data-ring]').getAttribute('data-ring')")
        got = pg.evaluate("document.querySelector('[data-ring] [data-cnt]').childNodes[0].nodeValue.trim()")
        ok(got == want, '%% は最後に正しい値（%s / %s）' % (got, want))
        # 1つ済にすると、%が上がって輪がはずむ（変わった分だけ）
        before = float(pg.evaluate("document.querySelector('[data-ring]').getAttribute('data-ring')") or 0)
        clicked = pg.evaluate("(()=>{const b=document.querySelector('[data-flip] button[aria-pressed=false]');if(!b)return false;b.click();return true})()")
        pg.wait_for_timeout(150)
        after = float(pg.evaluate("document.querySelector('[data-ring]').getAttribute('data-ring')") or 0)
        if clicked and after > before:
            ok(pg.evaluate("document.querySelector('[data-ring]').getAnimations().length>0"), '済にすると輪がはずむ（%s→%s）' % (before, after))
        else:
            print('-- 済にする所が見つからず、はずみは見ていない', clicked, before, after)
    ok(not errs, 'エラーなし %s' % errs)
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, reduced_motion='reduce'); pr = ctx.new_page()
    pr.goto(URL); pr.wait_for_timeout(600)
    if pr.evaluate("!!document.querySelector('[data-ring]')"):
        pr.evaluate("document.querySelector('[data-ring]').scrollIntoView({block:'center'})"); pr.wait_for_timeout(150)
        ok(not pr.evaluate(RING), '動きを減らす時は輪を描き直さない')
    ok(pr.evaluate("getComputedStyle(document.querySelector('.gbg i')).animationName") == 'none', '動きを減らす時は玉も止める')
    b.close()
print('ALL OK' if not fails else '%d NG' % fails)

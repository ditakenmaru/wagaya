"""調べもの（v120。見本モード＝架空の中身）。人1にだけ出る・ホームには出ない・人2には出ない。アクションのある物が上、未読の印と下のタブの数字。python3 -m http.server 8765 を立ててから実行"""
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
    # 人1
    pg = b.new_page(viewport={'width': 390, 'height': 844}); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:%s/index.html?demo=1' % PORT); pg.evaluate("localStorage.removeItem('demo.rsSeen')"); pg.reload(); pg.wait_for_timeout(1500)
    ok(pg.locator('#sec-research').count() == 1 and not pg.locator('#sec-research').is_visible(), '人1: ホームには調べものの中身を出さない')
    tab = pg.locator('button[aria-label^="ニュース"]')
    ok(tab.count() == 1, '人1: 下のタブ「ニュース」がある')
    pg.wait_for_timeout(3500)   # 起動して少し後に先に読む
    ok('未読のアクション 3件' in (tab.first.get_attribute('aria-label') or ''), '人1: 先に読んで、下のタブに未読のアクションの数（%s）' % tab.first.get_attribute('aria-label'))
    tab.first.click(); pg.wait_for_timeout(1000)
    ok(pg.locator('#sec-research').is_visible(), '人1: タブを開くと調べものが出る')
    pg.screenshot(path='/tmp/research.png', full_page=True)
    sec = pg.locator('[data-sec="research"]'); t = sec.inner_text()
    ok(not pg.locator('#sec-news').is_visible() and sec.locator('[data-rs-pick]').count() == 2 and 'ピックアップ' in t, '人1: ニュースは別に出さず、調べものの「ピックアップ」に2件（v131）')
    ok(sec.locator('[data-rs-act]').count() == 3 and sec.locator('[data-rs-dot]').count() == 3, '人1: アクションのある物が3件、どれも未読の印')
    ok(sec.locator('[data-rs-info]').count() == 2 and '次の一手につながる' in t and 'テーマの情報' in t, '人1: テーマの情報は下に2件')
    ok(t.index('次の一手につながる') < t.index('テーマの情報'), '人1: アクションが上、テーマの情報が下')
    ok('見本：明日の朝の時刻を決める' in t and '見本：12日前の調べもの' not in t and '過去の分（1件）' in t, '人1: 次の一手の文が出る。8日より前は「過去の分」へ')
    a1 = sec.locator('[data-rs-act]').first
    ok('（AI案）' not in a1.inner_text() and a1.locator('[data-rs-ai]').count() == 1 and a1.locator('[data-rs-acttext]').inner_text() == '見本：明日の朝の時刻を決める', '人1: 「（AI案）」は文から外して札にする')
    ok(a1.locator('[data-rs-acttext]').evaluate('e => getComputedStyle(e).fontWeight') == '700', '人1: 未読の次の一手は太字')
    chips = [c.inner_text().replace('\n', ' ') for c in sec.locator('[data-rs-chip]').all()]
    ok(chips[0].startswith('すべて') and '3' in chips[0] and any(c.startswith('健康') for c in chips) and not any(c[:1].isdigit() for c in chips), '人1: 札は頭の数字を外し、数は未読のアクション（%s）' % chips)
    # 詳細を開くと既読
    a0 = sec.locator('[data-rs-act]').first
    a0.get_by_role('button', name='詳細を見る').click(); pg.wait_for_timeout(400)
    ok('時刻を決めると続きやすい' in sec.inner_text() and sec.locator('[data-rs-dot]').count() == 2, '人1: 詳細を開くと要点が出て、未読の印が消える')
    ok(sec.locator('a[href="https://example.com/research1"]').count() == 1, '人1: リンクは開いた時だけ出る')
    ok('未読のアクション 2件' in (tab.first.get_attribute('aria-label') or ''), '人1: 下のタブの数字が減る')
    # 中身もリンクも無い物は「読んだ」
    ok(sec.locator('[data-rs-read]').count() == 2, '人1: 未読のカードに「読んだ」がある')
    ok(a0.locator('[data-rs-acttext]').evaluate('e => getComputedStyle(e).fontWeight') == '400', '人1: 既読の次の一手は細字')
    sec.locator('[data-rs-read]').last.click(); pg.wait_for_timeout(400)
    ok(sec.locator('[data-rs-dot]').count() == 1 and sec.locator('[data-rs-read]').count() == 1, '人1: 「読んだ」で既読（そのカードのボタンも消える）')
    # 読み直しても既読は残る（端末に id だけ）
    pg.reload(); pg.wait_for_timeout(1500); pg.locator('button[aria-label^="ニュース"]').first.click(); pg.wait_for_timeout(1200)
    sec = pg.locator('[data-sec="research"]'); tab = pg.locator('button[aria-label^="ニュース"]')
    ok(sec.locator('[data-rs-dot]').count() == 1, '人1: 開き直しても既読は残る')
    ok(sec.locator('[data-rs-act]').first.locator('[data-rs-dot]').count() == 1, '人1: 未読が一番上')
    seen = pg.evaluate("localStorage.getItem('demo.rsSeen')")
    ok(seen and '見本' not in seen and 'rdemo1' in seen, '人1: 端末に覚えるのは id だけ（%s）' % seen)
    # テーマの切り替え
    ok(sec.locator('[data-rs-chip]').count() == 5, '人1: テーマの切り替え（すべて＋3テーマ＋ピックアップ）')
    sec.locator('[data-rs-chip]', has_text='仕事').click(); pg.wait_for_timeout(400)
    ok(sec.locator('[data-rs-act]').count() == 1 and sec.locator('[data-rs-info]').count() == 1 and '朝の散歩' not in sec.inner_text(), '人1: テーマで絞れる')
    sec.locator('[data-rs-archive]').click(); pg.wait_for_timeout(300)
    ok('見本：12日前の調べもの' in sec.inner_text(), '人1: 過去の分を開ける')
    sec.locator('[data-rs-past] button').first.click(); pg.wait_for_timeout(300)
    ok(sec.locator('[data-rs-past] button').first.get_attribute('aria-expanded') == 'true' and '見本の要点です。' in sec.locator('[data-rs-past]').first.inner_text(), '人1: 過去の分は行を押すと開く')
    sec.locator('[data-rs-chip]', has_text='すべて').click(); pg.wait_for_timeout(300)
    # すべて既読
    sec.locator('[data-rs-readall]').click(); pg.wait_for_timeout(400)
    ok(sec.locator('[data-rs-dot]').count() == 0 and sec.locator('[data-rs-readall]').count() == 0 and sec.locator('[data-rs-count]').count() == 0, '人1: すべて既読にする（札の数も消える。0 は出さない）')
    ok('未読' not in (tab.first.get_attribute('aria-label') or ''), '人1: 下のタブの数字が消える')
    ok(sec.locator('input, textarea').count() == 0, '入力欄は無い（見るだけ）')
    sec.get_by_role('button', name='調べものを読み直す').click(); pg.wait_for_timeout(800)
    ok(sec.locator('[data-rs-act]').count() == 3 and '更新' in sec.inner_text(), '人1: 更新ボタンで読み直せる（既読はそのまま）')
    ok(sec.get_by_role('button', name='詳細を見る').first.get_attribute('aria-expanded') == 'false', '人1: 開ける物だけ aria-expanded が付く')
    pg.screenshot(path='/tmp/research_read.png', full_page=False)
    ok(not errs, 'JSエラーなし ' + str(errs))
    # 人2（見本の妻の表示）
    pg2 = b.new_page(viewport={'width': 390, 'height': 844}); errs2 = []; pg2.on('pageerror', lambda e: errs2.append(str(e)))
    pg2.goto('http://localhost:%s/index.html?demo=1&wife=1' % PORT); pg2.wait_for_timeout(4500)
    ok(pg2.locator('#sec-research').count() == 0 and '調べもの' not in pg2.inner_text('body'), '人2: 調べものの見出しも入口も無い')
    ok(not errs2, '人2: JSエラーなし ' + str(errs2))
    b.close()
print('NG %d' % fails if fails else 'ALL OK')
raise SystemExit(1 if fails else 0)

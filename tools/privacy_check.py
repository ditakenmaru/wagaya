#!/usr/bin/env python3
"""公開リポジトリに家族の詳細データや秘密の値が入るのを止めるチェック。

使い方（コミットとpushの前に、フックが自動で呼ぶ）:
  python3 tools/privacy_check.py --staged          # これからコミットする追加行
  python3 tools/privacy_check.py --msg-file FILE   # コミットメッセージ
  python3 tools/privacy_check.py --range A..B      # pushするコミットの追加行とメッセージ
  python3 tools/privacy_check.py --all             # 今のファイル全部

見つかったら終了コード1で止める。誤検知は次のどちらかで通す:
  - tools/privacy_allow.txt に、許す文字列をそのまま1行で書く（公開してよい物だけ）
  - その行に「privacy:ok（理由）」と書く

家族の名前・住所・園の名前などの「個人の言葉」は、このリポジトリに書かない（書くと
それ自体が公開される）。持ち主のパソコンや作業環境の外のファイルに1行1語で置き、
環境変数 FUTABLE_PRIVATE_WORDS_FILE か ~/.futable/private_words.txt で読ませる。
GitHub Actions では、リポジトリの Secret「PRIVATE_WORDS」があれば使う（任意）。
"""
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ALLOW_FILE = os.path.join(ROOT, 'tools', 'privacy_allow.txt')
SKIP_FILES = {'tools/privacy_check.py', 'tools/privacy_allow.txt'}
SKIP_EXT = ('.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.woff', '.woff2', '.ttf')

# (種類, 正規表現)。家族の具体的な言葉はここに書かない。
PATTERNS = [
    ('メールアドレス', r'[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}'),
    ('電話番号', r'(?<![\d.])(?:\+81[- ]?|0)\d{1,4}-\d{1,4}-\d{3,4}(?!\d)'),
    ('郵便番号', r'〒\s?\d{3}-?\d{4}|(?<![\d-])\d{3}-\d{4}(?![\d-])'),
    ('住所', r'(?:都|道|府|県)[^\s、。]{0,8}(?:市|区|町|村)[^\s、。]{0,12}(?:\d+丁目|\d+-\d+-\d+|\d+番地?)'),
    ('緯度経度', r'(?<![\d.])-?\d{1,3}\.\d{2,}\s*,\s*-?\d{1,3}\.\d{2,}'),
    ('Claudeの文書リンク', r'claude\.ai/(?:artifact|chat|project)s?/[A-Za-z0-9-]{10,}'),
    ('Googleの文書・ドライブのリンク', r'(?:docs|drive|sheets)\.google\.com/[^\s\'")]*?/d/[A-Za-z0-9_-]{15,}'),
    ('秘密の値（Google）', r'GOCSPX-[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{30,}|ya29\.[0-9A-Za-z_-]{20,}'),
    ('秘密の値（GitHub）', r'gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}'),
    ('秘密の値（API）', r'sk-[A-Za-z0-9_-]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}'),
    ('秘密鍵', r'-----BEGIN [A-Z ]*PRIVATE KEY-----'),
    ('トークン（JWT）', r'eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.'),
    ('秘密の値の代入', r'(?i)(?:api[_-]?key|secret|token|password|passwd|鍵|合言葉)\s*[:=]\s*[\'"][^\'"\s]{12,}[\'"]'),
]
COMPILED = [(k, re.compile(p)) for k, p in PATTERNS]


def load_allow():
    out = []
    if os.path.exists(ALLOW_FILE):
        with open(ALLOW_FILE, encoding='utf-8') as f:
            for line in f:
                s = line.rstrip('\n')
                if s.strip() and not s.lstrip().startswith('#'):
                    out.append(s.strip())
    return out


def load_private_words():
    words = []
    path = os.environ.get('FUTABLE_PRIVATE_WORDS_FILE') or os.path.expanduser('~/.futable/private_words.txt')
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            words += [w.strip() for w in f if w.strip() and not w.startswith('#')]
    env = os.environ.get('PRIVATE_WORDS', '')
    words += [w.strip() for w in re.split(r'[\n,]', env) if w.strip()]
    return [w for w in words if len(w) >= 2]


def git(*args):
    return subprocess.run(['git', '-C', ROOT] + list(args), capture_output=True, text=True,
                          encoding='utf-8', errors='replace').stdout


def added_lines_from_diff(diff):
    """diff の追加行を (ファイル, 行番号, 本文) で返す。"""
    out, path, n = [], None, 0
    for line in diff.splitlines():
        if line.startswith('+++ '):
            p = line[4:]
            path = None if p == '/dev/null' else p[2:] if p.startswith('b/') else p
        elif line.startswith('@@'):
            m = re.search(r'\+(\d+)', line)
            n = int(m.group(1)) if m else 0
        elif path and line.startswith('+') and not line.startswith('+++'):
            out.append((path, n, line[1:]))
            n += 1
        elif path and not line.startswith('-'):
            n += 1
    return out


def scan(items, allow, words):
    hits = []
    for path, n, text in items:
        if path in SKIP_FILES or path.lower().endswith(SKIP_EXT):
            continue
        if 'privacy:ok' in text:
            continue
        t = text
        for a in allow:
            t = t.replace(a, '')
        for kind, rx in COMPILED:
            for m in rx.finditer(t):
                s = m.group(0)
                if kind == 'メールアドレス' and re.search(r'@(?:example\.(?:com|org|jp)|users\.noreply\.github\.com|anthropic\.com)$', s):
                    continue
                hits.append((path, n, kind, s))
        for w in words:
            if w in t:
                hits.append((path, n, '個人の言葉（手元の一覧）', w[0] + '…'))
    return hits


def main(argv):
    allow, words = load_allow(), load_private_words()
    items = []
    if '--staged' in argv:
        items += added_lines_from_diff(git('diff', '--cached', '--no-color', '-U0'))
        for p in git('diff', '--cached', '--name-only', '--diff-filter=A').split():
            items.append((p, 0, p))  # ファイル名そのもの
    if '--msg-file' in argv:
        f = argv[argv.index('--msg-file') + 1]
        with open(f, encoding='utf-8', errors='replace') as fh:
            for i, line in enumerate(fh, 1):
                if not line.startswith('#'):
                    items.append(('(コミットメッセージ)', i, line.rstrip('\n')))
    if '--range' in argv:
        rng = argv[argv.index('--range') + 1]
        items += added_lines_from_diff(git('log', '-p', '--no-color', '-U0', '--format=', rng))
        for i, line in enumerate(git('log', '--format=%B', rng).splitlines(), 1):
            items.append(('(コミットメッセージ)', i, line))
    if '--all' in argv:
        for p in git('ls-files').splitlines():
            fp = os.path.join(ROOT, p)
            if p.lower().endswith(SKIP_EXT) or not os.path.isfile(fp):
                continue
            try:
                with open(fp, encoding='utf-8') as fh:
                    for i, line in enumerate(fh, 1):
                        items.append((p, i, line.rstrip('\n')))
            except UnicodeDecodeError:
                continue
    if not items and not any(a in argv for a in ('--staged', '--msg-file', '--range', '--all')):
        print(__doc__)
        return 2
    hits = scan(items, allow, words)
    if hits:
        print('公開してはいけない可能性のある内容が見つかりました。コミット・pushを止めます。')
        for path, n, kind, s in hits[:50]:
            print('  %s:%s  %s  「%s」' % (path, n, kind, s[:60]))
        print('直してから、もう一度コミットしてください。公開してよい物なら tools/privacy_allow.txt に足すか、'
              '行に「privacy:ok（理由）」と書く。迷ったら持ち主に聞く。')
        return 1
    print('privacy_check: OK（%d行を確認。個人の言葉の一覧：%s）' % (len(items), 'あり' if words else 'なし'))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""旧版生成工具，仅供历史复现，不用于当前服务器版部署。

生成手机版单文件：手机版/index.html（内联旧 JS 与历史快照）。

背景：手机浏览器从文件管理器直接打开本地网页时，常常无法加载同目录的其它
文件（app.js / seed_data.js 都读不到），导致页面能打开但脚本不执行。
内联只减少外部文件加载问题，不保证浏览器兼容性或数据持久化；
不读取新版 SQLite，也不会包含新版补录的记录。详见 docs/旧版与数据恢复说明.md。

运行：python tools/build_phone.py
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_HTML = os.path.join(ROOT, 'index.html')
SRC_APP = os.path.join(ROOT, 'app.js')
SRC_SEED = os.path.join(ROOT, 'seed_data.js')
OUT_DIR = os.path.join(ROOT, '手机版')
OUT_HTML = os.path.join(OUT_DIR, 'index.html')

EXPECTED_COUNT = 14
EXPECTED_TOTAL = 6450.0


def main():
    with open(SRC_HTML, 'r', encoding='utf-8') as f:
        html = f.read()
    with open(SRC_APP, 'r', encoding='utf-8') as f:
        app = f.read()
    with open(SRC_SEED, 'r', encoding='utf-8') as f:
        seed = f.read()

    # 校验 seed 数据（14 条 / 6450 米）
    m = re.search(r'window\.SEED_DATA\s*=\s*(\{.*?\});', seed, re.S)
    assert m, 'seed_data.js 中未找到 SEED_DATA'
    obj = json.loads(m.group(1))
    records = obj.get('records', [])
    assert len(records) == EXPECTED_COUNT, 'seed 记录数应为 %d，实际 %d' % (EXPECTED_COUNT, len(records))
    total = round(sum(float(r['distance']) for r in records), 2)
    assert abs(total - EXPECTED_TOTAL) < 1e-9, 'seed 累计应为 %.1f，实际 %.2f' % (EXPECTED_TOTAL, total)

    # 把外部脚本引用替换为内联内容
    marker_seed = '<script src="seed_data.js"></script>'
    marker_app = '<script src="app.js"></script>'
    assert marker_seed in html, 'index.html 缺少 seed 脚本引用'
    assert marker_app in html, 'index.html 缺少 app 脚本引用'
    out = html.replace(marker_seed, '<script>\n' + seed.rstrip() + '\n</script>')
    out = out.replace(marker_app, '<script>\n' + app.rstrip() + '\n</script>')
    assert '<script src=' not in out, '输出中仍存在外部脚本引用'

    os.makedirs(OUT_DIR, exist_ok=True)
    with open(OUT_HTML, 'w', encoding='utf-8') as f:
        f.write(out)

    size = os.path.getsize(OUT_HTML)
    print('OK: 已生成 %s（%.1f KB，含 %d 条记录 / %.2f 米）'
          % (OUT_HTML, size / 1024.0, EXPECTED_COUNT, total))


if __name__ == '__main__':
    main()

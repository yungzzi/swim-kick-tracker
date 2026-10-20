#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""旧版生成工具：从 backup/swim_data.json 生成静态网页历史种子 seed_data.js。

仅供历史复现，不读取新版 SQLite，不用于服务器版迁移或部署。

校验：14 条日志、累计 6450.0 米、首末时间与源文件一致。
运行：python tools/make_seed.py
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'backup', 'swim_data.json')
OUT = os.path.join(ROOT, 'seed_data.js')

DT_RE = re.compile(r'^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$')
EXPECTED_TOTAL = 6450.0
EXPECTED_COUNT = 14
EXPECTED_FIRST = '2026-05-06T22:57:11'
EXPECTED_LAST = '2026-07-11T10:01:42'


def main():
    with open(SRC, 'r', encoding='utf-8') as f:
        data = json.load(f)

    logs = data.get('logs')
    assert isinstance(logs, list) and len(logs) == EXPECTED_COUNT, \
        'logs 必须为 %d 条' % EXPECTED_COUNT
    assert abs(float(data.get('total_distance')) - EXPECTED_TOTAL) < 1e-9, \
        'total_distance 必须为 %.1f' % EXPECTED_TOTAL

    records = []
    total = 0.0
    for i, log in enumerate(logs, 1):
        t = str(log['time'])
        assert DT_RE.match(t), '第 %d 条时间格式错误: %s' % (i, t)
        change = float(log['change_value'])
        total += change
        op = str(log.get('operation', ''))
        note = '初始累计' if op == '首次设置初始距离' else (op if op and op != '录入本次打腿距离' else '')
        records.append({
            'id': 'legacy%02d' % i,
            'distance': round(change, 2),
            'datetime': t.replace(' ', 'T'),
            'note': note,
        })

    assert abs(total - EXPECTED_TOTAL) < 1e-9, '求和应为 %.1f，实际 %.2f' % (EXPECTED_TOTAL, total)
    assert records[0]['datetime'] == EXPECTED_FIRST, '首条时间不符'
    assert records[-1]['datetime'] == EXPECTED_LAST, '末条时间不符'

    seed = {'version': 1, 'records': records}
    payload = json.dumps(seed, ensure_ascii=False, indent=2)
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('/* 自动生成：tools/make_seed.py，请勿手改（含用户历史数据，不入库）。 */\n')
        f.write('if (typeof window !== "undefined") {\n')
        f.write('  window.SEED_DATA = ' + payload.replace('\n', '\n  ') + ';\n')
        f.write('}\n')

    print('OK: 生成 %s，%d 条记录，累计 %.2f 米' % (OUT, len(records), total))


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""旧静态网页图标工具，不用于当前服务器版构建。

生成 icons/icon-{180,192,512}.png（纯 Python 标准库，无第三方依赖）。

设计：蓝→深蓝渐变圆角方形背景；三条白色距离柱；两道白色浪花。
运行：python tools/make_icons.py
"""
import math
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, 'icons')
SIZES = [180, 192, 512]


def png_chunk(tag, data):
    return (struct.pack('>I', len(data)) + tag + data +
            struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF))


def write_png(path, size, pixel_fn):
    raw = bytearray()
    for y in range(size):
        raw.append(0)  # filter: None
        for x in range(size):
            raw.extend(pixel_fn(x, y, size))
    png = b'\x89PNG\r\n\x1a\n'
    png += png_chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
    png += png_chunk(b'IDAT', zlib.compress(bytes(raw), 9))
    png += png_chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)


def in_round_rect(x, y, x0, y0, x1, y1, radius):
    if x < x0 or x > x1 or y < y0 or y > y1:
        return False
    cx = min(max(x, x0 + radius), x1 - radius)
    cy = min(max(y, y0 + radius), y1 - radius)
    dx, dy = x - cx, y - cy
    return dx * dx + dy * dy <= radius * radius


def lerp(a, b, t):
    return a + (b - a) * t


def make_pixel_fn(size):
    bar_w = size * 0.115
    bar_gap = size * 0.075
    block_w = 3 * bar_w + 2 * bar_gap
    bar_x0 = (size - block_w) / 2
    bar_bottom = size * 0.52
    bar_heights = [size * 0.20, size * 0.29, size * 0.38]

    def pixel(x, y, s):
        if not in_round_rect(x, y, 0, 0, s, s, s * 0.22):
            return (0, 0, 0, 0)
        t = y / s
        r = int(lerp(56, 30, t))
        g = int(lerp(189, 78, t))
        b = int(lerp(248, 216, t))
        for i, h in enumerate(bar_heights):
            bx0 = bar_x0 + i * (bar_w + bar_gap)
            by0 = bar_bottom - h
            if in_round_rect(x, y, bx0, by0, bx0 + bar_w, bar_bottom, bar_w / 2):
                return (255, 255, 255, 235)

        def in_wave(yv, cy, amp, wave_len, phase, thick):
            yy = cy + amp * math.sin((2 * math.pi * x / wave_len) + phase)
            return yy <= yv <= yy + thick

        if in_wave(y, s * 0.70, s * 0.045, s * 0.24, 0.0, s * 0.045):
            return (255, 255, 255, 230)
        if in_wave(y, s * 0.80, s * 0.045, s * 0.24, math.pi, s * 0.045):
            return (255, 255, 255, 215)
        return (r, g, b, 255)

    return pixel


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    for size in SIZES:
        path = os.path.join(OUT_DIR, 'icon-%d.png' % size)
        write_png(path, size, make_pixel_fn(size))
        print('OK: %s (%dx%d)' % (path, size, size))


if __name__ == '__main__':
    main()

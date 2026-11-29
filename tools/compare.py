"""把「设计稿」与「真机实现」拼成一张并排对比图（dev 工具，不进包）。

用法（本机 python 用 DSH 运行时自带的那份）：
  python tools/compare.py <设计稿.png> <实现截图.png> <输出.png> [左 上 右 下] [目标宽|目标高]

两边按**同一个基准**归一：第 8 个参数 > 200 时当「宽」，否则当「高」。
一级页的实现是宽面板，按宽归一才和设计稿对得上；二级页是竖栏，按高归一。
"""
import sys
from PIL import Image, ImageDraw, ImageFont

DESIGN, SHOT, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
CROP = [int(x) for x in sys.argv[4:8]] if len(sys.argv) >= 8 else None
BASIS = int(sys.argv[8]) if len(sys.argv) >= 9 else 1180
BY_WIDTH = BASIS > 200
GAP = 26
PAD = 18
LABEL_H = 34
BG = (18, 19, 21)
FG = (150, 155, 165)

design = Image.open(DESIGN).convert('RGB')
shot = Image.open(SHOT).convert('RGB')
if CROP:
    shot = shot.crop(tuple(CROP))


def scale_by_width(img, width):
    w, h = img.size
    return img.resize((width, max(1, int(round(h * width / w)))), Image.LANCZOS)


def scale_by_height(img, height):
    w, h = img.size
    return img.resize((max(1, int(round(w * height / h))), height), Image.LANCZOS)


if BY_WIDTH:
    design = scale_by_width(design, BASIS)
    shot = scale_by_width(shot, BASIS)
    body_h = max(design.height, shot.height)
else:
    design = scale_by_height(design, BASIS)
    shot = scale_by_height(shot, BASIS)
    body_h = BASIS

canvas_w = PAD * 2 + design.width + GAP + shot.width
canvas_h = PAD * 2 + LABEL_H + body_h
canvas = Image.new('RGB', (canvas_w, canvas_h), BG)
canvas.paste(design, (PAD, PAD + LABEL_H))
canvas.paste(shot, (PAD + design.width + GAP, PAD + LABEL_H))

draw = ImageDraw.Draw(canvas)
font = None
for path in (r'C:\Windows\Fonts\msyh.ttc', r'C:\Windows\Fonts\segoeui.ttf'):
    try:
        font = ImageFont.truetype(path, 18)
        break
    except Exception:
        continue
if font is None:
    font = ImageFont.load_default()

draw.text((PAD + 4, PAD + 4), '设计稿', fill=FG, font=font)
draw.text((PAD + design.width + GAP + 4, PAD + 4), '实现 · 真机截图', fill=FG, font=font)
draw.rectangle(
    [PAD + design.width + GAP // 2 - 1, PAD + LABEL_H,
     PAD + design.width + GAP // 2, canvas_h - PAD],
    fill=(60, 62, 68))

canvas.save(OUT)
print('saved', OUT, canvas.size, 'by_width' if BY_WIDTH else 'by_height')

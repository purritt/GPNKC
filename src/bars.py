import ctypes as C
import time

import chrome_hud as hud
from chrome_hud import fn, p
from record import RACES, race_reading, reading, tyre_reading


cg = C.CDLL('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')


class Rect(C.Structure):
    _fields_ = [(name, C.c_double) for name in ('x', 'y', 'w', 'h')]


# Только проверка ранее выданного доступа. При отказе работаем по тексту HUD.
allowed = fn(cg, 'CGPreflightScreenCaptureAccess', C.c_bool)
windows = fn(cg, 'CGWindowListCopyWindowInfo', p, C.c_uint, C.c_uint)
value = fn(hud.cf, 'CFDictionaryGetValue', p, p, p)
number = fn(hud.cf, 'CFNumberGetValue', C.c_bool, p, C.c_int, p)
bounds = fn(cg, 'CGRectMakeWithDictionaryRepresentation', C.c_bool, p, p)
image = fn(cg, 'CGWindowListCreateImage', p, Rect, C.c_uint, C.c_uint, C.c_uint)
width = fn(cg, 'CGImageGetWidth', C.c_size_t, p)
height = fn(cg, 'CGImageGetHeight', C.c_size_t, p)
space = fn(cg, 'CGColorSpaceCreateWithName', p, p)
context = fn(cg, 'CGBitmapContextCreate', p, p, C.c_size_t, C.c_size_t, C.c_size_t, C.c_size_t, p, C.c_uint)
draw = fn(cg, 'CGContextDrawImage', None, p, Rect, p)
keys = {k: p.in_dll(cg, 'kCGWindow' + k) for k in ('OwnerPID', 'Layer', 'Bounds', 'Number')}
EMPTY = (23, 70, 51)
GOLD = (229, 198, 118)
SAGE = (163, 187, 169)
RED = (224, 87, 76)


def integer(info, key):
    out = C.c_int()
    field = value(info, keys[key])
    if field and number(field, 3, C.byref(out)):
        return out.value


def game_window(pid, frame):
    data = windows(1, 0)
    if not data:
        return
    try:
        rect = Rect()
        for i in range(hud.count(data)):
            info = hud.item(data, i)
            if integer(info, 'OwnerPID') != pid or integer(info, 'Layer') != 0:
                continue
            if bounds(value(info, keys['Bounds']), C.byref(rect)):
                if all(abs(a - b) < 2 for a, b in zip((rect.x, rect.y, rect.w, rect.h), frame)):
                    return integer(info, 'Number')
    finally:
        hud.release(data)


def fill(pixels, colors):
    # У трансформированного края бывает один смешанный пиксель. Не принимаем
    # пропажу шкалы, другой фон или обратный порядок цветов за нулевой запас.
    full = empty = 0
    for i in range(0, len(pixels), 4):
        r, g, b = pixels[i : i + 3]
        if abs(r - EMPTY[0]) + abs(g - EMPTY[1]) + abs(b - EMPTY[2]) < 42:
            empty += 1
        elif any(abs(r - x) + abs(g - y) + abs(b - z) < 50 for x, y, z in colors):
            if empty > 1:
                return None
            full += 1
    if full + empty >= len(pixels) // 4 - 2 and full + empty:
        return full / (full + empty)


def measure(win, frame, label, colors):
    if not label:
        return
    x, y, w, h = label
    left, top, ww, wh = frame
    # w-32 px-3: 104 CSS px внутри шкалы; mt-1 и половина h-2.5 = 9 px.
    cy = round(y + h + 9 * w / 104)
    if not (
        55 <= w <= 400
        and abs(h - w * 16 / 104) < 3
        and left + 0.5 * ww < x <= left + ww - w
        and top < cy < top + wh * 0.65
    ):
        return
    w = round(w)
    # Только одна строка шкалы в конкретном окне Chrome, в лог идут исключительно числа.
    img = image(Rect(round(x), cy, w, 1), 8, win, 17)
    if not img:
        return
    try:
        if width(img) != w or height(img) != 1:
            return
        rgb = space(p.in_dll(cg, 'kCGColorSpaceSRGB'))
        if not rgb:
            return
        row = (C.c_ubyte * (w * 4))()
        ctx = context(row, w, 1, 8, w * 4, rgb, 1)
        hud.release(rgb)
        if not ctx:
            return
        try:
            draw(ctx, Rect(0, 0, w, 1), img)
            return fill(row, colors)
        finally:
            hud.release(ctx)
    finally:
        hud.release(img)


def sample(app, pid, race=False):
    window = hud.attr(app, 'FocusedWindow')
    if not window:
        return
    try:
        if (hud.RACE_TITLE if race else hud.TITLE) not in hud.text(window, 'Title'):
            return
        labels = {}
        values = hud.web_area(window, hud.text(window, 'Document'), labels=labels, race=race)
        row = (race_reading if race else reading)(values or [])
        if not row:
            return
        # Шины читаются из текста даже без доступа к пикселям. В обоих режимах
        # квалификации v18 игра ставит Soft и обнуляет износ на каждом шаге.
        tyre, wear = tyre_reading(values) if race else ('S', 0)
        stamina = charge = None
        if labels.get('Заряд турбо') and allowed():
            frame = hud.frame(window)
            win = frame and game_window(pid, frame)
            if win:
                stamina = measure(win, frame, labels.get('Силы'), (SAGE, RED))
                charge = measure(win, frame, labels['Заряд турбо'], (GOLD,))
        return row['ms'] / 1000, stamina, None if charge is None else charge * 4, tyre, wear, row['wet']
    finally:
        hud.release(window)


class Gauges:
    def __init__(self):
        self.target = self.last = None

    def current(self, path):
        last = self.last
        if last and path == last[0] and time.monotonic() - last[1] < 0.45:
            return last[2]

    def run(self, stop):
        app = pid = None
        reported = False
        try:
            while not stop.is_set():
                now = time.monotonic()
                target = self.target
                interval = 0.18
                if not target:
                    self.last = None
                else:
                    path, front_pid = target
                    if pid != front_pid:
                        if app:
                            hud.release(app)
                        pid = front_pid
                        app = hud.application(pid)
                        hud.set_timeout(app, 0.12)
                    data = sample(app, pid, path.parent.parent == RACES)
                    self.last = (path, now, data) if data and self.target == target else None
                    # В серии интервал E бывает всего 0,20 с.
                    if data and (data[1] is not None or data[2]):
                        interval = 0.11
                    if not reported and data and None not in data[1:3]:
                        print('BZ meters: both HUD bars detected', flush=True)
                        reported = True
                stop.wait(max(0.04, interval - (time.monotonic() - now)))
        finally:
            if app:
                hud.release(app)

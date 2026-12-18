import csv
import fcntl
import os
import threading
import time

import AppKit as A
from Foundation import NSObject, NSString, NSTimer
import chrome_hud as hud
import ghost
import record
from guide import Feed, ROOT, LAP_MS
from bars import Gauges


W, H = 256, 68
COLORS = {'mint': '54E8B1', 'gold': 'FFD257', 'coral': 'FF866E', 'sky': '83C9FF'}


def ink(hexcode, alpha=1):
    rgb = bytes.fromhex(hexcode)
    return A.NSColor.colorWithSRGBRed_green_blue_alpha_(*(v / 255 for v in rgb), alpha)


def box(rect, radius, color):
    color.setFill()
    A.NSBezierPath.bezierPathWithRoundedRect_xRadius_yRadius_(rect, radius, radius).fill()


def label(value, x, y, size, color, weight=0.3, center=False):
    text = NSString.stringWithString_(value)
    font = A.NSFont.monospacedDigitSystemFontOfSize_weight_(size, weight)
    style = {A.NSFontAttributeName: font, A.NSForegroundColorAttributeName: color}
    if center:
        x -= text.sizeWithAttributes_(style).width / 2
    text.drawAtPoint_withAttributes_((x, y), style)


def card(cue, y=0, levels=(None, None)):
    sector, key, action, detail, name, beat, hint = cue
    accent = ink(COLORS[name])
    box(((0, y), (W, H)), 13, ink('101B26', 0.89))
    legs, charge = levels
    if legs is None and charge is None:
        box(((12, y + 55), (6, 6)), 3, accent)
        label('ПО ПЛАНУ' if sector else 'BAZA', 24, y + 51, 10, ink('CFD9E5'), 0.5)
    else:
        energy = f'E{legs:.0%}' if legs is not None else 'E —'
        turbo = f'Т{charge:.1f}с'.replace('.', ',') if charge is not None else 'Т —'
        label(
            energy,
            10,
            y + 50,
            10.5,
            ink('CDD9E5' if legs is None else 'FF866E' if legs < 0.26 else '64F5BC'),
            0.55,
        )
        label(turbo, 55, y + 50, 11, ink('FFD257' if charge else 'CDD9E5'), 0.55)
    label(hint, 99, y + 50, 11, accent)
    box(((11, y + 22), (65, 26)), 8, accent)
    label(key, 43.5, y + (28 if len(key) > 1 else 24), 11 if len(key) > 1 else 18, ink('0B1521'), 0.58, True)
    label(action, 84, y + 25, 16, ink('FAFBFF'), 0.48)
    # E остаётся на месте между сериями. Полоски — метроном, не счётчик нажатий.
    legs = 'E' in detail or 'толч' in detail or detail.startswith('Отдых до выхода')
    if legs:
        active = beat or detail.startswith(
            ('Пропустил?', 'Есть силы?', 'Если есть силы', 'E до 25', 'Ещё один толчок', 'E ещё ×')
        )
        tint = 'FF866E' if detail.startswith('Сил нет') else '64F5BC' if active else 'B3C4D7'
        box(((12, y + 3), (21, 16)), 5, ink(tint))
        label('E', 22.5, y + 3, 12, ink('0B1521'), 0.58, True)
        detail = ' '.join(detail.replace('E', '').split())
    label(detail, 40 if legs else 12, y + 3, 13, ink(tint if legs else 'CDD9E5'), 0.44)
    if beat:
        n, current = beat
        for i in range(n):
            width = 126 / n
            box(((121 + i * width, y + 7), (width - 4, 8)), 3, ink('FFFFFF' if i == current else '38495A'))


class Board(A.NSView):
    def drawRect_(self, rect):
        # AppKit может отрисовать скрытую панель ещё до первой строки телеметрии.
        cue = getattr(self, 'cue', None)
        if cue:
            card(cue, levels=self.levels)


def preview(cues, filename, readings=None):
    height = len(cues) * (H + 12) + 12
    image = A.NSImage.alloc().initWithSize_((W + 24, height))
    image.lockFocus()
    box(((0, 0), (W + 24, height)), 0, ink('DEE8EF'))
    transform = A.NSAffineTransform.transform()
    transform.translateXBy_yBy_(12, 0)
    transform.concat()
    for i, cue in enumerate(cues):
        card(cue, height - (i + 1) * (H + 12), readings[i] if readings else (None, None))
    image.unlockFocus()
    bitmap = A.NSBitmapImageRep.imageRepWithData_(image.TIFFRepresentation())
    png = bitmap.representationUsingType_properties_(A.NSBitmapImageFileTypePNG, {})
    assert png.writeToFile_atomically_(str(filename), True)


# У Chrome и AppKit противоположные направления оси Y. Учитываем внешний монитор.
def corner(chrome, race=False):
    window = hud.attr(chrome, 'FocusedWindow')
    if not window:
        return
    try:
        if (hud.RACE_TITLE if race else hud.TITLE) not in hud.text(window, 'Title'):
            return
        frame = hud.frame(window)
        if not frame:
            return
        x, y, w, h = frame
        if w >= W + 40 and h >= H + 240:
            return round(x + (w - W) / 2), round(A.NSScreen.screens()[0].frame().size.height - y - h + 30)
    finally:
        hud.release(window)


def panel():
    flags = A.NSWindowStyleMaskBorderless | A.NSWindowStyleMaskNonactivatingPanel
    win = A.NSPanel.alloc().initWithContentRect_styleMask_backing_defer_(
        ((0, 0), (W, H)), flags, A.NSBackingStoreBuffered, False
    )
    win.setOpaque_(False)
    win.setBackgroundColor_(A.NSColor.clearColor())
    win.setLevel_(A.NSFloatingWindowLevel)
    win.setHidesOnDeactivate_(False)
    win.setIgnoresMouseEvents_(True)
    win.setCollectionBehavior_(
        A.NSWindowCollectionBehaviorCanJoinAllSpaces
        | A.NSWindowCollectionBehaviorFullScreenAuxiliary
        | A.NSWindowCollectionBehaviorIgnoresCycle
    )
    win.setContentView_(Board.alloc().initWithFrame_(((0, 0), (W, H))))
    return win


class Coach(NSObject):
    def toggle_(self, sender):
        self.enabled = not self.enabled
        sender.setTitle_('Скрыть подсказки' if self.enabled else 'Включить подсказки')

    def tick_(self, timer):
        now = time.monotonic()
        if self.ready_at and now >= self.ready_at:
            lap = f'{LAP_MS // 60000}:{LAP_MS % 60000 / 1000:06.3f}'
            print(
                'BZ ready:',
                self.mode,
                '·',
                lap,
                '· adaptive · bottom +30 · click-through:',
                self.window.ignoresMouseEvents(),
                '· visible:',
                self.window.isVisible(),
                flush=True,
            )
            self.ready_at = 0
        self.feed.guide.meters = self.gauges.current(self.feed.path)
        if now >= self.poll:
            self.feed.refresh()
            self.poll = now + (0.075 if self.feed.current() else 0.25)
        cue = self.feed.current() if self.enabled else None
        front = A.NSWorkspace.sharedWorkspace().frontmostApplication() if cue else None
        if front and front.bundleIdentifier() == 'com.google.Chrome':
            base = self.feed.path.parent.parent
            if now >= self.locate or base != self.base:
                self.base = base
                self.origin = corner(self.chrome.current(), base == record.RACES)
                self.locate = now + 0.4
            if self.origin:
                self.gauges.target = self.feed.path, front.processIdentifier()
                levels = self.feed.guide.levels(
                    self.feed.guide.t + min(0.22, time.time() - self.feed.updated)
                )
                if levels != (None, None):
                    marker = self.feed.path, self.feed.guide.meters[0]
                    if marker != self.logged:
                        self.logged = marker
                        legs, charge = levels
                        self.logs[base].writerow(
                            [
                                marker[0].name.split('.')[0],
                                round(marker[1] * 1000),
                                round(legs * 100, 1) if legs is not None else None,
                                round(charge, 2) if charge is not None else None,
                            ]
                        )
                if (cue, levels) != self.last:
                    view = self.window.contentView()
                    view.levels = levels
                    view.cue = cue
                    view.setNeedsDisplay_(True)
                    self.last = cue, levels
                if self.origin != self.position:
                    self.window.setFrameOrigin_(self.origin)
                    self.position = self.origin
                if not self.window.isVisible():
                    self.window.orderFrontRegardless()
                return
        self.gauges.target = None
        if self.window.isVisible():
            self.window.orderOut_(None)
        self.locate = 0

    def quit_(self, sender):
        self.stop.set()
        A.NSApplication.sharedApplication().terminate_(None)


def run():
    ROOT.mkdir(parents=True, exist_ok=True)
    lock = (ROOT / 'coach.lock').open('a')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print('Уже запущено — меню BZ в строке меню macOS.')
        return
    app = A.NSApplication.sharedApplication()
    app.setActivationPolicy_(A.NSApplicationActivationPolicyAccessory)
    c = Coach.alloc().init()
    c.chrome = hud.Chrome()
    c.stop = threading.Event()
    c.base = c.logged = None
    c.logs = {}
    modes = []
    for base in (ROOT, record.RACES):
        base.mkdir(exist_ok=True)
        race = base == record.RACES
        with (base / 'recorder.lock').open('a') as recorder:
            try:
                fcntl.flock(recorder, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                mode = 'existing'
            else:
                fcntl.flock(recorder, fcntl.LOCK_UN)
                mode = 'integrated'
                threading.Thread(target=record.main, args=(c.stop, race), daemon=True).start()
        modes.append(('race' if race else 'qualifying') + ': ' + mode)
        log = (base / 'gauges.csv').open('a', newline='', buffering=1)
        c.logs[base] = csv.writer(log)
        if not log.tell():
            c.logs[base].writerow(['start_local', 'ms', 'stamina_pct', 'turbo_s'])
    threading.Thread(target=ghost.follow, args=(c.stop,), daemon=True).start()
    c.feed = Feed(races=record.RACES / 'runs')
    c.gauges = Gauges()
    threading.Thread(target=c.gauges.run, args=(c.stop,), daemon=True).start()
    c.window = panel()
    c.enabled = True
    c.poll = c.locate = 0
    c.origin = c.position = c.last = None
    item = A.NSStatusBar.systemStatusBar().statusItemWithLength_(A.NSVariableStatusItemLength)
    item.button().setTitle_('BZ')
    menu = A.NSMenu.alloc().initWithTitle_('BAZA')
    for title, action in [('Скрыть подсказки', 'toggle:'), ('Завершить подсказки', 'quit:')]:
        entry = menu.addItemWithTitle_action_keyEquivalent_(title, action, '')
        entry.setTarget_(c)
    item.setMenu_(menu)
    c.mode = ' · '.join(modes)
    c.ready_at = time.monotonic() + 1
    c.tick_(None)
    NSTimer.scheduledTimerWithTimeInterval_target_selector_userInfo_repeats_(0.04, c, 'tick:', None, True)
    app.run()


if __name__ == '__main__':
    os.umask(0o077)
    run()

import ctypes as C
import time
from urllib.parse import urlsplit

import objc
from AppKit import NSRunningApplication


HOST = 'app-production-77622c10.up.railway.app'
TITLE = 'Квалификация'
RACE_TITLE = 'Заезды'
ax = C.CDLL('/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices')
cf = C.CDLL('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
p = C.c_void_p


def fn(lib, name, result, *args):
    f = getattr(lib, name)
    f.restype, f.argtypes = result, args
    return f


trusted = fn(ax, 'AXIsProcessTrusted', C.c_bool)
application = fn(ax, 'AXUIElementCreateApplication', p, C.c_int)
set_timeout = fn(ax, 'AXUIElementSetMessagingTimeout', C.c_int, p, C.c_float)
copy = fn(ax, 'AXUIElementCopyAttributeValue', C.c_int, p, p, C.POINTER(p))
string = fn(cf, 'CFStringCreateWithCString', p, p, C.c_char_p, C.c_uint)
cstr = fn(cf, 'CFStringGetCString', C.c_bool, p, C.c_char_p, C.c_long, C.c_uint)
typ = fn(cf, 'CFGetTypeID', C.c_ulong, p)
string_type = fn(cf, 'CFStringGetTypeID', C.c_ulong)()
array_type = fn(cf, 'CFArrayGetTypeID', C.c_ulong)()
url_type = fn(cf, 'CFURLGetTypeID', C.c_ulong)()
url_string = fn(cf, 'CFURLGetString', p, p)
release = fn(cf, 'CFRelease', None, p)
count = fn(cf, 'CFArrayGetCount', C.c_long, p)
item = fn(cf, 'CFArrayGetValueAtIndex', p, p, C.c_long)
keys = {
    s: string(None, ('AX' + s).encode(), 0x08000100)
    for s in ('FocusedWindow', 'Title', 'Role', 'Children', 'URL', 'Value', 'Document')
}


def chrome_pid():
    with objc.autorelease_pool():
        apps = NSRunningApplication.runningApplicationsWithBundleIdentifier_('com.google.Chrome')
        return apps[0].processIdentifier() if apps else None


class Chrome:
    def __init__(self):
        if not trusted():
            raise SystemExit(
                'Чтобы читать HUD, включи «Универсальный доступ» для Терминала в настройках macOS и перезапусти BZ. См. README.md.'
            )
        self.pid = self.app = None
        self.check_at = 0

    def current(self):
        # При закрытии и повторном запуске браузера старый AX-объект уже не работает.
        now = time.monotonic()
        if now >= self.check_at:
            self.check_at = now + 0.5
            pid = chrome_pid()
            if self.pid != pid:
                self.close()
                if pid:
                    self.pid = pid
                    self.app = application(pid)
                    set_timeout(self.app, 0.12)
        return self.app

    def close(self):
        if self.app:
            release(self.app)
        self.pid = self.app = None


def attr(node, name):
    x = p()
    if node and not copy(node, keys[name], C.byref(x)):
        return x.value


def text(node, name):
    x = attr(node, name)
    if not x:
        return ''
    try:
        s = url_string(x) if typ(x) == url_type else x
        buf = C.create_string_buffer(1024)
        if s and typ(s) == string_type and cstr(s, buf, len(buf), 0x08000100):
            return buf.value.decode()
        return ''
    finally:
        release(x)


def children(node):
    x = attr(node, 'Children')
    if x:
        try:
            if typ(x) == array_type:
                for i in range(count(x)):
                    yield item(x, i)
        finally:
            release(x)


get_pair = fn(ax, 'AXValueGetValue', C.c_bool, p, C.c_uint, p)
for name in ('Position', 'Size'):
    keys[name] = string(None, ('AX' + name).encode(), 0x08000100)


def frame(node):
    pairs = []
    for kind, name in enumerate(('Position', 'Size'), 1):
        a = attr(node, name)
        if not a:
            return
        try:
            pair = (C.c_double * 2)()
            if not get_pair(a, kind, C.byref(pair)):
                return
            pairs.extend(pair)
        finally:
            release(a)
    return tuple(pairs)


def static_text(node, depth=0, labels=None, parent=None):
    if depth > 20:
        return
    role = text(node, 'Role')
    if role == 'AXStaticText':
        value = text(node, 'Value').strip()
        if labels is not None and value in ('Заряд турбо', 'Силы'):
            labels[value] = frame(parent)
        yield value
    elif role not in ('AXImage', 'AXButton', 'AXLink', 'AXCanvas', 'AXWebArea', 'AXCheckBox'):
        for child in children(node):
            yield from static_text(child, depth + 1, labels, node)


def web_area(node, document, depth=0, labels=None, race=False):
    if depth > 16:
        return
    role = text(node, 'Role')
    if role == 'AXWebArea':
        if text(node, 'Title') == (RACE_TITLE if race else TITLE):
            url = urlsplit(text(node, 'URL') or document)
            path = '/race' if race else '/qualifying'
            if url.scheme == 'https' and url.netloc == HOST and url.path.rstrip('/') == path:
                return [s for child in children(node) for s in static_text(child, labels=labels) if s]
    elif role in ('AXWindow', 'AXGroup', 'AXScrollArea', 'AXSplitGroup', 'AXUnknown'):
        for child in children(node):
            result = web_area(child, document, depth + 1, labels, race)
            if result is not None:
                return result


def sample(app, race=False):
    window = attr(app, 'FocusedWindow')
    if window:
        try:
            if (RACE_TITLE if race else TITLE) in text(window, 'Title'):
                return web_area(window, text(window, 'Document'), race=race)
        finally:
            release(window)

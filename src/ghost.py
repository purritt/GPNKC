import csv
import fcntl
import os
import re
import threading
import time

import chrome_hud
from record import ROOT, millis, reading


def observe(app, path):
    values = chrome_hud.sample(app) or []
    row = reading(values)
    if not row:
        return
    for s in values:
        m = re.fullmatch(r'Дух: .+, (\d+:[0-5]\d[.,]\d{3})', s)
        if m:
            with path.open() as handle:
                sample = next(reversed(list(csv.DictReader(handle))), None)
            if sample and abs(int(sample['ms']) - row['ms']) <= 600:
                return row['ms'], millis(m[1])


def follow(stop=None):
    os.umask(0o077)
    stop = stop or threading.Event()
    ROOT.mkdir(parents=True, exist_ok=True)
    chrome = chrome_hud.Chrome()
    log = ROOT / 'ghosts.csv'
    with log.open('a+', newline='', buffering=1) as f:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        f.seek(0)
        seen = {r['start_local'] for r in csv.DictReader(f)}
        writer = csv.writer(f)
        if f.tell() == 0:
            writer.writerow(['start_local', 'observed_ms', 'ghost_ms'])
        print('Ghost timing ready', flush=True)
        while not stop.is_set():
            path = max((ROOT / 'runs').glob('*.csv'), default=None)
            if path and path.name.endswith('.partial.csv'):
                stamp = path.name.split('.')[0]
                try:
                    if stamp not in seen and time.time() - path.stat().st_mtime < 1:
                        result = observe(chrome.current(), path)
                        if result:
                            writer.writerow([stamp, *result])
                            seen.add(stamp)
                except FileNotFoundError:
                    pass  # На финише основной сборщик переименовывает файл.
            stop.wait(1)
    chrome.close()


if __name__ == '__main__':
    follow()

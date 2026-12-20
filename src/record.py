import csv
import fcntl
import os
import re
import signal
import time
from datetime import datetime
from pathlib import Path


PROJECT = Path(__file__).resolve().parents[1]
ROOT = Path(os.environ.get('GPNKC_HOME', PROJECT / 'local')).expanduser()
RACES = ROOT / 'races'
LAP = re.compile(r'Круг\s+(\d+)(?:\s*(?:/|из)\s*\d+)?', re.I)
CLOCK = re.compile(r'(\d+):([0-5]\d)[.,](\d{3})')
DELTA = re.compile(r'([+−–-])(\d+)[.,](\d{3})')
FIELDS = [
    'ms',
    'kmh',
    'climb',
    'spent',
    'slow',
    'wet',
    'fall',
    'false_start',
    'reaction_ms',
    'own_delta_ms',
    'leader_delta_ms',
    'sector_done',
    'sector_ms',
]
RACE_FIELDS = FIELDS + ['race_lap', 'lap_start']
SUMMARY = [
    'start_local',
    'mode',
    'lap_ms',
    's1_ms',
    's2_ms',
    's3_ms',
    'first_ms',
    'samples',
    's3_covered_ms',
    's3_climb_ms',
    's3_spent_ms',
    's3_slow_ms',
    's3_wet_ms',
    's3_fall_ms',
    's3_above25_ms',
    'file',
]


def millis(value):
    m = CLOCK.fullmatch(value)
    if m:
        minutes, seconds, frac = map(int, m.groups())
        return (minutes * 60 + seconds) * 1000 + frac


def after(values, label):
    if label in values:
        i = values.index(label) + 1
        if i < len(values):
            return millis(values[i])


def finish(values):
    if 'Время круга' not in values or 'Секторы' not in values:
        return
    lap = after(values, 'Время круга')
    sectors = [after(values, f'Сектор {i}') for i in (1, 2, 3)]
    if lap and all(sectors) and abs(sum(sectors) - lap) <= 2:
        mode = 'counted' if any(s.startswith('Круг принят') for s in values) else 'finished'
        return mode, lap, *sectors


def tyre_reading(values):
    # В таблице и на кнопках тоже есть S/M/H. Только у своей шины сразу за буквой идёт износ.
    for i, value in enumerate(values):
        if value == 'Лучшие круги сервера':
            break
        if value not in ('S', 'M', 'H') or i + 1 == len(values):
            continue
        label = values[i + 1]
        if label == 'Шины изношены':
            return value, 100  # HUD скрывает процент начиная со 100%.
        match = re.fullmatch(r'Износ\s+(\d{1,2})\s*%', label)
        if match:
            return value, int(match[1])
    return '', None


def reading(values):
    if 'км/ч' not in values:
        return
    i = values.index('км/ч')
    if not i or not values[i - 1].isdigit():
        return
    ms = next(
        (
            millis(s)
            for j, s in enumerate(values)
            if CLOCK.fullmatch(s) and (j == 0 or not values[j - 1].startswith('Сектор '))
        ),
        None,
    )
    if ms is None:
        return
    sector = next((i for i in (1, 2) if f'Сектор {i}' in values), None)
    delta = reaction = None
    for s in values:
        m = DELTA.fullmatch(s)
        if m:
            delta = (1 if m[1] == '+' else -1) * (int(m[2]) * 1000 + int(m[3]))
        m = re.match(r'Реакция (\d+)[,.](\d{3})', s)
        if m:
            reaction = int(m[1]) * 1000 + int(m[2])
    spent = any(s.startswith('Нет сил') for s in values)
    return dict(
        ms=ms,
        kmh=int(values[i - 1]),
        climb=int(spent or any(s.startswith('Подъём') for s in values)),
        spent=int(spent),
        slow=int('Медленная зона' in values),
        wet=int(any(s == 'Мокрые шины' or s.startswith('Мокрые шины · ') for s in values)),
        fall=int(any(s.startswith('Упал!') for s in values)),
        false_start=int('Фальстарт' in values),
        reaction_ms=reaction,
        own_delta_ms=None if sector else delta,
        leader_delta_ms=delta if sector else None,
        sector_done=sector,
        sector_ms=after(values, f'Сектор {sector}') if sector else None,
    )


def race_reading(values):
    # На /race после HUD есть таблица чужих времён. Это не таймер и не дельты пилота.
    if 'Лучшие круги сервера' in values:
        values = values[: values.index('Лучшие круги сервера')]
    if 'км/ч' not in values or not any(CLOCK.fullmatch(v) for v in values[: values.index('км/ч')]):
        return
    lap = ''
    for i, label in enumerate(values):
        # В спринте Chrome отдаёт «Круг» и «5/5» отдельными узлами.
        if label == 'Круг' and i + 1 < len(values):
            label += ' ' + values[i + 1]
        if match := LAP.fullmatch(label):
            lap = match[1]
            break
    row = reading(values)
    if row:
        for k in ('own_delta_ms', 'leader_delta_ms', 'sector_done', 'sector_ms'):
            row[k] = None
        row['race_lap'] = lap
        return row


def clock_jump(delta, elapsed):
    # При обновлении HUD вместо таймера иногда виден результат прошлого круга.
    # Настоящий пропуск наблюдений не скрываем: привязку должен сбросить Guide.
    return 0 <= elapsed < 1.5 and delta > elapsed + 1.5


def third_sector(rows, start, end):
    totals = [0] * 7
    for i, row in enumerate(rows):
        t = row['ms']
        nxt = rows[i + 1]['ms'] if i + 1 < len(rows) else end
        # Пропуски не считаем ни движением, ни остановкой.
        if nxt - t > 600:
            continue
        dt = max(0, min(end, nxt) - max(t, start))
        flags = [1, row['climb'], row['spent'], row['slow'], row['wet'], row['fall'], row['kmh'] > 25]
        for k, flag in enumerate(flags):
            totals[k] += dt * flag
    return totals


class Recorder:
    def __init__(self, base, race=False):
        self.base = base
        self.race = race
        self.runs = base / 'runs'
        self.runs.mkdir(exist_ok=True)
        self.summary = base / 'laps.csv'
        if not self.race and not self.summary.exists():
            with self.summary.open('x', newline='') as f:
                csv.writer(f).writerow(SUMMARY)
        self.rows = []
        self.last_seen = self.last_written = 0

    def start(self):
        self.stamp = datetime.now().strftime('%Y%m%d-%H%M%S-%f')
        self.path = self.runs / (self.stamp + '.partial.csv')
        self.file = self.path.open('x', newline='', buffering=1)
        self.writer = csv.DictWriter(self.file, fieldnames=RACE_FIELDS if self.race else FIELDS)
        self.writer.writeheader()
        print('Start', self.stamp, flush=True)

    def close(self, reason):
        if self.rows:
            self.file.close()
            self.rows = []
            print(self.stamp, reason, flush=True)

    def complete(self, result):
        mode, total, s1, s2, s3 = result
        coverage = third_sector(self.rows, s1 + s2, total)
        first, count = self.rows[0]['ms'], len(self.rows)
        self.close(f'Finish {total} ms, S3 {s3} ms, coverage {coverage[0]} ms')
        dest = self.runs / (self.stamp + '.csv')
        self.path.rename(dest)
        with self.summary.open('a', newline='') as f:
            csv.writer(f).writerow(
                [self.stamp, *result, first, count, *coverage, dest.relative_to(self.base)]
            )

    def accept(self, values, now):
        values = values or []
        result = None if self.race else finish(values)
        if result:
            if self.rows:
                self.complete(result)
            return
        if any(
            s in values
            for s in ('Заезд прерван', 'Круг не засчитан', 'Старт не получился', 'Готовимся к старту…')
        ):
            self.close('Interrupted')
            return
        row = race_reading(values) if self.race else reading(values)
        if not row:
            if self.rows and now - self.last_seen > (1.5 if self.race else 15):
                self.close('HUD unavailable')
            return
        self.last_seen = now
        changed = False
        if self.race and self.rows:
            prev, lap = self.rows[-1]['race_lap'], row['race_lap']
            if prev and lap and prev != lap:
                changed = True
                self.close('Race lap changed')
                if int(lap) == int(prev) + 1:
                    self.path.rename(self.runs / (self.stamp + '.csv'))
        if self.rows:
            last = self.rows[-1]['ms']
            if self.race and clock_jump((row['ms'] - last) / 1000, now - self.last_written):
                return
            if (row['ms'] == 0 and last > 0) or row['ms'] < last - 750:
                self.close('Restart')
            elif row['ms'] <= last:
                return
        if row['ms'] > 0:
            if self.race:
                # На тренировочной решётке время идёт даже у стоящего самоката.
                parked = not any(row[k] for k in ('kmh', 'climb', 'slow', 'fall', 'wet'))
                row['lap_start'] = int(not self.rows and (changed or parked or row['ms'] < 2000))
            if not self.rows:
                self.start()
            self.rows.append(row)
            self.writer.writerow(row)
            self.last_written = now


def main(stop=None, race=False):
    import chrome_hud

    os.umask(0o077)
    base = RACES if race else ROOT
    base.mkdir(parents=True, exist_ok=True)
    lock = (base / 'recorder.lock').open('a')
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    chrome = chrome_hud.Chrome()
    recorder = Recorder(base, race)
    if stop is None:
        signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        values = chrome_hud.sample(chrome.current(), race)
        print(
            'Ready: Chrome AX,',
            'race' if race else 'qualifying',
            'waiting' if values is None else 'on track',
            flush=True,
        )
        while stop is None or not stop.is_set():
            now = time.monotonic()
            recorder.accept(values, now)
            delay = 0.16 if recorder.rows or 'км/ч' in (values or ()) else 0.8
            time.sleep(max(0.04, delay - (time.monotonic() - now)))
            values = chrome_hud.sample(chrome.current(), race)
    except KeyboardInterrupt:
        pass
    finally:
        recorder.close('Stopped')
        chrome.close()
        lock.close()


if __name__ == '__main__':
    import sys

    main(race='--race' in sys.argv)

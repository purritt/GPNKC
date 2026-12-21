import csv
import json
import time
from bisect import bisect_right
from math import ceil
from record import FIELDS, PROJECT, RACE_FIELDS, ROOT, clock_jump


# Отметки из трассы v11. Скорость в HUD масштабирована, а не равна метрам трассы за секунду.
MARKS = (115.2, 230.4, 345.6, 570.3, 679.8, 789.4, 898.9, 1128.7, 1249, 1369.3, 1489.6, 1609.8)
BATTERIES = (
    (46, 1),
    (140, -1),
    (250, 1),
    (313, -1),
    (421, 1),
    (522, -1),
    (690, 1),
    (785, 1),
    (872, 1),
    (1014, 1),
    (1110, -1),
    (1204, -1),
    (1330, 1),
    (1502, 1),
)
# Восстановление 25%/с, стоимость толчка 10%, до начала восстановления 45 кадров.
PER_KICK = 0.1 / 0.25
REST_DELAY = 45 / 60


def load_plan():
    lap = json.loads((PROJECT / 'offline/results/sprint-87310.json').read_text())['clean'][0]
    boosts, series = [], []
    # Берём сработавшие команды, не все нажатия: две попытки E движок отклонил.
    for event, seconds, x, *_ in lap['events']:
        if event == 'on':
            boosts.append((round(x, 1), 2 if boosts else 3))
        elif event == 'E':
            frame = round(seconds * 60)
            if not series or frame - series[-1][1][-1] >= 45:
                series.append((round(x, 1), []))
            series[-1][1].append(frame)
    # Серия привязана к метрам, каждый такт внутри неё — к собственному времени.
    kicks = tuple((x, len(frames), tuple((f - frames[0]) / 60 for f in frames)) for x, frames in series)
    rests = {series[i][0]: (series[i][1][0] - series[i - 1][1][-1]) / 60 for i in range(3, 7)}
    locks = [p['lock'] for p in lap['sections'] if 'lock' in p]
    turns = tuple(
        (p['start'], p['brake'], '←' if p['sign'] < 0 else '→', p['gas'] / 60, p['hold'] / 60, cut)
        for p, cut in zip(locks, (10, 9, 7.5))
    )
    return lap['lap'], tuple(boosts), kicks, rests, turns, locks


LAP_MS, BOOST, KICKS, WET_REST, TURNS, LOCKS = load_plan()
LEAD = 0.18
SIGN = 1386.281
EXIT = 1411.281
CRESTS = (866.6, 1164.4, 1486.2)
RELEASE = 1187


# v18 показывает целую скорость и отбрасывает дробную часть процента износа.
# Пороги смены цифры на спидометре берём для середины каждого интервала 1%.
GAS_STEPS = {'S': (18, 50, 85), 'M': (33, 84), 'H': (82,)}
TURBO_CAP = {'S': 37, 'M': 36, 'H': 35}


def lift_needed(x, target=25):
    # На крутом участке предел без толчков задаёт уклон, а не состав.
    if x < CRESTS[0]:
        base = 15 if 695 <= x < 830 else 18
    elif x < CRESTS[1]:
        base = 17 if x < 1100 else 20
    else:
        base = 18 if x < SIGN else 18.5
    return target - base


def brake_point(turn, v, wet, coast=0, gas=25):
    # После турбо часть избытка скорости погасится накатом ещё до точки торможения.
    ref = (25, 27, 25)[turn] / 2.25
    decel = (4.84 if wet else 10.752) + 4.608
    # Под газом накат не погасит скорость ниже обычного предела шины.
    excess = max(v * v - 2 * 4.608 * coast, min(v, gas / 2.25) ** 2) - ref * ref
    return TURNS[turn][1] - max(0, excess) / (2 * decel)


def boost_room(index, x, v, wet, turbo=35):
    # Считаем путь за время реакции и разгона. У знака достаточно успеть набрать 30 км/ч.
    if index in (2, 3, 4):
        target = turbo / 2.25
        edge = brake_point(index - 2, target, wet)
    elif index == 13 and x < EXIT:
        target, edge = 30 / 2.25, SIGN
    else:
        return True
    return x + LEAD * v + max(0, target * target - v * v) / (2 * 6.912) < edge


def kick_budget(legs):
    # Последнее E принимается уже при 5% сил.
    return max(0, int((legs + 0.05) * 10 + 1e-8))


def pause_text(wait, n):
    if wait <= 0.55:
        return f'Готовь E ×{n}'
    if wait > 1.5:
        return f'Отдых · затем E ×{n}'
    return f'Пауза {wait:.1f} с · затем E ×{n}'


class Guide:
    def __init__(self, bank_turns=False):
        self.bank_turns = bank_turns
        self.double_charge = False
        self.t = self.v = self.x = 0
        self.climb = self.slow = self.spent = self.fall = self.wet = False
        self.split = self.delta = ''
        self.boost_at = None
        self.boost_end = 0
        self.save_for_exit = self.bank_slalom = False
        self.next_boost = self.next_kick = self.next_turn = 0
        self.burst = self.turn_at = None
        self.kicks_left = self.last_drop = None
        self.refill_from = None
        self.push_to_crest = False
        self.synced = False
        self.meters = self.previous_meters = None
        self.regen_at = self.draining_until = 0
        self.lift = self.lift_at = self.uncertain_until = 0
        self.tyre, self.wear, self.tyre_at = '', None, -1
        self.target = self.gas_cap = 25
        self.turbo_cap = 35

    def update_tyres(self, row, t):
        tyre, wear = row.get('tyre'), row.get('wear')
        if tyre in GAS_STEPS and wear is not None:
            self.tyre, self.wear, self.tyre_at = tyre, int(wear), t
            self.turbo_cap = TURBO_CAP[tyre]
            self.gas_cap = self.turbo_cap - 10 - bisect_right(GAS_STEPS[tyre], self.wear)
            # После 100% известен лишь диапазон 20–24. Не дожимаем до недостижимой
            # скорости и не принимаем обычный газ за включение турбо.
            self.target = 20 if self.wear >= 100 else self.gas_cap
        elif self.tyre and t - self.tyre_at > 0.6:
            self.tyre, self.wear = '', None
            self.target = self.gas_cap = 25
            self.turbo_cap = 35

    def tyre_label(self):
        if not self.tyre:
            return ''
        return f'{self.tyre}100+' if self.wear >= 100 else f'{self.tyre}{self.wear}%'

    def levels(self, t=None):
        if self.meters:
            stamp, legs, charge = self.meters
            if -0.3 <= (self.t if t is None else t) - stamp <= 0.45:
                return legs, charge
        return None, None

    def observe(self):
        # Шкалы обновляются независимо от текстового HUD. Один замер учитываем
        # один раз, даже если между двумя строками телеметрии было несколько перерисовок.
        legs, charge = self.levels()
        if legs is None and charge is None:
            return
        stamp = self.meters[0]
        previous = self.previous_meters
        if previous and stamp <= previous[0]:
            return
        self.previous_meters = self.meters
        gap = stamp - previous[0] if previous else float('inf')
        old_legs, old_charge = previous[1:] if gap < 0.6 else (None, None)
        if charge is not None:
            # После двух шпилек интеграл скорости ошибается на 10–17 м.
            # Только видимый скачок с 2 до 4 с подтверждает вторую АКБ пары.
            if (
                self.bank_turns
                and self.synced
                and not self.fall
                and self.tyre in ('H', 'M')
                and 290 <= self.x <= 336
                and old_charge is not None
                and 1.8 <= old_charge <= 2.1
                and charge >= 3.8
            ):
                self.double_charge = True
                self.x = 312.5 + (self.t - stamp) * self.v
                self.next_turn, self.next_boost = 2, 4
                self.turn_at = self.boost_at = None
            if charge <= 0.03 or old_charge is None:
                self.draining_until = self.boost_end = 0
            elif charge < old_charge - 0.025 or old_charge <= 0.03 and 0.4 < charge < 1.93:
                # При непрерывном разгоне первая проба после АКБ уже ниже 2 с.
                self.draining_until = stamp + 0.4
                self.boost_end = stamp + charge
            elif charge > old_charge + 0.3 or gap >= 0.1:
                self.draining_until = self.boost_end = 0
        if legs is None:
            return
        if old_legs is not None:
            if legs < old_legs - 0.04:
                self.regen_at = stamp + REST_DELAY
            elif legs > old_legs + 0.01:
                self.regen_at = stamp
        if not self.climb or not self.synced or self.slow or self.fall:
            return
        self.lift = max(0, self.lift - 3 * max(0, stamp - self.lift_at))
        self.lift_at = stamp
        drops = 0
        if old_legs is None:
            # После разрыва нельзя восстановить расход по двум далёким уровням.
            if self.burst and stamp > self.burst[0] + LEAD:
                self.kicks_left = None
            if legs < 0.99 or self.lift:
                self.uncertain_until = stamp + 13 / 3
        elif old_legs - legs > 0.04:
            # Одна ступень — 10 п.п. Между замерами бывает несколько толчков;
            # первый после отдыха частично маскируется восстановлением.
            drops = max(1, round((old_legs - legs) * 10))
            self.last_drop = stamp, drops
            for i in range(drops):
                gain = 2.5 * min(1, (old_legs - 0.1 * i) / 0.5)
                self.lift = min(13, self.lift + gain)
        if self.burst and self.kicks_left is not None and stamp >= self.burst[0] - LEAD:
            self.kicks_left = max(0, self.kicks_left - drops)
            if stamp >= self.burst[0]:
                self.kicks_left = min(self.kicks_left, kick_budget(legs))

    def recovery_kicks(self, legs, distance):
        # При разгоне с провала пересчитываем короткую серию по текущей
        # скорости: ниже 50% каждый следующий толчок слабее предыдущего.
        speed = self.v * 2.25
        limit = min(4, kick_budget(legs), max(1, ceil((distance / max(self.v, 1) - LEAD) * 4)))
        n = 0
        while speed < self.target and n < limit:
            speed += 2.5 * min(1, (legs - 0.1 * n) / 0.5)
            n += 1
        return n

    def enough_lift(self, t, x, edge):
        if self.v < self.target / 2.25 or t < self.uncertain_until:
            return False
        until = min(edge, KICKS[self.next_kick][0]) if self.next_kick < len(KICKS) else edge
        # Не просим ещё E, если измеренных толчков хватает до следующей серии.
        seconds = max(0, t - self.lift_at) + max(0, until - x) / self.v
        return self.lift >= lift_needed(x, self.target) + 3 * seconds

    def extra_kicks(self, t, x, legs, edge):
        # Не продолжаем серию впрок у вершины или знака.
        if edge - x <= 4 or self.v >= self.target / 2.25 and edge in CRESTS[:2] and edge - x <= 24:
            return -1
        if not self.burst or t < self.uncertain_until or self.v < self.target / 2.25 or x > 1430:
            return 0
        if not self.burst[0] <= t < self.burst[-1] + 1:
            return 0
        until = KICKS[self.next_kick][0] if self.next_kick < len(KICKS) else edge
        reserve = min(1.6, max(0, (min(until, edge) - x) / max(self.v, 1)))
        goal = min(12, lift_needed(x, self.target) + 3 * reserve)
        lift = max(0, self.lift - 3 * max(0, t - self.lift_at))
        if lift >= goal - 0.5:
            return -1
        if legs < 0.35 or reserve < 0.5:
            return 0
        # На входе в последний подъём турбо маскирует пропущенную серию.
        # Полная шкала без разгона от ноги — ещё не повод уходить на отдых.
        if 1288 <= x < 1328 and legs >= 0.95 and lift < 1:
            return 2
        # На первых двух подъёмах продление каждой серии оставляет мало сил
        # на следующую. Добираем запас только на разгоне из зоны «10».
        if x < EXIT or t >= self.regen_at:
            return 0
        return 2 if goal - lift > 2.5 and legs >= 0.5 else 1

    def kick_lead(self, p):
        if (
            p >= KICKS[-2][0]
            and self.v < self.target / 2.25
            and (self.levels()[0] is not None or self.refill_from is None)
        ):
            return 0.55
        return LEAD

    def early_start(self, p):
        if self.v <= 0:
            return None
        if self.burst is None:
            # «Нет сил» сбрасывает серию, но после восстановления не ждём фиксированной отметки.
            if self.refill_from is not None and self.v <= 20 / 2.25 and p in (KICKS[6][0], KICKS[10][0]):
                lead = 20 if p == KICKS[6][0] else 10
                return max(self.refill_from + 4 * PER_KICK, self.t + (p - lead - self.x) / self.v)
            return None
        last = self.burst[-1]
        if p == KICKS[10][0] and self.v <= 21 / 2.25:
            # Не ждать 1125 м на затяжном провале после турбо. Оставить время на четыре E.
            ready = max(last + REST_DELAY, self.refill_from or 0) + 4 * PER_KICK
            return max(ready, self.t + (p - 10 - self.x) / self.v)
        if p in WET_REST:
            return last + WET_REST[p]

    def kick_plan(self, t, n):
        legs, _ = self.levels()
        if legs is not None:
            ready = max(self.meters[0], self.regen_at) if self.regen_at else self.t + LEAD
            available = legs + max(0, t + LEAD - ready) * 0.25
            # Последний толчок можно сделать при 5%. На длинном подъёме не дробим
            # восстановление на одиночные слабые толчки.
            budget = kick_budget(available)
            minimum = min(3, n)
            full = ready + (n * 0.1 - 0.05 - legs) / 0.25 - LEAD
            if budget >= n:
                return t, n
            if full <= t + 0.2:
                return max(t, full), n
            if budget >= minimum:
                return t, budget
            return max(t, ready + (minimum * 0.1 - 0.05 - legs) / 0.25 - LEAD), minimum
        if self.refill_from is None:
            return t, n
        # Последний толчок засчитывается уже при 5%. Если серия укладывается
        # в окно реакции, оставляем её целиком, иначе даём короткую с запасом.
        full = self.refill_from + (n - 1) * PER_KICK
        if full <= t + LEAD + 0.2:
            return max(t, full - LEAD), n
        minimum = min(3, n)
        start = max(t, self.refill_from + minimum * PER_KICK)
        available = max(minimum, int((start - self.refill_from) / PER_KICK + 1e-8))
        return start, min(n, available)

    def boost_point(self, index):
        if index == 4 and self.double_charge:
            return 320
        # Двойной заряд после пропуска на змейке тратим сразу за правой АКБ.
        if index == 9 and self.bank_slalom:
            return 874
        return BOOST[index][0]

    def feed(self, row):
        t, v = int(row['ms']) / 1000, int(row['kmh']) / 2.25
        if t < self.t:
            self.__init__(self.bank_turns)
        self.update_tyres(row, t)
        dt = t - self.t
        if not self.t:
            self.synced = t < 2 or row.get('lap_start') == '1'
            if row.get('lap_start') == '1':
                dt = 0
        # В тренировке часы идут и на решётке. Пока не тронулись,
        # не запускаем первое турбо и не теряем старт из-за паузы HUD.
        if 'lap_start' in row and self.synced and self.x == self.v == v == 0:
            self.t = t
            self.observe()
            return
        if dt > 1.5:
            self.synced = False
            dt = 0
        previous = self.v
        self.x += dt * (previous + v) / 2
        self.t, self.v = t, v
        climb, slow, spent, fall, wet = [row[k] == '1' for k in ('climb', 'slow', 'spent', 'fall', 'wet')]
        # Отсечки и границы подъёмов возвращают привязку после срезанных поворотов.
        anchor = None
        leaving_zone = self.slow and not slow
        if row['sector_done'] and row['sector_done'] != self.split:
            anchor = 460.742 if row['sector_done'] == '1' else 1008.468
        elif slow != self.slow:
            anchor = SIGN if slow else EXIT
        elif self.synced:
            marks = ()
            if climb != self.climb and not (self.fall or fall):
                marks = (664.7, 996.5, 1288.3) if climb else (866.6, 1164.4, 1486.2)
            elif row['own_delta_ms'] and not self.delta:
                marks = MARKS
            if marks:
                closest = min(marks, key=lambda x: abs(self.x - x))
                if abs(closest - self.x) < 35:
                    anchor = closest
        if anchor is not None:
            if not self.synced:
                self.next_boost = sum(p < anchor for p, _ in BOOST)
            self.synced = True
            self.x = anchor + min(0.1, dt / 2) * v
        self.split, self.delta = row['sector_done'], row['own_delta_ms']
        self.climb, self.slow, self.fall, self.wet = climb, slow, fall, wet
        if not climb or not self.synced or slow or fall:
            self.lift = self.uncertain_until = 0
            self.lift_at = t
            self.kicks_left = self.last_drop = None
        self.observe()
        legs, charge = self.levels()
        if legs is not None and legs < 0.05:
            spent = True
        if not climb or fall or spent or not self.synced:
            self.refill_from = None
        elif self.spent:
            self.refill_from = t
        elif self.refill_from is not None and t - self.refill_from >= 0.95 / 0.25:
            self.refill_from = None
        # На крутом участке даже с турбо можно не достичь цели. Без толчков обычный
        # газ добавляет максимум 8,64 км/ч за секунду, HUD округляет до целых.
        surged = self.spent and spent and 0 < dt < 0.5 and (v - previous) * 2.25 > 8.64 * dt + 1
        self.spent = spent
        if not climb or spent or slow or fall or not self.synced:
            self.push_to_crest = False
        if slow or fall or not self.synced:
            if slow and self.boost_at is not None and self.next_boost == 14:
                self.save_for_exit = True
            if fall or not self.synced:
                self.save_for_exit = self.bank_slalom = False
            self.boost_at = self.burst = self.turn_at = None
            self.boost_end = 0
            return
        if leaving_zone and self.save_for_exit:
            self.boost_at = t
            self.save_for_exit = False
        while self.next_turn < len(TURNS):
            p, _, _, _, hold, cut = TURNS[self.next_turn]
            if self.x > p + 18:
                self.next_turn += 1
                self.turn_at = None
                continue
            if self.turn_at is None and self.x + LEAD * v >= p:
                self.turn_at = t + (p - self.x) / max(v, 1)
            if self.turn_at is None or t < self.turn_at + hold:
                break
            # На шпильке прогресс по оси трассы опережает интеграл скорости.
            self.x += cut
            self.boost_at = None
            self.next_turn += 1
            self.turn_at = None
        # Накат с падающей скоростью не считается новым нажатием.
        accelerating = 0 < dt < 0.6 and v > self.gas_cap / 2.25 and v > previous
        if 0 < self.next_boost < len(BOOST) and self.x >= BATTERIES[self.next_boost - 1][0] - 1:
            self.boost_at = None
            # Накат после левой АКБ не доказывает, что её заряда не осталось.
            if charge is None and self.next_boost != 12 and accelerating and t >= self.boost_end:
                self.boost_at = t - dt
                self.next_boost += 1
            elif (
                charge is not None
                and charge > 0.03
                and t < self.draining_until
                and (self.next_boost != 12 or self.x >= 1288)
            ):
                # Расход виден даже без ускорения (струя, склон).
                self.boost_end = t + charge
                self.next_boost += 1
        while self.next_boost < len(BOOST):
            p = self.boost_point(self.next_boost)
            if self.x + LEAD * v < p:
                break
            self.next_boost += 1
            self.boost_at = t + (p - self.x) / max(v, 1) if p + 5 >= self.x else None
        if self.boost_at is not None and accelerating:
            duration = 4 if self.double_charge and self.next_boost == 5 else BOOST[self.next_boost - 1][1]
            start = max(self.boost_at, t - max(dt, (v - self.gas_cap / 2.25) / 6.912))
            if self.next_boost == 1:
                start = max(self.boost_at, t - 1)
            self.boost_end = start + duration
            self.boost_at = None
        elif surged and self.boost_at is not None:
            self.boost_at = None
            self.boost_end = t
        if t < self.boost_end and (v < previous - 0.8 or v <= self.gas_cap / 2.25):
            self.boost_end = t
        if self.next_boost == 9 and 829 <= self.x < BATTERIES[8][0] - 8:
            # На провале ещё можно выгодно потратить #8 на Soft и свежих Medium.
            # Позже 835 м с учётом реакции уже бережём заряд до следующей АКБ.
            rescue = (
                not self.bank_slalom
                and charge is not None
                and 1.8 < charge <= 2.1
                and 0 < v <= 20 / 2.25
                and self.x + LEAD * v < 835
                and (self.tyre == 'S' and self.wear < 100 or self.tyre == 'M' and self.target == 26)
            )
            self.bank_slalom = not rescue and (
                self.boost_at is not None if charge is None else charge > 1.8 and t >= self.draining_until
            )
        if self.next_boost == 9 and self.x >= 871 and charge is not None:
            self.bank_slalom = charge > 2.1 or self.bank_slalom and charge > 1.8
        if not climb or spent:
            self.burst = None
            return
        # У вершины ориентир — скорость. Не переносим оставшуюся серию за гребень
        # и не предлагаем её повторно, если разгон уже получился.
        crest = next((edge for edge in CRESTS if 4 < edge - self.x <= 24), None)
        if crest is None or not 0 < dt < 0.5 or not 0 < v < self.target / 2.25:
            self.push_to_crest = False
        elif not self.push_to_crest and (v == previous or v < previous and v <= (self.target - 2) / 2.25):
            resting = self.refill_from is not None and t < self.refill_from + 3 * PER_KICK
            if self.burst:
                resting |= t < self.burst[-1] + 0.4
            if not resting:
                self.push_to_crest = True
                self.burst = None
                while self.next_kick < len(KICKS) and KICKS[self.next_kick][0] < crest:
                    self.next_kick += 1
        if self.push_to_crest:
            return
        # Серия должна начаться до следующего опроса HUD, иначе последний удар совпадёт с «Нет сил».
        while self.next_kick < len(KICKS):
            p, n, offsets = KICKS[self.next_kick]
            lead = self.kick_lead(p) + min(0.1, dt / 2)
            # После турбо на крутом склоне за полсекунды теряется до 5 км/ч.
            # При слабом запасе разгона даём сигнал до провала, пока силы растут.
            anticipate = (
                self.next_kick in (3, 4, 5, 9, 10)
                and p - self.x <= 12
                and 0 < dt < 0.5
                and 0 < v <= previous
                and v <= (self.target + 2) / 2.25
                and legs is not None
                and legs >= (0.6 if p < CRESTS[0] else 0.35)
                and t >= max(self.regen_at, self.uncertain_until)
                and self.lift < lift_needed(self.x, self.target) + 1.5
            )
            # На провале скорости перед самой серией не начинаем отдельный
            # добор: иначе спустя пару толчков счётчик снова станет полным.
            recovering = (
                0 < v <= (self.target - 2) / 2.25
                and p - self.x <= 0.55 * v
                and legs is not None
                and legs >= (0.6 if self.x < CRESTS[0] else 0.5)
            )
            if self.x + lead * v < p and not (anticipate or recovering):
                early = self.early_start(p)
                if early is None or t < early or not 0 < dt < 0.5:
                    break
                if p < KICKS[5][0]:
                    if p - self.x > 13 or v >= previous or v >= self.target / 2.25:
                        break
                elif p in WET_REST and (p - self.x > 20 or v > 22 / 2.25 or v > previous):
                    break
            self.next_kick += 1
            if p + 5 >= self.x:
                # На быстром подходе не растягиваем серию за знак или вершину.
                end = next(edge for edge in (*CRESTS[:2], SIGN, CRESTS[-1]) if edge + 1 > p)
                start, n = self.kick_plan(t, n)
                # При накате после турбо мгновенная скорость обрезает последний такт перед гребнем.
                pace = (
                    min(v, self.gas_cap / 2.25)
                    if v < previous and self.x < CRESTS[0] and p == KICKS[6][0]
                    else v
                )
                remaining = (end - self.x) / max(pace, 1) - LEAD - (start - t)
                if start > t and remaining < 0:
                    continue
                n = min(n, max(1, bisect_right(offsets, remaining)))
                self.burst = tuple(start + dt for dt in offsets[:n])
                self.kicks_left = n
                if self.last_drop and legs is not None and abs(start - self.last_drop[0]) <= LEAD:
                    self.kicks_left = max(0, n - self.last_drop[1])
                if legs is not None and start <= t:
                    self.kicks_left = min(self.kicks_left, kick_budget(legs))
                if self.refill_from is not None:
                    # До следующего сигнала HUD считаем, что рекомендованные толчки выполнены.
                    reserve = max(-0.05 / 0.25, start - self.refill_from - n * PER_KICK)
                    self.refill_from = self.burst[-1] + REST_DELAY - reserve

    def cue(self, age=0):
        t = self.t + min(0.22, max(0, age))
        x = self.x + (t - self.t) * self.v
        sector = 1 + (x >= 460.7) + (x >= 1008.4)
        key, action, detail, color = 'W', 'Держи газ', '', 'sky'
        beat = None
        legs, charge = self.levels(t)
        if self.fall:
            return sector, '—', 'Подъём самоката', 'Дождись восстановления', 'coral', None, ''
        if self.slow:
            keep = self.save_for_exit if charge is None else charge > 0.03
            hint = 'Заряд на выход' if keep else 'Нет заряда' if charge is not None else 'Не трать заряд'
            if not keep and self.synced:
                hint = 'Чуть левее центра' if x < 1395 else 'К центру, чуть правее'
            detail = 'Отпусти E до выхода' if legs is not None and legs < 0.55 else 'На выходе E ×6'
            return 3, 'W', 'Зона 10 · отдых', detail, 'sky', None, hint
        if not self.synced:
            return 0, '…', 'Жду отсечку', 'Нет точной позиции', 'sky', None, ''
        if x == self.v == 0 and not self.next_boost:
            return 1, '—', 'Жди старта', 'Газ по сигналу', 'sky', None, ''
        battery = next(((p, side) for p, side in BATTERIES if p + 1.5 >= x), None)
        hint = 'Мокрые шины' if self.wet else ''
        if battery and battery[0] - x < 34:
            hint = 'Батарейка справа  →' if battery[1] > 0 else '←  Батарейка слева'
        upcoming = self.boost_point(self.next_boost) if self.next_boost < len(BOOST) else None
        if 994 <= x < 1009:
            hint = 'Левый вираж · АКБ →'
        elif 1009 <= x < 1028:
            hint = 'После АКБ — в центр'
        elif 1332 <= x < SIGN:
            hint = 'Перед зоной 10'
        pending = self.boost_at is not None
        late = pending and not boost_room(self.next_boost - 1, x, self.v, self.wet, self.turbo_cap)
        braking = False
        if self.next_turn < len(TURNS):
            coast = max(0, TURNS[self.next_turn][1] - x)
            braking = x + LEAD * self.v >= brake_point(self.next_turn, self.v, self.wet, coast, self.gas_cap)
        saving = self.bank_slalom and self.next_boost in (8, 9)
        # При разгоне заряд может ещё поступать от второй АКБ. Таймер не датчик остатка.
        tail = 2.3 if self.v > self.gas_cap / 2.25 else 0.65
        carrying = (
            self.boost_end > 0
            and 0 <= t - self.boost_end < tail
            and not pending
            and not braking
            and self.turn_at is None
        )
        if saving:
            action, color = 'Копи турбо', 'sky'
            hint = 'Жми у АКБ справа →'
        elif self.next_boost == 12 and RELEASE <= x < 1207:
            action, color = 'Отпусти пробел', 'sky'
            hint, detail = '←  АКБ на подъём', 'Заряд на следующий подъём'
        elif self.next_boost == 12 and 1207 <= x and (x <= 1250 or upcoming - x > 3.2 * self.v):
            action, detail, color = 'Сохрани заряд', 'Турбо в начале подъёма', 'sky'
        elif late:
            action, color = 'Турбо поздно', 'coral'
            hint = 'Копи до выхода'
        elif (t < self.boost_end and not braking) or carrying:
            key, color = 'ПРОБЕЛ', 'gold'
            if carrying or self.boost_end - t < 0.25 or (self.bank_slalom and self.next_boost == 10):
                action, detail = 'Пока есть заряд', 'Держи пробел'
            else:
                action, detail = f'Держи ~{self.boost_end - t:.1f} с', 'Турбо по плану'
        elif pending and t - self.boost_at < 3 and not braking:
            key, color = 'ПРОБЕЛ', 'gold'
            delay = t - self.boost_at
            if self.v * 2.25 >= self.turbo_cap - 1:
                action = 'Держи скорость'
            elif self.next_boost == 13 or (self.next_boost == 14 and x >= EXIT):
                action = 'Заряд? Жми'
            elif delay < (1.3 if self.next_boost == 1 else 0.65):
                action = 'Жми турбо'
            else:
                action = 'Ещё успеешь'
        elif upcoming and self.v > 1 and (upcoming - x) / self.v < 3.2:
            key, action, color = 'W', f'Турбо через {max(0, (upcoming - x) / self.v):.1f} с', 'sky'
        if key == 'W' and not late:
            if charge is None and pending and not hint and self.next_boost < len(BOOST):
                hint = 'Турбо ещё можно'
            if 1504 < x < BOOST[-1][0] and upcoming == BOOST[-1][0] and (charge is None or charge > 0.03):
                detail = 'Турбо перед 2-ми воротами'
        if 1515 <= x < 1593:
            hint = 'Проходы ← → ← →'
        if self.next_boost == len(BOOST) and x >= 1593 and not self.climb:
            hint = 'Финишная прямая'
            if key == 'ПРОБЕЛ':
                action, detail = 'Держи до финиша', 'Пока есть заряд'
            else:
                detail = 'Есть заряд? Держи пробел'
        if charge is not None:
            # Измеренная шкала важнее таймера. До следующей точки расхода не
            # дожигаем свежий подбор, даже если накат всё ещё выше предела газа.
            index = self.next_boost - 1
            # В тренировке прибавка на шкале опережает расчётную позицию АКБ
            # на 2–5 м. Не принимать новый заряд за хвост предыдущего разгона.
            end = BATTERIES[index][0] - 8 if 0 <= index < len(BATTERIES) else float('inf')
            flowing = charge > 0.03 and self.meters[0] < self.draining_until
            due = (
                index >= 0
                and x < end + (8 if flowing else 0)
                and (self.boost_point(index) <= x + LEAD * self.v + 0.5 or flowing)
            )
            release = self.next_boost == 12 and RELEASE <= x < 1207
            hold = saving or self.next_boost == 12 and x >= RELEASE
            if charge <= 0.03:
                if not release and (
                    key == 'ПРОБЕЛ'
                    or pending
                    or hold
                    or action.startswith('Турбо через')
                    or index == len(BOOST) - 1
                ):
                    key, action, detail, color = 'W', 'Держи газ', 'Нет заряда', 'sky'
                if hint in ('Копи до выхода', 'Турбо ещё можно', 'Жми у АКБ справа →'):
                    hint = 'Батарейка справа  →' if saving else ''
                late = saving = False
            elif (
                self.bank_turns
                and self.tyre in ('H', 'M')
                and self.next_boost in (3, 4)
                and 240 <= x < 293
                and 1.8 <= charge <= 2.1
                and not flowing
            ):
                key, action, detail, color = 'W', 'Копи турбо', 'Жди левую АКБ', 'sky'
                hint, late = 'После правой шпильки', False
            elif flowing and hold:
                key, action, detail, color = 'W', 'Отпусти пробел', 'Расход идёт · сохрани заряд', 'coral'
            elif (
                flowing
                and not braking
                and self.turn_at is None
                and (not due or charge > 1.5 and x < self.boost_point(index) - 8)
            ):
                key, action, detail, color = 'W', 'Турбо активно', f'Осталось {charge:.1f} с', 'gold'
            elif due and not (braking or hold or self.turn_at is not None):
                if not flowing and not boost_room(index, x, self.v, self.wet, self.turbo_cap):
                    key, action, color, late = 'W', 'Турбо поздно', 'coral', True
                    hint = 'Копи до выхода' if index == 13 else ''
                else:
                    key, color, late = 'ПРОБЕЛ', 'gold', False
                    # Запас на шкале и время полезного удержания не всегда равны.
                    stop = float('inf')
                    if 2 <= index <= 4:
                        stop = brake_point(index - 2, self.v, self.wet)
                    elif index == 11:
                        stop = RELEASE
                    elif index == 13 and x < SIGN:
                        stop = SIGN
                    use = min(charge, max(0, (stop - x) / max(self.v, 1)))
                    verb = 'Держи' if flowing else 'Жми' if x < self.boost_point(index) + 8 else 'Жми!'
                    action = f'{verb} · {max(0.1, use):.1f} с'
                    detail = (
                        'До финиша'
                        if index == len(BOOST) - 1 and x >= 1593
                        else 'Турбо идёт'
                        if flowing
                        else 'Турбо готово'
                    )
            elif key == 'ПРОБЕЛ':
                key, action, detail, color = 'W', 'Сохрани заряд', 'До следующего разгона', 'sky'
        # У первых двух подборов активация почти мгновенная. Пока шкала пуста,
        # предупреждаем заранее, но не просим нажать пробел без подтверждённого заряда.
        if charge is not None and charge <= 0.03 and (40 <= x < 49 or 134 <= x < 144):
            detail = 'После АКБ сразу турбо'
        if self.next_turn < len(TURNS) and key != 'ПРОБЕЛ':
            p, _, arrow, gas, hold, _ = TURNS[self.next_turn]
            side = 'Влево' if arrow == '←' else 'Вправо'
            if p - x < 22:
                eta = (p - x) / max(self.v, 1)
                hint = 'Турбо поздно' if late else ('Затем АКБ справа' if arrow == '←' else 'Затем АКБ слева')
                color = 'sky'
                if self.turn_at is None and eta > LEAD:
                    action = f'{side} через {max(0, eta):.1f} с'
                    detail = f'Руль {hold:.1f} с · газ через {gas:.1f} с'
                    if braking and self.v * 2.25 > (6, 13, 5)[self.next_turn]:
                        key, color = 'S', 'coral'
                else:
                    phase = t + LEAD - self.turn_at if self.turn_at is not None else LEAD - eta
                    if phase < hold - 0.05:
                        key, action = arrow, f'{side}  {hold - phase:.1f} с'
                        detail = (
                            f'Газ через {max(0.1, gas - phase):.1f} с' if phase < gas else 'Газ уже сейчас'
                        )
                        lock = LOCKS[self.next_turn]
                        if lock['ease'] <= phase * 60 < lock['ease'] + lock['pause']:
                            key, action = ('S' if braking else 'W'), 'Руль прямо'
                        elif phase >= gas:
                            key = 'W + ' + arrow
                        elif braking and self.v * 2.25 > (6, 13, 5)[self.next_turn]:
                            key, color = 'S + ' + arrow, 'coral'
                    else:
                        key, action, detail = 'W', 'Газ на выходе', 'Выпрямляй руль'
        if self.climb:
            # Перед «10» будет отдых; за «10» больше подъёмов не будет. Смотрим на
            # скорость после серии, а не на предполагаемое число нажатий игрока.
            chase = False
            if (
                self.burst
                and 0 < self.v < self.target / 2.25
                and (BOOST[13][0] <= x < SIGN - 4 or EXIT <= x < CRESTS[-1] - 4)
            ):
                window = 1.2
                if self.refill_from is not None:
                    # После отдыха в зоне может быть запас, даже если шкала ещё не полная.
                    reserve = self.burst[-1] + REST_DELAY - self.refill_from
                    window = min(window, (1 + int(reserve / PER_KICK)) * 0.25) if reserve >= 0 else 0
                chase = 0 <= t - self.burst[-1] - 0.2 < window
            if charge is None and EXIT <= x < CRESTS[-1] - 4 and key != 'ПРОБЕЛ' and not hint:
                hint = 'Заряд? Жми пробел'
            edge = next((p for p in (*CRESTS[:2], SIGN, CRESTS[-1]) if x < p), x)
            last_push = 4 < edge - x <= 24 or BOOST[13][0] <= x < SIGN - 4
            active = self.burst and self.burst[0] <= t < self.burst[-1] + 0.2
            left = self.kicks_left if legs is not None and self.burst else None
            complete = left == 0 and (active or self.last_drop and t < self.last_drop[0] + 0.25)
            if left is not None:
                left = min(left, kick_budget(legs))
                # Опоздавшему даём закончить серию. Не переносим долг за
                # вершину, в зону «10» или в следующую серию.
                if left and 0.2 <= t - self.burst[-1] < 0.75 and edge - x > 4:
                    active = self.v < self.target / 2.25 or self.lift < lift_needed(x, self.target)
            if legs is not None:
                # При заметном запасе не просим отдыхать на провале скорости. Перед
                # вершиной или длинным ограничением можно израсходовать остаток.
                ready = 0.6 if x < CRESTS[0] else 0.5
                # В змейке короткая серия иногда истекает раньше реакции пилота.
                # Если силы всё ещё растут, не мигать «Отдых» на провале скорости.
                missed = (
                    self.burst
                    and 755 < x < 842
                    and self.v <= 20 / 2.25
                    and legs >= 0.4
                    and t >= self.regen_at
                    and 0 <= t - self.burst[-1] - 0.2 < 0.5
                )
                chase = (
                    not active
                    and edge - x > 4
                    and 0 < self.v < self.target / 2.25
                    and (
                        last_push
                        or missed
                        or legs >= ready
                        and self.v <= (self.target - 2) / 2.25
                        or x >= EXIT
                        and legs >= 0.25
                    )
                )
            extra = self.extra_kicks(t, x, legs, edge) if legs is not None and not active else 0
            if self.spent or legs is not None and legs < 0.05:
                detail = 'Сил нет · отпусти E'
            elif complete:
                detail = 'Серия готова · отпусти E'
            elif active and left and self.enough_lift(t, x, edge):
                detail = 'Запас есть · отпусти E'
            elif self.burst and t < self.burst[0]:
                detail = pause_text(self.burst[0] - t, len(self.burst))
            elif legs is not None and not active and not last_push and legs < 0.26:
                detail = 'Отпусти E · копи силы'
            elif extra < 0:
                detail = 'Отдых · отпусти E'
            elif extra:
                if key == 'W':
                    key, action, color = 'W + E', f'Удержи {self.target}', 'mint'
                beat = (extra, None, extra)
                detail = f'E ещё ×{extra}'
            elif self.push_to_crest or chase:
                if key == 'W' and (not upcoming or upcoming - x > self.v or legs is not None):
                    key = 'W + E'
                    if not action.startswith('Турбо через'):
                        action, color = f'Дожми до {self.target}', 'mint'
                    detail = (
                        'Есть силы? E 4 раза/с' if self.v < (self.target - 1) / 2.25 else 'Есть силы? Один E'
                    )
                else:
                    detail = f'Есть силы? E до {self.target} км/ч'
                if legs is not None:
                    need = self.recovery_kicks(legs, edge - x)
                    beat = (4, None, need)
                    detail = f'E ещё ×{need}'
            elif active and t < self.burst[-1] and self.burst[bisect_right(self.burst, t) - 1] + 0.35 < t:
                i = bisect_right(self.burst, t)
                detail = pause_text(self.burst[i] - t, left if left is not None else len(self.burst) - i)
            elif active:
                n = len(self.burst)
                beat = (n, bisect_right(self.burst, t) - 1, left)
                detail = f'E ещё ×{left}' if left is not None else 'E по ритму'
                if key == 'W':
                    key = 'W + E'
                    if saving:
                        hint = 'Копи до АКБ справа →'
                    if action == 'Держи газ' or saving or (legs is not None and action == 'Сохрани заряд'):
                        action = (
                            'В запас' if legs is not None and self.v >= self.target / 2.25 else 'Толкайся'
                        )
            elif self.burst and 1000 <= x < 1030:
                detail = 'Отпусти E · копи силы' if legs is not None else 'Отпусти E · затем ×4'
            elif (
                legs is None
                and self.burst
                and self.refill_from is None
                and t - self.burst[-1] < 0.75
                and 0 < self.v < self.target / 2.25
                and not any(0 <= edge - x < 4 for edge in (*CRESTS, SIGN))
            ):
                # Это возможность завершить серию, а не дополнительное нажатие по плану.
                detail = 'Пропустил? Добей 1 E'
            elif self.next_kick < len(KICKS) and x < SIGN < KICKS[self.next_kick][0]:
                detail = 'Отпусти E до выхода'
            elif self.next_kick < len(KICKS) and KICKS[self.next_kick][0] - x < 55:
                p, n, _ = KICKS[self.next_kick]
                wait = (p - x) / max(self.v, 1) - self.kick_lead(p)
                # Считаем до готовности, а не до прыгающего прогноза по мгновенной скорости.
                early = self.early_start(p)
                if early is not None:
                    wait = min(wait, early - t)
                start, n = self.kick_plan(t + max(0, wait), n)
                detail = pause_text(start - t, n)
            else:
                detail = 'Отдых · отпусти E'
        if 760 <= x < 784:
            hint = 'АКБ справа → затем ←'
        elif 784 <= x < 842:
            hint = 'Проходы ← → ← →'
        elif 885 <= x < 952:
            hint = 'Проходы → ← → ←'
        elif 1370 <= x < SIGN and not late:
            hint = 'В зону чуть левее'
        if self.tyre and not hint:
            hint = 'Шины изношены' if self.wear >= 100 else f'Газ {self.target} · Т {self.turbo_cap}'
        if key == 'W + E' and color == 'sky':
            color = 'mint'
        elif key == 'ПРОБЕЛ' and beat and beat[2] != 0:
            color = 'purple'
        if not detail:
            detail = 'Если есть заряд' if key == 'ПРОБЕЛ' else 'Ровный темп'
        return sector, key, action.replace('.', ','), detail.replace('.', ','), color, beat, hint


class Feed:
    def __init__(self, folder=ROOT / 'runs', races=None):
        self.folder, self.races, self.path, self.offset = folder, races, None, 0
        self.guide = Guide()
        self.bank_turns = False
        self.updated = 0

    def refresh(self, hud=None):
        try:
            folders = (self.folder, self.races) if self.races else (self.folder,)
            path = max(
                (p for folder in folders for p in folder.glob('*.csv')), key=lambda p: p.name, default=None
            )
            if not path or not path.name.endswith('.partial.csv'):
                self.updated = 0
                return
            stamp = path.stat().st_mtime
            if time.time() - stamp > 0.75:
                self.updated = 0
                return
            offset = self.offset if path == self.path else 0
            with path.open('rb') as f:
                f.seek(offset)
                data = f.read()
            # Не читаем незавершённую строку в момент записи.
            end = data.rfind(b'\n') + 1
            race = path.parent == self.races
            fields = RACE_FIELDS if race else FIELDS
            elapsed = stamp - self.updated
            for row in csv.reader(data[:end].decode().splitlines()):
                if len(row) != len(fields) or not row[0].isdigit():
                    continue
                state = dict(zip(fields, row))
                t = int(row[0]) / 1000
                if path != self.path:
                    # Старый рекордер после скачка таймера открывает второй файл.
                    # Сохраняем позицию только при непрерывном движении без нового старта.
                    continuation = (
                        race
                        and self.path is not None
                        and self.path.parent == self.races
                        and not state['race_lap']
                        and state['lap_start'] == '0'
                        and 0 <= elapsed < 0.75
                        and 0 < t - self.guide.t < 0.75
                    )
                    if not continuation:
                        self.guide = Guide(bank_turns=race and self.bank_turns)
                    self.path, hud, self.guide.meters = path, None, None
                elif race and clock_jump(t - self.guide.t, elapsed):
                    continue
                if hud and -0.3 <= t - hud[0] <= 0.45:
                    state.update(tyre=hud[3], wear=hud[4], wet=str(hud[5]))
                self.guide.feed(state)
                self.updated = stamp
            if path == self.path:
                self.offset = offset + end
        except FileNotFoundError:
            self.updated = 0

    def current(self):
        age = time.time() - self.updated
        return self.guide.cue(age) if 0 <= age < 0.75 else None

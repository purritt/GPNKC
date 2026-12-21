import csv
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import call, patch

from guide import BOOST, KICKS, LAP_MS, TURNS, Feed, Guide
from record import RACE_FIELDS, Recorder, race_reading, tyre_reading


def rows(path):
    with path.open(newline='') as f:
        return list(csv.DictReader(f))


class TelemetryTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)

    def test_restart_keeps_partial_and_summary(self):
        recorder = Recorder(self.base)
        recorder.accept(['0:01,000', '21', 'км/ч'], 1)
        first = recorder.path
        recorder.close('Stopped')
        recorder = Recorder(self.base)
        recorder.accept(['0:00,300', '3', 'км/ч'], 2)
        recorder.accept(
            [
                'Время круга',
                '2:30,000',
                'Секторы',
                'Сектор 1',
                '0:39,000',
                'Сектор 2',
                '0:47,000',
                'Сектор 3',
                '1:04,000',
                'Круг принят',
            ],
            3,
        )
        self.assertEqual(rows(first)[0]['kmh'], '21')
        self.assertTrue(first.name.endswith('.partial.csv'))
        summary = rows(self.base / 'laps.csv')
        self.assertEqual(len(summary), 1)
        self.assertEqual(summary[0]['lap_ms'], '150000')
        self.assertEqual(rows(self.base / summary[0]['file'])[0]['kmh'], '3')

    def test_race_lap_changes_with_continuous_timer(self):
        recorder = Recorder(self.base, race=True)
        recorder.accept(['Круг 1', '2:34,000', '25', 'км/ч', 'Лучшие круги сервера', '0:01,000'], 1)
        first = recorder.path
        recorder.accept(['Круг 2 из 4', '2:34,166', '25', 'км/ч'], 2)
        recorder.close('Stopped')
        self.assertNotEqual(first, recorder.path)
        self.assertEqual(rows(first.with_name(first.name.replace('.partial', '')))[0]['ms'], '154000')
        self.assertEqual(rows(recorder.path)[0]['lap_start'], '1')
        self.assertFalse((self.base / 'laps.csv').exists())

    def test_sprint_clock_spike_does_not_split_last_lap(self):
        recorder = Recorder(self.base, race=True)
        self.addCleanup(recorder.close, 'Stopped')
        for now, clock in ((2.07, '0:02.070'), (2.38, '2:30.145'), (2.57, '0:02.570')):
            recorder.accept([clock, 'Круг', '5/5', '2:30.145', '25', 'км/ч'], now)
        self.assertEqual(len(list(recorder.runs.glob('*.csv'))), 1)
        self.assertEqual([(r['race_lap'], r['ms']) for r in recorder.rows], [('5', 2070), ('5', 2570)])
        recorder.accept(['0:05.570', 'Круг', '5/5', '25', 'км/ч'], 5.57)
        self.assertEqual(recorder.rows[-1]['ms'], 5570)
        self.assertEqual(
            race_reading(['0:02.570', '25', 'км/ч', 'Лучшие круги сервера', 'Круг 2'])['race_lap'], ''
        )

    def test_overlay_follows_split_from_running_legacy_recorder(self):
        feed = Feed(self.base / 'other', self.base)

        def write(part, ms, start=0):
            path = self.base / f'{part}.partial.csv'
            with path.open('a', newline='') as f:
                writer = csv.DictWriter(f, fieldnames=RACE_FIELDS)
                if not f.tell():
                    writer.writeheader()
                writer.writerow(dict(ms=ms, kmh=25, lap_start=start))
            feed.refresh()

        write(1, 87, 1)
        write(1, 1087)
        write(1, 2070)
        guide = feed.guide
        write(1, 150145)
        self.assertEqual(guide.t, 2.07)
        write(2, 2570)
        self.assertIs(feed.guide, guide)
        self.assertGreater(guide.x, 25)
        self.assertNotEqual(feed.current()[2], 'Жду отсечку')
        write(3, 80, 1)
        self.assertIsNot(feed.guide, guide)
        self.assertEqual(feed.guide.x, 0)
        write(4, 4200)
        self.assertFalse(feed.guide.synced)

    def test_tyre_panel_not_competitors_or_menu(self):
        hud = [
            'Круг 1',
            '0:20,000',
            '26',
            'км/ч',
            'H',
            'S',
            'M',
            'Износ 42%',
            'Мокрые шины · 71 м до высыхания',
        ]
        self.assertEqual(tyre_reading(hud), ('M', 42))
        self.assertEqual(race_reading(hud)['wet'], 1)
        self.assertEqual(tyre_reading(['S', 'Износ 0%']), ('S', 0))
        self.assertEqual(tyre_reading(['H', 'Шины изношены']), ('H', 100))
        for values in (
            ['H', '↑10%'],
            ['M', 'Шины', 'Износ 6%'],
            ['S', 'M', 'H'],
            ['Лучшие круги сервера', 'M', 'Износ 3%'],
        ):
            self.assertEqual(tyre_reading(values), ('', None))

    def test_live_profile_uses_matching_clock_and_attempt_only(self):
        recorder = Recorder(self.base, race=True)
        feed = Feed(self.base / 'other', recorder.runs)
        recorder.accept(['0:00,200', '21', 'км/ч'], 1)
        feed.refresh()
        recorder.accept(['0:00,400', '23', 'км/ч'], 2)
        feed.refresh((0.4, None, None, 'M', 0, 1))
        self.assertEqual((feed.guide.target, feed.guide.wet), (26, True))
        recorder.accept(['0:01,300', '26', 'км/ч'], 3)
        feed.refresh((0.4, None, None, 'M', 0, 1))
        self.assertFalse(feed.guide.tyre)
        recorder.accept(['0:00,200', '21', 'км/ч'], 4)
        feed.refresh((0.2, None, None, 'S', 0, 0))
        self.assertFalse(feed.guide.tyre)
        recorder.close('Stopped')

    def test_feed_ignores_stale_attempt_on_reopen(self):
        recorder = Recorder(self.base)
        recorder.accept(['0:00,300', '2', 'км/ч'], 1)
        recorder.close('Stopped')
        stamp = recorder.path.stat().st_mtime
        with patch('guide.time.time', return_value=stamp + 0.1):
            feed = Feed(recorder.runs)
            feed.refresh()
            self.assertIsNotNone(feed.current())
        with patch('guide.time.time', return_value=stamp + 2):
            reopened = Feed(recorder.runs)
            reopened.refresh()
            self.assertIsNone(reopened.current())


class PlanTests(unittest.TestCase):
    def test_bundled_reference(self):
        self.assertEqual(LAP_MS, 143915)
        self.assertEqual((len(BOOST), len(TURNS), len(KICKS)), (15, 3, 18))
        self.assertEqual(sum(n for _, n, _ in KICKS), 78)
        self.assertEqual([BOOST[i][0] for i in (7, 8, 9, 14)], [726, 814, 914, 1551.9])

    def test_empty_measurement_is_not_missing(self):
        guide = Guide()
        guide.meters = (3, 0, 0)
        self.assertEqual(guide.levels(3), (0, 0))
        self.assertEqual(guide.levels(4), (None, None))


class AdaptiveTests(unittest.TestCase):
    def setUp(self):
        self.g = Guide()
        self.g.t, self.g.synced = 50, True
        self.g.next_turn = 3
        self.g.next_boost = 7
        self.g.x = 664

    def tick(self, dt, legs, charge=0, speed=20, climb=True, **fields):
        g = self.g
        ms = round(1000 * (g.t + dt))
        g.meters = (ms / 1000, legs, charge)
        row = dict(
            ms=ms,
            kmh=speed,
            climb=str(int(climb)),
            slow='0',
            fall='0',
            wet='0',
            spent='0',
            sector_done='',
            own_delta_ms='',
        )
        g.feed({**row, **fields})
        return g.cue()

    def test_only_measured_kicks_advance_the_counter(self):
        self.assertEqual(self.tick(0.16, 1)[5][2], 5)
        self.assertEqual(self.tick(0.3, 1)[5][2], 5)
        self.assertEqual(self.tick(0.2, 0.9)[5][2], 4)
        self.g.observe()
        self.assertEqual(self.g.cue(0.1)[5][2], 4)
        self.assertEqual(self.tick(0.4, 0.7)[5][2], 2)
        self.assertEqual(self.tick(0.2, 0.6)[5][2], 1)
        self.assertIsNone(self.tick(0.2, 0.5)[5])

    def test_meter_between_hud_updates_and_no_synthetic_drops(self):
        self.tick(0.16, 1)
        self.g.meters = (50.29, 0.9, 0)
        self.g.observe()
        self.assertEqual(self.g.cue()[5][2], 4)
        self.assertEqual(self.tick(0.2, 0.9)[5][2], 4)
        self.assertIsNone(self.tick(0.2, None)[5][2])
        self.assertIsNone(self.tick(0.2, 0.5)[5][2])
        self.assertIsNone(self.tick(0.16, 0)[5])

    def test_plain_gas_is_blue_with_or_without_charge_reading(self):
        self.g.x = 605
        for charge in (None, 0):
            cue = self.tick(0.17, None, charge, speed=25, climb=False)
            self.assertEqual(cue[1:3], ('W', 'Держи газ'))
            self.assertEqual(cue[4], 'sky')

    def test_turbo_and_kick_are_independent(self):
        self.g.x, self.g.climb = 724, True
        self.g.next_kick = 2
        cue = self.tick(0.2, 1, 2, speed=17)
        self.assertEqual(cue[5][2], 4)
        self.assertEqual(cue[4], 'purple')
        cue = self.tick(0.2, 0.9, 1.8, speed=16)
        self.assertEqual(cue[1:3], ('ПРОБЕЛ', 'Держи · 1,8 с'))
        self.assertEqual(cue[5][2], 3)
        self.assertEqual(cue[4], 'purple')
        cue = self.tick(0.2, 0.8, 0, speed=17)
        self.assertEqual(cue[1], 'W + E')
        self.assertEqual(cue[4], 'mint')
        self.assertIsNone(self.tick(0.2, 0.7, 0, slow='1')[5])

    def test_same_speed_different_tyres_and_pit_change(self):
        g = self.g
        g.x, g.climb, g.next_kick, g.next_boost = 1468, True, 18, 14
        g.v = 25 / 2.25
        for tyre, wear, speed, target, key in (
            ('H', 0, 25, 25, 'W'),
            ('S', 0, 25, 27, 'W + E'),
            ('S', 30, 25, 26, 'W + E'),
            ('S', 70, 25, 25, 'W'),
            ('M', 90, 24, 24, 'W'),
            ('M', 0, 24, 26, 'W + E'),
        ):
            cue = self.tick(0.1, 0.8, speed=speed, tyre=tyre, wear=wear)
            self.assertEqual((g.target, cue[1]), (target, key))
            if key == 'W + E':
                self.assertEqual(cue[2], f'Дожми до {target}')
                self.assertEqual(cue[5][2], 1)

    def test_tyre_cap_not_mistaken_for_turbo(self):
        g = self.g
        g.x, g.next_boost, g.v = 1112, 11, 25 / 2.25
        for v in (26, 27):
            self.tick(0.16, None, None, speed=v, climb=False, tyre='S', wear=0)
            self.assertEqual(g.next_boost, 11)
        self.tick(0.16, None, None, speed=29, climb=False, tyre='S', wear=0)
        self.assertEqual(g.next_boost, 12)

    def test_late_boost_before_turn_depends_on_turbo_cap(self):
        g = self.g
        g.x, g.next_turn, g.next_boost, g.v = 274, 1, 4, 21 / 2.25
        for tyre, action in [('H', 'ПРОБЕЛ'), ('S', 'W')]:
            cue = self.tick(0.1, None, 2, speed=21, climb=False, tyre=tyre, wear=0)
            self.assertEqual(cue[1], action)

    def test_missed_slalom_turbo_has_a_short_rescue_window(self):
        for tyre, wear, use in [('S', 70, True), ('M', 10, True), ('M', 70, False), ('H', 0, False)]:
            self.g = g = Guide()
            g.t, g.synced, g.climb = 70, True, True
            g.x, g.v, g.next_boost, g.next_kick, g.next_turn = 829, 18 / 2.25, 9, 6, 3
            cue = self.tick(0.16, 0.1, 2, speed=18, tyre=tyre, wear=wear)
            self.assertEqual(cue[1] == 'ПРОБЕЛ', use)
            self.assertEqual(self.tick(0.7, 0.2, 2, speed=18, tyre=tyre, wear=wear)[2], 'Копи турбо')
            self.assertNotEqual(self.tick(0.16, 0.2, 0, speed=18, tyre=tyre, wear=wear)[1], 'ПРОБЕЛ')

    def test_worn_tyres_no_unreachable_crest_target(self):
        g = self.g
        g.x, g.climb, g.next_kick, g.next_boost = 1470, True, 18, 14
        g.v = 21 / 2.25
        cue = self.tick(0.16, 0.9, speed=21, tyre='S', wear=100)
        self.assertEqual(cue[1], 'W')
        self.assertIn('100+', g.tyre_label())

    def test_recovery_adapts_to_speed_and_stops_at_target(self):
        self.g.x, self.g.climb, self.g.next_kick = 847, True, 6
        self.g.v = 20 / 2.25
        self.assertEqual(self.tick(0.16, 0.9, speed=20)[5][2], 2)
        self.assertEqual(self.tick(0.16, 0.8, speed=24)[5][2], 1)
        self.assertIsNone(self.tick(0.16, 0.7, speed=25)[5])

    def test_stop_when_measured_lift_will_cover_the_crest(self):
        self.g.x, self.g.climb, self.g.next_kick = 1461, True, 17
        self.g.v = 25 / 2.25
        self.tick(0.16, 1, speed=25)
        self.g.lift = 13
        self.assertIsNone(self.g.cue()[5])
        self.assertIn('отпусти E', self.g.cue()[3])

    def test_new_single_pickup_at_869_is_not_a_banked_double(self):
        self.g.x, self.g.next_boost = 868, 9
        self.tick(0.16, None, 2, speed=25, climb=False)
        cue = self.tick(0.32, None, 2, speed=25, climb=False)
        self.assertFalse(self.g.bank_slalom)
        self.assertNotEqual(cue[1], 'ПРОБЕЛ')

    def test_early_turbo_without_acceleration_and_protected_pickup(self):
        self.g.x, self.g.next_boost = 250, 3
        self.tick(0.16, None, 2, speed=15, climb=False)
        cue = self.tick(0.16, None, 1.84, speed=15, climb=False)
        self.assertTrue(cue[2].startswith('Держи'))
        self.assertEqual(cue[4], 'gold')
        self.g.x, self.g.next_boost = 1207, 12
        cue = self.tick(0.16, None, 1.68, speed=34, climb=False)
        self.assertEqual(cue[1:3], ('W', 'Отпусти пробел'))
        self.assertEqual(self.g.next_boost, 12)

    def test_waiting_on_grid_does_not_break_position_but_moving_gap_does(self):
        self.g = Guide()
        self.tick(3.433, None, 3, speed=0, climb=False, lap_start='1')
        waiting = self.tick(16, None, 3, speed=0, climb=False, lap_start='0')
        self.assertTrue(self.g.synced)
        self.assertEqual(waiting[2], 'Жди старта')
        start = self.tick(0.15, None, 3, speed=8, climb=False, lap_start='0')
        self.assertEqual(start[1], 'ПРОБЕЛ')
        self.assertLess(self.g.x, 1)
        self.tick(2, None, 3, speed=8, climb=False, lap_start='0')
        self.assertFalse(self.g.synced)

    def test_stamina_does_not_count_down_on_regen_or_after_restart(self):
        self.tick(0.16, 0.7)
        self.assertEqual(self.tick(0.2, 0.705)[5][2], 5)
        self.assertEqual(self.tick(0.2, 0.75)[5][2], 5)
        self.assertEqual(self.tick(0.2, 0.65)[5][2], 4)
        self.tick(0.2 - self.g.t, None, 3, speed=0, climb=False, lap_start='1')
        self.assertIsNone(self.g.burst)
        self.assertIsNone(self.g.kicks_left)
        self.assertIsNone(self.g.last_drop)

    def test_hairpin_bank_waits_for_confirmed_pair_and_reanchors(self):
        g = self.g
        g.bank_turns = True
        g.x, g.next_turn, g.next_boost, g.v = 254, 1, 3, 10
        cue = self.tick(0.16, None, 2, speed=23, climb=False, tyre='M', wear=10)
        self.assertEqual(cue[1:3], ('W', 'Копи турбо'))
        g.x = 290
        brake = self.tick(0.16, None, 2, speed=25, climb=False, tyre='M', wear=10)
        self.assertIn('S', brake[1])
        g.x = 295
        cue = self.tick(0.16, None, 4, speed=19, climb=False, tyre='M', wear=10)
        self.assertAlmostEqual(g.x, 312.5)
        self.assertEqual((g.next_turn, g.boost_point(4)), (2, 320))
        self.assertNotEqual(cue[1], 'ПРОБЕЛ')
        self.assertEqual(self.tick(0.62, None, 4, speed=25, climb=False)[1], 'ПРОБЕЛ')
        self.assertEqual(self.tick(0.16, None, 3.84, speed=27, climb=False)[1], 'ПРОБЕЛ')
        self.assertEqual(self.tick(0.16, None, 0, speed=27, climb=False)[1], 'W')

    def test_hairpin_bank_is_optional_and_single_charge_keeps_reference(self):
        for enabled, tyre, charge, expected in (
            (False, 'H', 2, 'ПРОБЕЛ'),
            (True, 'H', 2, 'W'),
            (True, 'S', 2, 'ПРОБЕЛ'),
            (True, 'M', None, 'ПРОБЕЛ'),
            (True, 'M', 0, 'W'),
        ):
            self.g = g = Guide(bank_turns=enabled)
            g.t, g.synced, g.x, g.next_turn, g.next_boost, g.v = 21, True, 254, 1, 3, 10
            self.assertEqual(self.tick(0.16, None, charge, 23, False, tyre=tyre, wear=0)[1], expected)
            g.x, g.next_turn = 313, 2
            self.tick(0.16, None, 2, 21, False, tyre=tyre, wear=0)
            self.assertEqual(g.boost_point(4), BOOST[4][0])

    def test_turbo_drain_stops_without_new_press_until_due(self):
        self.g.x, self.g.next_boost = 439, 5
        self.tick(0.16, None, 2, speed=25, climb=False)
        active = self.tick(0.16, None, 1.8, speed=25, climb=False)
        self.assertEqual(active[2], 'Турбо активно')
        stable = self.tick(0.16, None, 1.8, speed=25, climb=False)
        self.assertNotEqual(stable[1], 'ПРОБЕЛ')
        self.assertNotEqual(stable[2], 'Турбо активно')


@unittest.skipUnless(sys.platform == 'darwin', 'macOS Accessibility')
class ChromeTests(unittest.TestCase):
    def test_tyre_text_works_without_pixel_access(self):
        import bars

        text = [
            'Круг 3',
            '0:45,200',
            '26',
            'км/ч',
            'Заряд турбо',
            'S',
            'Износ 61%',
            'Мокрые шины · 55 м до высыхания',
        ]
        with (
            patch.object(bars.hud, 'attr', return_value=42),
            patch.object(bars.hud, 'text', return_value='Заезды'),
            patch.object(bars.hud, 'release'),
            patch.object(bars.hud, 'web_area', return_value=text),
            patch.object(bars, 'allowed', return_value=False),
            patch.object(bars, 'measure') as measure,
        ):
            self.assertEqual(bars.sample(None, 1, race=True), (45.2, None, None, 'S', 61, 1))
            measure.assert_not_called()

    def test_launch_before_chrome_and_reconnect(self):
        import chrome_hud as hud

        with (
            patch.object(hud, 'trusted', return_value=True),
            patch.object(hud, 'chrome_pid', side_effect=[None, 42, 42, None, 57]),
            patch.object(hud, 'application', side_effect=[100, 200]) as create,
            patch.object(hud, 'set_timeout'),
            patch.object(hud, 'release') as release,
            patch.object(hud.time, 'monotonic', side_effect=range(5)),
        ):
            browser = hud.Chrome()
            self.assertEqual([browser.current() for _ in range(5)], [None, 100, 100, None, 200])
            browser.close()
            self.assertEqual(create.call_args_list, [call(42), call(57)])
            self.assertEqual(release.call_args_list, [call(100), call(200)])

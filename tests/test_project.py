import csv
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import call, patch

from guide import BOOST, KICKS, LAP_MS, TURNS, Feed, Guide
from record import Recorder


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


@unittest.skipUnless(sys.platform == 'darwin', 'macOS Accessibility')
class ChromeTests(unittest.TestCase):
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

from datetime import datetime, timezone
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from check_gistemp_release import release_dates, release_due


SCHEDULE = '''<ul>
<li>Annual Release: Wed, 14 Jan 2026, 09:00 AM EST</li>
<li>March Release: Thu, 9 Apr 2026, 11:00 AM EDT</li>
<li>November Release: Wed, 9 Dec 2026, 11:00 AM EST</li>
</ul>'''


class GistempReleaseTests(unittest.TestCase):
    def test_standard_daylight_and_annual_times(self):
        self.assertEqual(release_dates(SCHEDULE), [
            datetime(2026, 1, 14, 14, tzinfo=timezone.utc),
            datetime(2026, 4, 9, 15, tzinfo=timezone.utc),
            datetime(2026, 12, 9, 16, tzinfo=timezone.utc),
        ])

    def test_downloads_only_after_release_and_within_retry_window(self):
        for time, expected in [('15:17', False), ('16:00', False), ('16:09', False),
                               ('16:10', True), ('16:17', True), ('17:19', True),
                               ('18:00', True), ('18:01', False)]:
            with self.subTest(time=time):
                now = datetime.fromisoformat(f'2026-12-09T{time}:00+00:00')
                self.assertEqual(release_due(SCHEDULE, now), expected)
        self.assertFalse(release_due(SCHEDULE, datetime(2026, 12, 10, 16, 17, tzinfo=timezone.utc)))

    def test_future_schedule_years_and_inline_markup(self):
        html = '<ul><li>January Release: Wed, <strong>10 Feb 2027</strong>, 11:00 AM EST</li></ul>'
        self.assertTrue(release_due(html, datetime(2027, 2, 10, 16, 17, tzinfo=timezone.utc)))

    def test_invalid_schedule_is_detected_for_fallback(self):
        for html in ['<html>Unavailable</html>', '<li>November Release: Wed, 9 Dec 2026, 11:00 AM UTC</li>',
                     SCHEDULE.replace('14 Jan', '32 Jan')]:
            with self.subTest(html=html):
                with self.assertRaises(ValueError):
                    release_dates(html)

    def test_requires_aware_time(self):
        with self.assertRaises(ValueError):
            release_due(SCHEDULE, datetime(2026, 12, 9, 16, 17))


if __name__ == '__main__':
    unittest.main()

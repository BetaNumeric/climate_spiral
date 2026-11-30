"""Gate extra GISTEMP downloads using NASA's published release schedule."""

from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
import re
import sys


class ReleaseList(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.items = []
        self.parts = None

    def handle_starttag(self, tag, attrs):
        if tag == 'li':
            self.parts = []

    def handle_data(self, data):
        if self.parts is not None:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == 'li' and self.parts is not None:
            self.items.append(' '.join(''.join(self.parts).split()))
            self.parts = None


def release_dates(html):
    parser = ReleaseList()
    parser.feed(html)
    pattern = re.compile(
        r'^[A-Za-z]+ Release:\s+[A-Za-z]{3},\s+(\d{1,2})\s+([A-Za-z]{3})\s+'
        r'(\d{4}),\s+(\d{1,2}):(\d{2})\s+(AM|PM)\s+(EST|EDT)$'
    )
    months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split()
    dates = []
    for item in parser.items:
        match = pattern.fullmatch(item)
        if not match:
            continue
        day, month, year, hour, minute, period, zone = match.groups()
        hour = int(hour)
        if not 1 <= hour <= 12:
            raise ValueError('Invalid release hour')
        offset = timezone(timedelta(hours=-5 if zone == 'EST' else -4))
        dates.append(datetime(int(year), months.index(month) + 1, int(day),
                              hour % 12 + (12 if period == 'PM' else 0), int(minute),
                              tzinfo=offset).astimezone(timezone.utc))
    if not dates:
        raise ValueError('No recognized GISTEMP release dates')
    return dates


def release_due(html, now):
    if now.utcoffset() is None:
        raise ValueError('An aware current time is required')
    # Allow publication time and one follow-up attempt, without polling old releases.
    return any(timedelta(minutes=10) <= now - date <= timedelta(hours=2)
               for date in release_dates(html))


if __name__ == '__main__':
    try:
        due = release_due(Path(sys.argv[1]).read_text(encoding='utf-8'), datetime.now(timezone.utc))
    except (OSError, ValueError) as error:
        print(f'Cannot read NASA release schedule; checking data as a fallback: {error}', file=sys.stderr)
        due = True
    print(f'due={str(due).lower()}')

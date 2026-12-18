import csv
from collections import Counter
from record import ROOT


def entries(path):
    with path.open() as f:
        return list(csv.DictReader(f))


def splits(rows, ghost_ms, result=None):
    times = []
    gaps = []
    for i in ('1', '2'):
        valid = [
            (int(r['sector_ms']), int(r['leader_delta_ms']))
            for r in rows
            if r['sector_done'] == i and r['sector_ms'] and r['leader_delta_ms']
        ]
        if not valid:
            break
        value, gap = Counter(valid).most_common(1)[0][0]
        if result and value != int(result[f's{i}_ms']):
            raise ValueError('Sector display differs from finish')
        times.append(value)
        gaps.append(gap)
    # На табло — разница от старта, на промежуточных засечках — к своему рекорду.
    leader = []
    previous = 0
    for value, gap in zip(times, gaps):
        leader.append(value - gap + previous)
        previous = gap
    if len(leader) == 2:
        leader.append(ghost_ms - sum(leader))
        if result:
            times.append(int(result['s3_ms']))
    return times, leader


if __name__ == '__main__':
    if not (ROOT / 'laps.csv').exists() or not (ROOT / 'ghosts.csv').exists():
        print('Пока нет записей. Запусти Coach.command и проедь квалификацию с призраком.')
        raise SystemExit
    finishes = {r['start_local']: r for r in entries(ROOT / 'laps.csv')}
    for item in entries(ROOT / 'ghosts.csv'):
        start = item['start_local']
        result = finishes.get(start)
        path = ROOT / result['file'] if result else ROOT / 'runs' / (start + '.partial.csv')
        if not path.exists():
            continue
        lap = int(item['ghost_ms'])
        mine, leader = splits(entries(path), lap, result)
        if not leader:
            continue
        print(
            start,
            'finish' if result else 'partial',
            'ghost lap',
            lap,
            'my sectors',
            mine,
            'ghost sectors',
            leader,
            'sector deltas',
            [a - b for a, b in zip(mine, leader)],
        )

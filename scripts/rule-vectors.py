# Writes contracts/test/vectors/rules.json: cases for the rule arithmetic, worked out here independently of the
# contract and the SDK, and checked against both (RulesVectors.t.sol and packages/sdk/test/rules.test.ts).
import json, random, os
random.seed(4663)
root = os.path.join(os.path.dirname(__file__), "..")

def weekday(ts): return (ts // 86400 + 3) % 7
def in_hours(ts, start, end, days):
    minute = (ts % 86400) // 60
    d = weekday(ts)
    on = lambda x: (days >> x) & 1 == 1
    if start == end: return on(d)
    if start < end: return start <= minute < end and on(d)
    if minute >= start: return on(d)
    if minute < end: return on((d + 6) % 7)
    return False
def fair(a, pi, di, po, do): return a * pi * 10**do // (po * 10**di)
def slip_ok(m, f, bps): return m * 10000 >= f * (10000 - bps)

T = 1797422400
hours = {"ts": [], "start": [], "end": [], "weekdays": [], "expect": []}
fixed = [(T, 480, 1320, 127), (T + 11*3600, 480, 1320, 127), (T + 3600*10, 1320, 360, 127), (T - 3600*10, 1320, 360, 0b0000100),
         (T + 86400*3, 780, 1260, 31), (T + 86400*4, 0, 0, 31), (T + 86400*4, 0, 0, 127), (T + 86400*4 + 3600*2, 1320, 360, 0b0010000)]
cases = fixed + [(T + random.randrange(0, 86400*14), random.randrange(0, 1440), random.randrange(0, 1440), random.randrange(0, 128)) for _ in range(200)]
for ts, s, e, d in cases:
    hours["ts"].append(ts); hours["start"].append(s); hours["end"].append(e); hours["weekdays"].append(d); hours["expect"].append(1 if in_hours(ts, s, e, d) else 0)

fairv = {"amountIn": [], "priceIn": [], "decIn": [], "priceOut": [], "decOut": [], "expect": []}
for _ in range(200):
    di, do = random.choice([6, 18, 8]), random.choice([6, 18, 8])
    a = random.randrange(1, 10**random.randrange(3, 30))
    pi, po = random.randrange(1, 10**random.randrange(6, 14)), random.randrange(1, 10**random.randrange(6, 14))
    for k, v in zip(fairv.keys(), [a, pi, di, po, do, fair(a, pi, di, po, do)]): fairv[k].append(str(v))

slipv = {"minOut": [], "fair": [], "bps": [], "expect": []}
for _ in range(200):
    f = random.randrange(1, 10**random.randrange(2, 30)); bps = random.randrange(0, 5001)
    m = f * random.randrange(9000, 10100) // 10000
    slipv["minOut"].append(str(m)); slipv["fair"].append(str(f)); slipv["bps"].append(bps); slipv["expect"].append(1 if slip_ok(m, f, bps) else 0)

os.makedirs(os.path.join(root, "contracts/test/vectors"), exist_ok=True)
json.dump({"hours": hours, "fair": fairv, "slip": slipv}, open(os.path.join(root, "contracts/test/vectors/rules.json"), "w"))
print("written")

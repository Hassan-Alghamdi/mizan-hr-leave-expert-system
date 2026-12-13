"""Generate synthetic leave-request data for the Mizan demo.

All rows are randomly generated (no real employees or companies).
Usage:
    python generate_data.py                 # 200 rows -> HR_Leave_Sample_200.csv
    python generate_data.py --n 10000 --out HR_Leave_Synthetic_10000.csv
"""
import argparse, csv, random
from datetime import date, timedelta

DEPTS = ["Operations", "Procurement", "Finance", "Human Resources", "Engineering"]
CONTRACTS = ["Saudi, Full-time", "Saudi, Part-time", "Expat, Full-time", "Expat, Part-time"]
BALANCES = [2, 3, 5, 7, 8, 10, 12, 14, 15, 18, 20, 21]
DAYS = [1, 2, 3, 4, 5, 6, 7, 8, 10]


def decide(gosi_ok, violation, days, balance):
    # Same priority as the site: Rule 2, Rule 3, Rule 4, Rule 1
    if not gosi_ok or violation:
        return "Flagged for Review"
    if days > balance:
        return "Rejected"
    return "Approved"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=200)
    ap.add_argument("--seed", type=int, default=2026)
    ap.add_argument("--out", default="HR_Leave_Sample_200.csv")
    a = ap.parse_args()
    rnd = random.Random(a.seed)
    with open(a.out, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["Employee_ID", "Department", "Contract_Type", "Leave_Balance", "GOSI_Status",
                    "Active_Violation", "Requested_Days", "Request_Date", "Leave_Start_Date", "Decision"])
        for i in range(1, a.n + 1):
            balance = 0 if rnd.random() < 0.15 else rnd.choice(BALANCES)
            gosi_ok = rnd.random() > 0.15
            violation = rnd.random() < 0.10
            days = rnd.choice(DAYS)
            req = date(2026, 9, 1) + timedelta(days=rnd.randint(0, 25))
            start = req + timedelta(days=rnd.randint(5, 35))
            w.writerow([f"EMP{i:05d}", rnd.choice(DEPTS), rnd.choice(CONTRACTS), balance,
                        "Compliant" if gosi_ok else "Non-compliant", str(violation).upper(), days,
                        req.isoformat(), start.isoformat(), decide(gosi_ok, violation, days, balance)])
    print(f"wrote {a.n} rows to {a.out}")


if __name__ == "__main__":
    main()

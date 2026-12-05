"""
Nightly Continuous Learning Cron Runner
---------------------------------------
Pulls Football-Data.co.uk historical CSVs, grades predictions strictly out-of-sample,
recalibrates Pillar A ratings & Dixon-Coles rho, and writes calibration telemetry
to local JSON cache (+ Firebase Firestore when service-account credentials exist).
"""

from __future__ import annotations

import csv
import io
import os
from datetime import datetime, timezone
from typing import List

import httpx

from firebase_sync import sync_calibration_to_firestore
from pillar_features import MatchRecordInput, build_chronological_features_and_calibrate

LEAGUES = {
    "ENG-Premier League": "E0",
    "ESP-La Liga": "SP1",
    "ITA-Serie A": "I1",
    "GER-Bundesliga": "D1",
    "FRA-Ligue 1": "F1",
}


def parse_uk_date(raw: str) -> str:
    parts = raw.strip().split("/")
    if len(parts) != 3:
        return "2026-01-01"
    d, m, y = parts[0].zfill(2), parts[1].zfill(2), parts[2]
    if len(y) == 2:
        y = ("19" + y) if int(y) >= 90 else ("20" + y)
    return f"{y}-{m}-{d}"


def fetch_season_matches(season: str = "2627") -> List[MatchRecordInput]:
    records: List[MatchRecordInput] = []
    with httpx.Client(timeout=12.0, headers={"User-Agent": "SoccerPredictor-PythonCron/3.0"}) as client:
        for league_name, code in LEAGUES.items():
            url = f"https://www.football-data.co.uk/mmz4281/{season}/{code}.csv"
            try:
                resp = client.get(url)
                if resp.status_code != 200:
                    continue
                reader = csv.DictReader(io.StringIO(resp.text.lstrip("\ufeff")))
                for idx, row in enumerate(reader):
                    hg_raw, ag_raw = row.get("FTHG"), row.get("FTAG")
                    if not hg_raw or not ag_raw:
                        continue
                    try:
                        hg, ag = int(hg_raw), int(ag_raw)
                    except ValueError:
                        continue
                    records.append(
                        MatchRecordInput(
                            id=f"py_{code}_{season}_{idx}",
                            date=parse_uk_date(row.get("Date", "")),
                            league=league_name,
                            homeTeam=row.get("HomeTeam", "").strip(),
                            awayTeam=row.get("AwayTeam", "").strip(),
                            status="FINISHED",
                            realHomeGoals=hg,
                            realAwayGoals=ag,
                            matchStats={
                                "homeShots": float(row["HS"]) if row.get("HS") else None,
                                "awayShots": float(row["AS"]) if row.get("AS") else None,
                                "homeShotsOnTarget": float(row["HST"]) if row.get("HST") else None,
                                "awayShotsOnTarget": float(row["AST"]) if row.get("AST") else None,
                            },
                        )
                    )
            except Exception as exc:
                print(f"Skipping {league_name}: {exc}")
    return records


def main() -> None:
    season = os.getenv("SOCCER_SEASON", "2627")
    matches = fetch_season_matches(season)
    res = build_chronological_features_and_calibrate(matches)
    payload = {
        "runAt": datetime.now(timezone.utc).isoformat(),
        "season": season,
        "matchesProcessed": len(matches),
        "tunedRho": res["tunedRho"],
        **res["validation"],
    }
    sync_status = sync_calibration_to_firestore(
        os.getenv("FIREBASE_PROJECT_ID", "vital-circuit-rvxch"),
        os.getenv("FIREBASE_DATABASE_ID", "ai-studio-soccerpredictorb-3b49b8d7-a679-4ad0-a42f-94c6a2d0376f"),
        payload,
    )
    print({"calibration": payload, **sync_status})


if __name__ == "__main__":
    main()

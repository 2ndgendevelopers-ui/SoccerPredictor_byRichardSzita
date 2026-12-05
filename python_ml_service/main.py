"""
Python FastAPI 3-Pillar ML & Context Microservice
-------------------------------------------------
Deploy on Render, Railway, or Google Cloud Run and set PYTHON_ML_API_URL in the web app.
"""

from __future__ import annotations

import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from firebase_sync import load_local_json, save_local_json, sync_calibration_to_firestore
from pillar_features import (
    AnalystContextInput,
    MatchRecordInput,
    apply_pillar_b_multipliers,
    build_chronological_features_and_calibrate,
    compute_days_between,
    dixon_coles_score_matrix,
)

FIREBASE_PROJECT_ID = os.getenv("FIREBASE_PROJECT_ID", "vital-circuit-rvxch")
FIREBASE_DATABASE_ID = os.getenv(
    "FIREBASE_DATABASE_ID",
    "ai-studio-soccerpredictorb-3b49b8d7-a679-4ad0-a42f-94c6a2d0376f",
)
PYTHON_ML_SECRET = os.getenv("PYTHON_ML_SECRET", "")

app = FastAPI(
    title="Soccer Predictor 3-Pillar ML Engine",
    version="3.0.0",
    description="Hybrid Elo/Rolling-xG + Pre-Match Context + Dixon-Coles Bivariate Poisson Microservice",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


def verify_service_secret(x_ml_secret: Optional[str]) -> None:
    if PYTHON_ML_SECRET and x_ml_secret != PYTHON_ML_SECRET:
        raise HTTPException(status_code=401, detail="Unauthorized ML gateway request.")


class PredictWithContextRequest(BaseModel):
    match: MatchRecordInput
    history: List[MatchRecordInput] = []
    context: AnalystContextInput = AnalystContextInput()
    rho: float = -0.075


class TimeSplitBacktestRequest(BaseModel):
    matches: List[MatchRecordInput]
    strategy: str = "VALUE_BET"
    minEdgePercent: float = 5.0
    betSize: float = 50.0
    initialBankroll: float = 2000.0


@app.get("/health")
def health() -> Dict[str, Any]:
    latest = load_local_json("latest_calibration.json")
    return {
        "status": "healthy",
        "engine": "python-fastapi-3pillar-dixon-coles",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "hasCachedCalibration": latest is not None,
    }


@app.post("/analyze-match")
def analyze_match(
    req: PredictWithContextRequest,
    x_ml_secret: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    verify_service_secret(x_ml_secret)
    fitted = build_chronological_features_and_calibrate(
        [m for m in req.history if m.date < req.match.date],
        rho_init=req.rho,
    )
    team_states = fitted["teamStates"]
    rho = fitted["tunedRho"]

    hs = team_states.get(req.match.homeTeam)
    as_ = team_states.get(req.match.awayTeam)

    h_elo = hs.elo if hs else 1500.0
    a_elo = as_.elo if as_ else 1500.0
    h_att = hs.home_attack if hs else 1.0
    h_def = hs.home_defense if hs else 1.0
    a_att = as_.away_attack if as_ else 1.0
    a_def = as_.away_defense if as_ else 1.0

    h_xg5 = round(sum(hs.xg_for_history[-5:]) / len(hs.xg_for_history[-5:]), 2) if hs and hs.xg_for_history else 1.35
    h_xga5 = round(sum(hs.xg_against_history[-5:]) / len(hs.xg_against_history[-5:]), 2) if hs and hs.xg_against_history else 1.15
    a_xg5 = round(sum(as_.xg_for_history[-5:]) / len(as_.xg_for_history[-5:]), 2) if as_ and as_.xg_for_history else 1.15
    a_xga5 = round(sum(as_.xg_against_history[-5:]) / len(as_.xg_against_history[-5:]), 2) if as_ and as_.xg_against_history else 1.30

    base_lam_h = 1.38 * h_att * a_def + (h_elo - a_elo) / 550.0 + (h_xg5 - 1.30) * 0.25
    base_lam_a = 1.14 * a_att * h_def - (h_elo - a_elo) / 620.0 + (a_xg5 - 1.15) * 0.25

    derived_h_rest = compute_days_between(hs.last_match_date if hs else None, req.match.date)
    derived_a_rest = compute_days_between(as_.last_match_date if as_ else None, req.match.date)

    adj_lam_h, adj_lam_a, context_factors = apply_pillar_b_multipliers(
        base_lam_h, base_lam_a, req.context, derived_h_rest, derived_a_rest
    )
    dc = dixon_coles_score_matrix(adj_lam_h, adj_lam_a, rho=rho)

    odds = req.match.odds or {"home": 2.1, "draw": 3.4, "away": 3.5}
    imp_h = round((100.0 / max(1.05, odds.get("home", 2.1))), 1)
    imp_d = round((100.0 / max(1.05, odds.get("draw", 3.4))), 1)
    imp_a = round((100.0 / max(1.05, odds.get("away", 3.5))), 1)

    return {
        "engine": "python-fastapi-dixon-coles",
        "pillarA": {
            "homeElo": round(h_elo),
            "awayElo": round(a_elo),
            "homeAttack": round(h_att, 2),
            "homeDefense": round(h_def, 2),
            "awayAttack": round(a_att, 2),
            "awayDefense": round(a_def, 2),
            "homeRollingXG5": h_xg5,
            "homeRollingXGA5": h_xga5,
            "awayRollingXG5": a_xg5,
            "awayRollingXGA5": a_xga5,
        },
        "pillarB": {
            "homeRestDays": req.context.home_rest_days or derived_h_rest,
            "awayRestDays": req.context.away_rest_days or derived_a_rest,
            "stakes": req.context.stakes,
            "keyFactors": context_factors,
            "valueEdgeHome": round(dc["homeWinProb"] - imp_h, 1),
            "valueEdgeDraw": round(dc["drawProb"] - imp_d, 1),
            "valueEdgeAway": round(dc["awayWinProb"] - imp_a, 1),
        },
        "pillarC": dc,
    }


@app.post("/backtest/time-split")
def time_split_backtest(
    req: TimeSplitBacktestRequest,
    x_ml_secret: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    verify_service_secret(x_ml_secret)
    res = build_chronological_features_and_calibrate(req.matches)
    payload = {
        "syncedAt": datetime.now(timezone.utc).isoformat(),
        "tunedRho": res["tunedRho"],
        **res["validation"],
    }
    save_local_json("latest_calibration.json", payload)
    return payload


@app.post("/calibrate/nightly")
def run_nightly_calibration(
    matches: List[MatchRecordInput],
    x_ml_secret: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    verify_service_secret(x_ml_secret)
    res = build_chronological_features_and_calibrate(matches)
    payload = {
        "runAt": datetime.now(timezone.utc).isoformat(),
        "tunedRho": res["tunedRho"],
        "teamsTracked": len(res["teamStates"]),
        **res["validation"],
    }
    sync_status = sync_calibration_to_firestore(
        FIREBASE_PROJECT_ID,
        FIREBASE_DATABASE_ID,
        payload,
    )
    return {**payload, **sync_status}

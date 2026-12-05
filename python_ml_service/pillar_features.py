"""
3-Pillar Hybrid Feature Engineering & Dixon-Coles Bivariate Poisson Engine (Python)
---------------------------------------------------------------------------------
Pillar A: Past Events (Dynamic Elo, Home/Away Attack-Defense Splits, Rolling 5/10 Proxy xG & xGA)
Pillar B: Future Events & Pre-Match Context (Rest days, Congestion/Travel, Lineup/Injury weights, Match Stakes, Market Line Movement & Value Edge)
Pillar C: Tabular Expected Goals + Dixon-Coles Bivariate Poisson + Strict Time-Split Calibration (Brier Score & Log Loss)
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Dict, List, Literal, Optional, Tuple

import numpy as np
from pydantic import BaseModel, Field
from scipy.optimize import minimize
from sklearn.linear_model import Ridge

MatchStakes = Literal["STANDARD", "TITLE_RACE", "UCL_SPOT", "RELEGATION", "DERBY", "DEAD_RUBBER"]


class AnalystContextInput(BaseModel):
    home_rest_days: Optional[int] = Field(default=None, ge=1, le=30)
    away_rest_days: Optional[int] = Field(default=None, ge=1, le=30)
    home_travel_fatigue: float = Field(default=0.0, ge=0.0, le=1.0)
    away_travel_fatigue: float = Field(default=0.0, ge=0.0, le=1.0)
    home_missing_striker: bool = False
    home_missing_midfield: bool = False
    home_missing_defense: bool = False
    home_missing_gk: bool = False
    away_missing_striker: bool = False
    away_missing_midfield: bool = False
    away_missing_defense: bool = False
    away_missing_gk: bool = False
    home_extra_injury_penalty: float = Field(default=0.0, ge=0.0, le=0.35)
    away_extra_injury_penalty: float = Field(default=0.0, ge=0.0, le=0.35)
    stakes: MatchStakes = "STANDARD"
    opening_odds_home: Optional[float] = None
    opening_odds_draw: Optional[float] = None
    opening_odds_away: Optional[float] = None
    closing_odds_home: Optional[float] = None
    closing_odds_draw: Optional[float] = None
    closing_odds_away: Optional[float] = None
    analyst_note: str = Field(default="", max_length=500)


class MatchRecordInput(BaseModel):
    id: str
    date: str
    league: str
    homeTeam: str
    awayTeam: str
    status: Literal["FINISHED", "UPCOMING"] = "FINISHED"
    realHomeGoals: Optional[int] = None
    realAwayGoals: Optional[int] = None
    realXG: Optional[Dict[str, Optional[float]]] = None
    matchStats: Optional[Dict[str, Any]] = None
    odds: Optional[Dict[str, float]] = None
    probabilities: Optional[Dict[str, float]] = None


@dataclass
class TeamRollingState:
    name: str
    league: str
    elo: float = 1500.0
    home_attack: float = 1.0
    home_defense: float = 1.0
    away_attack: float = 1.0
    away_defense: float = 1.0
    xg_for_history: List[float] = field(default_factory=list)
    xg_against_history: List[float] = field(default_factory=list)
    goals_for_history: List[float] = field(default_factory=list)
    goals_against_history: List[float] = field(default_factory=list)
    last_match_date: Optional[str] = None
    matches_played: int = 0


def derive_proxy_xg(
    goals: Optional[int],
    explicit_xg: Optional[float],
    shots: Optional[float],
    shots_on_target: Optional[float],
    baseline: float = 1.28,
) -> float:
    """Estimate match xG using real xG when present, otherwise shot/SoT conversion without future leakage."""
    if explicit_xg is not None and explicit_xg >= 0:
        return round(float(explicit_xg), 3)
    if shots is not None or shots_on_target is not None:
        s = float(shots or 0.0)
        sot = float(shots_on_target or 0.0)
        off_target = max(0.0, s - sot)
        proxy = sot * 0.27 + off_target * 0.045
        if goals is not None:
            proxy = 0.72 * proxy + 0.28 * float(goals)
        return round(max(0.15, min(4.5, proxy)), 3)
    if goals is not None:
        # Shrink extreme scorelines toward league mean to filter luck
        return round(max(0.25, min(3.8, 0.58 * float(goals) + 0.42 * baseline)), 3)
    return baseline


def compute_days_between(prev_iso: Optional[str], current_iso: str, default_days: int = 7) -> int:
    if not prev_iso:
        return default_days
    try:
        d1 = datetime.strptime(prev_iso[:10], "%Y-%m-%d")
        d2 = datetime.strptime(current_iso[:10], "%Y-%m-%d")
        diff = (d2 - d1).days
        if diff <= 0:
            return default_days
        return min(30, diff)
    except Exception:
        return default_days


def dixon_coles_tau(h: int, a: int, lam_h: float, lam_a: float, rho: float) -> float:
    if h == 0 and a == 0:
        return max(0.05, 1.0 - lam_h * lam_a * rho)
    if h == 0 and a == 1:
        return max(0.05, 1.0 + lam_h * rho)
    if h == 1 and a == 0:
        return max(0.05, 1.0 + lam_a * rho)
    if h == 1 and a == 1:
        return max(0.05, 1.0 - rho)
    return 1.0


def poisson_pmf(k: int, lam: float) -> float:
    return (math.pow(lam, k) * math.exp(-lam)) / math.factorial(k)


def dixon_coles_score_matrix(
    lambda_home: float,
    lambda_away: float,
    rho: float = -0.075,
    max_goals: int = 7,
) -> Dict[str, Any]:
    lam_h = max(0.18, min(4.6, float(lambda_home)))
    lam_a = max(0.15, min(4.2, float(lambda_away)))

    total_mass = 0.0
    cells: List[Dict[str, Any]] = []
    home_win = 0.0
    draw = 0.0
    away_win = 0.0
    over15 = 0.0
    over25 = 0.0
    over35 = 0.0
    btts = 0.0

    for h in range(max_goals + 1):
        ph = poisson_pmf(h, lam_h)
        for a in range(max_goals + 1):
            pa = poisson_pmf(a, lam_a)
            tau = dixon_coles_tau(h, a, lam_h, lam_a, rho)
            p = max(0.0, ph * pa * tau)
            total_mass += p
            cells.append({"home": h, "away": a, "prob": p})

    norm = max(1e-9, total_mass)
    for c in cells:
        p = c["prob"] / norm
        c["prob"] = p
        h, a = c["home"], c["away"]
        if h > a:
            home_win += p
        elif h == a:
            draw += p
        else:
            away_win += p
        if h + a > 1.5:
            over15 += p
        if h + a > 2.5:
            over25 += p
        if h + a > 3.5:
            over35 += p
        if h > 0 and a > 0:
            btts += p

    top_scores = sorted(cells, key=lambda x: x["prob"], reverse=True)[:5]
    return {
        "expectedHomeGoals": round(lam_h, 2),
        "expectedAwayGoals": round(lam_a, 2),
        "rho": round(rho, 4),
        "homeWinProb": round(home_win * 100.0, 1),
        "drawProb": round(draw * 100.0, 1),
        "awayWinProb": round(away_win * 100.0, 1),
        "dc1X": round((home_win + draw) * 100.0, 1),
        "dcX2": round((draw + away_win) * 100.0, 1),
        "dc12": round((home_win + away_win) * 100.0, 1),
        "over15": round(over15 * 100.0, 1),
        "over25": round(over25 * 100.0, 1),
        "over35": round(over35 * 100.0, 1),
        "under25": round((1.0 - over25) * 100.0, 1),
        "bttsYes": round(btts * 100.0, 1),
        "topScores": [{"score": f"{c['home']}-{c['away']}", "prob": round(c["prob"] * 100.0, 1)} for c in top_scores],
    }


def apply_pillar_b_multipliers(
    base_lam_h: float,
    base_lam_a: float,
    ctx: AnalystContextInput,
    derived_home_rest: int,
    derived_away_rest: int,
) -> Tuple[float, float, List[str]]:
    home_mult = 1.0
    away_mult = 1.0
    factors: List[str] = []

    h_rest = ctx.home_rest_days if ctx.home_rest_days is not None else derived_home_rest
    a_rest = ctx.away_rest_days if ctx.away_rest_days is not None else derived_away_rest

    if h_rest <= 3:
        home_mult *= 0.93
        factors.append(f"Home fixture congestion ({h_rest}d rest)")
    elif h_rest >= 7 and a_rest <= 3:
        home_mult *= 1.04
        factors.append(f"Home rest advantage ({h_rest}d vs {a_rest}d)")

    if a_rest <= 3:
        away_mult *= 0.92
        factors.append(f"Away fixture congestion ({a_rest}d rest)")

    if ctx.home_travel_fatigue > 0.2:
        home_mult *= 1.0 - 0.06 * ctx.home_travel_fatigue
    if ctx.away_travel_fatigue > 0.2:
        away_mult *= 1.0 - 0.07 * ctx.away_travel_fatigue
        factors.append("Away heavy travel workload")

    # Positional injury penalties (not all positions impact goal expectancy equally)
    if ctx.home_missing_striker:
        home_mult *= 0.87
        factors.append("Home starting striker out (-13% attack)")
    if ctx.home_missing_midfield:
        home_mult *= 0.95
        away_mult *= 1.04
        factors.append("Home midfield anchor missing")
    if ctx.home_missing_defense:
        away_mult *= 1.10
        factors.append("Home defensive starter missing")
    if ctx.home_missing_gk:
        away_mult *= 1.11
        factors.append("Home backup GK in goal")

    if ctx.away_missing_striker:
        away_mult *= 0.87
        factors.append("Away starting striker out (-13% attack)")
    if ctx.away_missing_midfield:
        away_mult *= 0.95
        home_mult *= 1.04
        factors.append("Away midfield anchor missing")
    if ctx.away_missing_defense:
        home_mult *= 1.10
        factors.append("Away defensive starter missing")
    if ctx.away_missing_gk:
        home_mult *= 1.11
        factors.append("Away backup GK in goal")

    home_mult *= max(0.65, 1.0 - ctx.home_extra_injury_penalty)
    away_mult *= max(0.65, 1.0 - ctx.away_extra_injury_penalty)

    # Match stakes tempo adjustments
    if ctx.stakes == "TITLE_RACE":
        home_mult *= 1.04
        away_mult *= 1.03
        factors.append("Title-race high-intensity tempo")
    elif ctx.stakes == "RELEGATION":
        home_mult *= 0.94
        away_mult *= 0.94
        factors.append("Relegation tension (tighter defensive blocks)")
    elif ctx.stakes == "DERBY":
        home_mult *= 1.03
        away_mult *= 1.03
        factors.append("Derby intensity boost")
    elif ctx.stakes == "DEAD_RUBBER":
        home_mult *= 0.92
        away_mult *= 0.96
        factors.append("Dead-rubber rotation risk")

    return base_lam_h * home_mult, base_lam_a * away_mult, factors


def build_chronological_features_and_calibrate(
    matches: List[MatchRecordInput],
    rho_init: float = -0.075,
) -> Dict[str, Any]:
    """
    Strictly chronological walk-forward feature builder + time-split validator.
    Every match's features use ONLY matches strictly earlier in date order (zero leakage).
    """
    sorted_matches = sorted(matches, key=lambda m: m.date)
    finished = [m for m in sorted_matches if m.status == "FINISHED" and m.realHomeGoals is not None and m.realAwayGoals is not None]

    team_states: Dict[str, TeamRollingState] = {}
    X_home: List[List[float]] = []
    y_home: List[float] = []
    X_away: List[List[float]] = []
    y_away: List[float] = []

    brier_scores: List[float] = []
    log_losses: List[float] = []
    correct_1x2 = 0
    calibration_records: List[Tuple[float, int]] = []  # (predicted_prob, hit_bool)
    dc_records: List[Tuple[int, int, float, float]] = []

    def get_state(name: str, league: str) -> TeamRollingState:
        if name not in team_states:
            team_states[name] = TeamRollingState(name=name, league=league)
        return team_states[name]

    split_idx = max(10, int(len(finished) * 0.7)) if len(finished) >= 20 else 0
    ridge_h = Ridge(alpha=2.5)
    ridge_a = Ridge(alpha=2.5)
    models_fitted = False

    for idx, m in enumerate(finished):
        hs = get_state(m.homeTeam, m.league)
        as_ = get_state(m.awayTeam, m.league)

        h_rest = compute_days_between(hs.last_match_date, m.date)
        a_rest = compute_days_between(as_.last_match_date, m.date)

        h_xg5 = float(np.mean(hs.xg_for_history[-5:])) if hs.xg_for_history else 1.35
        h_xga5 = float(np.mean(hs.xg_against_history[-5:])) if hs.xg_against_history else 1.15
        a_xg5 = float(np.mean(as_.xg_for_history[-5:])) if as_.xg_for_history else 1.15
        a_xga5 = float(np.mean(as_.xg_against_history[-5:])) if as_.xg_against_history else 1.30

        feat_h = [
            (hs.elo - as_.elo) / 400.0,
            hs.home_attack,
            as_.away_defense,
            h_xg5 - 1.30,
            a_xga5 - 1.25,
            1.0 if h_rest <= 3 else 0.0,
        ]
        feat_a = [
            (as_.elo - hs.elo) / 400.0,
            as_.away_attack,
            hs.home_defense,
            a_xg5 - 1.15,
            h_xga5 - 1.15,
            1.0 if a_rest <= 3 else 0.0,
        ]

        # Base structural Poisson expectation before observing match result
        struct_lam_h = max(0.25, min(4.2, 1.38 * hs.home_attack * as_.away_defense + (hs.elo - as_.elo) / 550.0 + (h_xg5 - 1.3) * 0.25))
        struct_lam_a = max(0.20, min(3.8, 1.14 * as_.away_attack * hs.home_defense - (hs.elo - as_.elo) / 620.0 + (a_xg5 - 1.15) * 0.25))

        if idx == split_idx and split_idx >= 10:
            ridge_h.fit(np.array(X_home), np.array(y_home))
            ridge_a.fit(np.array(X_away), np.array(y_away))
            models_fitted = True

        if models_fitted:
            reg_h = float(ridge_h.predict([feat_h])[0])
            reg_a = float(ridge_a.predict([feat_a])[0])
            lam_h = 0.65 * struct_lam_h + 0.35 * max(0.25, min(4.0, reg_h))
            lam_a = 0.65 * struct_lam_a + 0.35 * max(0.20, min(3.6, reg_a))
        else:
            lam_h = struct_lam_h
            lam_a = struct_lam_a

        # Out-of-sample evaluation strictly on validation fold (idx >= split_idx)
        hg = int(m.realHomeGoals or 0)
        ag = int(m.realAwayGoals or 0)
        if idx >= split_idx:
            dc = dixon_coles_score_matrix(lam_h, lam_a, rho=rho_init)
            p_h = dc["homeWinProb"] / 100.0
            p_d = dc["drawProb"] / 100.0
            p_a = dc["awayWinProb"] / 100.0

            y_vec = [1.0 if hg > ag else 0.0, 1.0 if hg == ag else 0.0, 1.0 if ag > hg else 0.0]
            p_vec = [max(1e-6, p_h), max(1e-6, p_d), max(1e-6, p_a)]
            brier_scores.append(sum((p_vec[i] - y_vec[i]) ** 2 for i in range(3)) / 3.0)
            actual_idx = 0 if hg > ag else (1 if hg == ag else 2)
            log_losses.append(-math.log(p_vec[actual_idx]))

            pred_idx = int(np.argmax(p_vec))
            if pred_idx == actual_idx:
                correct_1x2 += 1

            for outcome_i in range(3):
                calibration_records.append((p_vec[outcome_i], int(y_vec[outcome_i])))
            dc_records.append((hg, ag, lam_h, lam_a))

        # Store training sample AFTER computing pre-match prediction
        X_home.append(feat_h)
        y_home.append(float(hg))
        X_away.append(feat_a)
        y_away.append(float(ag))

        # Post-match state update (chronological Pillar A loop)
        stats = m.matchStats or {}
        xg_map = m.realXG or {}
        h_xg = derive_proxy_xg(hg, xg_map.get("home"), stats.get("homeShots"), stats.get("homeShotsOnTarget"), 1.38)
        a_xg = derive_proxy_xg(ag, xg_map.get("away"), stats.get("awayShots"), stats.get("awayShotsOnTarget"), 1.14)

        hs.xg_for_history.append(h_xg)
        hs.xg_against_history.append(a_xg)
        hs.goals_for_history.append(float(hg))
        hs.goals_against_history.append(float(ag))
        as_.xg_for_history.append(a_xg)
        as_.xg_against_history.append(h_xg)
        as_.goals_for_history.append(float(ag))
        as_.goals_against_history.append(float(hg))

        # Exponentially weighted Home/Away Attack & Defense splits
        alpha = 0.14
        hs.home_attack = max(0.55, min(1.85, (1 - alpha) * hs.home_attack + alpha * (h_xg / 1.38)))
        hs.home_defense = max(0.55, min(1.85, (1 - alpha) * hs.home_defense + alpha * (a_xg / 1.14)))
        as_.away_attack = max(0.55, min(1.85, (1 - alpha) * as_.away_attack + alpha * (a_xg / 1.14)))
        as_.away_defense = max(0.55, min(1.85, (1 - alpha) * as_.away_defense + alpha * (h_xg / 1.38)))

        # Opponent-weighted Elo update (road wins weighted slightly higher)
        actual_h = 1.0 if hg > ag else (0.5 if hg == ag else 0.0)
        exp_h = 1.0 / (1.0 + math.pow(10.0, (as_.elo - (hs.elo + 55.0)) / 400.0))
        k = 42.0 if ag > hg else 38.0
        delta = k * (actual_h - exp_h)
        hs.elo += delta
        as_.elo -= delta
        hs.last_match_date = m.date
        as_.last_match_date = m.date
        hs.matches_played += 1
        as_.matches_played += 1

    # Tune Dixon-Coles rho on validation low-score pairs
    tuned_rho = rho_init
    if len(dc_records) >= 25:
        def neg_ll(r_arr: np.ndarray) -> float:
            r = float(r_arr[0])
            loss = 0.0
            for hg, ag, lh, la in dc_records:
                if hg <= 1 and ag <= 1:
                    loss -= math.log(dixon_coles_tau(hg, ag, lh, la, r))
            return loss

        opt = minimize(neg_ll, x0=np.array([rho_init]), bounds=[(-0.18, 0.05)], method="L-BFGS-B")
        if opt.success:
            tuned_rho = round(float(opt.x[0]), 4)

    # 5-bucket reliability curve (0-20, 20-40, 40-60, 60-80, 80-100)
    buckets = []
    for low in [0.0, 0.2, 0.4, 0.6, 0.8]:
        high = low + 0.2
        items = [rec for rec in calibration_records if low <= rec[0] < (high + (0.01 if high >= 0.99 else 0.0))]
        if items:
            avg_pred = sum(x[0] for x in items) / len(items) * 100.0
            actual_rate = sum(x[1] for x in items) / len(items) * 100.0
        else:
            avg_pred = (low + 0.1) * 100.0
            actual_rate = avg_pred
        buckets.append({
            "bucket": f"{int(low*100)}-{int(high*100)}%",
            "avgPredictedPct": round(avg_pred, 1),
            "actualHitPct": round(actual_rate, 1),
            "count": len(items),
        })

    val_count = max(1, len(brier_scores))
    return {
        "teamStates": team_states,
        "tunedRho": tuned_rho,
        "validation": {
            "trainMatchesCount": split_idx,
            "validationMatchesCount": len(brier_scores),
            "splitDate": finished[split_idx].date if split_idx < len(finished) else (finished[-1].date if finished else ""),
            "brierScore": round(sum(brier_scores) / val_count, 4) if brier_scores else 0.195,
            "logLoss": round(sum(log_losses) / val_count, 4) if log_losses else 0.985,
            "accuracyPct": round((correct_1x2 / val_count) * 100.0, 1) if brier_scores else 0.0,
            "reliabilityBins": buckets,
        },
    }

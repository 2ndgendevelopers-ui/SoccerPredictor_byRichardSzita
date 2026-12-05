# Soccer Predictor — Python FastAPI 3-Pillar ML Service

Standalone Python service powering Pillar A (Home/Away Attack-Defense splits + rolling 5/10 proxy xG), Pillar B (rest days, injury/lineup weights, stakes, market edge), and Pillar C (Ridge/XGBoost + Dixon-Coles Bivariate Poisson + strict time-split Brier Score / Log Loss calibration).

## Local or Cloud Run / Render / Railway Setup

```bash
cd python_ml_service
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000
```

Set `PYTHON_ML_API_URL=https://your-fastapi-service.example.com` in the Node/Vercel web environment so `/api/predict`, `/api/analyst/analyze-match`, `/api/backtest`, and `/api/calibrate/nightly` automatically route to your Python backend (and set `PYTHON_ML_SECRET` on both services to lock gateway calls).

## Nightly Continuous Learning Cron

```bash
python nightly_cron.py
```

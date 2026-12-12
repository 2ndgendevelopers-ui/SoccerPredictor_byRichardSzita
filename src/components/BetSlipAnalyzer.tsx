import React, { useState, useRef, useMemo } from 'react';
import {
  Upload,
  ScanLine,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  Trash2,
  ArrowRight,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  ImageIcon,
  ShieldAlert,
  ShieldCheck,
  Plus,
  Wand2,
  SlidersHorizontal,
  Smartphone,
  Globe,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import type {
  AnalyzedBetLeg,
  AnalyzedBetSlip,
  GeminiMissingLegAssessment,
  LiveLegGroundingAssessment,
  Match,
  SlipLeg,
  Team,
} from '../types/predictor';
import {
  buildSlipOptimizationReport,
  computeMlLegBaseline,
  findPredictorMatchForLeg,
} from '../utils/slipOptimizer';
import { buildLegFromMatch } from '../utils/predictionEngine';
import { ClubCrest } from './SportsVisuals';
import { SkeletonBlock } from './SkeletonLoaders';

interface BetSlipAnalyzerProps {
  matches: Match[];
  teams: Team[];
  onImportToSlipBuilder: (legs: SlipLeg[]) => void;
}

type AnalyzerStep = 'UPLOAD' | 'CONFIRM' | 'REPORT';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const TARGET_UPLOAD_BINARY_BYTES = 2.2 * 1024 * 1024; // Keeps JSON base64 payload comfortably under Vercel's 4.5MB limit
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function compressImageDataUrl(dataUrl: string, mimeType: string): Promise<{ dataUrl: string; mimeType: string; size: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1800;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const width = Math.max(1, Math.round((img.width || 1) * scale));
      const height = Math.max(1, Math.round((img.height || 1) * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable'));
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      const outMime = mimeType === 'image/webp' ? 'image/webp' : 'image/jpeg';
      let quality = 0.88;
      let outUrl = canvas.toDataURL(outMime, quality);
      while (outUrl.length * 0.75 > TARGET_UPLOAD_BINARY_BYTES && quality > 0.5) {
        quality -= 0.12;
        outUrl = canvas.toDataURL(outMime, quality);
      }

      const base64Part = outUrl.split(',')[1] || '';
      const approxBytes = Math.round((base64Part.length * 3) / 4);
      resolve({ dataUrl: outUrl, mimeType: outMime, size: approxBytes });
    };
    img.onerror = () => reject(new Error('Failed to decode image for optimization'));
    img.src = dataUrl;
  });
}

const MARKET_PRESETS = [
  '1X2',
  'Double Chance',
  'Over/Under 1.5',
  'Over/Under 2.5',
  'Over/Under 3.5',
  'Both Teams To Score',
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatAnalyzerError(err: unknown, fallback: string): string {
  let msg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const trimmed = msg.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { code?: number; message?: string; status?: string };
        message?: string;
      };
      const innerMsg = parsed?.error?.message || parsed?.message;
      if (typeof innerMsg === 'string' && innerMsg.trim()) {
        msg = innerMsg.trim();
      }
    } catch {
      // ignore non-JSON
    }
  }
  const upper = msg.toUpperCase();
  if (
    upper.includes('503') ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('OVERLOADED')
  ) {
    return 'The AI analysis model is temporarily experiencing high demand. Please wait a few seconds and click Retry, or enter legs manually.';
  }
  if (upper.includes('429') || upper.includes('RATE LIMIT') || upper.includes('RESOURCE_EXHAUSTED')) {
    return 'AI rate limit reached due to heavy traffic. Please wait a moment and click Retry.';
  }
  return msg.trim() || fallback;
}

export const BetSlipAnalyzer: React.FC<BetSlipAnalyzerProps> = ({
  matches,
  teams,
  onImportToSlipBuilder,
}) => {
  const [step, setStep] = useState<AnalyzerStep>('UPLOAD');
  const [selectedFile, setSelectedFile] = useState<{
    name: string;
    mimeType: string;
    size: number;
    dataUrl: string;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isAnalyzingImage, setIsAnalyzingImage] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [editableSlip, setEditableSlip] = useState<AnalyzedBetSlip | null>(null);
  const [geminiAssessments, setGeminiAssessments] = useState<
    Map<number, GeminiMissingLegAssessment>
  >(() => new Map());
  const [isEvaluatingMissing, setIsEvaluatingMissing] = useState(false);
  const [geminiError, setGeminiError] = useState<string | null>(null);

  const [liveGroundingAssessments, setLiveGroundingAssessments] = useState<
    Map<number, LiveLegGroundingAssessment>
  >(() => new Map());
  const [isFetchingGrounding, setIsFetchingGrounding] = useState(false);
  const [groundingError, setGroundingError] = useState<string | null>(null);

  const [showRawJson, setShowRawJson] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [copiedOptimized, setCopiedOptimized] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const teamsMap = useMemo(() => {
    const map = new Map<string, Team>();
    teams.forEach(t => map.set(t.name, t));
    return map;
  }, [teams]);

  const sortedTeamNames = useMemo(
    () => Array.from(new Set(teams.map(t => t.name))).sort(),
    [teams]
  );

  const readImageFile = (file: File) => {
    setErrorMsg(null);

    let normalizedType = (file.type || '').trim().toLowerCase();
    if (normalizedType === 'image/jpg' || normalizedType === 'image/pjpeg') {
      normalizedType = 'image/jpeg';
    }
    if (!normalizedType) {
      const ext = file.name.split('.').pop()?.toLowerCase();
      if (ext === 'png') normalizedType = 'image/png';
      else if (ext === 'jpg' || ext === 'jpeg') normalizedType = 'image/jpeg';
      else if (ext === 'webp') normalizedType = 'image/webp';
    }
    if (!ALLOWED_TYPES.has(normalizedType)) {
      setErrorMsg('Please upload a PNG, JPG/JPEG, or WEBP image of your bet slip.');
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      setErrorMsg(`Image size (${formatBytes(file.size)}) exceeds the 10MB upload limit.`);
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        const rawUrl = reader.result;
        if (file.size > TARGET_UPLOAD_BINARY_BYTES) {
          try {
            const optimized = await compressImageDataUrl(rawUrl, normalizedType);
            setSelectedFile({
              name: file.name || 'bet-slip-screenshot.jpg',
              mimeType: optimized.mimeType,
              size: optimized.size,
              dataUrl: optimized.dataUrl,
            });
            return;
          } catch {
            // Fall through to size error if browser compression fails
            setErrorMsg(`Image size (${formatBytes(file.size)}) is too large to upload. Try a smaller screenshot.`);
            return;
          }
        }
        setSelectedFile({
          name: file.name || 'bet-slip-screenshot.png',
          mimeType: normalizedType,
          size: file.size,
          dataUrl: rawUrl,
        });
      }
    };
    reader.onerror = () => {
      setErrorMsg('Unable to read the selected image file.');
    };
    reader.readAsDataURL(file);
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) readImageFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) readImageFile(file);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.clipboardData.items);
    const imgItem = items.find(i => i.type.startsWith('image/'));
    const file = imgItem?.getAsFile();
    if (file) {
      readImageFile(file);
      if (step !== 'UPLOAD') setStep('UPLOAD');
    }
  };

  const handleResetAll = () => {
    setSelectedFile(null);
    setEditableSlip(null);
    setGeminiAssessments(new Map());
    setGeminiError(null);
    setLiveGroundingAssessments(new Map());
    setGroundingError(null);
    setErrorMsg(null);
    setShowRawJson(false);
    setStep('UPLOAD');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleAnalyzeUpload = async () => {
    if (!selectedFile) return;
    setIsAnalyzingImage(true);
    setErrorMsg(null);
    setGeminiAssessments(new Map());
    setGeminiError(null);
    setLiveGroundingAssessments(new Map());
    setGroundingError(null);

    try {
      const res = await fetch('/api/bet-slip/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: selectedFile.dataUrl,
          mimeType: selectedFile.mimeType,
        }),
      });

      const rawText = await res.text();
      let payload: unknown = null;
      try {
        payload = rawText ? JSON.parse(rawText) : null;
      } catch {
        payload = null;
      }

      if (!res.ok) {
        const errPayload = payload as { error?: string } | null;
        throw new Error(errPayload?.error || `Analysis failed (HTTP ${res.status}).`);
      }

      if (
        !payload ||
        typeof payload !== 'object' ||
        !Array.isArray((payload as AnalyzedBetSlip).legs)
      ) {
        throw new Error('Unexpected response format from slip analyzer.');
      }

      setEditableSlip(payload as AnalyzedBetSlip);
      setStep('CONFIRM');
    } catch (err: unknown) {
      setErrorMsg(formatAnalyzerError(err, 'Unable to analyze bet slip image.'));
    } finally {
      setIsAnalyzingImage(false);
    }
  };

  const handleStartManualSlip = () => {
    setErrorMsg(null);
    setGeminiAssessments(new Map());
    setGeminiError(null);
    setLiveGroundingAssessments(new Map());
    setGroundingError(null);
    setEditableSlip({
      slip_type: 'accumulator',
      total_odds: null,
      legs: [
        {
          home_team: '',
          away_team: '',
          market: '1X2',
          selection: 'Home',
          odds: null,
          confidence: 'high',
        },
      ],
    });
    setStep('CONFIRM');
  };

  const updateLegField = <K extends keyof AnalyzedBetLeg>(
    index: number,
    field: K,
    value: AnalyzedBetLeg[K]
  ) => {
    setEditableSlip(prev => {
      if (!prev) return prev;
      const nextLegs = prev.legs.map((l, i) =>
        i === index ? { ...l, [field]: value } : l
      );
      return {
        ...prev,
        slip_type:
          nextLegs.length <= 1
            ? 'single'
            : prev.slip_type === 'single'
            ? 'accumulator'
            : prev.slip_type,
        legs: nextLegs,
      };
    });
    if (field !== 'confidence') {
      setGeminiAssessments(prev => {
        if (!prev.has(index)) return prev;
        const copy = new Map(prev);
        copy.delete(index);
        return copy;
      });
      setLiveGroundingAssessments(prev => {
        if (!prev.has(index)) return prev;
        const copy = new Map(prev);
        copy.delete(index);
        return copy;
      });
    }
  };

  const removeLegAt = (index: number) => {
    setEditableSlip(prev => {
      if (!prev) return prev;
      const nextLegs = prev.legs.filter((_, i) => i !== index);
      return {
        ...prev,
        slip_type: nextLegs.length <= 1 ? 'single' : prev.slip_type,
        legs: nextLegs,
      };
    });
    // Re-index Gemini & Grounding assessment keys after removal
    setGeminiAssessments(prev => {
      const next = new Map<number, GeminiMissingLegAssessment>();
      for (const [k, v] of prev.entries()) {
        if (k < index) next.set(k, v);
        else if (k > index) next.set(k - 1, { ...v, legIndex: k - 1 });
      }
      return next;
    });
    setLiveGroundingAssessments(prev => {
      const next = new Map<number, LiveLegGroundingAssessment>();
      for (const [k, v] of prev.entries()) {
        if (k < index) next.set(k, v);
        else if (k > index) next.set(k - 1, { ...v, legIndex: k - 1 });
      }
      return next;
    });
  };

  const addEmptyLeg = () => {
    setEditableSlip(prev => {
      const base: AnalyzedBetSlip = prev ?? {
        slip_type: 'single',
        total_odds: null,
        legs: [],
      };
      const nextLegs: AnalyzedBetLeg[] = [
        ...base.legs,
        {
          home_team: '',
          away_team: '',
          market: '1X2',
          selection: 'Home',
          odds: null,
          confidence: 'high',
        },
      ];
      return {
        ...base,
        slip_type: nextLegs.length > 1 ? 'accumulator' : 'single',
        legs: nextLegs,
      };
    });
  };

  /**
   * Step 2 -> Step 3:
   * 1. Predictor ML evaluates every game available in matches/teams locally (70% base weight).
   * 2. ML-covered legs fetch Google Search Grounding live context (/api/bet-slip/ground-context, 30% weight).
   * 3. Off-archive legs are evaluated with Search Grounding via (/api/bet-slip/optimize-missing).
   */
  const handleRunHybridOptimization = async () => {
    if (!editableSlip || editableSlip.legs.length === 0) return;

    setGeminiError(null);
    setGroundingError(null);
    setStep('REPORT');

    const missingLegsPayload: Array<{
      legIndex: number;
      home_team: string;
      away_team: string;
      market: string;
      selection: string;
      odds: number | null;
    }> = [];

    const mlGroundingPayload: Array<{
      legIndex: number;
      home_team: string;
      away_team: string;
      market: string;
      selection: string;
      odds: number | null;
      ml_probability: number;
      expected_goals: { home: number; away: number } | null;
      match_date: string | null;
      league: string | null;
    }> = [];

    editableSlip.legs.forEach((leg, idx) => {
      const mlBaseline = computeMlLegBaseline(leg, matches, teams, teamsMap);
      if (mlBaseline.coveredByML && mlBaseline.mlProbability !== null) {
        if (!liveGroundingAssessments.has(idx)) {
          mlGroundingPayload.push({
            legIndex: idx,
            home_team: leg.home_team,
            away_team: leg.away_team,
            market: leg.market,
            selection: leg.selection,
            odds: leg.odds,
            ml_probability: mlBaseline.mlProbability,
            expected_goals: mlBaseline.expectedGoals,
            match_date: mlBaseline.matchDate,
            league: mlBaseline.league,
          });
        }
      } else if (!geminiAssessments.has(idx)) {
        missingLegsPayload.push({
          legIndex: idx,
          home_team: leg.home_team,
          away_team: leg.away_team,
          market: leg.market,
          selection: leg.selection,
          odds: leg.odds,
        });
      }
    });

    const tasks: Promise<void>[] = [];

    if (missingLegsPayload.length > 0) {
      setIsEvaluatingMissing(true);
      tasks.push(
        (async () => {
          try {
            const res = await fetch('/api/bet-slip/optimize-missing', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ legs: missingLegsPayload }),
            });

            const rawText = await res.text();
            let payload: unknown = null;
            try {
              payload = rawText ? JSON.parse(rawText) : null;
            } catch {
              payload = null;
            }

            if (!res.ok) {
              const errPayload = payload as { error?: string } | null;
              throw new Error(
                errPayload?.error || `AI evaluation failed for unmatched games (HTTP ${res.status}).`
              );
            }

            const data = payload as { assessments?: GeminiMissingLegAssessment[] } | null;
            if (data && Array.isArray(data.assessments)) {
              setGeminiAssessments(prev => {
                const next = new Map(prev);
                for (const a of data.assessments!) {
                  next.set(a.legIndex, a);
                }
                return next;
              });
            }
          } catch (err: unknown) {
            setGeminiError(
              formatAnalyzerError(err, 'Unable to evaluate off-archive fixtures with Gemini AI.')
            );
          } finally {
            setIsEvaluatingMissing(false);
          }
        })()
      );
    }

    if (mlGroundingPayload.length > 0) {
      setIsFetchingGrounding(true);
      tasks.push(
        (async () => {
          try {
            const res = await fetch('/api/bet-slip/ground-context', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ legs: mlGroundingPayload }),
            });

            const rawText = await res.text();
            let payload: unknown = null;
            try {
              payload = rawText ? JSON.parse(rawText) : null;
            } catch {
              payload = null;
            }

            if (!res.ok) {
              const errPayload = payload as { error?: string } | null;
              throw new Error(
                errPayload?.error || `Live Search Grounding failed (HTTP ${res.status}).`
              );
            }

            const data = payload as { assessments?: LiveLegGroundingAssessment[] } | null;
            if (data && Array.isArray(data.assessments)) {
              setLiveGroundingAssessments(prev => {
                const next = new Map(prev);
                for (const a of data.assessments!) {
                  next.set(a.legIndex, a);
                }
                return next;
              });
            }
          } catch (err: unknown) {
            setGroundingError(
              formatAnalyzerError(err, 'Unable to fetch live Google Search context.')
            );
          } finally {
            setIsFetchingGrounding(false);
          }
        })()
      );
    }

    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  };

  // Compute unified optimization report combining Predictor ML (70%) + Live Grounding (30%) + Gemini Off-Archive
  const report = useMemo(() => {
    if (!editableSlip) return null;
    return buildSlipOptimizationReport(
      editableSlip,
      matches,
      teams,
      teamsMap,
      geminiAssessments,
      liveGroundingAssessments
    );
  }, [editableSlip, matches, teams, teamsMap, geminiAssessments, liveGroundingAssessments]);

  const applyRecommendedSwap = (legIndex: number) => {
    if (!report) return;
    const item = report.legAnalyses[legIndex];
    if (!item?.recommendedAction) return;

    if (item.recommendedAction.type === 'REMOVE') {
      removeLegAt(legIndex);
      return;
    }

    const act = item.recommendedAction;
    setEditableSlip(prev => {
      if (!prev) return prev;
      const nextLegs = prev.legs.map((l, i) =>
        i === legIndex
          ? {
              ...l,
              market: act.marketName,
              selection: act.selection,
              odds: act.odds,
              confidence: 'high' as const,
            }
          : l
      );
      return {
        ...prev,
        total_odds: null,
        legs: nextLegs,
      };
    });

    // If this leg was evaluated by Gemini, update its cached assessment so UI reflects the applied pass
    if (geminiAssessments.has(legIndex)) {
      setGeminiAssessments(prev => {
        const next = new Map(prev);
        const existing = next.get(legIndex);
        if (existing) {
          next.set(legIndex, {
            ...existing,
            estimated_win_prob: act.prob,
            is_high_chance: act.prob >= 64,
            verdict: act.prob >= 64 ? 'PASS' : 'RISKY',
            grounding_verdict: act.prob >= 64 ? 'value' : 'risky',
            reasoning: `Applied safer option (${act.marketName}: ${act.selection}).`,
            better_alternative: null,
          });
        }
        return next;
      });
    }

    // Preserve fixture live news & sources while updating probability for the swapped selection
    if (liveGroundingAssessments.has(legIndex)) {
      setLiveGroundingAssessments(prev => {
        const next = new Map(prev);
        const existing = next.get(legIndex);
        if (existing) {
          next.set(legIndex, {
            ...existing,
            ml_probability: act.prob,
            adjusted_probability: act.prob,
            verdict: act.prob >= 64 ? 'value' : 'risky',
            reason: `Applied safer option (${act.marketName}: ${act.selection}) at ${act.prob}%.`,
          });
        }
        return next;
      });
    }
  };

  const applyAllRecommendations = () => {
    if (!report) return;

    const updatedGemini = new Map<number, GeminiMissingLegAssessment>();
    const updatedGrounding = new Map<number, LiveLegGroundingAssessment>();
    let newIndex = 0;

    for (const item of report.legAnalyses) {
      if (item.recommendedAction?.type === 'REMOVE') continue;

      if (item.analysisSource === 'GEMINI_AI') {
        const prevGem = geminiAssessments.get(item.index);
        if (prevGem) {
          if (item.recommendedAction?.type === 'SWAP') {
            const act = item.recommendedAction;
            updatedGemini.set(newIndex, {
              ...prevGem,
              legIndex: newIndex,
              estimated_win_prob: act.prob,
              is_high_chance: act.prob >= 64,
              verdict: act.prob >= 64 ? 'PASS' : 'RISKY',
              grounding_verdict: act.prob >= 64 ? 'value' : 'risky',
              reasoning: `Applied recommended upgrade (${act.marketName}: ${act.selection}).`,
              better_alternative: null,
            });
          } else {
            updatedGemini.set(newIndex, { ...prevGem, legIndex: newIndex });
          }
        }
      } else if (item.analysisSource === 'PREDICTOR_ML') {
        const prevGround = liveGroundingAssessments.get(item.index);
        if (prevGround) {
          if (item.recommendedAction?.type === 'SWAP') {
            const act = item.recommendedAction;
            updatedGrounding.set(newIndex, {
              ...prevGround,
              legIndex: newIndex,
              ml_probability: act.prob,
              adjusted_probability: act.prob,
              verdict: act.prob >= 64 ? 'value' : 'risky',
              reason: `Applied recommended upgrade (${act.marketName}: ${act.selection}).`,
            });
          } else {
            updatedGrounding.set(newIndex, { ...prevGround, legIndex: newIndex });
          }
        }
      }
      newIndex++;
    }

    setGeminiAssessments(updatedGemini);
    setLiveGroundingAssessments(updatedGrounding);
    setEditableSlip(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        slip_type: report.optimizedLegs.length <= 1 ? 'single' : prev.slip_type,
        total_odds: report.optimizedOdds,
        legs: report.optimizedLegs,
      };
    });
  };

  const handleCopyOptimizedSummary = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report.optimizedSummaryText);
      setCopiedOptimized(true);
      setTimeout(() => setCopiedOptimized(false), 2500);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleCopyJson = async () => {
    if (!editableSlip) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(editableSlip, null, 2));
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleLoadIntoSlipBuilder = (useOptimized: boolean) => {
    if (!report) return;
    if (!useOptimized) {
      const legs = report.legAnalyses
        .map(a => a.importableLeg)
        .filter((l): l is SlipLeg => Boolean(l));
      if (legs.length > 0) onImportToSlipBuilder(legs);
      return;
    }

    const builtLegs: SlipLeg[] = [];
    for (const item of report.legAnalyses) {
      if (item.recommendedAction?.type === 'REMOVE') continue;
      if (item.matchedMatch) {
        if (item.recommendedAction?.type === 'SWAP' && item.recommendedAction.targetMarket) {
          builtLegs.push(
            buildLegFromMatch(item.matchedMatch, item.recommendedAction.targetMarket)
          );
        } else if (item.importableLeg) {
          builtLegs.push(item.importableLeg);
        }
      }
    }
    if (builtLegs.length > 0) {
      onImportToSlipBuilder(builtLegs);
    }
  };

  const lowConfidenceCount = useMemo(
    () => editableSlip?.legs.filter(l => l.confidence === 'low').length ?? 0,
    [editableSlip]
  );

  const importableCurrentCount = useMemo(
    () => report?.legAnalyses.filter(a => a.importableLeg !== null).length ?? 0,
    [report]
  );

  const mlConfirmCoverage = useMemo(() => {
    if (!editableSlip) return { ml: 0, missing: 0 };
    let ml = 0;
    let missing = 0;
    for (const leg of editableSlip.legs) {
      if (findPredictorMatchForLeg(leg, matches, teams).coveredByML) ml++;
      else missing++;
    }
    return { ml, missing };
  }, [editableSlip, matches, teams]);

  const steps: { id: AnalyzerStep; num: string; label: string; enabled: boolean }[] = [
    { id: 'UPLOAD', num: '01', label: 'Upload Slip', enabled: true },
    { id: 'CONFIRM', num: '02', label: 'Confirm & Edit', enabled: Boolean(editableSlip) },
    {
      id: 'REPORT',
      num: '03',
      label: 'Optimization Report',
      enabled: Boolean(editableSlip && editableSlip.legs.length > 0),
    },
  ];

  return (
    <div className="space-y-6 animate-flat-reveal" onPaste={handlePaste}>
      <datalist id="predictor-team-names">
        {sortedTeamNames.map(name => (
          <option key={name} value={name} />
        ))}
      </datalist>

      {/* Top Header & Step Indicator */}
      <section className="bg-white border border-[#EAECEF] rounded-[28px] p-5 sm:p-6 space-y-5 shadow-[0_6px_24px_rgba(17,18,20,0.04)]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-sport text-2xl sm:text-3xl font-extrabold text-[#111214] tracking-tight">
              Bet Slip Analyzer &amp; Optimizer
            </h1>
            <p className="text-xs sm:text-sm text-[#7A7F87] max-w-2xl">
              Analyzes matched fixtures directly with our Poisson &amp; ELO Predictor ML, and brings in Gemini AI only for off-archive games to give a clear pass or build a stronger ticket.
            </p>
          </div>

          {selectedFile || editableSlip ? (
            <button
              type="button"
              onClick={handleResetAll}
              className="px-4 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-rose-50 border border-[#EAECEF] hover:border-rose-200 text-xs font-bold text-[#111214] hover:text-rose-700 flex items-center gap-2 cursor-pointer self-start lg:self-auto shrink-0 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-500" />
              <span>Start Over</span>
            </button>
          ) : null}
        </div>

        {/* Interactive 3-Step Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-3 border-t border-[#F0F1F4]">
          {steps.map(s => {
            const active = step === s.id;
            return (
              <button
                key={s.id}
                type="button"
                disabled={!s.enabled}
                onClick={() => {
                  if (!s.enabled) return;
                  if (s.id === 'REPORT') void handleRunHybridOptimization();
                  else setStep(s.id);
                }}
                className={`min-h-[44px] px-4 py-2.5 rounded-2xl border text-left flex items-center justify-between gap-2 transition-colors ${
                  active
                    ? 'bg-[#111214] text-white border-[#111214] font-bold cursor-pointer'
                    : s.enabled
                    ? 'bg-[#F4F5F7] text-[#111214] border-[#EAECEF] hover:bg-[#EAECEF] cursor-pointer'
                    : 'bg-[#F8F9FB] text-[#9CA3AF] border-[#F0F1F4] cursor-not-allowed'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`font-mono text-xs font-extrabold tabular-nums px-2 py-0.5 rounded-lg ${
                      active
                        ? 'bg-[#D6FA3B] text-[#111214]'
                        : s.enabled
                        ? 'bg-white text-[#111214] border border-[#EAECEF]'
                        : 'bg-[#ECEEF2] text-[#9CA3AF]'
                    }`}
                  >
                    {s.num}
                  </span>
                  <span className="text-xs sm:text-sm font-bold truncate">{s.label}</span>
                </div>
                {s.id === 'CONFIRM' && lowConfidenceCount > 0 && (
                  <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 bg-amber-100 text-amber-800 border border-amber-300">
                    {lowConfidenceCount} review
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* ==================== STEP 1: UPLOAD SCREEN ==================== */}
      {step === 'UPLOAD' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div
            className={`${
              isAnalyzingImage ? 'lg:col-span-7' : 'lg:col-span-12'
            } bg-white border border-[#EAECEF] rounded-[28px] p-5 sm:p-6 space-y-4 shadow-[0_6px_24px_rgba(17,18,20,0.04)]`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileInput}
              className="hidden"
            />

            {!selectedFile ? (
              <div
                onDragOver={e => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`rounded-3xl border-2 border-dashed p-7 sm:p-10 text-center transition-colors flex flex-col items-center justify-center gap-4 min-h-[320px] ${
                  isDragging
                    ? 'border-[#111214] bg-[#D6FA3B]/15'
                    : 'border-[#D1D5DB] bg-[#F8F9FB] hover:border-[#111214]/40'
                }`}
              >
                <div className="w-16 h-16 rounded-2xl bg-[#111214] flex items-center justify-center text-[#D6FA3B]">
                  <Upload className="w-7 h-7" />
                </div>

                <div className="space-y-1.5 max-w-md">
                  <h2 className="font-sport text-lg sm:text-xl font-extrabold text-[#111214]">
                    Upload or Drag Your Bet Slip Screenshot
                  </h2>
                  <p className="text-xs text-[#7A7F87] leading-relaxed">
                    Drop an image here, paste with Ctrl+V, or tap the upload button below. Supports PNG, JPG, and WEBP up to 10MB (auto-optimized).
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto pt-1">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flat-press min-h-[46px] px-6 py-3 rounded-full bg-[#D6FA3B] hover:bg-[#C8EE2B] text-[#111214] font-sport text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Smartphone className="w-4 h-4" />
                    <span>Upload Mobile Screenshot</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleStartManualSlip}
                    className="min-h-[46px] px-5 py-3 rounded-full bg-white hover:bg-[#EAECEF] border border-[#EAECEF] text-xs font-bold text-[#111214] cursor-pointer"
                  >
                    Enter Legs Manually
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 text-xs text-[#7A7F87]">
                  <div className="flex items-center gap-2 min-w-0">
                    <ImageIcon className="w-4 h-4 text-[#111214] shrink-0" />
                    <span className="font-bold text-[#111214] truncate">{selectedFile.name}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums shrink-0">
                      {formatBytes(selectedFile.size)}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isAnalyzingImage}
                    className="text-xs font-bold text-[#111214] hover:underline cursor-pointer shrink-0"
                  >
                    Replace Photo
                  </button>
                </div>

                <div className="rounded-2xl bg-[#F4F5F7] border border-[#EAECEF] overflow-hidden flex items-center justify-center p-3">
                  <img
                    src={selectedFile.dataUrl}
                    alt="Uploaded bet slip preview"
                    className="max-h-[420px] w-auto object-contain rounded-xl"
                  />
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isAnalyzingImage}
                    className="min-h-[46px] px-5 py-3 rounded-full bg-[#F4F5F7] hover:bg-[#EAECEF] border border-[#EAECEF] text-xs font-bold text-[#111214] cursor-pointer disabled:opacity-50"
                  >
                    Choose Different Screenshot
                  </button>

                  <button
                    type="button"
                    onClick={handleAnalyzeUpload}
                    disabled={isAnalyzingImage}
                    className="flex-1 flat-press min-h-[46px] px-6 py-3 rounded-full bg-[#D6FA3B] hover:bg-[#C8EE2B] text-[#111214] font-sport text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <ScanLine className={`w-4 h-4 ${isAnalyzingImage ? 'animate-pulse' : ''}`} />
                    <span>{isAnalyzingImage ? 'Extracting Bet Legs...' : 'Extract Bet Legs'}</span>
                  </button>
                </div>
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="rounded-2xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  <span className="leading-relaxed font-medium">{errorMsg}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {selectedFile && (
                    <button
                      type="button"
                      onClick={handleAnalyzeUpload}
                      disabled={isAnalyzingImage}
                      className="px-3 py-1.5 rounded-full bg-[#D6FA3B] hover:bg-[#C8EE2B] text-[#111214] font-bold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isAnalyzingImage ? 'animate-spin' : ''}`} />
                      <span>Retry</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleStartManualSlip}
                    className="px-3 py-1.5 rounded-full bg-white hover:bg-[#F4F5F7] border border-rose-200 text-[#111214] font-bold text-[11px] cursor-pointer"
                  >
                    Enter Manually
                  </button>
                </div>
              </div>
            )}
          </div>

          {isAnalyzingImage && (
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-white border border-[#EAECEF] rounded-[28px] p-5 space-y-4 shadow-[0_6px_24px_rgba(17,18,20,0.04)]" aria-busy="true">
                <div className="flex items-center gap-2 text-xs font-bold text-[#111214]">
                  <ScanLine className="w-4 h-4 animate-pulse" />
                  <span>Scanning ticket legs &amp; odds...</span>
                </div>
                <div className="space-y-3">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="bg-[#F4F5F7] border border-[#EAECEF] rounded-2xl p-4 space-y-2.5">
                      <SkeletonBlock className="w-44 h-4 rounded-full" />
                      <SkeletonBlock className="w-60 h-3.5 rounded-full" />
                      <SkeletonBlock className="w-28 h-3 rounded-full" />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== STEP 2: CONFIRM & EDIT LEGS ==================== */}
      {step === 'CONFIRM' && editableSlip && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Sticky Screenshot Reference & Slip Metadata */}
          <div className="lg:col-span-4 space-y-4 lg:sticky lg:top-20">
            {selectedFile && (
              <div className="bg-white border border-[#EAECEF] rounded-[28px] p-4 space-y-3 shadow-[0_4px_16px_rgba(17,18,20,0.03)]">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-sport font-bold text-[#111214]">Uploaded Slip Reference</span>
                  <button
                    type="button"
                    onClick={() => setStep('UPLOAD')}
                    className="text-[#111214] font-bold hover:underline cursor-pointer"
                  >
                    Change Image
                  </button>
                </div>
                <div className="rounded-2xl bg-[#F4F5F7] border border-[#EAECEF] p-2 flex items-center justify-center">
                  <img
                    src={selectedFile.dataUrl}
                    alt="Uploaded bet slip"
                    className="max-h-[300px] w-auto object-contain rounded-xl"
                  />
                </div>
              </div>
            )}

            <div className="bg-white border border-[#EAECEF] rounded-[28px] p-5 space-y-4 shadow-[0_6px_24px_rgba(17,18,20,0.04)]">
              <h3 className="font-sport text-sm font-extrabold uppercase tracking-wider text-[#111214]">
                Ticket &amp; Engine Coverage
              </h3>

              {/* Engine Routing Preview */}
              <div className="rounded-2xl bg-[#F4F5F7] border border-[#EAECEF] p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[#7A7F87]">Predictor ML Ready:</span>
                  <span className="font-mono font-bold text-emerald-600 tabular-nums">
                    {mlConfirmCoverage.ml} {mlConfirmCoverage.ml === 1 ? 'leg' : 'legs'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#7A7F87]">Gemini Fallback Needed:</span>
                  <span className="font-mono font-bold text-[#111214] tabular-nums">
                    {mlConfirmCoverage.missing}{' '}
                    {mlConfirmCoverage.missing === 1 ? 'leg' : 'legs'}
                  </span>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <div className="space-y-1.5">
                  <label className="text-[#7A7F87] font-bold block">Slip Type</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['single', 'accumulator', 'system'] as const).map(t => (
                      <button
                        key={t}
                        type="button"
                        onClick={() =>
                          setEditableSlip(prev => (prev ? { ...prev, slip_type: t } : prev))
                        }
                        className={`py-2 px-2 rounded-xl border capitalize font-bold cursor-pointer transition-all ${
                          editableSlip.slip_type === t
                            ? 'bg-[#111214] text-[#D6FA3B] border-[#111214]'
                            : 'bg-[#F4F5F7] text-[#7A7F87] border-[#EAECEF] hover:text-[#111214]'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[#7A7F87] font-bold block">
                    Total Ticket Odds (optional)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    value={editableSlip.total_odds ?? ''}
                    onChange={e => {
                      const val = e.target.value ? parseFloat(e.target.value) : null;
                      setEditableSlip(prev =>
                        prev
                          ? {
                              ...prev,
                              total_odds: val !== null && Number.isFinite(val) ? val : null,
                            }
                          : prev
                      );
                    }}
                    placeholder="Auto from legs"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F5F7] border border-[#EAECEF] text-[#111214] font-mono text-xs font-bold focus:outline-none focus:border-[#111214]"
                  />
                </div>
              </div>

              {lowConfidenceCount > 0 && (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  <span>
                    {lowConfidenceCount}{' '}
                    {lowConfidenceCount === 1 ? 'leg is' : 'legs are'} marked low confidence and highlighted in yellow. Please verify team names and selections.
                  </span>
                </div>
              )}

              <button
                type="button"
                disabled={editableSlip.legs.length === 0}
                onClick={handleRunHybridOptimization}
                className="w-full flat-press min-h-[48px] px-5 py-3.5 rounded-full bg-[#D6FA3B] hover:bg-[#C8EE2B] text-[#111214] font-sport text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40"
              >
                <Wand2 className="w-4 h-4" />
                <span>Analyze &amp; Optimize Slip ({editableSlip.legs.length})</span>
              </button>
            </div>
          </div>

          {/* Right Editable Leg Cards */}
          <div className="lg:col-span-8 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-sport text-xl font-extrabold text-[#111214]">
                  Confirm Extracted Legs ({editableSlip.legs.length})
                </h2>
                <p className="text-xs text-[#7A7F87]">
                  Edit any misread team names or picks. Matched clubs route to Predictor ML; unmatched fixtures automatically use Gemini AI.
                </p>
              </div>

              <button
                type="button"
                onClick={addEmptyLeg}
                className="px-4 py-2.5 rounded-full bg-[#111214] hover:bg-[#D6FA3B] text-white hover:text-[#111214] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Leg</span>
              </button>
            </div>

            {editableSlip.legs.length === 0 ? (
              <div className="bg-white border border-[#EAECEF] rounded-[28px] p-8 text-center space-y-3 shadow-[0_6px_24px_rgba(17,18,20,0.04)]">
                <ShieldAlert className="w-8 h-8 text-amber-500 mx-auto" />
                <h3 className="font-sport text-base font-extrabold text-[#111214]">
                  No Legs in This Slip Yet
                </h3>
                <p className="text-xs text-[#7A7F87] max-w-md mx-auto">
                  The uploaded image returned zero selections, or all legs were removed. Upload a clearer screenshot or add a leg manually.
                </p>
                <div className="flex justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setStep('UPLOAD')}
                    className="px-4 py-2.5 rounded-full bg-[#F4F5F7] border border-[#EAECEF] text-xs font-bold text-[#111214] cursor-pointer"
                  >
                    Upload Another Image
                  </button>
                  <button
                    type="button"
                    onClick={addEmptyLeg}
                    className="px-4 py-2.5 rounded-full bg-[#D6FA3B] text-[#111214] text-xs font-black cursor-pointer"
                  >
                    + Add Leg Manually
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3.5">
                {editableSlip.legs.map((leg, idx) => {
                  const isLow = leg.confidence === 'low';
                  const mlCheck = findPredictorMatchForLeg(leg, matches, teams);

                  return (
                    <div
                      key={idx}
                      className={`rounded-3xl p-4 sm:p-5 space-y-4 border transition-colors shadow-[0_4px_16px_rgba(17,18,20,0.03)] ${
                        isLow
                          ? 'bg-amber-50 border-amber-300'
                          : 'bg-white border-[#EAECEF]'
                      }`}
                    >
                      {/* Top Card Bar */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-mono font-extrabold text-[#111214] tabular-nums">
                            Leg {idx + 1}
                          </span>
                          <span aria-hidden="true" className="text-[#CBD5E1]">
                            ·
                          </span>
                          {mlCheck.coveredByML ? (
                            <span className="text-emerald-700 font-bold">
                              Predictor ML:{' '}
                              {mlCheck.matchedMatch
                                ? `${mlCheck.matchedMatch.homeTeam} vs ${mlCheck.matchedMatch.awayTeam}`
                                : `${mlCheck.homeMatchedTeam?.name} vs ${mlCheck.awayMatchedTeam?.name}`}
                            </span>
                          ) : (
                            <span className="text-[#4B5563] font-semibold">
                              Off-Archive Game → Gemini AI Fallback
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          {isLow ? (
                            <button
                              type="button"
                              onClick={() => updateLegField(idx, 'confidence', 'high')}
                              className="px-3 py-1 rounded-full bg-amber-400 text-[#111214] font-mono text-[11px] font-extrabold flex items-center gap-1 cursor-pointer"
                              title="Click after verifying this leg's details"
                            >
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>Low Confidence · Mark Verified</span>
                            </button>
                          ) : (
                            <span className="text-emerald-600 font-mono text-[11px] font-bold flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Verified</span>
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() => removeLegAt(idx)}
                            aria-label={`Remove leg ${idx + 1}`}
                            className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Editable Fields */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div className="space-y-1">
                          <label className="text-[11px] text-[#7A7F87] font-bold block">
                            Home Team
                          </label>
                          <input
                            type="text"
                            list="predictor-team-names"
                            value={leg.home_team}
                            onChange={e => updateLegField(idx, 'home_team', e.target.value)}
                            placeholder="e.g. Arsenal"
                            className={`w-full px-3.5 py-2.5 rounded-xl bg-[#F4F5F7] border text-[#111214] font-semibold text-xs focus:outline-none ${
                              isLow
                                ? 'border-amber-400 focus:border-amber-600'
                                : 'border-[#EAECEF] focus:border-[#111214]'
                            }`}
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-[11px] text-[#7A7F87] font-bold block">
                            Away Team
                          </label>
                          <input
                            type="text"
                            list="predictor-team-names"
                            value={leg.away_team}
                            onChange={e => updateLegField(idx, 'away_team', e.target.value)}
                            placeholder="e.g. Chelsea"
                            className={`w-full px-3.5 py-2.5 rounded-xl bg-[#F4F5F7] border text-[#111214] font-semibold text-xs focus:outline-none ${
                              isLow
                                ? 'border-amber-400 focus:border-amber-600'
                                : 'border-[#EAECEF] focus:border-[#111214]'
                            }`}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
                        <div className="sm:col-span-5 space-y-1">
                          <label className="text-[11px] text-[#7A7F87] font-bold block">
                            Market
                          </label>
                          <input
                            type="text"
                            list={`market-presets-${idx}`}
                            value={leg.market}
                            onChange={e => updateLegField(idx, 'market', e.target.value)}
                            placeholder="e.g. 1X2, Double Chance, Over 2.5"
                            className="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F5F7] border border-[#EAECEF] text-[#111214] font-semibold text-xs focus:outline-none focus:border-[#111214]"
                          />
                          <datalist id={`market-presets-${idx}`}>
                            {MARKET_PRESETS.map(m => (
                              <option key={m} value={m} />
                            ))}
                          </datalist>
                        </div>

                        <div className="sm:col-span-4 space-y-1">
                          <label className="text-[11px] text-[#7A7F87] font-bold block">
                            Selection / Pick
                          </label>
                          <input
                            type="text"
                            value={leg.selection}
                            onChange={e => updateLegField(idx, 'selection', e.target.value)}
                            placeholder="e.g. Home, 1X, Over 1.5"
                            className="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F5F7] border border-[#EAECEF] text-[#111214] font-bold text-xs focus:outline-none focus:border-[#111214]"
                          />
                        </div>

                        <div className="sm:col-span-3 space-y-1">
                          <label className="text-[11px] text-[#7A7F87] font-bold block">
                            Odds
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="1.01"
                            value={leg.odds ?? ''}
                            onChange={e => {
                              const v = e.target.value ? parseFloat(e.target.value) : null;
                              updateLegField(
                                idx,
                                'odds',
                                v !== null && Number.isFinite(v) ? v : null
                              );
                            }}
                            placeholder="e.g. 1.85"
                            className="w-full px-3.5 py-2.5 rounded-xl bg-[#F4F5F7] border border-[#EAECEF] text-[#111214] font-mono font-bold text-xs focus:outline-none focus:border-[#111214]"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {editableSlip.legs.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setStep('UPLOAD')}
                  className="px-4 py-3 rounded-full bg-white hover:bg-[#F4F5F7] border border-[#EAECEF] text-xs font-bold text-[#111214] flex items-center gap-2 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back to Upload</span>
                </button>

                <button
                  type="button"
                  onClick={handleRunHybridOptimization}
                  className="flat-press min-h-[48px] px-6 py-3 rounded-full bg-[#D6FA3B] hover:bg-[#C8EE2B] text-[#111214] font-sport text-xs font-black uppercase tracking-wider flex items-center gap-2 cursor-pointer"
                >
                  <Wand2 className="w-4 h-4" />
                  <span>Analyze &amp; Optimize Slip</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== STEP 3: OPTIMIZATION REPORT ==================== */}
      {step === 'REPORT' && editableSlip && report && (
        <div className="space-y-6">
          {/* Async Search Grounding & Gemini Evaluation Skeleton Banner */}
          {(isEvaluatingMissing || isFetchingGrounding) && (
            <div
              className="bg-white border border-[#111214]/20 rounded-[28px] p-5 space-y-3 shadow-[0_6px_24px_rgba(17,18,20,0.04)]"
              aria-busy="true"
            >
              <div className="flex items-center gap-2.5 text-xs font-bold text-[#111214]">
                <Globe className="w-4 h-4 animate-pulse text-[#111214]" />
                <span>
                  {isFetchingGrounding && isEvaluatingMissing
                    ? `Verifying live team news, injuries, weather & H2H via Google Search across ${editableSlip.legs.length} legs...`
                    : isFetchingGrounding
                    ? `Fetching live Search Grounding (team/player news, weather, H2H) for ${report.mlCoveredCount} Predictor ML ${report.mlCoveredCount === 1 ? 'leg' : 'legs'}...`
                    : `Predictor ML evaluated ${report.mlCoveredCount} ${report.mlCoveredCount === 1 ? 'leg' : 'legs'} · Consulting Search-Grounded Gemini AI for ${report.unverifiedCount} off-archive ${report.unverifiedCount === 1 ? 'game' : 'games'}...`}
                </span>
              </div>
              <div className="h-2 w-full rounded-full overflow-hidden bg-[#ECEEF2]">
                <div className="h-full w-full skeleton-shimmer" />
              </div>
            </div>
          )}

          {(geminiError || groundingError) && (
            <div
              role="alert"
              className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <span className="leading-relaxed font-medium">
                  {[groundingError, geminiError].filter(Boolean).join(' · ')} (Predictor ML results for matched fixtures remain active below.)
                </span>
              </div>
              <button
                type="button"
                onClick={handleRunHybridOptimization}
                disabled={isEvaluatingMissing || isFetchingGrounding}
                className="px-3.5 py-2 rounded-full bg-[#D6FA3B] hover:bg-[#C8EE2B] text-[#111214] font-bold text-[11px] inline-flex items-center gap-1.5 cursor-pointer shrink-0 self-start sm:self-auto disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    isEvaluatingMissing || isFetchingGrounding ? 'animate-spin' : ''
                  }`}
                />
                <span>Retry AI Check</span>
              </button>
            </div>
          )}

          {/* Top Collaborative Verdict + Health Score Banner */}
          <section
            className={`rounded-[28px] p-5 sm:p-6 space-y-5 border shadow-[0_6px_24px_rgba(17,18,20,0.04)] ${
              report.verdict === 'CLEAR_PASS'
                ? 'bg-white border-emerald-300 ring-2 ring-[#22C55E]/15'
                : 'bg-white border-[#EAECEF]'
            }`}
          >
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  {report.verdict === 'CLEAR_PASS' ? (
                    <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#22C55E] text-white text-xs font-black uppercase tracking-wider">
                      <ShieldCheck className="w-4 h-4" />
                      <span>Clear Pass · High Win Chance</span>
                    </span>
                  ) : (
                    <span
                      className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-black uppercase tracking-wider ${
                        report.healthTier === 'Safe'
                          ? 'bg-[#22C55E] text-white'
                          : report.healthTier === 'Moderate Risk'
                          ? 'bg-amber-400 text-[#111214]'
                          : 'bg-[#EF4444] text-white'
                      }`}
                    >
                      <AlertTriangle className="w-4 h-4" />
                      <span>Slip Health: {report.healthTier}</span>
                    </span>
                  )}

                  <span className="font-mono text-sm font-extrabold text-[#111214] tabular-nums">
                    Score {report.healthScore}/100
                  </span>

                  <span className="text-xs text-[#7A7F87] font-mono">
                    {report.mlCoveredCount} Predictor ML · {report.geminiCoveredCount} Gemini AI · {report.groundedLegsCount} Search Grounded
                  </span>
                </div>

                <p className="text-xs sm:text-sm text-[#4B5563] max-w-2xl">
                  {report.healthSummary}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setStep('CONFIRM')}
                  className="min-h-[44px] px-4 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-[#EAECEF] border border-[#EAECEF] text-xs font-bold text-[#111214] flex items-center gap-2 cursor-pointer"
                >
                  <SlidersHorizontal className="w-4 h-4 text-[#111214]" />
                  <span>Edit Legs</span>
                </button>

                <button
                  type="button"
                  onClick={handleCopyOptimizedSummary}
                  className="flat-press min-h-[44px] px-5 py-2.5 rounded-full bg-[#D6FA3B] hover:bg-[#C8EE2B] text-[#111214] font-sport text-xs font-black uppercase tracking-wider flex items-center gap-2 cursor-pointer"
                >
                  {copiedOptimized ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span>Copied Optimized Slip!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>
                        {report.verdict === 'CLEAR_PASS'
                          ? 'Copy Verified Slip'
                          : 'Copy Optimized Slip'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-[#F0F1F4]">
              <div className="bg-[#F4F5F7] border border-[#EAECEF] rounded-2xl p-4">
                <span className="text-[11px] text-[#7A7F87] font-medium block">
                  {report.sameMatchCorrelatedCount > 0 ? 'Joint Hit Prob. (15×15)' : 'Uploaded Hit Prob.'}
                </span>
                <span className="font-sport text-xl font-black text-[#111214] font-mono tabular-nums mt-0.5 block">
                  {report.combinedWinProb !== null ? `${report.combinedWinProb}%` : '—'}
                </span>
                {report.sameMatchCorrelatedCount > 0 && report.naiveIndependentWinProb !== null && (
                  <span className="text-[10px] font-mono text-[#7A7F87] tabular-nums block mt-0.5">
                    Naive {report.naiveIndependentWinProb}%
                    {report.correlationDeltaPct !== null
                      ? ` (${report.correlationDeltaPct >= 0 ? '+' : ''}${report.correlationDeltaPct}%)`
                      : ''}
                  </span>
                )}
              </div>

              <div className="bg-[#F4F5F7] border border-[#EAECEF] rounded-2xl p-4">
                <span className="text-[11px] text-[#7A7F87] font-medium block">Ticket Odds</span>
                <span className="font-sport text-xl font-black text-emerald-600 font-mono tabular-nums mt-0.5 block">
                  {report.combinedOdds !== null ? `${report.combinedOdds.toFixed(2)}x` : 'N/A'}
                </span>
              </div>

              <div className="bg-[#F4F5F7] border border-[#EAECEF] rounded-2xl p-4">
                <span className="text-[11px] text-[#7A7F87] font-medium block">Weakest Legs</span>
                <span
                  className={`font-sport text-xl font-black font-mono tabular-nums mt-0.5 block ${
                    report.weakestLegs.length > 0 ? 'text-rose-600' : 'text-emerald-600'
                  }`}
                >
                  {report.weakestLegs.length}
                </span>
              </div>

              <div className="bg-[#F4F5F7] border border-[#EAECEF] rounded-2xl p-4">
                <span className="text-[11px] text-[#7A7F87] font-medium block">
                  {report.verdict === 'CLEAR_PASS' ? 'Final Verdict' : 'Better Slip Estimate'}
                </span>
                <span className="font-sport text-xl font-black text-[#111214] font-mono tabular-nums mt-0.5 block">
                  {report.verdict === 'CLEAR_PASS'
                    ? 'CLEAR PASS'
                    : report.optimizedCombinedWinProb !== null
                    ? `${report.optimizedCombinedWinProb}% (${report.optimizedHealthTier})`
                    : report.optimizedHealthTier}
                </span>
              </div>
            </div>

            {report.validationIssues.filter(i => i.code !== 'CROSS_MATCH_INDEPENDENCE').length > 0 && (
              <div className="rounded-2xl bg-[#F4F5F7] border border-[#EAECEF] p-3.5 space-y-1.5 text-xs">
                {report.validationIssues
                  .filter(i => i.code !== 'CROSS_MATCH_INDEPENDENCE')
                  .map((issue, idx) => (
                    <div
                      key={`${issue.code}_${idx}`}
                      className={`flex items-start gap-2 ${
                        issue.severity === 'error'
                          ? 'text-rose-700 font-semibold'
                          : issue.severity === 'warning'
                          ? 'text-amber-800'
                          : 'text-[#4B5563]'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{issue.message}</span>
                    </div>
                  ))}
                <p className="text-[11px] text-[#7A7F87] pt-1 border-t border-[#EAECEF]">
                  {report.independenceNote}
                </p>
              </div>
            )}
          </section>

          {/* Main 2-Column Report Body */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Weakest Legs & Recommended Changes Column */}
            <div className="lg:col-span-6 space-y-5">
              {/* Weakest Legs Card */}
              <div className="bg-white border border-[#EAECEF] rounded-[28px] p-5 space-y-3.5 shadow-[0_6px_24px_rgba(17,18,20,0.04)]">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-sport text-lg font-extrabold text-[#111214] flex items-center gap-2">
                    {report.verdict === 'CLEAR_PASS' ? (
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <AlertTriangle
                        className={`w-4 h-4 ${
                          report.weakestLegs.length > 0 ? 'text-rose-500' : 'text-emerald-600'
                        }`}
                      />
                    )}
                    <span>Weakest Legs Check</span>
                  </h2>
                  <span className="font-mono text-xs text-[#7A7F87] tabular-nums">
                    {report.weakestLegs.length} flagged
                  </span>
                </div>

                {report.weakestLegs.length === 0 ? (
                  <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-xs text-emerald-900 flex items-center gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="font-medium">
                      Clear pass: zero weak or contradicting legs found across Predictor ML and Gemini AI.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {report.weakestLegs.map(item => (
                      <div
                        key={`weak_${item.index}`}
                        className="rounded-2xl bg-rose-50/70 border border-rose-200 p-4 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-sport font-extrabold text-[#111214]">
                            Leg {item.index + 1}:{' '}
                            {item.leg.away_team
                              ? `${item.leg.home_team} vs ${item.leg.away_team}`
                              : item.leg.home_team}
                          </span>
                          <span className="font-mono font-bold text-rose-600 tabular-nums shrink-0">
                            {item.modelProb !== null
                              ? `${item.modelProb}% win prob`
                              : item.leg.odds
                              ? `@${item.leg.odds.toFixed(2)}`
                              : 'High Risk'}
                          </span>
                        </div>

                        <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-rose-600">
                          Flagged by{' '}
                          {item.analysisSource === 'PREDICTOR_ML'
                            ? 'Predictor ML'
                            : item.analysisSource === 'GEMINI_AI'
                            ? 'Gemini AI (Off-Archive)'
                            : 'Odds Variance Check'}
                        </div>

                        <p className="text-xs text-rose-900 leading-relaxed">
                          {item.weakReason}
                        </p>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-rose-200 text-[11px]">
                          <span className="text-[#4B5563]">
                            Your Pick:{' '}
                            <strong className="text-[#111214]">
                              {item.leg.market} · {item.leg.selection}
                            </strong>
                          </span>
                          {item.modelTopPick && (
                            <span className="text-emerald-700 font-bold">
                              Top Pick: {item.modelTopPick.label} ({item.modelTopPick.prob}%)
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recommended Changes Card */}
              <div className="bg-white border border-[#EAECEF] rounded-[28px] p-5 space-y-3.5 shadow-[0_6px_24px_rgba(17,18,20,0.04)]">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-sport text-lg font-extrabold text-[#111214] flex items-center gap-2">
                    <Wand2 className="w-4 h-4 text-[#111214]" />
                    <span>
                      {report.verdict === 'CLEAR_PASS'
                        ? 'Joint Verdict'
                        : 'Recommended Better Slip Changes'}
                    </span>
                  </h2>

                  {report.recommendedChangesCount > 0 && (
                    <button
                      type="button"
                      onClick={applyAllRecommendations}
                      className="px-3.5 py-1.5 rounded-full bg-[#D6FA3B] hover:bg-[#C8EE2B] text-[#111214] text-[11px] font-black uppercase tracking-wider cursor-pointer"
                    >
                      Apply All ({report.recommendedChangesCount})
                    </button>
                  )}
                </div>

                {report.verdict === 'CLEAR_PASS' ? (
                  <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-xs text-emerald-900 flex items-start gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span className="font-medium">
                      Clear Pass granted—no swaps or removals needed. Your uploaded slip meets our high win-probability threshold and is ready to play as-is.
                    </span>
                  </div>
                ) : report.recommendedChangesCount === 0 ? (
                  <div className="rounded-2xl bg-[#F4F5F7] border border-[#EAECEF] p-4 text-xs text-[#4B5563] flex items-center gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-[#111214] shrink-0" />
                    <span>
                      No further automated leg swaps found. Copy your slip summary or adjust picks in Edit Legs.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {report.legAnalyses
                      .filter(item => item.recommendedAction !== null)
                      .map(item => {
                        const action = item.recommendedAction!;
                        return (
                          <div
                            key={`rec_${item.index}`}
                            className="rounded-2xl bg-[#F4F5F7] border border-[#EAECEF] p-4 space-y-2.5"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="space-y-1 min-w-0">
                                <div className="text-[11px] font-mono text-[#7A7F87]">
                                  Leg {item.index + 1} ·{' '}
                                  {item.analysisSource === 'PREDICTOR_ML'
                                    ? 'Predictor ML'
                                    : 'Gemini AI'}{' '}
                                  · {item.leg.home_team} vs {item.leg.away_team}
                                </div>
                                <div className="font-sport text-sm font-extrabold text-[#111214]">
                                  {action.title}
                                </div>
                                <p className="text-xs text-[#4B5563] leading-relaxed">
                                  {action.rationale}
                                </p>
                              </div>

                              <button
                                type="button"
                                onClick={() => applyRecommendedSwap(item.index)}
                                className={`shrink-0 px-3.5 py-2 rounded-full text-[11px] font-black uppercase tracking-wider cursor-pointer transition-colors ${
                                  action.type === 'REMOVE'
                                    ? 'bg-rose-50 hover:bg-[#EF4444] hover:text-white text-rose-700 border border-rose-200'
                                    : 'bg-[#111214] hover:bg-[#D6FA3B] hover:text-[#111214] text-white'
                                }`}
                              >
                                {action.type === 'REMOVE' ? 'Remove' : 'Apply Swap'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Full Leg Comparison + Copy Optimized Summary */}
            <div className="lg:col-span-6 space-y-5">
              {/* Leg-by-Leg Prediction Comparison */}
              <div className="bg-white border border-[#EAECEF] rounded-[28px] p-5 space-y-3.5 shadow-[0_6px_24px_rgba(17,18,20,0.04)]">
                <h2 className="font-sport text-lg font-extrabold text-[#111214]">
                  Hybrid Prediction Breakdown
                </h2>

                <div className="space-y-3">
                  {report.legAnalyses.map(item => (
                    <article
                      key={`full_${item.index}`}
                      className={`rounded-2xl p-4 border space-y-2.5 ${
                        item.isWeakLeg
                          ? 'bg-rose-50/40 border-rose-200'
                          : 'bg-[#F8F9FB] border-[#EAECEF]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#7A7F87]">
                        <span>
                          Leg {item.index + 1} · {item.leg.market}
                          {item.matchedMatch ? ` · ${item.matchedMatch.league}` : ''}
                        </span>
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-mono text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                              item.analysisSource === 'PREDICTOR_ML'
                                ? 'bg-[#111214] text-[#D6FA3B]'
                                : item.analysisSource === 'GEMINI_AI'
                                ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                : 'bg-[#EAECEF] text-[#7A7F87]'
                            }`}
                          >
                            {item.analysisSource === 'PREDICTOR_ML'
                              ? 'Predictor ML'
                              : item.analysisSource === 'GEMINI_AI'
                              ? 'Gemini AI'
                              : 'Pending'}
                          </span>
                          <span className="font-mono font-bold text-[#111214] tabular-nums">
                            {item.leg.odds !== null ? `@${item.leg.odds.toFixed(2)}` : 'Odds N/A'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <ClubCrest name={item.leg.home_team} size="sm" variant="home" />
                          <span className="font-sport text-sm sm:text-base font-extrabold text-[#111214] truncate">
                            {item.leg.away_team
                              ? `${item.leg.home_team} vs ${item.leg.away_team}`
                              : item.leg.home_team}
                          </span>
                          {item.leg.away_team && (
                            <ClubCrest name={item.leg.away_team} size="sm" variant="away" />
                          )}
                        </div>

                        <span className="text-xs font-extrabold text-[#111214] bg-[#D6FA3B] px-2.5 py-0.5 rounded-full shrink-0">
                          {item.leg.selection}
                        </span>
                      </div>

                      {item.sourceReasoning && (
                        <p className="text-[11px] text-[#7A7F87] leading-relaxed">
                          {item.sourceReasoning}
                        </p>
                      )}

                      {item.liveGrounding && (
                        <div className="rounded-xl bg-white border border-[#EAECEF] p-3 space-y-2 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 font-bold text-[#111214]">
                              <Globe className="w-3.5 h-3.5 text-[#111214]" />
                              <span>Live Google Search Context (30% Weight)</span>
                            </div>

                            <div className="flex items-center gap-2 font-mono text-[10px]">
                              <span
                                className={`px-2 py-0.5 rounded-full font-extrabold uppercase ${
                                  item.liveGrounding.verdict === 'value'
                                    ? 'bg-[#22C55E] text-white'
                                    : item.liveGrounding.verdict === 'avoid'
                                    ? 'bg-[#EF4444] text-white'
                                    : 'bg-amber-400 text-[#111214]'
                                }`}
                              >
                                {item.liveGrounding.verdict}
                              </span>
                              <span className="text-[#7A7F87] uppercase">
                                {item.liveGrounding.confidence} conf.
                              </span>
                            </div>
                          </div>

                          <p className="text-[#4B5563] leading-relaxed">
                            {item.liveGrounding.grounding_summary}
                          </p>

                          {item.liveGrounding.hasLiveInfo && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[10.5px]">
                              <div className="bg-[#F4F5F7] border border-[#EAECEF] rounded-lg p-2">
                                <span className="text-[#7A7F87] font-bold block">
                                  Team News &amp; Lineups
                                </span>
                                <span className="text-[#111214]">
                                  {item.liveGrounding.team_news}
                                </span>
                              </div>
                              <div className="bg-[#F4F5F7] border border-[#EAECEF] rounded-lg p-2">
                                <span className="text-[#7A7F87] font-bold block">
                                  Player News
                                </span>
                                <span className="text-[#111214]">
                                  {item.liveGrounding.player_news}
                                </span>
                              </div>
                              <div className="bg-[#F4F5F7] border border-[#EAECEF] rounded-lg p-2">
                                <span className="text-[#7A7F87] font-bold block">
                                  Weather &amp; Conditions
                                </span>
                                <span className="text-[#111214]">
                                  {item.liveGrounding.match_conditions}
                                </span>
                              </div>
                              <div className="bg-[#F4F5F7] border border-[#EAECEF] rounded-lg p-2">
                                <span className="text-[#7A7F87] font-bold block">
                                  Head-to-Head Context
                                </span>
                                <span className="text-[#111214]">
                                  {item.liveGrounding.h2h_analysis}
                                </span>
                              </div>
                            </div>
                          )}

                          {item.liveGrounding.risk_factors.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {item.liveGrounding.risk_factors.map((rf, rfIdx) => (
                                <span
                                  key={rfIdx}
                                  className="px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-[10px] text-rose-700 font-medium"
                                >
                                  {rf}
                                </span>
                              ))}
                            </div>
                          )}

                          {item.liveGrounding.sources.length > 0 && (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 border-t border-[#F0F1F4] text-[10px]">
                              <span className="text-[#9CA3AF] font-mono uppercase">Sources:</span>
                              {item.liveGrounding.sources.slice(0, 4).map((src, sIdx) => (
                                <a
                                  key={sIdx}
                                  href={src.uri}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[#111214] font-semibold hover:underline truncate max-w-[200px]"
                                  title={src.title}
                                >
                                  <span className="truncate">{src.title}</span>
                                  <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      <div className="pt-2 border-t border-[#EAECEF] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                        {item.modelProb !== null ? (
                          <div className="flex flex-wrap items-center gap-3">
                            {item.mlBaseProb !== null &&
                            item.liveGrounding?.hasLiveInfo &&
                            item.mlBaseProb !== item.modelProb ? (
                              <span className="text-[#4B5563]">
                                Win Prob:{' '}
                                <span className="text-[#7A7F87]">{item.mlBaseProb}% ML</span>{' '}
                                <span className="text-[#111214]">→</span>{' '}
                                <strong className="text-[#111214]">{item.modelProb}% Adj</strong>
                              </span>
                            ) : (
                              <span className="text-[#4B5563]">
                                Win Prob: <strong className="text-[#111214]">{item.modelProb}%</strong>
                              </span>
                            )}
                            {item.fairOdds !== null && (
                              <span className="text-[#7A7F87]">
                                Fair: @{item.fairOdds.toFixed(2)}
                              </span>
                            )}
                            {item.evPercent !== null && (
                              <span
                                className={
                                  item.evPercent >= 0 ? 'text-emerald-600 font-bold' : 'text-rose-600 font-bold'
                                }
                              >
                                EV {item.evPercent > 0 ? '+' : ''}
                                {item.evPercent}%
                              </span>
                            )}
                            {item.expectedGoals && (
                              <span className="text-[#7A7F87]">
                                λ {item.expectedGoals.home}–{item.expectedGoals.away}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[#9CA3AF]">
                            {isEvaluatingMissing
                              ? 'Evaluating off-archive fixture with Gemini AI...'
                              : 'Awaiting evaluation'}
                          </span>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </div>

              {/* Copy Optimized / Verified Slip Summary Card */}
              <div className="bg-white border border-[#EAECEF] rounded-[28px] p-5 space-y-3.5 shadow-[0_6px_24px_rgba(17,18,20,0.04)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-sport text-base font-extrabold text-[#111214]">
                    {report.verdict === 'CLEAR_PASS'
                      ? 'Verified Clear-Pass Slip Summary'
                      : 'Better Slip Summary'}
                  </h2>
                  <button
                    type="button"
                    onClick={handleCopyOptimizedSummary}
                    className="px-3.5 py-2 rounded-full bg-[#D6FA3B] hover:bg-[#C8EE2B] text-[#111214] text-xs font-black flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedOptimized ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>
                          {report.verdict === 'CLEAR_PASS'
                            ? 'Copy Verified Slip'
                            : 'Copy Optimized Slip'}
                        </span>
                      </>
                    )}
                  </button>
                </div>

                <pre className="p-4 rounded-2xl bg-[#F4F5F7] border border-[#EAECEF] text-xs font-mono text-[#111214] whitespace-pre-wrap leading-relaxed overflow-x-auto">
                  {report.optimizedSummaryText}
                </pre>

                {importableCurrentCount > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => handleLoadIntoSlipBuilder(true)}
                      className="flat-press py-3 px-4 rounded-full bg-[#D6FA3B] hover:bg-[#C8EE2B] text-[#111214] font-sport text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>
                        {report.verdict === 'CLEAR_PASS'
                          ? 'Load Verified Slip in Builder'
                          : 'Load Better Slip in Builder'}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleLoadIntoSlipBuilder(false)}
                      className="py-3 px-4 rounded-full bg-[#111214] hover:bg-[#232529] text-xs font-bold text-white flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>Load Original Matched Legs</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Raw Structured JSON Output Drawer */}
              <div className="bg-white border border-[#EAECEF] rounded-2xl overflow-hidden shadow-[0_4px_16px_rgba(17,18,20,0.03)]">
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowRawJson(v => !v)}
                    className="flex items-center gap-2 text-xs font-bold text-[#111214] cursor-pointer"
                  >
                    {showRawJson ? (
                      <ChevronUp className="w-4 h-4 text-[#111214]" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#111214]" />
                    )}
                    <span>Parsed Slip JSON</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyJson}
                    className="px-3 py-1.5 rounded-full bg-[#F4F5F7] hover:bg-[#EAECEF] border border-[#EAECEF] text-[11px] font-bold text-[#111214] flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedJson ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#7A7F87]" />
                        <span>Copy JSON</span>
                      </>
                    )}
                  </button>
                </div>

                {showRawJson && (
                  <pre className="p-4 pt-2 border-t border-[#F0F1F4] text-[11px] font-mono text-[#111214] bg-[#F8F9FB] overflow-x-auto leading-relaxed">
                    {JSON.stringify(editableSlip, null, 2)}
                  </pre>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

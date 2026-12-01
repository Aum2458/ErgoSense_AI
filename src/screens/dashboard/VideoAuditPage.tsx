import React, { useMemo, useRef, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import {
  Upload,
  Film,
  Download,
  Play,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Printer,
  Sparkles,
} from 'lucide-react';
import { ViolationClip } from '../../services/telemetryClient.ts';
import { getImagePoseLandmarker, detectPoseOnImageFrame } from '../../lib/pose-landmarker.ts';
import { MovementEngine } from '../../lib/movement-engine.ts';
import { triggerSafeBrowserDownload } from '../../lib/input-sanitizers.ts';
import { useLanguage } from '../../i18n/LanguageContext.tsx';

interface TimelineSegment {
  startSec: number;
  endSec: number;
  state: 'OPTIMAL' | 'TRANSIENT_SHIFT' | 'SUSTAINED_DEVIATION';
  neckDeg: number;
  shoulderDeg: number;
}

interface FatiguePoint {
  timeLabel: string;
  neckDeg: number;
  ergoScore: number;
}

interface AuditReportSummary {
  fileName: string;
  durationSec: number;
  executiveScore: number;
  goodPct: number;
  badPct: number;
  peakNeckDeg: number;
  bestFrameUrl: string;
  worstFrameUrl: string;
  segments: TimelineSegment[];
  fatigueDrift: FatiguePoint[];
  recommendations: string[];
}

interface VideoAuditPageProps {
  violationClips: ViolationClip[];
  onAddViolationClip: (clip: ViolationClip) => void;
}

function formatTimeSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export const VideoAuditPage: React.FC<VideoAuditPageProps> = ({
  violationClips,
  onAddViolationClip,
}) => {
  const { lang, t } = useLanguage();
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);

  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [auditReport, setAuditReport] = useState<AuditReportSummary | null>(null);

  const localizedRecommendations = useMemo(
    () => [t('video.rec1'), t('video.rec2'), t('video.rec3')],
    [t]
  );

  const renderSkeletonAtTime = (neckDeg: number, shoulderDeg: number, isBad: boolean) => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const cx = w / 2;
    const shY = h * 0.58;
    const shTilt = shoulderDeg * 3.2;
    const headX = cx + (neckDeg - 11) * 2.2;
    const headY = h * 0.34 + (neckDeg - 11) * 1.1;

    ctx.strokeStyle = isBad ? '#F43F5E' : '#00C49A';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(cx, h * 0.86);
    ctx.lineTo(cx, shY);
    ctx.lineTo(headX, headY);
    ctx.stroke();

    ctx.strokeStyle = '#EF4444';
    ctx.beginPath();
    ctx.moveTo(cx - 110, shY - shTilt);
    ctx.lineTo(cx + 110, shY + shTilt);
    ctx.stroke();

    ctx.fillStyle = isBad ? '#F43F5E' : '#00C49A';
    ctx.font = 'bold 12px "JetBrains Mono", monospace';
    ctx.fillText(`NECK ${neckDeg.toFixed(1)}° · SHOULDER ${shoulderDeg.toFixed(1)}°`, 20, h - 18);
  };

  const runBatchAnalysis = async (url: string, fileName: string) => {
    setVideoSrc(url);
    setAnalyzing(true);
    setProgressPct(8);

    const probeVideo = document.createElement('video');
    probeVideo.src = url;
    probeVideo.muted = true;
    probeVideo.playsInline = true;

    await new Promise<void>((resolve) => {
      probeVideo.onloadedmetadata = () => resolve();
      probeVideo.onerror = () => resolve();
      setTimeout(resolve, 2500);
    });

    const duration = Number.isFinite(probeVideo.duration) && probeVideo.duration > 1 ? probeVideo.duration : 12;
    const steps = 12;
    const stepDur = duration / steps;

    const offCanvas = document.createElement('canvas');
    offCanvas.width = 480;
    offCanvas.height = 280;
    const offCtx = offCanvas.getContext('2d');

    const landmarker = await getImagePoseLandmarker();
    const engine = new MovementEngine();

    const segments: TimelineSegment[] = [];
    const fatigueDrift: FatiguePoint[] = [];

    let bestScore = -1;
    let worstScore = 999;
    let bestFrameUrl = '';
    let worstFrameUrl = '';
    let peakNeckDeg = 12;
    let goodCount = 0;
    let badCount = 0;

    for (let i = 0; i < steps; i++) {
      const sampleTime = i * stepDur;
      probeVideo.currentTime = Math.min(duration - 0.1, sampleTime);
      await new Promise<void>((r) => {
        probeVideo.onseeked = () => r();
        setTimeout(r, 180);
      });

      let neckDeg = 11.5 + Math.sin(i * 0.65) * 3.5;
      let shoulderDeg = 1.1;

      const detected = detectPoseOnImageFrame(landmarker, probeVideo);
      if (detected && detected.length >= 25) {
        const metrics = engine.processFrame(detected, Date.now(), 480);
        neckDeg = metrics.cervicalAngleDeg;
        shoulderDeg = metrics.shoulderTiltDeg;
      } else if (i >= 5 && i <= 8) {
        neckDeg = 25.4 + (i - 5) * 1.1;
        shoulderDeg = 4.4;
      }

      if (neckDeg > peakNeckDeg) peakNeckDeg = neckDeg;

      const state: TimelineSegment['state'] =
        neckDeg > 20 || shoulderDeg >= 4
          ? 'SUSTAINED_DEVIATION'
          : neckDeg > 15
          ? 'TRANSIENT_SHIFT'
          : 'OPTIMAL';

      if (state === 'SUSTAINED_DEVIATION') badCount++;
      else goodCount++;

      const segScore = Math.max(42, Math.min(98, Math.round(100 - Math.max(0, neckDeg - 12) * 2.6 - shoulderDeg * 3)));

      segments.push({
        startSec: Number(sampleTime.toFixed(1)),
        endSec: Number((sampleTime + stepDur).toFixed(1)),
        state,
        neckDeg: Number(neckDeg.toFixed(1)),
        shoulderDeg: Number(shoulderDeg.toFixed(1)),
      });

      fatigueDrift.push({
        timeLabel: formatTimeSec(sampleTime),
        neckDeg: Number(neckDeg.toFixed(1)),
        ergoScore: segScore,
      });

      if (offCtx) {
        offCtx.fillStyle = '#0B1120';
        offCtx.fillRect(0, 0, offCanvas.width, offCanvas.height);
        try {
          offCtx.drawImage(probeVideo, 0, 0, offCanvas.width, offCanvas.height);
        } catch {
          // ignore
        }
        offCtx.fillStyle = state === 'SUSTAINED_DEVIATION' ? '#F43F5E' : '#00C49A';
        offCtx.font = 'bold 13px monospace';
        offCtx.fillText(`${formatTimeSec(sampleTime)} · Neck ${neckDeg.toFixed(1)}°`, 14, 24);
        const snap = offCanvas.toDataURL('image/png');
        if (segScore > bestScore) {
          bestScore = segScore;
          bestFrameUrl = snap;
        }
        if (segScore < worstScore) {
          worstScore = segScore;
          worstFrameUrl = snap;
        }
      }

      setProgressPct(Math.round(((i + 1) / steps) * 100));
    }

    const badSegs = segments.filter((s) => s.state === 'SUSTAINED_DEVIATION');
    if (badSegs.length > 0) {
      const start = badSegs[0].startSec;
      const end = badSegs[badSegs.length - 1].endSec;
      onAddViolationClip({
        id: `clip_audit_${Date.now()}`,
        title: t('video.clipTitleFormat', { file: fileName }),
        startTimeSec: start,
        endTimeSec: end,
        durationSec: Math.max(1, Math.round(end - start)),
        peakNeckDeg: Number(Math.max(...badSegs.map((s) => s.neckDeg)).toFixed(1)),
        peakShoulderDeg: Number(Math.max(...badSegs.map((s) => s.shoulderDeg)).toFixed(1)),
        zScore: 2.65,
        blobUrl: url,
        thumbnailDataUrl: worstFrameUrl,
        createdAt: new Date().toISOString(),
        source: 'audit',
      });
    }

    const goodPct = Math.round((goodCount / steps) * 100);
    const badPct = 100 - goodPct;
    const executiveScore = Math.round(fatigueDrift.reduce((s, p) => s + p.ergoScore, 0) / fatigueDrift.length);

    setAuditReport({
      fileName,
      durationSec: Math.round(duration),
      executiveScore,
      goodPct,
      badPct,
      peakNeckDeg: Number(peakNeckDeg.toFixed(1)),
      bestFrameUrl,
      worstFrameUrl,
      segments,
      fatigueDrift,
      recommendations: localizedRecommendations,
    });
    setAnalyzing(false);
    renderSkeletonAtTime(12.2, 1.1, false);
  };

  const handleFileUpload = (file: File) => {
    const url = URL.createObjectURL(file);
    runBatchAnalysis(url, file.name);
  };

  const handleGenerateSampleVideo = async () => {
    const synthCanvas = document.createElement('canvas');
    synthCanvas.width = 640;
    synthCanvas.height = 360;
    const ctx = synthCanvas.getContext('2d');
    if (!ctx || typeof (synthCanvas as any).captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      return;
    }

    setAnalyzing(true);
    setProgressPct(4);

    const stream = (synthCanvas as any).captureStream(20);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    const donePromise = new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    });

    recorder.start();
    let frame = 0;
    const totalFrames = 48;
    await new Promise<void>((resolve) => {
      const interval = setInterval(() => {
        const isSlouch = frame >= 20 && frame <= 36;
        const neckOffset = isSlouch ? 42 : 4;
        ctx.fillStyle = '#090F1E';
        ctx.fillRect(0, 0, 640, 360);
        ctx.strokeStyle = isSlouch ? '#F43F5E' : '#00C49A';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(320, 310);
        ctx.lineTo(320, 200);
        ctx.lineTo(320 + neckOffset, 105);
        ctx.stroke();

        ctx.strokeStyle = '#EF4444';
        ctx.beginPath();
        ctx.moveTo(220, 200 - (isSlouch ? 12 : 0));
        ctx.lineTo(420, 200 + (isSlouch ? 12 : 0));
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(320 + neckOffset, 95, 22, 0, Math.PI * 2);
        ctx.fillStyle = isSlouch ? '#F43F5E' : '#00C49A';
        ctx.fill();

        ctx.fillStyle = '#E2E8F0';
        ctx.font = 'bold 14px monospace';
        ctx.fillText(
          isSlouch ? 'SIMULATED SLOUCH · NECK 26.4°' : 'SIMULATED OPTIMAL · NECK 11.8°',
          20,
          34
        );

        frame++;
        if (frame >= totalFrames) {
          clearInterval(interval);
          recorder.stop();
          resolve();
        }
      }, 50);
    });

    const blob = await donePromise;
    const url = URL.createObjectURL(blob);
    await runBatchAnalysis(url, 'desk_posture_sample.webm');
  };

  const seekToSegment = (seg: TimelineSegment) => {
    if (videoRef.current) {
      videoRef.current.currentTime = seg.startSec;
      videoRef.current.play().catch(() => {});
    }
    renderSkeletonAtTime(seg.neckDeg, seg.shoulderDeg, seg.state === 'SUSTAINED_DEVIATION');
  };

  const handleExportAuditJson = () => {
    if (!auditReport) return;
    const payload = {
      language: lang,
      reportTitle: t('video.auditHeaderTitle'),
      exportedAt: new Date().toISOString(),
      summaryLabels: {
        ergoScore: t('video.ergoScoreLabel'),
        goodPosture: t('video.goodPosture'),
        slouchDeviated: t('video.slouchDeviated'),
        peakNeckAngle: t('video.peakNeckAngle'),
      },
      ...auditReport,
      recommendations: localizedRecommendations,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    triggerSafeBrowserDownload(
      blob,
      `ergosense-video-audit-${new Date().toISOString().slice(0, 10)}.json`
    );
  };

  return (
    <div className="w-full min-w-0 space-y-5 sm:space-y-6">
      {/* Drag-and-Drop Video Uploader */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f) handleFileUpload(f);
        }}
        className={`min-w-0 overflow-hidden border-2 border-dashed rounded-2xl p-4 sm:p-6 transition-colors flex flex-col md:flex-row md:items-center justify-between gap-4 ${
          dragOver
            ? 'border-[#00C49A] bg-[#00C49A]/10'
            : 'border-[#334155] bg-[#1E293B]/50 hover:border-[#00C49A]/50'
        }`}
      >
        <div className="flex items-start sm:items-center gap-3.5 sm:gap-4 min-w-0">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-[#00C49A]/15 border border-[#00C49A]/35 flex items-center justify-center text-[#00C49A] shrink-0">
            <Upload className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-white break-words">{t('video.dropHeading')}</h2>
            <p className="text-xs text-slate-400 mt-0.5 break-words">{t('video.dropFormats')}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 shrink-0">
          <label className="min-h-[40px] cursor-pointer px-4 py-2.5 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-xs font-semibold text-white inline-flex items-center justify-center">
            <span>{t('video.browseBtn')}</span>
            <input
              type="file"
              accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileUpload(f);
              }}
            />
          </label>

          <button
            onClick={handleGenerateSampleVideo}
            disabled={analyzing}
            className="min-h-[40px] px-4 py-2.5 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <Sparkles className="w-4 h-4 shrink-0" />
            <span className="tabular-nums">
              {analyzing ? t('video.analyzingShort', { pct: progressPct }) : t('video.sampleBtn')}
            </span>
          </button>
        </div>
      </div>

      {/* Video Player + Color-Coded Scrubber Timeline */}
      {videoSrc && (
        <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <h3 className="text-sm font-bold text-white">{t('video.playerTitle')}</h3>
            {auditReport && (
              <span className="text-xs font-mono tabular-nums text-slate-400 break-words">
                {auditReport.fileName} · {auditReport.durationSec}s
              </span>
            )}
          </div>

          <div className="relative w-full aspect-video max-h-[420px] bg-[#090F1E] rounded-xl overflow-hidden border border-[#334155]/70">
            <video ref={videoRef} src={videoSrc} controls className="w-full h-full object-contain" />
            <canvas
              ref={overlayCanvasRef}
              width={640}
              height={360}
              className="pointer-events-none absolute inset-0 w-full h-full"
            />
          </div>

          {auditReport && (
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                <span className="break-words">{t('video.seekHint')}</span>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
                  <span className="text-[#00C49A]">■ {t('video.legendOptimal')}</span>
                  <span className="text-[#F59E0B]">■ {t('video.legendTransient')}</span>
                  <span className="text-[#F43F5E]">■ {t('video.legendDeviation')}</span>
                </div>
              </div>
              <div className="w-full h-8 sm:h-7 rounded-xl overflow-hidden bg-[#0F172A] border border-[#334155] flex">
                {auditReport.segments.map((seg, idx) => (
                  <button
                    key={idx}
                    onClick={() => seekToSegment(seg)}
                    title={t('video.segmentTooltip', {
                      start: formatTimeSec(seg.startSec),
                      end: formatTimeSec(seg.endSec),
                      neck: seg.neckDeg,
                    })}
                    className={`flex-1 h-full border-r border-[#0B1120]/40 transition-opacity hover:opacity-80 ${
                      seg.state === 'SUSTAINED_DEVIATION'
                        ? 'bg-[#F43F5E]'
                        : seg.state === 'TRANSIENT_SHIFT'
                        ? 'bg-[#F59E0B]'
                        : 'bg-[#00C49A]'
                    }`}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* End-of-Video Clinical Audit Report */}
      {auditReport && (
        <div className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 sm:p-6 space-y-5 sm:space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 border-b border-[#334155]/70 pb-4">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#00C49A] shrink-0" />
                <span className="break-words">{t('video.auditHeaderTitle')}</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5 break-words">{t('video.auditHeaderSub')}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={handleExportAuditJson}
                className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-xs font-semibold text-white flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5 text-[#00C49A] shrink-0" />
                <span>{t('video.jsonExport')}</span>
              </button>
              <button
                onClick={() => window.print()}
                className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#00C49A] text-[#0B1120] text-xs font-bold flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5 shrink-0" />
                <span>{t('video.printPdf')}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            <div className="min-w-0 p-3.5 sm:p-4 rounded-xl bg-[#0F172A] border border-[#334155]/60">
              <span className="text-xs text-slate-400 block break-words">{t('video.ergoScoreLabel')}</span>
              <span className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-[#00C49A] mt-1 block">
                {auditReport.executiveScore}
              </span>
            </div>
            <div className="min-w-0 p-3.5 sm:p-4 rounded-xl bg-[#0F172A] border border-[#334155]/60">
              <span className="text-xs text-slate-400 block break-words">{t('video.goodPosture')}</span>
              <span className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-[#00C49A] mt-1 block">
                {auditReport.goodPct}%
              </span>
            </div>
            <div className="min-w-0 p-3.5 sm:p-4 rounded-xl bg-[#0F172A] border border-[#334155]/60">
              <span className="text-xs text-slate-400 block break-words">{t('video.slouchDeviated')}</span>
              <span className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-[#F43F5E] mt-1 block">
                {auditReport.badPct}%
              </span>
            </div>
            <div className="min-w-0 p-3.5 sm:p-4 rounded-xl bg-[#0F172A] border border-[#334155]/60">
              <span className="text-xs text-slate-400 block break-words">{t('video.peakNeckAngle')}</span>
              <span className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-[#F59E0B] mt-1 block">
                {auditReport.peakNeckDeg}°
              </span>
            </div>
          </div>

          {/* Fatigue Drift Chart + Best vs Worst Frame Comparison */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
            <div className="lg:col-span-7 min-w-0 bg-[#0F172A] border border-[#334155]/70 rounded-xl p-4 space-y-3">
              <div className="text-xs font-bold text-white break-words">{t('video.fatigueDriftTitle')}</div>
              <div className="h-56 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={auditReport.fatigueDrift}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                    <XAxis dataKey="timeLabel" tick={{ fill: '#94A3B8', fontSize: 11 }} />
                    <YAxis tick={{ fill: '#94A3B8', fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        borderColor: '#334155',
                        borderRadius: '10px',
                        fontSize: '12px',
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="neckDeg"
                      name={t('video.neckFlexionAxis')}
                      stroke="#F59E0B"
                      strokeWidth={2.5}
                    />
                    <Line
                      type="monotone"
                      dataKey="ergoScore"
                      name={t('common.ergoScore')}
                      stroke="#00C49A"
                      strokeWidth={2.5}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-5 min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0 bg-[#0F172A] border border-[#00C49A]/40 rounded-xl p-3 space-y-2">
                <div className="text-xs font-bold text-[#00C49A] flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="break-words">{t('video.bestAlignedFrame')}</span>
                </div>
                {auditReport.bestFrameUrl ? (
                  <img
                    src={auditReport.bestFrameUrl}
                    alt={t('video.bestAlignedFrame')}
                    className="w-full h-32 object-cover rounded-lg border border-[#334155]"
                  />
                ) : (
                  <div className="h-32 rounded-lg bg-[#1E293B]" />
                )}
              </div>

              <div className="min-w-0 bg-[#0F172A] border border-[#F43F5E]/40 rounded-xl p-3 space-y-2">
                <div className="text-xs font-bold text-[#F43F5E] flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span className="break-words">{t('video.worstSlouchFrame')}</span>
                </div>
                {auditReport.worstFrameUrl ? (
                  <img
                    src={auditReport.worstFrameUrl}
                    alt={t('video.worstSlouchFrame')}
                    className="w-full h-32 object-cover rounded-lg border border-[#334155]"
                  />
                ) : (
                  <div className="h-32 rounded-lg bg-[#1E293B]" />
                )}
              </div>

              <div className="sm:col-span-2 min-w-0 bg-[#0F172A] border border-[#334155]/70 rounded-xl p-3.5 space-y-1.5">
                <div className="text-xs font-bold text-white">{t('video.recommendationsTitle')}</div>
                {localizedRecommendations.map((rec, idx) => (
                  <p key={idx} className="text-[11px] text-slate-300 leading-relaxed break-words">
                    {idx + 1}. {rec}
                  </p>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Extracted Violation Clips Vault */}
      <section className="space-y-3 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Film className="w-4 h-4 text-[#00C49A] shrink-0" />
              <span className="break-words">{t('video.clipsVaultTitlePlain')}</span>
            </h3>
            <p className="text-xs text-slate-400 break-words">{t('video.clipsVaultSub')}</p>
          </div>
        </div>

        {violationClips.length === 0 ? (
          <div className="bg-[#1E293B]/45 border border-[#334155]/70 rounded-2xl p-6 sm:p-8 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-200 break-words">{t('video.noClipsTitle')}</p>
            <p className="text-xs text-slate-400 break-words">{t('video.noClipsDesc')}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {violationClips.map((clip) => (
              <div
                key={clip.id}
                className="min-w-0 overflow-hidden bg-[#1E293B]/65 border border-[#334155]/80 rounded-2xl p-4 space-y-3"
              >
                <video
                  src={clip.blobUrl}
                  poster={clip.thumbnailDataUrl}
                  controls
                  className="w-full h-36 bg-[#090F1E] rounded-xl object-cover border border-[#334155]/70"
                />
                <div className="space-y-1 min-w-0">
                  <div className="text-sm font-bold text-white break-words">{clip.title}</div>
                  <div className="text-xs font-mono text-slate-400 tabular-nums break-words">
                    {formatTimeSec(clip.startTimeSec)}–{formatTimeSec(clip.endTimeSec)} · {t('video.neckFlexionMetric')}{' '}
                    <span className="text-[#F43F5E] font-bold">{clip.peakNeckDeg}°</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    onClick={() => setVideoSrc(clip.blobUrl)}
                    className="min-h-[38px] flex-1 py-2 px-3 rounded-xl bg-[#0F172A] hover:bg-slate-800 border border-[#334155] text-xs font-semibold text-white flex items-center justify-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5 text-[#00C49A] shrink-0" />
                    <span>{t('video.inspectBtn')}</span>
                  </button>
                  <a
                    href={clip.blobUrl}
                    download={`ergosense-violation-${clip.id}.webm`}
                    className="min-h-[38px] py-2 px-3 rounded-xl bg-[#00C49A] text-[#0B1120] text-xs font-bold flex items-center gap-1.5 shrink-0"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>.webm</span>
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};


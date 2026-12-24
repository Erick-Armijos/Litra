import { useEffect, useState } from 'react';
import {
  apiRequest,
  getStoredToken,
  type ApiClient,
  type ApiMeeting,
  type ApiSegment,
  type ApiSuggestion,
} from '../api.js';

interface MeetingDetailViewProps {
  client: ApiClient;
  meetingId: string;
  onBack: () => void;
}

export function MeetingDetailView({ client, meetingId, onBack }: MeetingDetailViewProps) {
  const [meeting, setMeeting] = useState<ApiMeeting | null>(null);
  const [segments, setSegments] = useState<ApiSegment[]>([]);
  const [suggestions, setSuggestions] = useState<ApiSuggestion[]>([]);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    apiRequest<{ meeting: ApiMeeting; segments: ApiSegment[]; suggestions: ApiSuggestion[] }>(
      `/api/meetings/${meetingId}`,
    )
      .then(async (res) => {
        if (!active) return;
        setMeeting(res.meeting);
        setSegments(res.segments);
        setSuggestions(res.suggestions);

        if (res.meeting.audioPath) {
          const token = getStoredToken();
          const audioRes = await fetch(`/api/meetings/${res.meeting.id}/audio`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          });
          if (audioRes.ok && active) {
            const blob = await audioRes.blob();
            objectUrl = URL.createObjectURL(blob);
            setAudioUrl(objectUrl);
          }
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Error cargando reunión');
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [meetingId]);

  const audioSrc = audioUrl;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
        >
          ← Volver a reuniones
        </button>
        {meeting && (
          <span className="rounded-full bg-indigo-500/15 px-3 py-1 text-xs font-medium text-indigo-300 border border-indigo-500/30">
            {meeting.status}
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-300">
          {error}
        </div>
      )}

      {!meeting ? (
        <div className="text-sm text-slate-400">Cargando detalle de reunión...</div>
      ) : (
        <>
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <h2 className="text-xl font-bold text-white">{meeting.title}</h2>
            <p className="mt-1 text-xs text-slate-400">
              {client.name} • Plataforma: {meeting.platform}
            </p>
            {audioSrc && (
              <div className="mt-4">
                <audio controls src={audioSrc} className="w-full" />
              </div>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 lg:col-span-2">
              <h3 className="text-sm font-semibold text-white mb-2">Resumen automático</h3>
              <pre className="whitespace-pre-wrap font-sans text-sm text-slate-300">
                {meeting.summaryMd ?? 'Aún no hay resumen generado.'}
              </pre>
            </div>
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                <h3 className="text-sm font-semibold text-white mb-2">Decisiones</h3>
                <ul className="list-disc pl-4 space-y-1 text-xs text-slate-300">
                  {(meeting.decisionsJson ?? []).map((d, i) => (
                    <li key={i}>{d}</li>
                  ))}
                  {(!meeting.decisionsJson || meeting.decisionsJson.length === 0) && (
                    <li className="list-none text-slate-500">Sin decisiones registradas.</li>
                  )}
                </ul>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                <h3 className="text-sm font-semibold text-white mb-2">Pendientes</h3>
                <ul className="space-y-2 text-xs text-slate-300">
                  {(meeting.actionItemsJson ?? []).map((a, i) => (
                    <li key={i} className="rounded bg-slate-950 p-2 border border-slate-800">
                      <span className="font-semibold text-indigo-300">{a.owner}:</span> {a.task}
                    </li>
                  ))}
                  {(!meeting.actionItemsJson || meeting.actionItemsJson.length === 0) && (
                    <li className="text-slate-500">Sin tareas pendientes.</li>
                  )}
                </ul>
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 lg:col-span-2">
              <h3 className="text-sm font-semibold text-white mb-3">
                Transcripción bilingüe ({segments.length})
              </h3>
              <div className="space-y-3">
                {segments.map((seg) => (
                  <div key={seg.id} className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                    <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                      <span className="font-semibold text-indigo-300">{seg.speakerLabel}</span>
                      <div className="flex items-center gap-2">
                        {seg.isQuestion && (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                            Pregunta
                          </span>
                        )}
                        <span>{Math.floor(seg.startMs / 1000)}s</span>
                      </div>
                    </div>
                    <p className="text-sm text-white">{seg.originalText}</p>
                    {seg.translatedText && (
                      <p className="mt-1 text-sm text-emerald-300">{seg.translatedText}</p>
                    )}
                  </div>
                ))}
                {segments.length === 0 && (
                  <p className="text-sm text-slate-500">Sin segmentos registrados.</p>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <h3 className="text-sm font-semibold text-white mb-3">
                Sugerencias ({suggestions.length})
              </h3>
              <div className="space-y-3">
                {suggestions.map((sug) => (
                  <div key={sug.id} className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
                    <div className="text-amber-300 font-medium mb-2">{sug.triggerText}</div>
                    {sug.suggestionsJson.map((opt, idx) => (
                      <div key={idx} className="mt-2 border-t border-slate-800 pt-2">
                        <div className="text-white">{opt.en}</div>
                        <div className="text-emerald-300 mt-0.5">{opt.es}</div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

import React, { useCallback, useEffect, useState } from 'react';
import {
  apiRequest,
  getStoredToken,
  type ApiClient,
  type ApiDocument,
  type ApiGlossaryTerm,
  type ApiMeeting,
  type ApiMember,
  type ApiQaItem,
  type ApiSearchHit,
  type ApiUser,
} from '../api.js';
import { MeetingDetailView } from './MeetingDetailView.js';

type TabKey = 'meetings' | 'glossary' | 'documents' | 'qa' | 'search' | 'team';

interface ClientWorkspaceProps {
  client: ApiClient;
  user: ApiUser;
  onBack: () => void;
}

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'meetings', label: 'Reuniones' },
  { key: 'glossary', label: 'Glosario' },
  { key: 'documents', label: 'Documentos' },
  { key: 'qa', label: 'Memoria Q&A' },
  { key: 'search', label: 'Búsqueda Híbrida' },
  { key: 'team', label: 'Equipo' },
];

export function ClientWorkspace({ client, user, onBack }: ClientWorkspaceProps) {
  const [tab, setTab] = useState<TabKey>('meetings');
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [meetings, setMeetings] = useState<ApiMeeting[]>([]);
  const [terms, setTerms] = useState<ApiGlossaryTerm[]>([]);
  const [docs, setDocs] = useState<ApiDocument[]>([]);
  const [qaItems, setQaItems] = useState<ApiQaItem[]>([]);
  const [members, setMembers] = useState<ApiMember[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<ApiSearchHit[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Form states
  const [newMeetingTitle, setNewMeetingTitle] = useState('');
  const [newSourceTerm, setNewSourceTerm] = useState('');
  const [newTargetTerm, setNewTargetTerm] = useState('');
  const [newDocTitle, setNewDocTitle] = useState('');
  const [newDocContent, setNewDocContent] = useState('');
  const [newQaQ, setNewQaQ] = useState('');
  const [newQaEn, setNewQaEn] = useState('');
  const [newQaEs, setNewQaEs] = useState('');
  const [newMemberId, setNewMemberId] = useState('');
  const [newMemberPerm, setNewMemberPerm] = useState<'owner' | 'editor' | 'viewer'>('editor');

  const loadTabData = useCallback(async () => {
    try {
      if (tab === 'meetings') {
        const res = await apiRequest<{ meetings: ApiMeeting[] }>(`/api/clients/${client.id}/meetings`);
        setMeetings(res.meetings);
      } else if (tab === 'glossary') {
        const res = await apiRequest<{ terms: ApiGlossaryTerm[] }>(`/api/clients/${client.id}/glossary`);
        setTerms(res.terms);
      } else if (tab === 'documents') {
        const res = await apiRequest<{ documents: ApiDocument[] }>(`/api/clients/${client.id}/documents`);
        setDocs(res.documents);
      } else if (tab === 'qa') {
        const res = await apiRequest<{ items: ApiQaItem[] }>(`/api/clients/${client.id}/qa-memory`);
        setQaItems(res.items);
      } else if (tab === 'team') {
        const res = await apiRequest<{ members: ApiMember[] }>(`/api/clients/${client.id}/members`);
        setMembers(res.members);
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Error cargando datos');
    }
  }, [client.id, tab]);

  useEffect(() => {
    void loadTabData();
  }, [loadTabData]);

  async function handleCreateMeeting(e: React.FormEvent) {
    e.preventDefault();
    if (!newMeetingTitle.trim()) return;
    await apiRequest(`/api/clients/${client.id}/meetings`, {
      method: 'POST',
      body: JSON.stringify({ title: newMeetingTitle.trim(), platform: 'browser' }),
    });
    setNewMeetingTitle('');
    await loadTabData();
  }

  async function handleAddTerm(e: React.FormEvent) {
    e.preventDefault();
    if (!newSourceTerm.trim() || !newTargetTerm.trim()) return;
    await apiRequest(`/api/clients/${client.id}/glossary`, {
      method: 'POST',
      body: JSON.stringify({
        sourceTerm: newSourceTerm.trim(),
        targetTerm: newTargetTerm.trim(),
        verified: true,
      }),
    });
    setNewSourceTerm('');
    setNewTargetTerm('');
    await loadTabData();
  }

  async function handleVerifyTerm(term: ApiGlossaryTerm) {
    await apiRequest(`/api/clients/${client.id}/glossary/${term.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ verified: !term.verified }),
    });
    await loadTabData();
  }

  async function handleAddDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!newDocTitle.trim() || !newDocContent.trim()) return;
    await apiRequest(`/api/clients/${client.id}/documents`, {
      method: 'POST',
      body: JSON.stringify({
        title: newDocTitle.trim(),
        content: newDocContent.trim(),
        mimeType: 'text/plain',
      }),
    });
    setNewDocTitle('');
    setNewDocContent('');
    setStatusMsg('Documento guardado y encolado para indexación.');
    await loadTabData();
  }

  async function handleAddQa(e: React.FormEvent) {
    e.preventDefault();
    if (!newQaQ.trim() || !newQaEn.trim() || !newQaEs.trim()) return;
    await apiRequest(`/api/clients/${client.id}/qa-memory`, {
      method: 'POST',
      body: JSON.stringify({
        questionText: newQaQ.trim(),
        approvedAnswerEn: newQaEn.trim(),
        approvedAnswerEs: newQaEs.trim(),
        source: 'manual',
        verified: true,
      }),
    });
    setNewQaQ('');
    setNewQaEn('');
    setNewQaEs('');
    await loadTabData();
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    const res = await apiRequest<{ hits: ApiSearchHit[] }>(`/api/clients/${client.id}/search`, {
      method: 'POST',
      body: JSON.stringify({ query: searchQuery.trim(), topK: 10 }),
    });
    setSearchHits(res.hits);
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    if (!newMemberId.trim()) return;
    await apiRequest(`/api/clients/${client.id}/members`, {
      method: 'POST',
      body: JSON.stringify({ userId: newMemberId.trim(), permission: newMemberPerm }),
    });
    setNewMemberId('');
    await loadTabData();
  }

  function handleExportJsonl() {
    const token = getStoredToken();
    const url = `/api/clients/${client.id}/qa-memory/export.jsonl`;
    fetch(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((res) => res.blob())
      .then((blob) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `litra-qa-${client.slug}.jsonl`;
        a.click();
      })
      .catch(() => setStatusMsg('Error exportando JSONL'));
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/70">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              ← Clientes
            </button>
            <div>
              <h1 className="text-lg font-bold text-white">{client.name}</h1>
              <p className="text-xs text-slate-400">
                {client.defaultSourceLang.toUpperCase()} → {client.defaultTargetLang.toUpperCase()} • {user.name}
              </p>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-6">
        {selectedMeetingId ? (
          <MeetingDetailView
            client={client}
            meetingId={selectedMeetingId}
            onBack={() => setSelectedMeetingId(null)}
          />
        ) : (
          <>
            <nav className="mb-6 flex flex-wrap gap-2 border-b border-slate-800 pb-3">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setStatusMsg(null);
                    setTab(t.key);
                  }}
                  className={`rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                    tab === t.key
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </nav>

            {statusMsg && (
              <div className="mb-4 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-4 py-2 text-xs text-indigo-200">
                {statusMsg}
              </div>
            )}

            {tab === 'meetings' && (
              <div className="space-y-4">
                <form onSubmit={handleCreateMeeting} className="flex gap-2">
                  <input
                    type="text"
                    value={newMeetingTitle}
                    onChange={(e) => setNewMeetingTitle(e.target.value)}
                    placeholder="Título de nueva reunión..."
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
                  >
                    + Iniciar reunión
                  </button>
                </form>

                <div className="space-y-2">
                  {meetings.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedMeetingId(m.id)}
                      className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-900 p-4 text-left hover:border-indigo-500/60"
                    >
                      <div>
                        <div className="font-semibold text-white">{m.title}</div>
                        <div className="text-xs text-slate-400">
                          {new Date(m.startedAt).toLocaleString()} • {m.platform}
                        </div>
                      </div>
                      <span className="rounded-full bg-slate-800 px-2.5 py-1 text-xs text-slate-200">
                        {m.status}
                      </span>
                    </button>
                  ))}
                  {meetings.length === 0 && (
                    <p className="text-sm text-slate-500">No hay reuniones registradas.</p>
                  )}
                </div>
              </div>
            )}

            {tab === 'glossary' && (
              <div className="space-y-4">
                <form onSubmit={handleAddTerm} className="grid gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={newSourceTerm}
                    onChange={(e) => setNewSourceTerm(e.target.value)}
                    placeholder="Término origen (ej. billing export)"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
                  />
                  <input
                    type="text"
                    value={newTargetTerm}
                    onChange={(e) => setNewTargetTerm(e.target.value)}
                    placeholder="Traducción aprobada"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
                  >
                    + Agregar término
                  </button>
                </form>

                <div className="space-y-2">
                  {terms.map((term) => (
                    <div
                      key={term.id}
                      className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900 px-4 py-3"
                    >
                      <div>
                        <div className="text-sm font-medium text-white">
                          {term.sourceTerm} <span className="text-slate-500">→</span>{' '}
                          <span className="text-emerald-300">{term.targetTerm}</span>
                        </div>
                        <div className="text-xs text-slate-400">
                          {term.autoExtracted ? 'Auto-extraído' : 'Manual'}
                          {term.contextNote ? ` • ${term.contextNote}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleVerifyTerm(term)}
                        className={`rounded-lg px-3 py-1 text-xs font-medium border ${
                          term.verified
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                            : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {term.verified ? 'Verificado' : 'Verificar'}
                      </button>
                    </div>
                  ))}
                  {terms.length === 0 && (
                    <p className="text-sm text-slate-500">Glosario vacío.</p>
                  )}
                </div>
              </div>
            )}

            {tab === 'documents' && (
              <div className="space-y-4">
                <form onSubmit={handleAddDoc} className="space-y-2 rounded-xl border border-slate-800 bg-slate-900 p-4">
                  <input
                    type="text"
                    value={newDocTitle}
                    onChange={(e) => setNewDocTitle(e.target.value)}
                    placeholder="Nombre del documento (ej. arquitectura.md)"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                  <textarea
                    rows={4}
                    value={newDocContent}
                    onChange={(e) => setNewDocContent(e.target.value)}
                    placeholder="Pega el contenido técnico o notas del cliente..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
                  >
                    Subir e indexar
                  </button>
                </form>

                <div className="space-y-2">
                  {docs.map((doc) => (
                    <div key={doc.id} className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900 px-4 py-3">
                      <div>
                        <div className="text-sm font-medium text-white">{doc.title}</div>
                        <div className="text-xs text-slate-400">{doc.mimeType}</div>
                      </div>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                        {doc.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === 'qa' && (
              <div className="space-y-4">
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleExportJsonl}
                    className="rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/25"
                  >
                    Exportar JSONL (LoRA)
                  </button>
                </div>

                <form onSubmit={handleAddQa} className="space-y-2 rounded-xl border border-slate-800 bg-slate-900 p-4">
                  <input
                    type="text"
                    value={newQaQ}
                    onChange={(e) => setNewQaQ(e.target.value)}
                    placeholder="Pregunta frecuente del cliente..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      type="text"
                      value={newQaEn}
                      onChange={(e) => setNewQaEn(e.target.value)}
                      placeholder="Respuesta aprobada (EN)"
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                    <input
                      type="text"
                      value={newQaEs}
                      onChange={(e) => setNewQaEs(e.target.value)}
                      placeholder="Traducción aprobada (ES)"
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
                  >
                    + Guardar en Memoria Q&amp;A
                  </button>
                </form>

                <div className="space-y-2">
                  {qaItems.map((item) => (
                    <div key={item.id} className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm">
                      <div className="font-semibold text-amber-300">{item.questionText}</div>
                      <div className="mt-1 text-white">{item.approvedAnswerEn}</div>
                      <div className="mt-0.5 text-emerald-300">{item.approvedAnswerEs}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === 'search' && (
              <div className="space-y-4">
                <form onSubmit={handleSearch} className="flex gap-2">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar en reuniones, docs, Q&A y notas..."
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
                  >
                    Buscar
                  </button>
                </form>

                <div className="space-y-2">
                  {searchHits.map((hit) => (
                    <div key={hit.id} className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                      <div className="mb-1 flex items-center justify-between text-xs text-slate-400">
                        <span className="rounded bg-indigo-500/20 px-2 py-0.5 text-indigo-300 uppercase">
                          {hit.sourceType}
                        </span>
                        <span>Score RRF: {hit.score}</span>
                      </div>
                      <p className="text-sm text-slate-200">{hit.content}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === 'team' && (
              <div className="space-y-4">
                <form onSubmit={handleAddMember} className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newMemberId}
                    onChange={(e) => setNewMemberId(e.target.value)}
                    placeholder="UUID de usuario"
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
                  />
                  <select
                    value={newMemberPerm}
                    onChange={(e) => setNewMemberPerm(e.target.value as 'owner' | 'editor' | 'viewer')}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
                  >
                    <option value="viewer">viewer</option>
                    <option value="editor">editor</option>
                    <option value="owner">owner</option>
                  </select>
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
                  >
                    Asignar
                  </button>
                </form>

                <div className="space-y-2">
                  {members.map((m) => (
                    <div key={m.userId} className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900 px-4 py-3">
                      <div>
                        <div className="text-sm font-medium text-white">{m.name}</div>
                        <div className="text-xs text-slate-400">{m.email}</div>
                      </div>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                        {m.permission}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

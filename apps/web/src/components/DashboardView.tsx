import React, { useState } from 'react';
import type { ApiClient, ApiUser } from '../api.js';

interface DashboardViewProps {
  user: ApiUser;
  clients: ApiClient[];
  onSelectClient: (client: ApiClient) => void;
  onCreateClient: (input: { name: string; defaultSourceLang: string; defaultTargetLang: string }) => Promise<void>;
  onLogout: () => void;
}

export function DashboardView({
  user,
  clients,
  onSelectClient,
  onCreateClient,
  onLogout,
}: DashboardViewProps) {
  const [name, setName] = useState('');
  const [sourceLang, setSourceLang] = useState('en');
  const [targetLang, setTargetLang] = useState('es');
  const [creating, setCreating] = useState(false);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      await onCreateClient({
        name: name.trim(),
        defaultSourceLang: sourceLang,
        defaultTargetLang: targetLang,
      });
      setName('');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="text-xl font-bold text-white">Litra</span>
            <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300 border border-emerald-500/30">
              LAN Local
            </span>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-right">
              <div className="text-sm font-medium text-white">{user.name}</div>
              <div className="text-xs text-slate-400">
                {user.email} • {user.role}
              </div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Salir
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8">
        <div className="mb-8 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <h2 className="text-2xl font-bold text-white">Clientes y Proyectos</h2>
            <p className="text-sm text-slate-400">
              Selecciona un espacio para gestionar reuniones, glosario, documentos y memoria Q&amp;A.
            </p>
          </div>

          <form onSubmit={handleCreate} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nuevo cliente..."
              aria-label="Nuevo cliente"
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
            <select
              value={sourceLang}
              onChange={(e) => setSourceLang(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-sm text-slate-200"
              aria-label="Idioma origen"
            >
              <option value="en">EN</option>
              <option value="es">ES</option>
              <option value="pt">PT</option>
            </select>
            <span className="text-slate-500 text-xs">→</span>
            <select
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-sm text-slate-200"
              aria-label="Idioma destino"
            >
              <option value="es">ES</option>
              <option value="en">EN</option>
              <option value="pt">PT</option>
            </select>
            <button
              type="submit"
              disabled={creating || !name.trim()}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              + Crear cliente
            </button>
          </form>
        </div>

        {clients.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-12 text-center">
            <p className="text-slate-300 font-medium">Aún no tienes clientes asignados.</p>
            <p className="mt-1 text-sm text-slate-500">Crea el primero arriba para empezar.</p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {clients.map((client) => (
              <button
                key={client.id}
                type="button"
                onClick={() => onSelectClient(client)}
                className="group rounded-xl border border-slate-800 bg-slate-900/80 p-5 text-left transition hover:border-indigo-500/60 hover:bg-slate-900"
              >
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-lg font-semibold text-white group-hover:text-indigo-300">
                    {client.name}
                  </h3>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] uppercase tracking-wide text-slate-300">
                    {client.permission}
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-400">
                  {client.defaultSourceLang.toUpperCase()} → {client.defaultTargetLang.toUpperCase()} • /{client.slug}
                </p>
              </button>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

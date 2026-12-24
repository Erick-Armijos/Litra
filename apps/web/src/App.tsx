import { useCallback, useEffect, useState } from 'react';
import {
  apiRequest,
  getStoredToken,
  setStoredToken,
  type ApiClient,
  type ApiUser,
} from './api.js';
import { AuthView } from './components/AuthView.js';
import { ClientWorkspace } from './components/ClientWorkspace.js';
import { DashboardView } from './components/DashboardView.js';

export function App() {
  const [user, setUser] = useState<ApiUser | null>(null);
  const [clients, setClients] = useState<ApiClient[]>([]);
  const [selectedClient, setSelectedClient] = useState<ApiClient | null>(null);
  const [booting, setBooting] = useState(true);

  const loadClients = useCallback(async () => {
    const res = await apiRequest<{ clients: ApiClient[] }>('/api/clients');
    setClients(res.clients);
  }, []);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }
    apiRequest<{ user: ApiUser }>('/api/auth/me')
      .then(async (res) => {
        setUser(res.user);
        await loadClients();
      })
      .catch(() => {
        setStoredToken(null);
      })
      .finally(() => setBooting(false));
  }, [loadClients]);

  async function handleAuthenticated(authUser: ApiUser) {
    setUser(authUser);
    await loadClients();
  }

  async function handleCreateClient(input: {
    name: string;
    defaultSourceLang: string;
    defaultTargetLang: string;
  }) {
    await apiRequest('/api/clients', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    await loadClients();
  }

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore logout failure
    }
    setStoredToken(null);
    setUser(null);
    setClients([]);
    setSelectedClient(null);
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-400 text-sm">
        Iniciando Litra...
      </div>
    );
  }

  if (!user) {
    return <AuthView onAuthenticated={(u) => void handleAuthenticated(u)} />;
  }

  if (selectedClient) {
    return (
      <ClientWorkspace
        client={selectedClient}
        user={user}
        onBack={() => {
          setSelectedClient(null);
          void loadClients();
        }}
      />
    );
  }

  return (
    <DashboardView
      user={user}
      clients={clients}
      onSelectClient={setSelectedClient}
      onCreateClient={handleCreateClient}
      onLogout={() => void handleLogout()}
    />
  );
}

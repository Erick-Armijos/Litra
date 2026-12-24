import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';

describe('Litra Web Portal', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('logs in, creates a client, enters workspace, switches to Glosario, and verifies a term', async () => {
    let termVerified = false;
    const clients = [
      {
        id: 'c1',
        name: 'Acme Billing',
        slug: 'acme-billing',
        defaultSourceLang: 'en',
        defaultTargetLang: 'es',
        toneProfile: null,
        summaryMemory: null,
        permission: 'owner',
        updatedAt: new Date().toISOString(),
      },
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/auth/login') {
        return new Response(
          JSON.stringify({
            token: 'ltr_sess_test',
            user: {
              id: 'u1',
              email: 'dev@oficina.local',
              name: 'Erick Dev',
              role: 'admin',
              isActive: true,
              createdAt: new Date().toISOString(),
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === '/api/clients' && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ clients }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === '/api/clients' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { name: string };
        clients.push({
          id: 'c2',
          name: body.name,
          slug: 'globex',
          defaultSourceLang: 'en',
          defaultTargetLang: 'es',
          toneProfile: null,
          summaryMemory: null,
          permission: 'owner',
          updatedAt: new Date().toISOString(),
        });
        return new Response(JSON.stringify({ client: clients[1] }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === '/api/clients/c1/meetings') {
        return new Response(JSON.stringify({ meetings: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === '/api/clients/c1/glossary' && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            terms: [
              {
                id: 't1',
                clientId: 'c1',
                sourceTerm: 'billing export',
                targetTerm: 'exportación de facturación',
                contextNote: null,
                autoExtracted: true,
                verified: termVerified,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === '/api/clients/c1/glossary/t1' && init?.method === 'PATCH') {
        termVerified = true;
        return new Response(JSON.stringify({ term: { id: 't1', verified: true } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal('fetch', fetchMock);

    render(<App />);

    // Login screen
    fireEvent.change(screen.getByLabelText('Correo'), { target: { value: 'dev@oficina.local' } });
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'StrongPassword1!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Entrar a Litra' }));

    // Dashboard shows Acme Billing
    await waitFor(() => expect(screen.getByText('Acme Billing')).toBeInTheDocument());

    // Create another client
    fireEvent.change(screen.getByLabelText('Nuevo cliente'), { target: { value: 'Globex' } });
    fireEvent.click(screen.getByRole('button', { name: '+ Crear cliente' }));
    await waitFor(() => expect(screen.getByText('Globex')).toBeInTheDocument());

    // Enter Acme Billing workspace
    fireEvent.click(screen.getByText('Acme Billing'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Glosario' })).toBeInTheDocument());

    // Switch to Glosario tab and verify auto-extracted term
    fireEvent.click(screen.getByRole('button', { name: 'Glosario' }));
    await waitFor(() => expect(screen.getByText('billing export')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Verificar' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Verificado' })).toBeInTheDocument());
  });
});

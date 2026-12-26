// Entrada na aplicação: criar sala, entrar em sala existente e abrir um link direto.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import App from '../src/App';
import { ThemeProvider } from '../src/context/ThemeContext';
import { socket } from '../src/socket';

vi.mock('../src/socket', () => ({
  socket: { id: 'eu', connect: vi.fn(), disconnect: vi.fn(), emit: vi.fn(), on: vi.fn(), off: vi.fn() }
}));

const renderApp = () => render(<ThemeProvider><App /></ThemeProvider>);
const click = (name) => fireEvent.click(screen.getByRole('button', { name }));
const type = (placeholder, value) =>
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });

// Entrega o estado da sala como o servidor faria
const sendRoom = (room) => {
  const [, onUpdate] = socket.on.mock.calls.findLast(([event]) => event === 'room-update');
  act(() => onUpdate(room));
};

const room = {
  id: 'abc123',
  name: 'Sprint 1',
  cardDeck: ['1', '2', '3'],
  tasks: [],
  currentTaskId: null,
  votesRevealed: false,
  votes: {},
  users: { eu: { id: 'eu', name: 'Carlos', isOrganizer: true } }
};

describe('App', () => {
  test('cria uma sala e entra nela como organizador', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 'abc123' }) });
    vi.stubGlobal('fetch', fetchMock);
    renderApp();

    click('Criar Nova Sala');
    type('Ex: 30/11 a 11/12', 'Sprint 1');
    type('Ex: Carlos', 'Carlos');
    click('Criar Sala');
    await screen.findByText('Entrando na sala...');

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/rooms$/);
    const body = JSON.parse(options.body);
    expect(body).toMatchObject({ roomName: 'Sprint 1', organizerName: 'Carlos' });
    expect(window.location.pathname).toBe('/room/abc123');
    // A sala emite num efeito, que pode rodar depois de o texto já estar na tela
    await waitFor(() => expect(socket.emit).toHaveBeenCalledWith('join-room', {
      roomId: 'abc123',
      userName: 'Carlos',
      isOrganizer: true,
      organizerToken: body.organizerToken
    }));

    sendRoom(room);
    expect(screen.getByRole('heading', { name: 'Sprint 1' })).toBeTruthy();
    expect(screen.getByTitle('Configurações e Tarefas')).toBeTruthy();
  });

  test('o código da sala copia o link', () => {
    const writeText = vi.fn();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    renderApp();

    click('Entrar em uma Sala');
    type('Ex: a1b2c3d4', 'abc123');
    type('Ex: Ana (Desenvolvedora)', 'Ana');
    click('Entrar na Sala');
    sendRoom(room);
    click('Copiar Link da Sala abc123');

    expect(writeText).toHaveBeenCalledWith(window.location.href);
    expect(screen.getByRole('button', { name: 'Link Copiado!' }).textContent).toContain('abc123');
  });

  test('avisa quando não consegue criar a sala', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderApp();

    click('Criar Nova Sala');
    type('Ex: 30/11 a 11/12', 'Sprint 1');
    type('Ex: Carlos', 'Carlos');
    click('Criar Sala');

    expect(await screen.findByText(/Erro ao criar a sala/)).toBeTruthy();
    expect(window.location.pathname).toBe('/');
  });

  test('entra em uma sala pelo código', () => {
    renderApp();

    click('Entrar em uma Sala');
    type('Ex: a1b2c3d4', 'abc123');
    type('Ex: Ana (Desenvolvedora)', 'Ana');
    click('Entrar na Sala');

    expect(window.location.pathname).toBe('/room/abc123');
    expect(socket.emit).toHaveBeenCalledWith('join-room', expect.objectContaining({
      roomId: 'abc123',
      userName: 'Ana',
      isOrganizer: false
    }));
  });

  test('link direto pede o nome antes de entrar', () => {
    window.history.pushState({}, '', '/room/abc123');
    renderApp();

    expect(socket.connect).not.toHaveBeenCalled();
    type('Seu Nome', 'Ana');
    click('Entrar na Sala');

    expect(socket.emit).toHaveBeenCalledWith('join-room', expect.objectContaining({
      roomId: 'abc123',
      userName: 'Ana'
    }));
  });
});

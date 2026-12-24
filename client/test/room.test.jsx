// Telas de dentro da sala: votação, painel do organizador e descrição em Markdown.
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import Markdown from '../src/components/Markdown';
import OrganizerModal from '../src/components/OrganizerModal';
import ParticipantList from '../src/components/ParticipantList';
import VotingArea from '../src/components/VotingArea';
import { socket } from '../src/socket';

vi.mock('../src/socket', () => ({ socket: { emit: vi.fn() } }));

const makeRoom = (changes = {}) => ({
  id: 'abc123',
  name: 'Sprint 1',
  cardDeck: ['1', '2', '3', '5'],
  tasks: [{ id: 't1', title: 'Login', description: 'Tela de **login**', status: 'voting', finalScore: null }],
  currentTaskId: 't1',
  votesRevealed: false,
  votes: { t1: {} },
  users: {
    org: { id: 'org', name: 'Carlos', isOrganizer: true },
    ana: { id: 'ana', name: 'Ana', isOrganizer: false }
  },
  ...changes
});

const click = (name) => fireEvent.click(screen.getByRole('button', { name }));
const renderVoting = (room, currentUserId) =>
  render(<VotingArea room={room} roomId="abc123" currentUserId={currentUserId} />);

describe('VotingArea', () => {
  test('participante vota, mas não vê os controles do organizador', () => {
    renderVoting(makeRoom(), 'ana');

    expect(screen.getByRole('heading', { name: 'Login' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Revelar Notas' })).toBeNull();

    click('3');
    expect(socket.emit).toHaveBeenCalledWith('cast-vote', { roomId: 'abc123', taskId: 't1', vote: '3' });
  });

  test('participante limpa o próprio voto', () => {
    renderVoting(makeRoom({ votes: { t1: { ana: '3' } } }), 'ana');

    click('Limpar voto');
    expect(socket.emit).toHaveBeenCalledWith('clear-vote', { roomId: 'abc123', taskId: 't1' });
  });

  test('organizador revela as notas', () => {
    renderVoting(makeRoom(), 'org');

    click('Revelar Notas');
    expect(socket.emit).toHaveBeenCalledWith('reveal-votes', { roomId: 'abc123', revealed: true });
  });

  test('com as notas reveladas mostra a média arredondada e define a nota final', () => {
    renderVoting(makeRoom({ votesRevealed: true, votes: { t1: { org: '2', ana: '5' } } }), 'org');

    expect(screen.getByText('Média de Esforço:').nextSibling.textContent).toBe('4');

    // o "3" aparece no baralho e no seletor de nota final, que vem primeiro na tela
    fireEvent.click(screen.getAllByRole('button', { name: '3' })[0]);
    expect(socket.emit).toHaveBeenCalledWith('set-final-score', { roomId: 'abc123', taskId: 't1', score: '3' });
  });

  test('tarefa votada fica travada', () => {
    const task = {
      id: 't1', title: 'Login', status: 'completed', finalScore: '5',
      completedVotes: [{ id: 'ana', name: 'Ana', vote: '5' }]
    };
    renderVoting(makeRoom({ tasks: [task] }), 'ana');

    expect(screen.getByText(/Votação travada/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '3' })).toBeNull();
  });
});

describe('ParticipantList', () => {
  test('conta quem já votou sem mostrar o voto', () => {
    render(<ParticipantList room={makeRoom({ votes: { t1: { ana: true } } })} currentUserId="org" />);

    expect(screen.getByText('Participantes (2)')).toBeTruthy();
    expect(screen.getByText('1/2 votaram')).toBeTruthy();
  });
});

describe('OrganizerModal', () => {
  const renderModal = (room = makeRoom()) =>
    render(<OrganizerModal isOpen onClose={() => {}} room={room} roomId="abc123" />);

  test('adiciona uma tarefa', () => {
    renderModal(makeRoom({ tasks: [] }));

    fireEvent.change(screen.getByPlaceholderText(/Título da Tarefa/), { target: { value: ' Logout ' } });
    fireEvent.change(screen.getByPlaceholderText(/Descrição/), { target: { value: 'Sair' } });
    click('Adicionar Tarefa');

    expect(socket.emit).toHaveBeenCalledWith('add-task', {
      roomId: 'abc123',
      task: { title: 'Logout', description: 'Sair' }
    });
  });

  test('edita e exclui uma tarefa', () => {
    renderModal();

    click('Editar Tarefa');
    fireEvent.change(screen.getByDisplayValue('Login'), { target: { value: 'Login social' } });
    click('Salvar');
    expect(socket.emit).toHaveBeenCalledWith('update-task', {
      roomId: 'abc123',
      taskId: 't1',
      task: { title: 'Login social', description: 'Tela de **login**' }
    });

    click('Excluir Tarefa');
    expect(socket.emit).toHaveBeenCalledWith('delete-task', { roomId: 'abc123', taskId: 't1' });
  });

  test('adiciona e remove cartas do baralho', () => {
    renderModal();
    click('Baralho & Nome');

    fireEvent.change(screen.getByPlaceholderText(/Nova carta/), { target: { value: '8' } });
    click('Adicionar');
    expect(socket.emit).toHaveBeenCalledWith('update-settings', { roomId: 'abc123', cardDeck: ['1', '2', '3', '5', '8'] });

    click('Remover carta 1');
    expect(socket.emit).toHaveBeenLastCalledWith('update-settings', { roomId: 'abc123', cardDeck: ['2', '3', '5', '8'] });
  });
});

describe('Markdown', () => {
  test('formata o texto', () => {
    const { container } = render(<Markdown>{'**forte**\n\n- item'}</Markdown>);

    expect(container.querySelector('strong').textContent).toBe('forte');
    expect(container.querySelector('li').textContent).toBe('item');
  });

  test('não executa HTML, não carrega imagens e descarta links perigosos', () => {
    const text = [
      '<script>alert(1)</script>',
      '![foto](https://exemplo.com/foto.png)',
      '[clique](javascript:alert(1))'
    ].join('\n\n');
    const { container } = render(<Markdown>{text}</Markdown>);

    expect(container.querySelector('script, img')).toBeNull();
    const links = [...container.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://exemplo.com/foto.png']);
    expect(links[0].textContent).toBe('foto');
  });
});

// Testes de ponta a ponta do servidor: sobem o processo de verdade e conversam
// por HTTP e socket, do mesmo jeito que o cliente faz.
const { describe, test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const { io } = require('socket.io-client');

const TIMEOUT = 3000;

let serverProcess;
let baseUrl;
let serverLog = '';
const sockets = [];

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

before(async () => {
  const port = await freePort();
  baseUrl = `http://localhost:${port}`;
  serverProcess = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], {
    env: { ...process.env, PORT: String(port), NODE_ENV: 'test' }
  });

  await new Promise((resolve, reject) => {
    const collect = (chunk) => {
      serverLog += chunk;
      if (serverLog.includes('server running')) resolve();
    };
    serverProcess.stdout.on('data', collect);
    serverProcess.stderr.on('data', collect);
    serverProcess.on('exit', () => reject(new Error(`Servidor não subiu:\n${serverLog}`)));
  });
});

afterEach(() => {
  sockets.splice(0).forEach((socket) => socket.disconnect());
});

after(() => {
  serverProcess?.kill();
});

const createRoom = async (body = {}) => {
  const res = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      roomName: 'Sprint 1',
      organizerName: 'Carlos',
      organizerToken: `org_${Math.random().toString(36).slice(2)}`,
      ...body
    })
  });
  assert.equal(res.status, 200);
  return res.json();
};

const getRoom = async (roomId) => (await fetch(`${baseUrl}/api/rooms/${roomId}`)).json();

// Conecta um usuário e guarda sempre o último estado da sala que ele recebeu
const join = async (roomId, userName, organizerToken) => {
  const socket = io(baseUrl, { transports: ['websocket'], forceNew: true });
  sockets.push(socket);

  const user = { socket, room: null };
  const listeners = new Set();
  socket.on('room-update', (room) => {
    user.room = room;
    listeners.forEach((listener) => listener());
  });

  // Espera o estado da sala satisfazer a condição
  user.waitFor = (condition) =>
    new Promise((resolve, reject) => {
      const check = () => {
        if (!user.room || !condition(user.room)) return;
        clearTimeout(timer);
        listeners.delete(check);
        resolve(user.room);
      };
      const timer = setTimeout(() => {
        listeners.delete(check);
        reject(new Error(`Estado esperado não chegou: ${JSON.stringify(user.room)}`));
      }, TIMEOUT);
      listeners.add(check);
      check();
    });

  user.emit = (event, payload = {}) => socket.emit(event, { roomId, ...payload });

  user.emit('join-room', { userName, organizerToken });
  await user.waitFor((room) => room.users[socket.id]);
  user.id = socket.id;
  return user;
};

// Sala pronta: quem organiza, quem participa e uma tarefa em votação
const setupVoting = async () => {
  const token = `org_${Math.random().toString(36).slice(2)}`;
  const { id } = await createRoom({ organizerToken: token });
  const organizer = await join(id, 'Carlos', token);
  const participant = await join(id, 'Ana');

  organizer.emit('add-task', { task: { title: 'Login', description: 'Tela de login' } });
  const room = await organizer.waitFor((r) => r.tasks.length === 1);
  await participant.waitFor((r) => r.tasks.length === 1);

  return { id, token, organizer, participant, taskId: room.tasks[0].id };
};

describe('API HTTP', () => {
  test('health check responde ok', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.deepEqual(await res.json(), { status: 'ok' });
  });

  test('cria uma sala e consulta sem expor o token de organização', async () => {
    const created = await createRoom({ roomName: 'Sprint 42' });
    const room = await getRoom(created.id);

    assert.equal(room.name, 'Sprint 42');
    assert.deepEqual(room.cardDeck, ['1', '2', '3', '5', '?', '☕']);
    assert.equal(created.organizerToken, undefined);
    assert.equal(room.organizerToken, undefined);
  });

  test('sala inexistente responde 404', async () => {
    const res = await fetch(`${baseUrl}/api/rooms/nao-existe`);
    assert.equal(res.status, 404);
  });
});

describe('entrada e saída da sala', () => {
  test('só quem tem o token vira organizador', async () => {
    const { id } = await createRoom({ organizerToken: 'org_segredo' });
    const participant = await join(id, 'Ana', 'org_errado');
    const organizer = await join(id, 'Carlos', 'org_segredo');

    const room = await participant.waitFor((r) => Object.keys(r.users).length === 2);
    assert.equal(room.users[participant.id].isOrganizer, false);
    assert.equal(room.users[organizer.id].isOrganizer, true);
  });

  test('quem sai some da lista de participantes', async () => {
    const { organizer, participant } = await setupVoting();
    participant.socket.disconnect();

    const room = await organizer.waitFor((r) => Object.keys(r.users).length === 1);
    assert.ok(room.users[organizer.id]);
  });
});

describe('tarefas', () => {
  test('a primeira entra em votação e as outras ficam pendentes', async () => {
    const { organizer, taskId } = await setupVoting();
    organizer.emit('add-task', { task: { title: 'Logout' } });
    const room = await organizer.waitFor((r) => r.tasks.length === 2);

    assert.equal(room.currentTaskId, taskId);
    assert.deepEqual(room.tasks.map((t) => t.status), ['voting', 'pending']);
  });

  test('edita título e descrição, respeitando o limite', async () => {
    const { organizer, taskId } = await setupVoting();
    organizer.emit('update-task', {
      taskId,
      task: { title: 'Login social', description: 'a'.repeat(2500) }
    });
    const room = await organizer.waitFor((r) => r.tasks[0].title === 'Login social');

    assert.equal(room.tasks[0].description.length, 2000);
  });

  test('troca a tarefa atual e exclui tarefas', async () => {
    const { organizer, taskId } = await setupVoting();
    organizer.emit('add-task', { task: { title: 'Logout' } });
    const added = await organizer.waitFor((r) => r.tasks.length === 2);
    const secondId = added.tasks[1].id;

    organizer.emit('set-current-task', { taskId: secondId });
    await organizer.waitFor((r) => r.currentTaskId === secondId);

    organizer.emit('delete-task', { taskId: secondId });
    const room = await organizer.waitFor((r) => r.tasks.length === 1);
    assert.equal(room.currentTaskId, taskId);
  });
});

describe('votação', () => {
  test('o voto fica escondido dos outros até ser revelado', async () => {
    const { id, organizer, participant, taskId } = await setupVoting();
    participant.emit('cast-vote', { taskId, vote: '3' });

    const hidden = await organizer.waitFor((r) => r.votes[taskId]?.[participant.id]);
    assert.equal(hidden.votes[taskId][participant.id], true);
    assert.equal((await getRoom(id)).votes[taskId][participant.id], true);

    const own = await participant.waitFor((r) => r.votes[taskId]?.[participant.id]);
    assert.equal(own.votes[taskId][participant.id], '3');

    organizer.emit('reveal-votes', { revealed: true });
    const revealed = await organizer.waitFor((r) => r.votesRevealed);
    assert.equal(revealed.votes[taskId][participant.id], '3');
  });

  test('dá pra limpar o próprio voto', async () => {
    const { participant, taskId } = await setupVoting();
    participant.emit('cast-vote', { taskId, vote: '5' });
    await participant.waitFor((r) => r.votes[taskId]?.[participant.id] === '5');

    participant.emit('clear-vote', { taskId });
    await participant.waitFor((r) => r.votes[taskId]?.[participant.id] === undefined);
  });

  test('a nota final trava a tarefa e guarda os votos', async () => {
    const { organizer, participant, taskId } = await setupVoting();
    participant.emit('cast-vote', { taskId, vote: '3' });
    await organizer.waitFor((r) => r.votes[taskId]?.[participant.id]);

    organizer.emit('set-final-score', { taskId, score: '5' });
    const room = await organizer.waitFor((r) => r.tasks[0].status === 'completed');
    assert.equal(room.tasks[0].finalScore, '5');
    assert.deepEqual(room.tasks[0].completedVotes, [{ id: participant.id, name: 'Ana', vote: '3' }]);

    // voto depois de travada é ignorado; a tarefa nova serve pra saber que o servidor já processou
    participant.emit('cast-vote', { taskId, vote: '1' });
    participant.emit('clear-vote', { taskId });
    organizer.emit('add-task', { task: { title: 'Logout' } });
    const after = await organizer.waitFor((r) => r.tasks.length === 2);
    assert.equal(after.votes[taskId][participant.id], '3');
  });

  test('revotar limpa os votos e a nota', async () => {
    const { organizer, participant, taskId } = await setupVoting();
    participant.emit('cast-vote', { taskId, vote: '3' });
    await organizer.waitFor((r) => r.votes[taskId]?.[participant.id]);
    organizer.emit('set-final-score', { taskId, score: '3' });
    await organizer.waitFor((r) => r.tasks[0].status === 'completed');

    organizer.emit('reset-task-votes', { taskId });
    const room = await organizer.waitFor((r) => r.tasks[0].status === 'voting');

    assert.equal(room.tasks[0].finalScore, null);
    assert.deepEqual(room.votes[taskId], {});
    assert.equal(room.votesRevealed, false);
  });
});

describe('configurações e permissões', () => {
  test('troca o nome da sala e o baralho, e só aceita cartas dele', async () => {
    const { organizer, participant, taskId } = await setupVoting();
    organizer.emit('update-settings', { roomName: 'Sprint 2', cardDeck: ['P', 'M', 'G'] });
    const room = await participant.waitFor((r) => r.name === 'Sprint 2');
    assert.deepEqual(room.cardDeck, ['P', 'M', 'G']);

    participant.emit('cast-vote', { taskId, vote: '3' }); // não existe mais no baralho
    participant.emit('cast-vote', { taskId, vote: 'M' });
    const voted = await participant.waitFor((r) => r.votes[taskId]?.[participant.id]);
    assert.equal(voted.votes[taskId][participant.id], 'M');
  });

  test('participante não faz ações de organização', async () => {
    const { organizer, participant, taskId } = await setupVoting();
    const before = organizer.room;

    participant.emit('update-settings', { roomName: 'Invadida', cardDeck: ['100'] });
    participant.emit('add-task', { task: { title: 'Intrusa' } });
    participant.emit('update-task', { taskId, task: { title: 'Outra' } });
    participant.emit('delete-task', { taskId });
    participant.emit('reveal-votes', { revealed: true });
    participant.emit('set-final-score', { taskId, score: '5' });
    participant.emit('cast-vote', { taskId, vote: '1' }); // permitido: marca o fim da fila

    const room = await organizer.waitFor((r) => r.votes[taskId]?.[participant.id]);
    assert.equal(room.name, before.name);
    assert.deepEqual(room.cardDeck, before.cardDeck);
    assert.deepEqual(room.tasks, before.tasks);
    assert.equal(room.votesRevealed, false);
  });

  test('mensagens mal formadas não derrubam o servidor', async () => {
    const { organizer } = await setupVoting();
    const events = [
      'join-room', 'update-settings', 'add-task', 'update-task', 'delete-task', 'set-current-task',
      'cast-vote', 'clear-vote', 'reveal-votes', 'reset-task-votes', 'set-final-score'
    ];
    for (const event of events) {
      organizer.socket.emit(event);
      organizer.socket.emit(event, null);
      organizer.socket.emit(event, 'texto');
      // só o roomId (no join-room isso é um reingresso válido, sem o token)
      if (event !== 'join-room') organizer.emit(event);
    }

    organizer.emit('add-task', { task: { title: 'Ainda de pé' } });
    await organizer.waitFor((r) => r.tasks.some((t) => t.title === 'Ainda de pé'));
    assert.equal(serverProcess.exitCode, null);
  });
});

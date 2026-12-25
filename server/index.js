const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const crypto = require('crypto');
const path = require('path');
const metrics = require('@prometheus-io/client');

const app = express();
app.use(cors());
app.use(express.json({ limit: '4kb' }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  },
  // uma tarefa com a descrição no limite (MAX_DESCRIPTION) ainda cabe
  maxHttpBufferSize: 16 * 1024
});

// Banco de dados em memória
// roomId -> Room Object
const rooms = new Map();

// Default card deck
const DEFAULT_DECK = ['1', '2', '3', '5', '?', '☕'];

const MAX_ROOMS = 500;
const MAX_TASKS = 100;
const MAX_CARDS = 20;
const MAX_DESCRIPTION = 2000; // caracteres
const EMPTY_ROOM_TTL = 24 * 60 * 60 * 1000; // 24h sem ninguém na sala
const CLEANUP_INTERVAL = 10 * 60 * 1000;

const isEmpty = (room) => Object.keys(room.users).length === 0;

// Lotou: descarta a sala vazia há mais tempo. Salas com gente nunca são descartadas.
function hasRoomSpace() {
  if (rooms.size < MAX_ROOMS) return true;

  let oldest = null;
  for (const room of rooms.values()) {
    if (isEmpty(room) && (!oldest || room.emptySince < oldest.emptySince)) oldest = room;
  }
  return oldest ? rooms.delete(oldest.id) : false;
}

setInterval(() => {
  for (const [roomId, room] of rooms) {
    if (isEmpty(room) && Date.now() - room.emptySince > EMPTY_ROOM_TTL) rooms.delete(roomId);
  }
}, CLEANUP_INTERVAL).unref();

// Tudo que vem do cliente pode ter sido forjado
const isRoomId = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(value);
const cleanText = (value, max) => (typeof value === 'string' ? value.trim().substring(0, max) : '');
const cleanToken = (value) => (typeof value === 'string' && value.length <= 64 && value) || null;

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Métricas pro Prometheus
metrics.collectDefaultMetrics();

new metrics.Gauge({
  name: 'planning_rooms',
  help: 'Salas em memória',
  collect() { this.set(rooms.size); }
});

new metrics.Gauge({
  name: 'planning_connected_clients',
  help: 'Conexões de socket abertas',
  collect() { this.set(io.engine.clientsCount); }
});

const votesTotal = new metrics.Counter({
  name: 'planning_votes_total',
  help: 'Votos enviados'
});

// Com METRICS_TOKEN definido, /metrics só responde a quem mandar o token.
// Sem ele, fica aberto no desenvolvimento e desligado em produção.
const METRICS_TOKEN = process.env.METRICS_TOKEN;
const sha256 = (value) => crypto.createHash('sha256').update(value).digest();
const hasMetricsToken = (req) =>
  crypto.timingSafeEqual(sha256(req.get('authorization') || ''), sha256(`Bearer ${METRICS_TOKEN}`));

app.get('/metrics', async (req, res) => {
  if (METRICS_TOKEN && !hasMetricsToken(req)) return res.sendStatus(401);
  if (!METRICS_TOKEN && process.env.NODE_ENV === 'production') return res.sendStatus(404);

  res.set('Content-Type', metrics.register.contentType);
  res.end(await metrics.register.metrics());
});

// Create a new room endpoint
app.post('/api/rooms', (req, res) => {
  const { roomName, organizerName } = req.body;
  const organizerToken = cleanToken(req.body.organizerToken);
  
  if (organizerToken) {
    for (const [rId, rObj] of rooms.entries()) {
      if (rObj.organizerToken === organizerToken) {
        rooms.delete(rId);
      }
    }
  }

  if (!hasRoomSpace()) {
    return res.status(503).json({ error: 'Room limit reached' });
  }

  const roomId = crypto.randomUUID().substring(0, 8);
  
  const newRoom = {
    id: roomId,
    name: cleanText(roomName, 40) || 'Planning Poker',
    organizerName: cleanText(organizerName, 30) || 'Organizador',
    organizerToken,
    cardDeck: [...DEFAULT_DECK],
    tasks: [],
    currentTaskId: null,
    votesRevealed: false,
    users: {}, // socketId -> { id, name, isOrganizer }
    votes: {}, // taskId -> { socketId -> value }
    emptySince: Date.now()
  };

  rooms.set(roomId, newRoom);
  res.json(sanitizeRoom(newRoom));
});

// Get detalhes da sala
app.get('/api/rooms/:roomId', (req, res) => {
  const { roomId } = req.params;
  const room = rooms.get(roomId);
  if (!room) {
    return res.status(404).json({ error: 'Room not found' });
  }
  res.json(sanitizeRoom(room));
});

// Serve o frontend estatico em produção
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, '../client/dist')));
  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '../client/dist/index.html'));
  });
}

// Fica depois das rotas. Requisição malformada vira uma linha no log,
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  const request = `${req.method} ${req.originalUrl.substring(0, 200)}`;

  if (status < 500) console.warn(`Requisição inválida (${status}): ${request}`);
  else console.error(`Erro em ${request}:`, err);

  if (res.headersSent) return next(err);
  res.sendStatus(status);
});

io.on('connection', (socket) => {
  console.log(`User connected: ${socket.id}`);

  // Um erro dentro de um evento não pode derrubar o processo, senão todas as salas se perdem
  const on = (event, handler) => {
    socket.on(event, (payload) => {
      try {
        handler(payload ?? {});
      } catch (err) {
        console.error(`Erro no evento "${event}" (socket ${socket.id}):`, err);
      }
    });
  };

  // A sala só é devolvida pra quem entrou nela (e, na segunda função, só pra quem organiza)
  const memberRoom = (roomId) => {
    const room = rooms.get(roomId);
    return room && room.users[socket.id] ? room : null;
  };
  const organizerRoom = (roomId) => {
    const room = memberRoom(roomId);
    return room && room.users[socket.id].isOrganizer ? room : null;
  };

  // Tira este socket da sala em que está
  const leaveRoom = () => {
    const room = rooms.get(socket.roomId);
    if (!room) return;

    socket.leave(room.id);
    delete room.users[socket.id];
    if (isEmpty(room)) room.emptySince = Date.now();
    broadcastRoomUpdate(room.id);
  };

  // Entrar na sala
  on('join-room', (payload) => {
    const { roomId } = payload;
    if (!isRoomId(roomId)) return;

    const safeUserName = cleanText(payload.userName, 30) || 'Usuário';
    const organizerToken = cleanToken(payload.organizerToken);

    let room = rooms.get(roomId);
    if (!room) {
      if (!hasRoomSpace()) return;
      room = {
        id: roomId,
        name: 'Planning Poker Room',
        organizerName: safeUserName,
        organizerToken,
        cardDeck: [...DEFAULT_DECK],
        tasks: [],
        currentTaskId: null,
        votesRevealed: false,
        users: {},
        votes: {},
        emptySince: Date.now()
      };
      rooms.set(roomId, room);
    }

    // Um socket fica em uma sala só, senão uma única conexão manteria várias salas ocupadas
    if (socket.roomId !== roomId) leaveRoom();

    socket.join(roomId);
    socket.roomId = roomId;
    socket.userName = safeUserName;

    // Sala com token: só organiza quem tem o token.
    // Sala sem token: organiza quem chegou primeiro, sem confiar no que o cliente diz ser.
    let userIsOrganizer;
    if (room.organizerToken) {
      userIsOrganizer = room.organizerToken === organizerToken;
    } else {
      userIsOrganizer = Object.keys(room.users).length === 0 || !!room.users[socket.id]?.isOrganizer;
      if (userIsOrganizer) room.organizerToken = organizerToken;
    }

    room.users[socket.id] = {
      id: socket.id,
      name: safeUserName,
      isOrganizer: userIsOrganizer
    };

    if (userIsOrganizer) {
      room.organizerName = safeUserName;
    }

    broadcastRoomUpdate(roomId);
  });

  // Update Opções da sala (deck, nome da sala)
  on('update-settings', ({ roomId, cardDeck, roomName }) => {
    const room = organizerRoom(roomId);
    if (!room) return;

    if (Array.isArray(cardDeck)) {
      room.cardDeck = cardDeck.map(c => cleanText(c, 8)).filter(Boolean).slice(0, MAX_CARDS);
    }
    room.name = cleanText(roomName, 40) || room.name;

    broadcastRoomUpdate(roomId);
  });

  // gestao de Tarefas
  on('add-task', ({ roomId, task }) => {
    const room = organizerRoom(roomId);
    if (!room || room.tasks.length >= MAX_TASKS)
      return;

    const newTask = {
      id: crypto.randomUUID().substring(0, 6),
      title: cleanText(task.title, 90),
      description: cleanText(task.description, MAX_DESCRIPTION),
      status: 'pending', // pending, voting, completed
      finalScore: null
    };

    room.tasks.push(newTask);
    
    // Se eh a primeira, define como ativa
    if (!room.currentTaskId && room.tasks.length === 1) {
      room.currentTaskId = newTask.id;
      newTask.status = 'voting';
    }

    broadcastRoomUpdate(roomId);
  });

  on('update-task', ({ roomId, taskId, task }) => {
    const room = organizerRoom(roomId);
    if (!room) return;

    // Status e pontuação só mudam pelos eventos próprios
    const t = room.tasks.find(x => x.id === taskId);
    if (t) {
      if (task.title !== undefined)
        t.title = cleanText(task.title, 90);
      if (task.description !== undefined)
        t.description = cleanText(task.description, MAX_DESCRIPTION);
    }

    broadcastRoomUpdate(roomId);
  });

  on('delete-task', ({ roomId, taskId }) => {
    const room = organizerRoom(roomId);
    if (!room) return;

    room.tasks = room.tasks.filter(x => x.id !== taskId);
    if (room.currentTaskId === taskId) {
      room.currentTaskId = room.tasks.length > 0 ? room.tasks[0].id : null;
      room.votesRevealed = false;
    }
    // Limpa votos pra tarefas deletadas
    if (room.votes[taskId]) {
      delete room.votes[taskId];
    }

    broadcastRoomUpdate(roomId);
  });

  on('set-current-task', ({ roomId, taskId }) => {
    const room = organizerRoom(roomId);
    if (!room) return;

    const targetTask = room.tasks.find(t => t.id === taskId);
    if (!targetTask) return;

    room.currentTaskId = taskId;
    if (targetTask.status === 'completed') {
      room.votesRevealed = true;
    } else {
      if (targetTask.status === 'pending') {
        targetTask.status = 'voting';
      }
      room.votesRevealed = false;
    }

    broadcastRoomUpdate(roomId);
  });

  // Voting
  on('cast-vote', ({ roomId, taskId, vote }) => {
    const room = memberRoom(roomId);
    if (!room) return;

    const task = room.tasks.find(x => x.id === taskId);
    if (!task || task.status === 'completed') return;
    if (!room.cardDeck.includes(vote)) return;

    if (!room.votes[taskId]) {
      room.votes[taskId] = {};
    }

    room.votes[taskId][socket.id] = vote;
    votesTotal.inc();

    broadcastRoomUpdate(roomId);
  });

  on('clear-vote', ({ roomId, taskId }) => {
    const room = memberRoom(roomId);
    if (!room) return;

    const task = room.tasks.find(x => x.id === taskId);
    if (!task || task.status === 'completed') return;

    if (room.votes[taskId] && room.votes[taskId][socket.id] !== undefined) {
      delete room.votes[taskId][socket.id];
    }

    broadcastRoomUpdate(roomId);
  });

  on('reveal-votes', ({ roomId, revealed }) => {
    const room = organizerRoom(roomId);
    if (!room) return;

    room.votesRevealed = revealed === true;

    broadcastRoomUpdate(roomId);
  });

  on('reset-task-votes', ({ roomId, taskId }) => {
    const room = organizerRoom(roomId);
    if (!room) return;

    const tId = taskId || room.currentTaskId;
    const t = room.tasks.find(x => x.id === tId);
    if (!t) return;

    if (room.votes[tId]) {
      room.votes[tId] = {};
    }
    room.votesRevealed = false;

    t.status = 'voting';
    t.finalScore = null;
    t.completedVotes = null;

    broadcastRoomUpdate(roomId);
  });

  on('set-final-score', ({ roomId, taskId, score }) => {
    const room = organizerRoom(roomId);
    if (!room) return;

    const t = room.tasks.find(x => x.id === taskId);
    if (t && room.cardDeck.includes(score)) {
      t.finalScore = score;

      if (t.status !== 'completed' || !t.completedVotes) {
        t.status = 'completed';

        const taskVotes = room.votes[taskId] || {};
        const completedVotes = [];

        for (const sId in taskVotes) {
          const voteVal = taskVotes[sId];
          const userObj = room.users[sId];
          const userName = userObj ? userObj.name : (socket.id === sId ? socket.userName : 'Usuário');
          completedVotes.push({
            id: sId,
            name: userName,
            vote: voteVal
          });
        }

        t.completedVotes = completedVotes;
      }

      room.votesRevealed = true;
    }

    broadcastRoomUpdate(roomId);
  });

  // Disconnect
  on('disconnect', () => {
    console.log(`User disconnected: ${socket.id}`);
    leaveRoom();
  });
});

/**
 * Helper function to send room state to clients
 * If votes are NOT revealed, hide the actual vote values for other players so players don't see others' votes,
 * but keep the user's own vote value for targetSocketId so they know what card they selected.
 * @param {*} room sala alvo
 * @param {string|null} targetSocketId ID do socket destinatário
 * @returns objeto com a sala e os votos sanitizados
 */
function sanitizeRoom(room, targetSocketId = null) {
  const sanitizedVotes = {};
  
  for (const taskId in room.votes) {
    sanitizedVotes[taskId] = {};
    const task = room.tasks.find(t => t.id === taskId);
    const isCompleted = task && task.status === 'completed';

    for (const socketId in room.votes[taskId]) {
      const isRevealed = room.votesRevealed && taskId === room.currentTaskId;
      if (isRevealed || isCompleted || socketId === targetSocketId) {
        sanitizedVotes[taskId][socketId] = room.votes[taskId][socketId];
      } else {
        // Only indicate that the user has voted (true), hide value
        sanitizedVotes[taskId][socketId] = true;
      }
    }
  }

  // O token de organização nunca sai do servidor
  const { organizerToken, emptySince, ...publicRoom } = room;

  return {
    ...publicRoom,
    votes: sanitizedVotes,
  };
}

/**
 * Broadcast sanitized room state to each connected client socket in the room
 * @param {string} roomId ID da sala
 */
function broadcastRoomUpdate(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;

  const roomSockets = io.sockets.adapter.rooms.get(roomId);
  if (roomSockets) {
    for (const socketId of roomSockets) {
      const clientSocket = io.sockets.sockets.get(socketId);
      if (clientSocket) {
        clientSocket.emit('room-update', sanitizeRoom(room, socketId));
      }
    }
  }
}

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  console.log(`Planning Poker server running on port ${PORT}`);
});

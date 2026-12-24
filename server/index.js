const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

// Banco de dados em memória
// roomId -> Room Object
const rooms = new Map();

// Default card deck
const DEFAULT_DECK = ['1', '2', '3', '5', '?', '☕'];

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Create a new room endpoint
app.post('/api/rooms', (req, res) => {
  const { roomName, organizerName, organizerToken } = req.body;
  
  if (organizerToken) {
    for (const [rId, rObj] of rooms.entries()) {
      if (rObj.organizerToken === organizerToken) {
        rooms.delete(rId);
      }
    }
  }

  const roomId = uuidv4().substring(0, 8);
  
  const newRoom = {
    id: roomId,
    name: roomName ? roomName.trim().substring(0, 40) : 'Planning Poker',
    organizerName: organizerName ? organizerName.trim().substring(0, 30) : 'Organizador',
    organizerToken: organizerToken || null,
    cardDeck: [...DEFAULT_DECK],
    tasks: [],
    currentTaskId: null,
    votesRevealed: false,
    users: {}, // socketId -> { id, name, isOrganizer }
    votes: {} // taskId -> { socketId -> value }
  };

  rooms.set(roomId, newRoom);
  res.json(newRoom);
});

// Get detalhes da sala
app.get('/api/rooms/:roomId', (req, res) => {
  const { roomId } = req.params;
  const room = rooms.get(roomId);
  if (!room) {
    return res.status(404).json({ error: 'Room not found' });
  }
  res.json(room);
});

// Serve o frontend estatico em produção
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, '../client/dist')));
  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '../client/dist/index.html'));
  });
}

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

  // Entrar na sala
  on('join-room', ({ roomId, userName, isOrganizer, organizerToken }) => {
    const safeUserName = userName ? userName.trim().substring(0, 30) : 'Usuário';

    let room = rooms.get(roomId);
    if (!room) {
      room = {
        id: roomId,
        name: 'Planning Poker Room',
        organizerName: safeUserName,
        organizerToken: organizerToken || null,
        cardDeck: [...DEFAULT_DECK],
        tasks: [],
        currentTaskId: null,
        votesRevealed: false,
        users: {},
        votes: {}
      };
      rooms.set(roomId, room);
    }

    socket.join(roomId);
    socket.roomId = roomId;
    socket.userName = safeUserName;

    let userIsOrganizer = false;
    if (organizerToken && room.organizerToken && room.organizerToken === organizerToken) {
      userIsOrganizer = true;
    } else if (!room.organizerToken && (isOrganizer || Object.keys(room.users).length === 0)) {
      if (organizerToken) {
        room.organizerToken = organizerToken;
      }
      userIsOrganizer = true;
    } else {
      userIsOrganizer = isOrganizer && (!room.organizerToken || room.organizerToken === organizerToken);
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
    const room = rooms.get(roomId);
    if (!room) return;

    if (cardDeck && Array.isArray(cardDeck)) {
      room.cardDeck = cardDeck.map(c => String(c).trim().substring(0, 8));
    }
    if (roomName) room.name = String(roomName).trim().substring(0, 40);

    broadcastRoomUpdate(roomId);
  });

  // gestao de Tarefas
  on('add-task', ({ roomId, task }) => {
    const room = rooms.get(roomId);
    if (!room)
      return;

    const newTask = {
      id: uuidv4().substring(0, 6),
      title: String(task.title || '').trim().substring(0, 90),
      description: String(task.description || '').trim().substring(0, 300),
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
    const room = rooms.get(roomId);
    if (!room) return;

    const t = room.tasks.find(x => x.id === taskId);
    if (t) {
      if (task.title !== undefined)
        t.title = String(task.title).trim().substring(0, 90);
      if (task.description !== undefined)
        t.description = String(task.description).trim().substring(0, 300);
      if (task.status !== undefined)
        t.status = task.status;
      if (task.finalScore !== undefined)
        t.finalScore = task.finalScore;
    }

    broadcastRoomUpdate(roomId);
  });

  on('delete-task', ({ roomId, taskId }) => {
    const room = rooms.get(roomId);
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
    const room = rooms.get(roomId);
    if (!room) return;

    room.currentTaskId = taskId;

    const targetTask = room.tasks.find(t => t.id === taskId);
    if (targetTask) {
      if (targetTask.status === 'completed') {
        room.votesRevealed = true;
      } else {
        if (targetTask.status === 'pending') {
          targetTask.status = 'voting';
        }
        room.votesRevealed = false;
      }
    }

    broadcastRoomUpdate(roomId);
  });

  // Voting
  on('cast-vote', ({ roomId, taskId, vote }) => {
    const room = rooms.get(roomId);
    if (!room) return;

    const task = room.tasks.find(x => x.id === taskId);
    if (task && task.status === 'completed') return;

    if (!room.votes[taskId]) {
      room.votes[taskId] = {};
    }

    room.votes[taskId][socket.id] = vote;

    broadcastRoomUpdate(roomId);
  });

  on('clear-vote', ({ roomId, taskId }) => {
    const room = rooms.get(roomId);
    if (!room) return;

    const task = room.tasks.find(x => x.id === taskId);
    if (task && task.status === 'completed') return;

    if (room.votes[taskId] && room.votes[taskId][socket.id] !== undefined) {
      delete room.votes[taskId][socket.id];
    }

    broadcastRoomUpdate(roomId);
  });

  on('reveal-votes', ({ roomId, revealed }) => {
    const room = rooms.get(roomId);
    if (!room) return;

    room.votesRevealed = revealed;

    broadcastRoomUpdate(roomId);
  });

  on('reset-task-votes', ({ roomId, taskId }) => {
    const room = rooms.get(roomId);
    if (!room) return;

    const tId = taskId || room.currentTaskId;
    if (!tId) return;

    if (room.votes[tId]) {
      room.votes[tId] = {};
    }
    room.votesRevealed = false;

    const t = room.tasks.find(x => x.id === tId);
    if (t) {
      t.status = 'voting';
      t.finalScore = null;
      t.completedVotes = null;
    }

    broadcastRoomUpdate(roomId);
  });

  on('set-final-score', ({ roomId, taskId, score }) => {
    const room = rooms.get(roomId);
    if (!room) return;

    const t = room.tasks.find(x => x.id === taskId);
    if (t) {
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
    const roomId = socket.roomId;
    if (roomId && rooms.has(roomId)) {
      const room = rooms.get(roomId);
      delete room.users[socket.id];
      broadcastRoomUpdate(roomId);
    }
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
      if (room.votesRevealed || isCompleted || socketId === targetSocketId) {
        sanitizedVotes[taskId][socketId] = room.votes[taskId][socketId];
      } else {
        // Only indicate that the user has voted (true), hide value
        sanitizedVotes[taskId][socketId] = true;
      }
    }
  }

  return {
    ...room,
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

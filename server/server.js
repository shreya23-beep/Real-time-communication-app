import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';

const app = express();
const ALLOWED_ORIGIN = process.env.CLIENT_ORIGIN
  ? process.env.CLIENT_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean)
  : '*';

app.use(cors({ origin: ALLOWED_ORIGIN }));

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'connecthub-signaling' });
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: ALLOWED_ORIGIN,
    methods: ['GET', 'POST'],
  },
  maxHttpBufferSize: 1e8,
});

const PORT = process.env.PORT || 5000;

// Track all online users: { [socketId]: { username, currentRoom } }
const onlineUsers = {};

io.on('connection', (socket) => {
  // 1. User registers/connects
  socket.on('register-user', (username) => {
    socket.data.username = username;
    onlineUsers[socket.id] = { username, currentRoom: null };
    io.emit('online-users-list', Object.entries(onlineUsers).map(([id, u]) => ({ socketId: id, username: u.username })));
  });

  // 2. Join a room
  socket.on('join-room', ({ roomId, username }) => {
    const normalizedRoom = (roomId || '').trim().toUpperCase();
    if (!normalizedRoom) return;

    socket.join(normalizedRoom);
    socket.data.username = username || 'Friend';
    socket.data.roomId = normalizedRoom;

    if (onlineUsers[socket.id]) {
      onlineUsers[socket.id].currentRoom = normalizedRoom;
    }

    const clients = Array.from(io.sockets.adapter.rooms.get(normalizedRoom) || []);
    const existingInRoom = clients
      .filter((id) => id !== socket.id)
      .map((id) => ({
        socketId: id,
        username: onlineUsers[id]?.username || 'Friend',
      }));

    socket.emit('all-users', existingInRoom);

    socket.to(normalizedRoom).emit('user-joined', {
      socketId: socket.id,
      username: socket.data.username,
    });
  });

  // 3. Direct Friend Invite / Ring
  socket.on('direct-invite', ({ targetUsername, fromUser, roomId }) => {
    const normalizedRoom = (roomId || '').trim().toUpperCase();
    const targetEntry = Object.entries(onlineUsers).find(
      ([id, u]) => u.username.toLowerCase() === targetUsername.toLowerCase().trim() && id !== socket.id
    );

    if (targetEntry) {
      const [targetSocketId] = targetEntry;
      io.to(targetSocketId).emit('incoming-call-invite', {
        callerSocketId: socket.id,
        fromUser,
        roomId: normalizedRoom,
      });
      socket.emit('invite-status', { success: true, message: `Calling ${targetUsername}... 🌸` });
    } else {
      socket.emit('invite-status', { success: false, message: `User "${targetUsername}" is not online right now.` });
    }
  });

  // 4. Decline Call Relay
  socket.on('decline-call', ({ callerSocketId, declinerName }) => {
    if (callerSocketId) {
      io.to(callerSocketId).emit('call-declined', {
        declinerName,
      });
    }
  });

  // 5. Chat messages
  socket.on('send-message', ({ roomId, message }) => {
    const normalizedRoom = (roomId || socket.data.roomId || '').trim().toUpperCase();
    if (!normalizedRoom) return;
    socket.to(normalizedRoom).emit('receive-message', message);
  });

  // 6. WebRTC Signaling Handshake
  socket.on('signal', ({ targetSocketId, signalData }) => {
    io.to(targetSocketId).emit('signal', {
      senderSocketId: socket.id,
      senderUsername: socket.data.username,
      signalData,
    });
  });

  // 7. Disconnect
  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    if (roomId) {
      socket.to(roomId).emit('user-left', { socketId: socket.id });
    }
    delete onlineUsers[socket.id];
    io.emit('online-users-list', Object.entries(onlineUsers).map(([id, u]) => ({ socketId: id, username: u.username })));
  });
});

server.listen(PORT, () => {
  console.log(`ConnectHub Multi-user signaling server running on http://localhost:${PORT}`);
});
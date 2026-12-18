import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const ALLOWED_ORIGIN = process.env.CLIENT_ORIGIN
  ? process.env.CLIENT_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean)
  : '*';

app.use(cors({ origin: ALLOWED_ORIGIN }));

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// --- Auth Config & User Store ---
const AUTH_SECRET = process.env.AUTH_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.AUTH_SECRET) {
  console.warn(
    'Warning: AUTH_SECRET is not set. Using a temporary secret; set AUTH_SECRET in env to persist sessions across restarts.'
  );
}
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const DATA_DIR = path.join(__dirname, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');

function loadUsers() {
  try {
    if (!fs.existsSync(USERS_FILE)) return [];
    const raw = fs.readFileSync(USERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn('Could not read users file, starting fresh:', err.message);
    return [];
  }
}

function saveUsers(users) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), 'utf8');
  } catch (err) {
    console.warn('Could not persist users file:', err.message);
  }
}

const users = loadUsers();

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function toBase64Url(input) {
  return Buffer.from(input).toString('base64url');
}

function signToken(payload) {
  const encoded = toBase64Url(JSON.stringify(payload));
  const signature = crypto
    .createHmac('sha256', AUTH_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', AUTH_SECRET)
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
  };
}

function createAuthResponse(user) {
  const payload = {
    ...publicUser(user),
    exp: Date.now() + TOKEN_TTL_MS,
  };
  return {
    token: signToken(payload),
    user: publicUser(user),
  };
}

function getBearerToken(req) {
  const header = req.headers.authorization || '';
  if (header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  return '';
}

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'connecthub-signaling' });
});

app.post('/api/auth/register', (req, res) => {
  const name = String(req.body?.name || '').trim();
  const username = String(req.body?.username || '').trim().toLowerCase();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (name.length < 2 || name.length > 40) {
    return res.status(400).json({ error: 'Display name must be between 2 and 40 characters.' });
  }
  if (!/^[a-z0-9._-]{3,24}$/.test(username)) {
    return res.status(400).json({
      error: 'Username must be 3–24 characters using letters, numbers, ".", "_", or "-".',
    });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
  }

  if (users.some((u) => u.username === username)) {
    return res.status(409).json({ error: 'That username is already taken.' });
  }
  if (users.some((u) => u.email === email)) {
    return res.status(409).json({ error: 'An account with that email already exists.' });
  }

  const newUser = {
    id: crypto.randomUUID(),
    name,
    username,
    email,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  };

  users.push(newUser);
  saveUsers(users);

  return res.status(201).json(createAuthResponse(newUser));
});

app.post('/api/auth/login', (req, res) => {
  const identifier = String(req.body?.identifier || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!identifier || !password) {
    return res.status(400).json({ error: 'Please enter your email/username and password.' });
  }

  const user = users.find((u) => u.email === identifier || u.username === identifier);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: 'Invalid email/username or password.' });
  }

  return res.json(createAuthResponse(user));
});

app.get('/api/auth/me', (req, res) => {
  const token = getBearerToken(req);
  const payload = verifyToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Session expired. Please sign in again.' });
  }

  const stored = users.find((u) => u.id === payload.id);
  const user = stored ? publicUser(stored) : {
    id: payload.id,
    name: payload.name,
    username: payload.username,
    email: payload.email,
  };
  return res.json({ user });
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

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (token) {
    const payload = verifyToken(token);
    if (payload) {
      socket.data.user = {
        id: payload.id,
        name: payload.name,
        username: payload.username,
      };
      socket.data.username = payload.name;
    }
  }
  next();
});

io.on('connection', (socket) => {
  // 1. User registers/connects
  socket.on('register-user', (username) => {
    const effectiveName = socket.data.user?.name || username || 'Friend';
    socket.data.username = effectiveName;
    onlineUsers[socket.id] = { username: effectiveName, currentRoom: null };
    io.emit(
      'online-users-list',
      Object.entries(onlineUsers).map(([id, u]) => ({ socketId: id, username: u.username }))
    );
  });

  // 2. Join a room
  socket.on('join-room', ({ roomId, username }) => {
    const normalizedRoom = (roomId || '').trim().toUpperCase();
    if (!normalizedRoom) return;

    const effectiveName = socket.data.user?.name || username || 'Friend';
    socket.join(normalizedRoom);
    socket.data.username = effectiveName;
    socket.data.roomId = normalizedRoom;

    if (!onlineUsers[socket.id]) {
      onlineUsers[socket.id] = { username: effectiveName, currentRoom: normalizedRoom };
    } else {
      onlineUsers[socket.id].username = effectiveName;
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
      username: effectiveName,
    });
  });

  // 3. Chat messages
  socket.on('send-message', ({ roomId, message }) => {
    const normalizedRoom = (roomId || socket.data.roomId || '').trim().toUpperCase();
    if (!normalizedRoom) return;
    socket.to(normalizedRoom).emit('receive-message', message);
  });

  // 4. WebRTC Signaling Handshake
  socket.on('signal', ({ targetSocketId, signalData }) => {
    io.to(targetSocketId).emit('signal', {
      senderSocketId: socket.id,
      senderUsername: socket.data.username,
      signalData,
    });
  });

  // 5. Disconnect
  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    if (roomId) {
      socket.to(roomId).emit('user-left', { socketId: socket.id });
    }
    delete onlineUsers[socket.id];
    io.emit(
      'online-users-list',
      Object.entries(onlineUsers).map(([id, u]) => ({ socketId: id, username: u.username }))
    );
  });
});

server.listen(PORT, () => {
  console.log(`ConnectHub Multi-user signaling server running on http://localhost:${PORT}`);
});

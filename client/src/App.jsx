import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

const RAW_SERVER_URL = (import.meta.env.VITE_SERVER_URL || 'http://localhost:5000').trim();
const SERVER_URL = (
  /^https?:\/\//i.test(RAW_SERVER_URL) ? RAW_SERVER_URL : `https://${RAW_SERVER_URL}`
).replace(/\/+$/, '');

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateHubCode() {
  const bytes = new Uint8Array(6);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const chars = Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]);
  return `${chars.slice(0, 3).join('')}-${chars.slice(3, 6).join('')}`;
}

function normalizeHubCode(raw) {
  return (raw || '').trim().toUpperCase();
}

function getShareLink(code) {
  if (typeof window === 'undefined') return '';
  return `${window.location.origin}${window.location.pathname}?code=${encodeURIComponent(code)}`;
}

async function copyToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

const ICE_SERVERS = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

function RemoteVideo({ stream, name }) {
  const videoRef = useRef(null);

  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  return (
    <div className="mini-video-card">
      <span className="mini-participant-tag">{name} ✨</span>
      <video ref={videoRef} autoPlay playsInline className="natural-stream" />
    </div>
  );
}

const AUTH_TOKEN_KEY = 'connecthub_token';

function App() {
  const [initialUrlCode] = useState(() => {
    if (typeof window === 'undefined') return '';
    return normalizeHubCode(new URLSearchParams(window.location.search).get('code'));
  });
  const [authToken, setAuthToken] = useState(() => {
    if (typeof window === 'undefined') return '';
    return localStorage.getItem(AUTH_TOKEN_KEY) || '';
  });
  const [authUser, setAuthUser] = useState(null);
  const [authChecking, setAuthChecking] = useState(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(localStorage.getItem(AUTH_TOKEN_KEY));
  });
  const [authMode, setAuthMode] = useState('login');
  const [authName, setAuthName] = useState('');
  const [authUsername, setAuthUsername] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authIdentifier, setAuthIdentifier] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authConfirmPassword, setAuthConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authSlowHint, setAuthSlowHint] = useState(false);

  const [joinMode, setJoinMode] = useState(() => (initialUrlCode ? 'join' : 'create'));
  const [createCode, setCreateCode] = useState(() => generateHubCode());
  const [joinCodeInput, setJoinCodeInput] = useState(() => initialUrlCode);
  const [roomId, setRoomId] = useState(() => initialUrlCode || '');
  const [username, setUsername] = useState('');
  const [joinError, setJoinError] = useState('');
  const [copiedState, setCopiedState] = useState(null);
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState('Sign in to connect');
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState(null);
  const [isAppInstalled, setIsAppInstalled] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia?.('(display-mode: standalone)').matches ||
      window.navigator?.standalone === true
    );
  });
  const [isIosDevice] = useState(() => {
    if (typeof window === 'undefined') return false;
    return /iPad|iPhone|iPod/.test(window.navigator.userAgent) && !window.MSStream;
  });
  const [showIosInstallTip, setShowIosInstallTip] = useState(false);
  const copyTimerRef = useRef(null);
  const feedbackTimerRef = useRef(null);

  // Feedback Toast State
  const [feedbackNotice, setFeedbackNotice] = useState('');

  // Chat State
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState('');
  const [mobileTab, setMobileTab] = useState('chat');
  const [unreadCount, setUnreadCount] = useState(0);
  const mobileTabRef = useRef('chat');

  useEffect(() => {
    mobileTabRef.current = mobileTab;
  }, [mobileTab]);

  const handleSelectMobileTab = (tab) => {
    setMobileTab(tab);
    if (tab === 'chat') {
      setUnreadCount(0);
    }
  };

  // Starts with Camera OFF by default
  const [isVideoEnabled, setIsVideoEnabled] = useState(false);
  const [isAudioEnabled, setIsAudioEnabled] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);

  // Peer & Media State
  const [peers, setPeers] = useState([]);
  const [callParticipantIds, setCallParticipantIds] = useState([]);
  const callParticipantCount = Math.max(peers.length, callParticipantIds.length);
  const isInCall = callParticipantCount > 0;
  const socketRef = useRef(null);
  const peersRef = useRef({});
  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const localVideoRef = useRef(null);
  const chatBottomRef = useRef(null);

  // Bind local camera preview
  useEffect(() => {
    if (joined && localVideoRef.current && localStreamRef.current && !isScreenSharing) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play().catch((e) => console.warn('Local play error:', e));
    }
  }, [joined, isScreenSharing]);

  // Verify saved login session on startup
  useEffect(() => {
    if (!authToken || authUser) {
      return;
    }

    let cancelled = false;
    const slowTimer = setTimeout(() => {
      if (!cancelled) setAuthSlowHint(true);
    }, 3500);

    fetch(`${SERVER_URL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error('Session expired');
        }
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        setAuthUser(data.user);
        setUsername(data.user.name);
        setStatus('Connecting...');
      })
      .catch(() => {
        if (cancelled) return;
        localStorage.removeItem(AUTH_TOKEN_KEY);
        setAuthToken('');
        setAuthUser(null);
        setStatus('Sign in to connect');
      })
      .finally(() => {
        clearTimeout(slowTimer);
        if (!cancelled) {
          setAuthSlowHint(false);
          setAuthChecking(false);
        }
      });

    return () => {
      cancelled = true;
      clearTimeout(slowTimer);
    };
  }, [authToken, authUser]);

  useEffect(() => {
    if (!authUser || !authToken) {
      return undefined;
    }

    const socket = io(SERVER_URL, {
      transports: ['websocket', 'polling'],
      auth: { token: authToken },
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setStatus(`Online • ID: ${socket.id.slice(0, 5)}`);
    });

    socket.on('connect_error', (err) => {
      setStatus(`Offline • ${err.message}`);
    });

    socket.on('receive-message', (incomingMsg) => {
      setMessages((prev) => [...prev, incomingMsg]);
      if (mobileTabRef.current !== 'chat') {
        setUnreadCount((count) => count + 1);
      }
    });

    socket.on('all-users', async (users) => {
      setCallParticipantIds(users.map((u) => u.socketId));
      for (const user of users) {
        const pc = createPeerConnection(user.socketId, user.username);
        peersRef.current[user.socketId] = { pc, name: user.username };

        const currentStream = screenStreamRef.current || localStreamRef.current;
        if (currentStream) {
          currentStream.getTracks().forEach((track) => {
            pc.addTrack(track, currentStream);
          });
        }

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        socket.emit('signal', {
          targetSocketId: user.socketId,
          signalData: { type: 'offer', sdp: offer },
        });
      }
    });

    socket.on('user-joined', ({ socketId, username: peerName }) => {
      if (socketId) {
        setCallParticipantIds((prev) => (prev.includes(socketId) ? prev : [...prev, socketId]));
      }
      setStatus(`${peerName} joined the lounge 🌸`);
    });

    socket.on('signal', async ({ senderSocketId, senderUsername, signalData }) => {
      let peerObj = peersRef.current[senderSocketId];

      if (!peerObj) {
        const pc = createPeerConnection(senderSocketId, senderUsername);
        peerObj = { pc, name: senderUsername };
        peersRef.current[senderSocketId] = peerObj;

        const currentStream = screenStreamRef.current || localStreamRef.current;
        if (currentStream) {
          currentStream.getTracks().forEach((track) => {
            pc.addTrack(track, currentStream);
          });
        }
      }

      const pc = peerObj.pc;

      if (signalData.type === 'offer') {
        await pc.setRemoteDescription(new RTCSessionDescription(signalData.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        socket.emit('signal', {
          targetSocketId: senderSocketId,
          signalData: { type: 'answer', sdp: answer },
        });
      } else if (signalData.type === 'answer') {
        await pc.setRemoteDescription(new RTCSessionDescription(signalData.sdp));
      } else if (signalData.type === 'candidate') {
        await pc.addIceCandidate(new RTCIceCandidate(signalData.candidate));
      }
    });

    socket.on('user-left', ({ socketId }) => {
      if (peersRef.current[socketId]) {
        peersRef.current[socketId].pc.close();
        delete peersRef.current[socketId];
      }
      setPeers((prev) => prev.filter((p) => p.peerId !== socketId));
      setCallParticipantIds((prev) => prev.filter((id) => id !== socketId));
      setStatus('A participant left');
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [authUser, authToken]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const handleBeforeInstallPrompt = (e) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };

    const handleAppInstalled = () => {
      setDeferredInstallPrompt(null);
      setIsAppInstalled(true);
      setShowIosInstallTip(false);
      setFeedbackNotice('🎉 ConnectHub installed! Launch it anytime from your device.');
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = setTimeout(() => setFeedbackNotice(''), 4500);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleInstallApp = async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice?.outcome === 'accepted') {
        setDeferredInstallPrompt(null);
      }
      return;
    }
    if (isIosDevice && !isAppInstalled) {
      setShowIosInstallTip(true);
    }
  };

  const showFeedback = (message, duration = 3500) => {
    setFeedbackNotice(message);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setFeedbackNotice(''), duration);
  };

  const triggerCopiedBadge = (kind) => {
    setCopiedState(kind);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedState(null), 2000);
  };

  const handleCopyCode = async (codeToCopy = roomId) => {
    const normalized = normalizeHubCode(codeToCopy);
    if (!normalized) return;
    const ok = await copyToClipboard(normalized);
    if (ok) {
      triggerCopiedBadge('code');
      showFeedback(`📋 Hub code ${normalized} copied! Share it with friends.`);
    } else {
      showFeedback(`Copy failed — please copy manually: ${normalized}`);
    }
  };

  const handleCopyShareLink = async (codeToCopy = roomId) => {
    const normalized = normalizeHubCode(codeToCopy);
    if (!normalized) return;
    const link = getShareLink(normalized);
    const ok = await copyToClipboard(link);
    if (ok) {
      triggerCopiedBadge('link');
      showFeedback(`🔗 Invite link for ${normalized} copied!`);
    } else {
      showFeedback(`Copy failed — share this code: ${normalized}`);
    }
  };

  const handleRegenerateCode = () => {
    setCreateCode(generateHubCode());
    setCopiedState(null);
    setJoinError('');
  };

  const handleSwitchJoinMode = (mode) => {
    setJoinMode(mode);
    setJoinError('');
    setCopiedState(null);
  };

  const syncUrlWithCode = (code) => {
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState({}, '', getShareLink(code));
    }
  };

  const createPeerConnection = (targetSocketId, targetName) => {
    const pc = new RTCPeerConnection(ICE_SERVERS);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        socketRef.current.emit('signal', {
          targetSocketId,
          signalData: { type: 'candidate', candidate: event.candidate },
        });
      }
    };

    pc.ontrack = (event) => {
      const incomingStream = event.streams[0];
      setPeers((prev) => {
        const existing = prev.find((p) => p.peerId === targetSocketId);
        if (existing) {
          return prev.map((p) =>
            p.peerId === targetSocketId ? { ...p, stream: incomingStream } : p
          );
        }
        return [...prev, { peerId: targetSocketId, name: targetName, stream: incomingStream }];
      });
    };

    return pc;
  };

  // Initialize media with video track turned off
  const initMediaWithCameraOff = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 } },
        audio: true,
      });

      // Disable camera track right away
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.enabled = false;
      }

      localStreamRef.current = stream;
      setIsVideoEnabled(false);
    } catch (err) {
      console.warn('Media access error:', err);
    }
  };

  const handleSwitchAuthMode = (mode) => {
    setAuthMode(mode);
    setAuthError('');
    setShowPassword(false);
  };

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');

    let endpoint = '/api/auth/login';
    let body = {};

    if (authMode === 'login') {
      const cleanId = authIdentifier.trim();
      if (!cleanId || !authPassword) {
        setAuthError('Please enter your email/username and password.');
        return;
      }
      body = { identifier: cleanId, password: authPassword };
    } else {
      const cleanName = authName.trim();
      const cleanUsername = authUsername.trim().toLowerCase();
      const cleanEmail = authEmail.trim().toLowerCase();

      if (cleanName.length < 2) {
        setAuthError('Please enter a display name (at least 2 characters).');
        return;
      }
      if (!/^[a-z0-9._-]{3,24}$/.test(cleanUsername)) {
        setAuthError('Username must be 3–24 characters (letters, numbers, ".", "_", "-").');
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        setAuthError('Please enter a valid email address.');
        return;
      }
      if (authPassword.length < 6) {
        setAuthError('Password must be at least 6 characters long.');
        return;
      }
      if (authPassword !== authConfirmPassword) {
        setAuthError('Passwords do not match.');
        return;
      }
      endpoint = '/api/auth/register';
      body = { name: cleanName, username: cleanUsername, email: cleanEmail, password: authPassword };
    }

    setAuthSubmitting(true);
    setAuthSlowHint(false);
    const slowTimer = setTimeout(() => setAuthSlowHint(true), 3500);

    try {
      const res = await fetch(`${SERVER_URL}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAuthError(data.error || 'Authentication failed. Please try again.');
        return;
      }

      localStorage.setItem(AUTH_TOKEN_KEY, data.token);
      setAuthToken(data.token);
      setAuthUser(data.user);
      setUsername(data.user.name);
      setAuthPassword('');
      setAuthConfirmPassword('');
      setStatus('Connecting...');
      showFeedback(
        authMode === 'login'
          ? `Welcome back, ${data.user.name}! 🌸`
          : `Account created! Welcome, ${data.user.name}! 🌸`
      );
    } catch {
      setAuthError('Could not reach the server. Please check your connection and try again.');
    } finally {
      clearTimeout(slowTimer);
      setAuthSlowHint(false);
      setAuthSubmitting(false);
    }
  };

  const handleLogout = () => {
    Object.values(peersRef.current).forEach(({ pc }) => pc.close());
    peersRef.current = {};
    setPeers([]);
    setCallParticipantIds([]);

    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }

    localStorage.removeItem(AUTH_TOKEN_KEY);
    setAuthToken('');
    setAuthUser(null);
    setJoined(false);
    setMessages([]);
    setInputText('');
    setUnreadCount(0);
    setMobileTab('chat');
    setIsVideoEnabled(false);
    setIsAudioEnabled(true);
    setIsScreenSharing(false);
    setUsername('');
    setAuthMode('login');
    setAuthName('');
    setAuthUsername('');
    setAuthEmail('');
    setAuthIdentifier('');
    setAuthPassword('');
    setAuthConfirmPassword('');
    setShowPassword(false);
    setAuthError('');
    setJoinError('');
    setStatus('Sign in to connect');
    showFeedback('Signed out safely. See you soon! 🌸');
  };

  const handleJoin = async (e) => {
    if (e) e.preventDefault();
    const cleanName = (authUser?.name || username).trim();
    const targetCode = normalizeHubCode(joinMode === 'create' ? createCode : joinCodeInput);

    if (!cleanName) {
      setJoinError('Please enter your name.');
      return;
    }
    if (!targetCode) {
      setJoinError('Please enter a hub code to join.');
      return;
    }

    setJoinError('');
    setUsername(cleanName);
    setRoomId(targetCode);
    syncUrlWithCode(targetCode);

    await initMediaWithCameraOff();
    socketRef.current?.emit('register-user', cleanName);
    socketRef.current?.emit('join-room', { roomId: targetCode, username: cleanName });
    setJoined(true);
  };

  // Toggle Camera On/Off
  const handleToggleCamera = () => {
    if (localStreamRef.current) {
      const videoTrack = localStreamRef.current.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.enabled = !videoTrack.enabled;
        setIsVideoEnabled(videoTrack.enabled);
      }
    }
  };

  // Toggle Mic On/Off
  const handleToggleMic = () => {
    if (localStreamRef.current) {
      const audioTrack = localStreamRef.current.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = !audioTrack.enabled;
        setIsAudioEnabled(audioTrack.enabled);
      }
    }
  };

  const handleToggleScreenShare = async () => {
    if (!isScreenSharing) {
      try {
        const screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        screenStreamRef.current = screenStream;
        const screenTrack = screenStream.getVideoTracks()[0];

        Object.values(peersRef.current).forEach(({ pc }) => {
          const videoSender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
          if (videoSender) videoSender.replaceTrack(screenTrack);
        });

        if (localVideoRef.current) {
          localVideoRef.current.srcObject = screenStream;
          localVideoRef.current.play().catch((e) => console.warn('Screen play error:', e));
        }

        screenTrack.onended = () => stopScreenShare();
        setIsScreenSharing(true);
      } catch (err) {
        console.error('Screen sharing error:', err);
      }
    } else {
      stopScreenShare();
    }
  };

  const stopScreenShare = () => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((track) => track.stop());
      screenStreamRef.current = null;
    }

    const cameraTrack = localStreamRef.current?.getVideoTracks()[0];
    Object.values(peersRef.current).forEach(({ pc }) => {
      const videoSender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (videoSender && cameraTrack) {
        videoSender.replaceTrack(cameraTrack);
      }
    });

    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play().catch((e) => console.warn('Camera revert error:', e));
    }

    setIsScreenSharing(false);
  };

  const handleSendMessage = (e) => {
    e.preventDefault();
    if (!inputText.trim()) return;

    const message = {
      id: Date.now(),
      sender: username,
      type: 'text',
      content: inputText,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    socketRef.current.emit('send-message', { roomId, message });
    setMessages((prev) => [...prev, message]);
    setInputText('');
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const isImage = file.type.startsWith('image/');
    const isVideo = file.type.startsWith('video/');

    if (!isImage && !isVideo) {
      alert('Please upload an image or video file.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const message = {
        id: Date.now(),
        sender: username,
        type: isImage ? 'image' : 'video',
        content: reader.result,
        fileName: file.name,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };

      socketRef.current.emit('send-message', { roomId, message });
      setMessages((prev) => [...prev, message]);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&display=swap');
        
        * { box-sizing: border-box; margin: 0; padding: 0; }

        body {
          font-family: 'Outfit', sans-serif;
          min-height: 100vh;
          overflow: hidden;
          background: #ffffff;
          color: #4a3b5c;
        }

        .floral-backdrop {
          position: fixed;
          inset: 0;
          background: 
            radial-gradient(circle at 10% 20%, rgba(254, 226, 226, 0.7) 0%, transparent 40%),
            radial-gradient(circle at 90% 80%, rgba(252, 231, 243, 0.8) 0%, transparent 50%),
            radial-gradient(circle at 50% 50%, rgba(243, 232, 255, 0.6) 0%, transparent 60%),
            url('https://images.unsplash.com/photo-1522383225653-ed111181a951?auto=format&fit=crop&w=1920&q=80') center/cover no-repeat;
          opacity: 0.35;
          z-index: 0;
          pointer-events: none;
        }

        .aesthetic-container {
          display: flex;
          flex-direction: column;
          height: 100vh;
          height: 100dvh;
          position: relative;
          z-index: 1;
          overflow: hidden;
        }

        .aesthetic-nav {
          background: rgba(255, 255, 255, 0.88);
          backdrop-filter: blur(20px);
          border-bottom: 1.5px solid rgba(244, 114, 182, 0.2);
          padding: 12px 28px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          box-shadow: 0 4px 20px rgba(244, 114, 182, 0.08);
        }

        .logo-title {
          font-size: 1.35rem;
          font-weight: 700;
          background: linear-gradient(135deg, #ec4899 0%, #a855f7 100%);
          -webkit-background-clip: text;
          -webkit-text-fill-color: transparent;
        }

        .aesthetic-badge {
          background: rgba(236, 72, 153, 0.1);
          border: 1.5px solid rgba(236, 72, 153, 0.35);
          color: #db2777;
          padding: 5px 14px;
          border-radius: 9999px;
          font-size: 0.8rem;
          font-weight: 600;
        }

        .incoming-call-toast {
          position: fixed;
          top: 20px;
          left: 50%;
          transform: translateX(-50%);
          background: #ffffff;
          border: 2px solid #f472b6;
          box-shadow: 0 10px 30px rgba(244, 114, 182, 0.35);
          padding: 14px 24px;
          border-radius: 20px;
          z-index: 999;
          display: flex;
          align-items: center;
          gap: 16px;
          animation: slideDown 0.3s ease;
        }

        @keyframes slideDown {
          from { top: -60px; opacity: 0; }
          to { top: 20px; opacity: 1; }
        }

        .call-toast-text {
          font-size: 0.95rem;
          font-weight: 600;
          color: #4a3b5c;
        }

        .accept-btn {
          background: #10b981;
          color: #fff;
          border: none;
          padding: 8px 16px;
          border-radius: 12px;
          font-weight: 700;
          cursor: pointer;
        }

        .decline-btn {
          background: #ef4444;
          color: #fff;
          border: none;
          padding: 8px 16px;
          border-radius: 12px;
          font-weight: 700;
          cursor: pointer;
        }

        .feedback-banner {
          position: fixed;
          bottom: 24px;
          right: 24px;
          background: #2b1f3d;
          color: #fbcfe8;
          padding: 12px 20px;
          border-radius: 14px;
          font-size: 0.88rem;
          font-weight: 600;
          box-shadow: 0 8px 24px rgba(0,0,0,0.3);
          z-index: 999;
          border: 1px solid rgba(244, 114, 182, 0.3);
        }

        .modal-overlay {
          position: fixed;
          inset: 0;
          background: rgba(43, 31, 61, 0.45);
          backdrop-filter: blur(5px);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 998;
        }

        .modal-card {
          background: #ffffff;
          padding: 28px;
          border-radius: 24px;
          width: 340px;
          box-shadow: 0 20px 40px rgba(244, 114, 182, 0.25);
          display: flex;
          flex-direction: column;
          gap: 14px;
          text-align: center;
        }

        .modal-card h4 {
          color: #db2777;
          font-size: 1.25rem;
          font-weight: 700;
        }

        .modal-card input {
          padding: 12px 16px;
          background: #faf5ff;
          border: 1.5px solid #f3e8ff;
          border-radius: 14px;
          outline: none;
          font-size: 0.95rem;
        }

        .modal-actions {
          display: flex;
          gap: 10px;
        }

        .ring-btn {
          flex: 1;
          background: linear-gradient(135deg, #f472b6 0%, #c084fc 100%);
          color: #fff;
          border: none;
          padding: 11px;
          border-radius: 12px;
          font-weight: 700;
          cursor: pointer;
        }

        .cancel-btn {
          background: #e2e8f0;
          color: #475569;
          border: none;
          padding: 11px 16px;
          border-radius: 12px;
          font-weight: 600;
          cursor: pointer;
        }

        .join-wrapper {
          margin: auto;
          background: rgba(255, 255, 255, 0.92);
          backdrop-filter: blur(25px);
          border: 2px solid rgba(255, 255, 255, 0.95);
          padding: 36px 32px;
          border-radius: 28px;
          box-shadow: 0 20px 45px rgba(236, 72, 153, 0.15);
          display: flex;
          flex-direction: column;
          gap: 18px;
          width: 380px;
          text-align: center;
        }

        .friends-header-photo {
          width: 100%;
          height: 130px;
          border-radius: 18px;
          object-fit: cover;
        }

        .aesthetic-input {
          padding: 12px 18px;
          background: #faf5ff;
          border: 1.5px solid #f3e8ff;
          border-radius: 14px;
          color: #4a3b5c;
          font-size: 0.95rem;
          outline: none;
        }

        .aesthetic-btn {
          padding: 12px;
          background: linear-gradient(135deg, #f472b6 0%, #c084fc 100%);
          color: #ffffff;
          border: none;
          border-radius: 14px;
          cursor: pointer;
          font-weight: 700;
          font-size: 0.95rem;
          box-shadow: 0 6px 18px rgba(244, 114, 182, 0.35);
        }

        .aesthetic-btn:disabled {
          opacity: 0.7;
          cursor: not-allowed;
        }

        .workspace-grid {
          display: flex;
          flex: 1;
          min-height: 0;
          padding: 14px 20px;
          gap: 16px;
        }

        .chat-column {
          flex: 1.1;
          min-height: 0;
          min-width: 0;
          background: rgba(255, 255, 255, 0.88);
          backdrop-filter: blur(20px);
          border: 2px solid rgba(255, 255, 255, 0.9);
          border-radius: 24px;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          box-shadow: 0 12px 30px rgba(244, 114, 182, 0.1);
        }

        .chat-top-header {
          background: rgba(253, 242, 248, 0.7);
          padding: 12px 20px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          border-bottom: 1.5px solid rgba(244, 114, 182, 0.18);
        }

        .chat-top-header h4 {
          font-size: 1rem;
          color: #db2777;
          font-weight: 700;
        }

        .chat-feed {
          flex: 1;
          min-height: 0;
          overflow-y: auto;
          padding: 18px;
          display: flex;
          flex-direction: column;
          gap: 12px;
          -webkit-overflow-scrolling: touch;
        }

        .chat-bubble {
          max-width: 72%;
          padding: 10px 16px;
          border-radius: 18px;
          display: flex;
          flex-direction: column;
          font-size: 0.92rem;
          word-break: break-word;
          overflow-wrap: anywhere;
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.04);
        }

        .mine {
          align-self: flex-end;
          background: linear-gradient(135deg, #f472b6 0%, #ec4899 100%);
          color: #ffffff;
          border-bottom-right-radius: 4px;
        }

        .theirs {
          align-self: flex-start;
          background: #ffffff;
          border: 1.5px solid #fae8ff;
          color: #372844;
          border-bottom-left-radius: 4px;
        }

        .msg-author {
          font-size: 0.72rem;
          font-weight: 700;
          color: #fbcfe8;
          margin-bottom: 3px;
        }
        .theirs .msg-author { color: #a855f7; }

        .msg-time {
          font-size: 0.65rem;
          opacity: 0.75;
          align-self: flex-end;
          margin-top: 4px;
        }

        .media-attachment {
          max-width: min(230px, 100%);
          border-radius: 12px;
          margin: 6px 0;
        }

        .chat-composer {
          display: flex;
          align-items: center;
          gap: 10px;
          background: #ffffff;
          padding: 12px 18px;
          border-top: 1.5px solid rgba(244, 114, 182, 0.15);
          flex-shrink: 0;
        }

        .chat-composer input[type="text"] {
          flex: 1;
          min-width: 0;
          padding: 11px 16px;
          background: #faf5ff;
          border: 1.5px solid #f3e8ff;
          border-radius: 16px;
          color: #4a3b5c;
          outline: none;
          font-family: inherit;
        }

        .attach-btn {
          font-size: 1.3rem;
          cursor: pointer;
          flex-shrink: 0;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .attach-btn.disabled {
          opacity: 0.4;
          cursor: not-allowed;
          pointer-events: none;
        }

        .chat-composer input[type="text"]:disabled {
          background: #f1f5f9;
          color: #94a3b8;
          cursor: not-allowed;
        }

        .send-pill-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .chat-lock-banner {
          background: #fdf2f8;
          border-top: 1.5px solid rgba(244, 114, 182, 0.25);
          color: #be185d;
          padding: 8px 14px;
          font-size: 0.78rem;
          font-weight: 600;
          text-align: center;
          flex-shrink: 0;
        }

        .call-status-pill {
          font-size: 0.74rem;
          font-weight: 700;
          padding: 4px 10px;
          border-radius: 9999px;
          white-space: nowrap;
        }

        .call-status-pill.live {
          background: #ecfdf5;
          color: #059669;
          border: 1px solid #a7f3d0;
        }

        .call-status-pill.waiting {
          background: #fdf2f8;
          color: #be185d;
          border: 1px solid #fbcfe8;
        }

        .send-pill-btn {
          background: linear-gradient(135deg, #f472b6 0%, #c084fc 100%);
          color: #fff;
          border: none;
          padding: 10px 20px;
          border-radius: 14px;
          font-weight: 700;
          cursor: pointer;
          flex-shrink: 0;
          white-space: nowrap;
          font-family: inherit;
        }

        .video-column {
          flex: 1.25;
          min-height: 0;
          min-width: 0;
          display: flex;
          flex-direction: column;
          background: rgba(255, 255, 255, 0.88);
          backdrop-filter: blur(20px);
          border: 2px solid rgba(255, 255, 255, 0.9);
          border-radius: 24px;
          padding: 16px;
          overflow: hidden;
          box-shadow: 0 12px 30px rgba(244, 114, 182, 0.1);
        }

        .video-action-bar {
          display: flex;
          justify-content: flex-end;
          align-items: center;
          margin-bottom: 12px;
          flex-wrap: wrap;
          gap: 8px;
        }

        .add-user-btn {
          display: flex;
          align-items: center;
          gap: 6px;
          background: #ecfdf5;
          color: #059669;
          border: 1.5px solid #a7f3d0;
          padding: 8px 14px;
          border-radius: 14px;
          font-size: 0.82rem;
          font-weight: 700;
          cursor: pointer;
        }

        .call-controls-group {
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .ctrl-btn {
          padding: 8px 14px;
          border: none;
          border-radius: 12px;
          font-weight: 700;
          font-size: 0.82rem;
          cursor: pointer;
          color: #fff;
          transition: all 0.2s ease;
          display: flex;
          align-items: center;
          gap: 6px;
        }

        .cam-btn { background: #ea580c; }
        .cam-btn.on { background: #6366f1; }
        .mic-btn { background: #0ea5e9; }
        .mic-btn.off { background: #dc2626; }
        .screen-btn { background: linear-gradient(135deg, #38bdf8 0%, #818cf8 100%); }
        .screen-btn.active { background: linear-gradient(135deg, #f43f5e 0%, #fb7185 100%); }

        .multi-video-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
          gap: 12px;
          flex: 1;
          min-height: 0;
          align-content: start;
          overflow-y: auto;
          -webkit-overflow-scrolling: touch;
        }

        .mini-video-card {
          position: relative;
          background: #2b1f3d;
          border-radius: 16px;
          overflow: hidden;
          height: 180px;
          border: 1.5px solid rgba(244, 114, 182, 0.25);
          box-shadow: 0 4px 14px rgba(244, 114, 182, 0.1);
        }

        .mini-video-card video {
          width: 100%;
          height: 100%;
          object-fit: cover;
          display: block;
        }

        video.mirror-stream {
          transform: scaleX(-1) !important;
        }

        video.natural-stream {
          transform: none !important;
        }

        .cam-off-overlay {
          position: absolute;
          inset: 0;
          background: #231834;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 8px;
          color: #fbcfe8;
          z-index: 5;
        }

        .cam-off-avatar {
          width: 54px;
          height: 54px;
          border-radius: 50%;
          background: linear-gradient(135deg, #f472b6 0%, #a855f7 100%);
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 1.4rem;
          font-weight: 700;
          color: #fff;
          box-shadow: 0 4px 14px rgba(244, 114, 182, 0.4);
        }

        .mini-participant-tag {
          position: absolute;
          top: 8px;
          left: 8px;
          background: rgba(255, 255, 255, 0.9);
          backdrop-filter: blur(6px);
          border: 1px solid rgba(244, 114, 182, 0.3);
          padding: 4px 10px;
          border-radius: 10px;
          font-size: 0.75rem;
          font-weight: 700;
          color: #db2777;
          z-index: 10;
        }

        .empty-friends-card {
          grid-column: 1 / -1;
          background: rgba(255, 255, 255, 0.72);
          border: 2px dashed rgba(244, 114, 182, 0.35);
          border-radius: 16px;
          padding: 24px;
          text-align: center;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 10px;
          color: #8b7999;
          font-size: 0.88rem;
        }

        .nav-actions {
          display: flex;
          align-items: center;
          gap: 10px;
          flex-wrap: wrap;
        }

        .nav-code-pill {
          display: flex;
          align-items: center;
          gap: 8px;
          background: #fdf2f8;
          border: 1.5px solid rgba(236, 72, 153, 0.28);
          padding: 4px 6px 4px 12px;
          border-radius: 9999px;
          font-size: 0.82rem;
          color: #6b21a8;
        }

        .nav-code-value {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-weight: 700;
          letter-spacing: 0.08em;
          color: #db2777;
        }

        .code-mini-btn {
          border: 1px solid rgba(236, 72, 153, 0.25);
          background: #ffffff;
          color: #a21caf;
          padding: 4px 10px;
          border-radius: 9999px;
          font-size: 0.75rem;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.15s ease;
          font-family: inherit;
        }

        .code-mini-btn:hover {
          background: #fce7f3;
          border-color: #f472b6;
        }

        .code-mini-btn.copied {
          background: #ecfdf5;
          color: #059669;
          border-color: #6ee7b7;
        }

        .join-mode-tabs {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 6px;
          background: #faf5ff;
          padding: 5px;
          border-radius: 14px;
          border: 1.5px solid #f3e8ff;
        }

        .join-mode-tab {
          border: none;
          background: transparent;
          color: #6b5b7b;
          padding: 9px 10px;
          border-radius: 10px;
          font-size: 0.85rem;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.18s ease;
          font-family: inherit;
        }

        .join-mode-tab.active {
          background: linear-gradient(135deg, #f472b6 0%, #c084fc 100%);
          color: #ffffff;
          box-shadow: 0 4px 12px rgba(244, 114, 182, 0.3);
        }

        .invite-pill-banner {
          background: #fdf2f8;
          border: 1.5px solid #fbcfe8;
          color: #be185d;
          padding: 8px 12px;
          border-radius: 12px;
          font-size: 0.82rem;
          font-weight: 600;
        }

        .hub-code-section {
          display: flex;
          flex-direction: column;
          gap: 6px;
          text-align: left;
        }

        .hub-code-label {
          font-size: 0.78rem;
          font-weight: 600;
          color: #7c3aed;
          padding-left: 4px;
        }

        .hub-code-box {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          background: #fdf2f8;
          border: 1.5px dashed #f472b6;
          border-radius: 14px;
          padding: 10px 12px;
        }

        .hub-code-text {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 1.15rem;
          font-weight: 700;
          letter-spacing: 0.1em;
          color: #db2777;
        }

        .hub-code-actions {
          display: flex;
          align-items: center;
          gap: 6px;
        }

        .code-input {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          font-weight: 700;
          text-align: center;
        }

        .subtle-link-btn {
          align-self: center;
          border: none;
          background: transparent;
          color: #9333ea;
          font-size: 0.8rem;
          font-weight: 600;
          cursor: pointer;
          text-decoration: underline;
          text-underline-offset: 2px;
          font-family: inherit;
        }

        .join-error-text {
          color: #dc2626;
          font-size: 0.82rem;
          font-weight: 600;
          margin-top: -6px;
        }

        .empty-code-display {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 1.35rem;
          font-weight: 700;
          letter-spacing: 0.14em;
          color: #db2777;
          background: #fdf2f8;
          border: 1.5px dashed #f472b6;
          padding: 8px 18px;
          border-radius: 14px;
        }

        .share-btn-row {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          flex-wrap: wrap;
        }

        .share-action-btn {
          border: 1.5px solid #f472b6;
          background: #ffffff;
          color: #db2777;
          padding: 7px 14px;
          border-radius: 12px;
          font-size: 0.8rem;
          font-weight: 700;
          cursor: pointer;
          font-family: inherit;
          transition: all 0.15s ease;
        }

        .share-action-btn:hover {
          background: #fdf2f8;
        }

        .share-action-btn.primary {
          background: linear-gradient(135deg, #f472b6 0%, #c084fc 100%);
          color: #ffffff;
          border-color: transparent;
        }

        .share-action-btn.copied {
          background: #ecfdf5;
          color: #059669;
          border-color: #6ee7b7;
        }

        .modal-share-box {
          background: #faf5ff;
          border: 1.5px dashed #d8b4fe;
          border-radius: 16px;
          padding: 12px;
          display: flex;
          flex-direction: column;
          gap: 8px;
          align-items: center;
        }

        .modal-divider {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 0.75rem;
          color: #94a3b8;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.05em;
        }

        .modal-divider::before,
        .modal-divider::after {
          content: '';
          flex: 1;
          height: 1px;
          background: #e2e8f0;
        }

        .install-app-btn {
          background: linear-gradient(135deg, #ec4899 0%, #a855f7 100%);
          color: #ffffff;
          border: none;
          padding: 6px 14px;
          border-radius: 9999px;
          font-size: 0.78rem;
          font-weight: 700;
          cursor: pointer;
          box-shadow: 0 4px 12px rgba(236, 72, 153, 0.28);
          font-family: inherit;
          transition: transform 0.15s ease, opacity 0.15s ease;
        }

        .install-app-btn:hover {
          transform: translateY(-1px);
          opacity: 0.95;
        }

        .password-field {
          position: relative;
          display: flex;
          align-items: center;
        }

        .password-field .aesthetic-input {
          width: 100%;
          padding-right: 46px;
        }

        .password-toggle-btn {
          position: absolute;
          right: 10px;
          border: none;
          background: transparent;
          cursor: pointer;
          font-size: 1rem;
          padding: 4px 6px;
          color: #7c3aed;
          line-height: 1;
        }

        .signed-in-chip {
          background: #faf5ff;
          border: 1.5px solid #e9d5ff;
          color: #6b21a8;
          padding: 9px 14px;
          border-radius: 14px;
          font-size: 0.86rem;
          font-weight: 600;
        }

        .logout-btn {
          border: 1.5px solid rgba(168, 85, 247, 0.35);
          background: #ffffff;
          color: #7e22ce;
          padding: 5px 12px;
          border-radius: 9999px;
          font-size: 0.78rem;
          font-weight: 700;
          cursor: pointer;
          font-family: inherit;
          white-space: nowrap;
          transition: all 0.15s ease;
        }

        .logout-btn:hover {
          background: #faf5ff;
          border-color: #a855f7;
        }

        .auth-note {
          font-size: 0.8rem;
          color: #7c3aed;
          font-weight: 500;
          margin-top: -6px;
        }

        .mobile-view-tabs {
          display: none;
        }

        .tab-count-pill {
          background: rgba(255, 255, 255, 0.92);
          color: #db2777;
          font-size: 0.7rem;
          font-weight: 700;
          padding: 1px 7px;
          border-radius: 9999px;
          line-height: 1.4;
        }

        .mobile-tab-btn.active .tab-count-pill {
          background: #ffffff;
          color: #c026d3;
        }

        .tab-unread-pill {
          background: #ef4444;
          color: #ffffff;
          font-size: 0.7rem;
          font-weight: 700;
          padding: 1px 7px;
          border-radius: 9999px;
          line-height: 1.4;
        }

        @media (max-width: 768px) {
          .aesthetic-nav {
            padding: 10px 12px;
            flex-wrap: wrap;
            gap: 8px;
          }
          .logo-title {
            font-size: 1.05rem;
            white-space: nowrap;
          }
          .nav-actions {
            width: 100%;
            gap: 6px;
            justify-content: space-between;
          }
          .nav-code-pill {
            width: 100%;
            justify-content: space-between;
            padding: 4px 6px 4px 10px;
            font-size: 0.76rem;
            order: 2;
            gap: 6px;
          }
          .nav-code-pill .code-mini-btn {
            padding: 4px 8px;
            font-size: 0.72rem;
            white-space: nowrap;
          }
          .aesthetic-badge {
            padding: 4px 10px;
            font-size: 0.72rem;
            white-space: nowrap;
            order: 1;
          }
          .logout-btn {
            padding: 4px 10px;
            font-size: 0.72rem;
            order: 1;
          }
          .install-app-btn {
            padding: 4px 10px;
            font-size: 0.72rem;
            white-space: nowrap;
            order: 1;
          }
          .join-wrapper {
            width: calc(100vw - 28px);
            max-width: 390px;
            max-height: calc(100dvh - 108px);
            overflow-y: auto;
            padding: 24px 18px;
          }
          .aesthetic-input,
          .modal-card input,
          .chat-composer input[type="text"] {
            font-size: 16px;
          }
          .incoming-call-toast {
            width: calc(100vw - 24px);
            max-width: 420px;
            flex-wrap: wrap;
            justify-content: center;
            text-align: center;
            padding: 12px 14px;
            gap: 10px;
          }
          .feedback-banner {
            left: 14px;
            right: 14px;
            bottom: 76px;
            text-align: center;
            font-size: 0.82rem;
          }
          .mobile-view-tabs {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 6px;
            margin: 8px 10px 0;
            padding: 5px;
            background: rgba(255, 255, 255, 0.9);
            border: 1.5px solid rgba(244, 114, 182, 0.25);
            border-radius: 16px;
            flex-shrink: 0;
            box-shadow: 0 4px 14px rgba(244, 114, 182, 0.08);
          }
          .mobile-tab-btn {
            border: none;
            background: transparent;
            color: #6b5b7b;
            padding: 9px 10px;
            border-radius: 12px;
            font-size: 0.88rem;
            font-weight: 700;
            font-family: inherit;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            transition: all 0.18s ease;
          }
          .mobile-tab-btn.active {
            background: linear-gradient(135deg, #f472b6 0%, #c084fc 100%);
            color: #ffffff;
            box-shadow: 0 4px 12px rgba(244, 114, 182, 0.3);
          }
          .workspace-grid {
            flex-direction: column;
            padding: 8px 10px 10px;
            gap: 0;
          }
          .chat-column,
          .video-column {
            flex: 1;
            min-height: 0;
            width: 100%;
            border-radius: 20px;
          }
          .mobile-hidden {
            display: none !important;
          }
          .chat-top-header {
            padding: 10px 14px;
            gap: 6px;
            flex-wrap: wrap;
          }
          .chat-top-header h4 {
            font-size: 0.92rem;
          }
          .chat-feed {
            padding: 12px;
            gap: 10px;
          }
          .chat-bubble {
            max-width: 85%;
            padding: 9px 13px;
            font-size: 0.9rem;
          }
          .chat-composer {
            padding: 10px 10px max(10px, env(safe-area-inset-bottom));
            gap: 8px;
          }
          .chat-composer input[type="text"] {
            padding: 10px 12px;
          }
          .send-pill-btn {
            padding: 10px 14px;
            font-size: 0.85rem;
          }
          .video-column {
            padding: 12px;
          }
          .video-action-bar {
            flex-direction: column;
            align-items: stretch;
            gap: 8px;
            margin-bottom: 10px;
          }
          .add-user-btn {
            justify-content: center;
            width: 100%;
            white-space: nowrap;
          }
          .call-controls-group {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 6px;
            width: 100%;
          }
          .ctrl-btn {
            justify-content: center;
            white-space: nowrap;
            padding: 9px 6px;
            font-size: 0.74rem;
            gap: 4px;
          }
          .multi-video-grid {
            grid-template-columns: 1fr;
          }
          .mini-video-card {
            height: 210px;
          }
          .empty-friends-card {
            padding: 16px 14px;
            gap: 8px;
          }
          .empty-code-display {
            font-size: 1.15rem;
            padding: 6px 14px;
          }
        }
      `}</style>

      <div className="floral-backdrop" />

      {showIosInstallTip && (
        <div className="modal-overlay" onClick={() => setShowIosInstallTip(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h4>📲 Install ConnectHub</h4>
            <p style={{ fontSize: '0.88rem', color: '#475569', lineHeight: 1.5 }}>
              In Safari, tap the <b>Share</b> icon, then choose <b>Add to Home Screen</b> to launch ConnectHub like a native app.
            </p>
            <button type="button" className="ring-btn" onClick={() => setShowIosInstallTip(false)}>
              Got it 🌸
            </button>
          </div>
        </div>
      )}

      {feedbackNotice && <div className="feedback-banner">{feedbackNotice}</div>}

      <div className="aesthetic-container">
        <header className="aesthetic-nav">
          <h2 className="logo-title">🌸 ConnectHub • Friends Space</h2>
          <div className="nav-actions">
            {!isAppInstalled && (deferredInstallPrompt || isIosDevice) && (
              <button type="button" className="install-app-btn" onClick={handleInstallApp}>
                📲 Install App
              </button>
            )}
            {joined && (
              <div className="nav-code-pill">
                <span>
                  Hub Code: <span className="nav-code-value">{roomId}</span>
                </span>
                <button
                  type="button"
                  className={`code-mini-btn ${copiedState === 'code' ? 'copied' : ''}`}
                  onClick={() => handleCopyCode(roomId)}
                >
                  {copiedState === 'code' ? '✅ Copied' : '📋 Copy'}
                </button>
                <button
                  type="button"
                  className={`code-mini-btn ${copiedState === 'link' ? 'copied' : ''}`}
                  onClick={() => handleCopyShareLink(roomId)}
                >
                  {copiedState === 'link' ? '✅ Link' : '🔗 Share Link'}
                </button>
              </div>
            )}
            <span className="aesthetic-badge">{status}</span>
            {authUser && (
              <button type="button" className="logout-btn" onClick={handleLogout}>
                Log out
              </button>
            )}
          </div>
        </header>

        {authChecking ? (
          <div className="join-wrapper">
            <h3>🌸 ConnectHub</h3>
            <p style={{ fontSize: '0.9rem', color: '#6b5b7b' }}>Checking your session...</p>
            {authSlowHint && (
              <p className="auth-note">Waking up the server, hang tight...</p>
            )}
          </div>
        ) : !authUser ? (
          <form className="join-wrapper" onSubmit={handleAuthSubmit}>
            <img
              src="https://images.unsplash.com/photo-1529156069898-49953e39b3ac?auto=format&fit=crop&w=800&q=80"
              alt="Friends Moments"
              className="friends-header-photo"
            />
            <h3>{authMode === 'login' ? 'Welcome Back' : 'Create Account'}</h3>
            <p>
              {authMode === 'login'
                ? '🌸 Sign in to chat, share media & video call with friends'
                : '🌸 Join ConnectHub to create or join private lounges'}
            </p>

            {initialUrlCode && (
              <div className="invite-pill-banner">
                💌 Sign in to join hub <b>{initialUrlCode}</b>
              </div>
            )}

            <div className="join-mode-tabs" role="tablist" aria-label="Authentication options">
              <button
                type="button"
                role="tab"
                aria-selected={authMode === 'login'}
                className={`join-mode-tab ${authMode === 'login' ? 'active' : ''}`}
                onClick={() => handleSwitchAuthMode('login')}
              >
                🔑 Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={authMode === 'register'}
                className={`join-mode-tab ${authMode === 'register' ? 'active' : ''}`}
                onClick={() => handleSwitchAuthMode('register')}
              >
                ✨ Sign Up
              </button>
            </div>

            {authMode === 'login' ? (
              <>
                <input
                  type="text"
                  className="aesthetic-input"
                  placeholder="Email or Username"
                  autoComplete="username"
                  value={authIdentifier}
                  onChange={(e) => {
                    setAuthIdentifier(e.target.value);
                    if (authError) setAuthError('');
                  }}
                />
                <div className="password-field">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    className="aesthetic-input"
                    placeholder="Password"
                    autoComplete="current-password"
                    value={authPassword}
                    onChange={(e) => {
                      setAuthPassword(e.target.value);
                      if (authError) setAuthError('');
                    }}
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? '🙈' : '👁️'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <input
                  type="text"
                  className="aesthetic-input"
                  placeholder="Display Name (e.g. Shreya)"
                  autoComplete="name"
                  value={authName}
                  onChange={(e) => {
                    setAuthName(e.target.value);
                    if (authError) setAuthError('');
                  }}
                />
                <input
                  type="text"
                  className="aesthetic-input"
                  placeholder="Username (e.g. shreya_s)"
                  autoComplete="username"
                  value={authUsername}
                  onChange={(e) => {
                    setAuthUsername(e.target.value);
                    if (authError) setAuthError('');
                  }}
                />
                <input
                  type="email"
                  className="aesthetic-input"
                  placeholder="Email (e.g. shreya@example.com)"
                  autoComplete="email"
                  value={authEmail}
                  onChange={(e) => {
                    setAuthEmail(e.target.value);
                    if (authError) setAuthError('');
                  }}
                />
                <div className="password-field">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    className="aesthetic-input"
                    placeholder="Password (min 6 characters)"
                    autoComplete="new-password"
                    value={authPassword}
                    onChange={(e) => {
                      setAuthPassword(e.target.value);
                      if (authError) setAuthError('');
                    }}
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? '🙈' : '👁️'}
                  </button>
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  className="aesthetic-input"
                  placeholder="Confirm Password"
                  autoComplete="new-password"
                  value={authConfirmPassword}
                  onChange={(e) => {
                    setAuthConfirmPassword(e.target.value);
                    if (authError) setAuthError('');
                  }}
                />
              </>
            )}

            {authSlowHint && (
              <p className="auth-note">Waking up the server, please wait a moment...</p>
            )}
            {authError && <p className="join-error-text">{authError}</p>}

            <button type="submit" className="aesthetic-btn" disabled={authSubmitting}>
              {authSubmitting
                ? authMode === 'login'
                  ? 'Signing in...'
                  : 'Creating account...'
                : authMode === 'login'
                ? 'Sign In 🌺'
                : 'Create Account 🌺'}
            </button>

            <button
              type="button"
              className="subtle-link-btn"
              onClick={() => handleSwitchAuthMode(authMode === 'login' ? 'register' : 'login')}
            >
              {authMode === 'login'
                ? 'New here? Create an account'
                : 'Already have an account? Sign in'}
            </button>
          </form>
        ) : !joined ? (
          <form className="join-wrapper" onSubmit={handleJoin}>
            <img
              src="https://images.unsplash.com/photo-1529156069898-49953e39b3ac?auto=format&fit=crop&w=800&q=80"
              alt="Friends Moments"
              className="friends-header-photo"
            />
            <h3>Join Friends Lounge</h3>
            <p>🌸 Create a hub code to share, or join using a friend's code</p>

            <div className="signed-in-chip">
              👋 Signed in as <b>{authUser.name}</b> (@{authUser.username})
            </div>

            <div className="join-mode-tabs" role="tablist" aria-label="Join options">
              <button
                type="button"
                role="tab"
                aria-selected={joinMode === 'create'}
                className={`join-mode-tab ${joinMode === 'create' ? 'active' : ''}`}
                onClick={() => handleSwitchJoinMode('create')}
              >
                ✨ Create Hub
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={joinMode === 'join'}
                className={`join-mode-tab ${joinMode === 'join' ? 'active' : ''}`}
                onClick={() => handleSwitchJoinMode('join')}
              >
                🔑 Join with Code
              </button>
            </div>

            {initialUrlCode && joinMode === 'join' && (
              <div className="invite-pill-banner">
                💌 You were invited to join hub <b>{initialUrlCode}</b>
              </div>
            )}

            {joinMode === 'create' ? (
              <div className="hub-code-section">
                <span className="hub-code-label">Share this code with friends</span>
                <div className="hub-code-box">
                  <span className="hub-code-text">{createCode}</span>
                  <div className="hub-code-actions">
                    <button
                      type="button"
                      className="code-mini-btn"
                      onClick={handleRegenerateCode}
                      title="Generate a new code"
                    >
                      ↻ New
                    </button>
                    <button
                      type="button"
                      className={`code-mini-btn ${copiedState === 'code' ? 'copied' : ''}`}
                      onClick={() => handleCopyCode(createCode)}
                    >
                      {copiedState === 'code' ? '✅ Copied' : '📋 Copy'}
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  className="subtle-link-btn"
                  onClick={() => handleCopyShareLink(createCode)}
                >
                  {copiedState === 'link' ? '✅ Invite link copied!' : '🔗 Copy invite link instead'}
                </button>
              </div>
            ) : (
              <div className="hub-code-section">
                <span className="hub-code-label">Enter the code shared with you</span>
                <input
                  type="text"
                  className="aesthetic-input code-input"
                  placeholder="Enter code (e.g. K7M-9P2)"
                  value={joinCodeInput}
                  onChange={(e) => {
                    setJoinCodeInput(e.target.value.toUpperCase());
                    if (joinError) setJoinError('');
                  }}
                />
              </div>
            )}

            {joinError && <p className="join-error-text">{joinError}</p>}

            <button type="submit" className="aesthetic-btn">
              {joinMode === 'create' ? 'Create & Enter Hub 🌺' : 'Join Hub 🌺'}
            </button>
          </form>
        ) : (
          <>
            <div className="mobile-view-tabs" role="tablist" aria-label="Workspace sections">
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'chat'}
                className={`mobile-tab-btn ${mobileTab === 'chat' ? 'active' : ''}`}
                onClick={() => handleSelectMobileTab('chat')}
              >
                💬 Chat
                {unreadCount > 0 && <span className="tab-unread-pill">{unreadCount}</span>}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'video'}
                className={`mobile-tab-btn ${mobileTab === 'video' ? 'active' : ''}`}
                onClick={() => handleSelectMobileTab('video')}
              >
                📹 Video
                <span className="tab-count-pill">{callParticipantCount + 1}</span>
              </button>
            </div>

            <div className="workspace-grid">
              {/* Left Chat Column */}
              <div className={`chat-column ${mobileTab !== 'chat' ? 'mobile-hidden' : ''}`}>
                <div className="chat-top-header">
                  <h4>💬 #{roomId}</h4>
                  <span style={{ fontSize: '0.82rem', color: '#a855f7', fontWeight: 600 }}>
                    {isInCall ? `🟢 ${callParticipantCount + 1} in room` : <>You: <b>{username}</b></>}
                  </span>
                </div>

                <div className="chat-feed">
                  {messages.length === 0 && (
                    <div
                      style={{
                        margin: 'auto',
                        textAlign: 'center',
                        color: '#9b87b0',
                        fontSize: '0.88rem',
                        padding: '20px',
                      }}
                    >
                      <p style={{ fontSize: '1.3rem', marginBottom: '6px' }}>💬</p>
                      <p>
                        No messages yet in <b>#{roomId}</b>.
                      </p>
                      <p style={{ fontSize: '0.8rem', marginTop: '4px' }}>
                        Say hi or share a photo/video below!
                      </p>
                    </div>
                  )}
                  {messages.map((m) => {
                    const isMine = m.sender === username;
                    return (
                      <div
                        key={m.id}
                        className={`chat-bubble ${isMine ? 'mine' : 'theirs'}`}
                      >
                        <span className="msg-author">{m.sender}</span>
                        {m.type === 'text' && <p>{m.content}</p>}
                        {m.type === 'image' && (
                          <img src={m.content} alt={m.fileName} className="media-attachment" />
                        )}
                        {m.type === 'video' && (
                          <video src={m.content} controls className="media-attachment" />
                        )}
                        <span className="msg-time">{m.timestamp}</span>
                      </div>
                    );
                  })}
                  <div ref={chatBottomRef} />
                </div>

                <form onSubmit={handleSendMessage} className="chat-composer">
                  <label className="attach-btn" title="Send picture or video">
                    📎
                    <input
                      type="file"
                      accept="image/*,video/*"
                      onChange={handleFileUpload}
                      style={{ display: 'none' }}
                    />
                  </label>
                  <input
                    type="text"
                    placeholder="Type a message..."
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                  />
                  <button type="submit" className="send-pill-btn">
                    Send 🌸
                  </button>
                </form>
              </div>

              {/* Right Multi-User Video Column */}
              <div className={`video-column ${mobileTab !== 'video' ? 'mobile-hidden' : ''}`}>
                <div className="video-action-bar">
                  <div className="call-controls-group">
                    {/* Camera Toggle Button */}
                    <button
                      className={`ctrl-btn cam-btn ${isVideoEnabled ? 'on' : ''}`}
                      onClick={handleToggleCamera}
                      title={isVideoEnabled ? 'Turn off camera' : 'Turn on camera'}
                    >
                      {isVideoEnabled ? '📹 Cam On' : '🚫 Cam Off'}
                    </button>

                    <button
                      className={`ctrl-btn mic-btn ${!isAudioEnabled ? 'off' : ''}`}
                      onClick={handleToggleMic}
                      title={isAudioEnabled ? 'Mute microphone' : 'Unmute microphone'}
                    >
                      {isAudioEnabled ? '🎙️ Mic On' : '🔇 Muted'}
                    </button>

                    <button
                      className={`ctrl-btn screen-btn ${isScreenSharing ? 'active' : ''}`}
                      onClick={handleToggleScreenShare}
                    >
                      {isScreenSharing ? '🛑 Stop' : '🖥️ Share'}
                    </button>
                  </div>
                </div>

                <div className="multi-video-grid">
                  <div className="mini-video-card">
                    <span className="mini-participant-tag">
                      {isScreenSharing ? '🖥️ Your Shared Screen' : `You (${username}) 🌸`}
                    </span>

                    <video
                      ref={localVideoRef}
                      autoPlay
                      playsInline
                      muted
                      className={isScreenSharing ? 'natural-stream' : 'mirror-stream'}
                      style={{ display: isVideoEnabled || isScreenSharing ? 'block' : 'none' }}
                    />

                    {!isVideoEnabled && !isScreenSharing && (
                      <div className="cam-off-overlay">
                        <div className="cam-off-avatar">{username.slice(0, 1).toUpperCase()}</div>
                        <span style={{ fontSize: '0.8rem', opacity: 0.85 }}>Camera Paused</span>
                      </div>
                    )}
                  </div>

                  {peers.map((peer) => (
                    <RemoteVideo key={peer.peerId} stream={peer.stream} name={peer.name} />
                  ))}

                  {peers.length === 0 && (
                    <div className="empty-friends-card">
                      <p>✨ <b>No friends here yet!</b></p>
                      <p style={{ fontSize: '0.82rem' }}>
                        Share the hub code at the top so friends can join.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}

export default App;
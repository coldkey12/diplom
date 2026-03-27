/* ── State ── */
const socket = io();
const peers  = {};          // { sid: { pc, username, candidateBuffer } }
let localStream = null;
let videoEnabled = true;
let audioEnabled = true;
let chatOpen    = false;
let unreadCount = 0;

const ICE_CONFIG = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
    ]
};

/* ── Join flow ── */

// Called from the join-overlay form
function handleJoin() {
    const input = document.getElementById('join-username');
    const name  = input.value.trim();
    if (!name) { input.focus(); return; }
    USERNAME = name;
    startCall(name);
}

// Enter key submits the join form
document.addEventListener('DOMContentLoaded', () => {
    const input = document.getElementById('join-username');
    if (input) {
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') handleJoin();
        });
    }
    // Auto-join if username came from URL
    if (USERNAME) startCall(USERNAME);
});

async function startCall(username) {
    try {
        localStream = await navigator.mediaDevices.getUserMedia({
            video: true, audio: true
        });
    } catch {
        try {
            localStream = await navigator.mediaDevices.getUserMedia({
                video: true, audio: false
            });
            audioEnabled = false;
        } catch {
            alert('Не удалось получить доступ к камере. Проверьте разрешения браузера.');
            return;
        }
    }

    document.getElementById('local-video').srcObject = localStream;
    document.getElementById('local-label').textContent = username;

    // Switch UI
    document.getElementById('join-overlay').style.display  = 'none';
    document.getElementById('call-container').style.display = 'flex';

    socket.emit('join', { room: ROOM_ID, username: username });
}

/* ── Peer connection helpers ── */

function createPeer(sid, username) {
    const pc = new RTCPeerConnection(ICE_CONFIG);
    const candidateBuffer = [];

    // Send local tracks
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));

    // Receive remote tracks
    const remoteStream = new MediaStream();
    pc.ontrack = (e) => {
        e.streams[0].getTracks().forEach(t => remoteStream.addTrack(t));
        let vid = document.getElementById('video-' + sid);
        if (!vid) vid = addVideoElement(sid, username, remoteStream);
        else vid.srcObject = remoteStream;
    };

    // ICE candidates → signaling server
    pc.onicecandidate = (e) => {
        if (e.candidate) {
            socket.emit('ice-candidate', { candidate: e.candidate, to: sid });
        }
    };

    pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed') removePeer(sid);
    };

    peers[sid] = { pc, username, candidateBuffer };
    updateParticipantCount();
    return pc;
}

function addVideoElement(sid, username, stream) {
    const grid = document.getElementById('video-grid');

    const container = document.createElement('div');
    container.className = 'video-container';
    container.id = 'container-' + sid;

    const video = document.createElement('video');
    video.id = 'video-' + sid;
    video.autoplay = true;
    video.playsInline = true;
    video.srcObject = stream;

    const label = document.createElement('div');
    label.className = 'video-label';
    label.textContent = username;

    container.appendChild(video);
    container.appendChild(label);
    grid.appendChild(container);

    updateGridLayout();
    return video;
}

function removePeer(sid) {
    if (peers[sid]) {
        peers[sid].pc.close();
        delete peers[sid];
    }
    const el = document.getElementById('container-' + sid);
    if (el) el.remove();
    updateParticipantCount();
    updateGridLayout();
}

async function flushCandidates(sid) {
    const peer = peers[sid];
    if (!peer) return;
    for (const c of peer.candidateBuffer) {
        try { await peer.pc.addIceCandidate(new RTCIceCandidate(c)); } catch {}
    }
    peer.candidateBuffer = [];
}

/* ── Layout ── */

function updateGridLayout() {
    const grid  = document.getElementById('video-grid');
    const count = grid.children.length;
    if (count <= 1)      grid.style.gridTemplateColumns = '1fr';
    else if (count <= 4) grid.style.gridTemplateColumns = 'repeat(2, 1fr)';
    else                 grid.style.gridTemplateColumns = 'repeat(3, 1fr)';
}

function updateParticipantCount() {
    const el = document.getElementById('participant-count');
    if (el) el.textContent = Object.keys(peers).length + 1;
}

/* ── Signaling events ── */

// I just joined — create offers to everyone already in the room
socket.on('existing-users', async (users) => {
    for (const user of users) {
        const pc = createPeer(user.sid, user.username);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('offer', {
            sdp: pc.localDescription,
            to:  user.sid,
            username: USERNAME
        });
    }
});

// Someone new joined (they will send us an offer)
socket.on('user-joined', (data) => {
    appendSystemMessage(data.username + ' присоединился');
});

// Received an offer — answer it
socket.on('offer', async (data) => {
    const pc = createPeer(data.sid, data.username);
    await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
    await flushCandidates(data.sid);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit('answer', { sdp: pc.localDescription, to: data.sid });
});

// Received an answer to our offer
socket.on('answer', async (data) => {
    if (!peers[data.sid]) return;
    await peers[data.sid].pc.setRemoteDescription(
        new RTCSessionDescription(data.sdp)
    );
    await flushCandidates(data.sid);
});

// ICE candidate from a peer
socket.on('ice-candidate', async (data) => {
    const peer = peers[data.sid];
    if (!peer) return;
    if (peer.pc.remoteDescription) {
        try { await peer.pc.addIceCandidate(new RTCIceCandidate(data.candidate)); } catch {}
    } else {
        peer.candidateBuffer.push(data.candidate);
    }
});

// Someone left
socket.on('user-left', (data) => {
    const name = peers[data.sid]?.username || 'Участник';
    appendSystemMessage(name + ' вышел');
    removePeer(data.sid);
});

// Chat message from server
socket.on('chat-message', (data) => {
    const isSelf = data.sid === socket.id;
    appendChatMessage(data.username, data.text, isSelf);
    if (!chatOpen && !isSelf) {
        unreadCount++;
        updateChatBadge();
    }
});

/* ── UI Controls ── */

function toggleAudio() {
    const track = localStream.getAudioTracks()[0];
    if (!track) return;
    audioEnabled = !audioEnabled;
    track.enabled = audioEnabled;
    document.getElementById('btn-audio').classList.toggle('off', !audioEnabled);
}

function toggleVideo() {
    const track = localStream.getVideoTracks()[0];
    if (!track) return;
    videoEnabled = !videoEnabled;
    track.enabled = videoEnabled;
    document.getElementById('btn-video').classList.toggle('off', !videoEnabled);
}

function copyLink() {
    const url = window.location.origin + '/room/' + ROOM_ID;
    navigator.clipboard.writeText(url).then(() => {
        const span = document.querySelector('#btn-copy .btn-text');
        span.textContent = 'Скопировано!';
        setTimeout(() => { span.textContent = 'Ссылка'; }, 2000);
    });
}

/* ── Chat ── */

function toggleChat() {
    chatOpen = !chatOpen;
    document.getElementById('chat-panel').classList.toggle('open', chatOpen);
    if (chatOpen) {
        unreadCount = 0;
        updateChatBadge();
        document.getElementById('chat-input').focus();
        const msgs = document.getElementById('chat-messages');
        msgs.scrollTop = msgs.scrollHeight;
    }
}

function sendMessage(e) {
    e.preventDefault();
    const input = document.getElementById('chat-input');
    const text = input.value.trim();
    if (!text) return;
    socket.emit('chat-message', { room: ROOM_ID, text: text });
    input.value = '';
}

function appendChatMessage(author, text, isSelf) {
    const msgs = document.getElementById('chat-messages');
    const div = document.createElement('div');
    div.className = 'chat-msg' + (isSelf ? ' self' : '');

    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const authorSpan = document.createElement('span');
    authorSpan.className = 'chat-author';
    authorSpan.textContent = isSelf ? 'Вы' : author;

    const timeSpan = document.createElement('span');
    timeSpan.className = 'chat-time';
    timeSpan.textContent = time;

    const textSpan = document.createElement('span');
    textSpan.className = 'chat-text';
    textSpan.textContent = text;

    div.appendChild(authorSpan);
    div.appendChild(timeSpan);
    div.appendChild(document.createElement('br'));
    div.appendChild(textSpan);
    msgs.appendChild(div);

    msgs.scrollTop = msgs.scrollHeight;
}

function appendSystemMessage(text) {
    const msgs = document.getElementById('chat-messages');
    const div = document.createElement('div');
    div.className = 'chat-msg system';
    div.textContent = text;
    msgs.appendChild(div);
    msgs.scrollTop = msgs.scrollHeight;
}

function updateChatBadge() {
    const badge = document.getElementById('chat-badge');
    if (unreadCount > 0) {
        badge.textContent = unreadCount > 99 ? '99+' : unreadCount;
        badge.style.display = '';
    } else {
        badge.style.display = 'none';
    }
}

function leaveRoom() {
    if (localStream) localStream.getTracks().forEach(t => t.stop());
    Object.keys(peers).forEach(removePeer);
    socket.disconnect();
    window.location.href = '/';
}

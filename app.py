from flask import Flask, render_template, request, redirect, url_for
from flask_socketio import SocketIO, emit, join_room
import uuid

app = Flask(__name__)
app.config['SECRET_KEY'] = uuid.uuid4().hex
socketio = SocketIO(app)

# {room_id: {sid: username}}
rooms = {}


@app.route('/')
def index():
    return render_template('index.html')


@app.route('/create', methods=['POST'])
def create_room():
    room_id = uuid.uuid4().hex[:8]
    username = request.form.get('username', '').strip() or 'Аноним'
    return redirect(url_for('room', room_id=room_id, username=username))


@app.route('/room/<room_id>')
def room(room_id):
    username = request.args.get('username', '')
    return render_template('room.html', room_id=room_id, username=username)


@socketio.on('join')
def on_join(data):
    room_id = data['room']
    username = data['username']
    sid = request.sid

    join_room(room_id)

    if room_id not in rooms:
        rooms[room_id] = {}

    # Tell the newcomer who's already here
    existing = [{'sid': s, 'username': u} for s, u in rooms[room_id].items()]
    emit('existing-users', existing)

    # Register the newcomer
    rooms[room_id][sid] = username

    # Tell everyone else about the newcomer
    emit('user-joined', {'sid': sid, 'username': username},
         to=room_id, include_self=False)


@socketio.on('chat-message')
def on_chat_message(data):
    room_id = data['room']
    sid = request.sid
    username = rooms.get(room_id, {}).get(sid, 'Аноним')
    emit('chat-message', {
        'username': username,
        'text': data['text'],
        'sid': sid
    }, to=room_id)


@socketio.on('offer')
def on_offer(data):
    emit('offer', {
        'sdp': data['sdp'],
        'sid': request.sid,
        'username': data.get('username', '')
    }, to=data['to'])


@socketio.on('answer')
def on_answer(data):
    emit('answer', {
        'sdp': data['sdp'],
        'sid': request.sid
    }, to=data['to'])


@socketio.on('ice-candidate')
def on_ice_candidate(data):
    emit('ice-candidate', {
        'candidate': data['candidate'],
        'sid': request.sid
    }, to=data['to'])


@socketio.on('disconnect')
def on_disconnect():
    sid = request.sid
    for room_id, users in list(rooms.items()):
        if sid in users:
            del users[sid]
            emit('user-left', {'sid': sid}, to=room_id)
            if not users:
                del rooms[room_id]
            break


if __name__ == '__main__':
    socketio.run(app, host='0.0.0.0', port=5001, debug=True,
                 allow_unsafe_werkzeug=True)

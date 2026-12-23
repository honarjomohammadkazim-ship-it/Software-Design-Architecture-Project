import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Video, VideoOff, PhoneOff, Camera } from 'lucide-react';
import { Modal } from './ui.jsx';
import { getSocket } from '../lib/socket.js';
import { useSession, ROLE_LABEL } from '../lib/session.jsx';

const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];

/**
 * Live video inspection: a small WebRTC mesh signalled over socket.io.
 * Works on the same network out of the box; across the internet add a TURN server to ICE above.
 */
export default function VideoCall({ room, title, onClose, onSnapshot }) {
  const { user } = useSession();
  const localRef = useRef(null);
  const streamRef = useRef(null);
  const peers = useRef(new Map());
  const [remotes, setRemotes] = useState([]);
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [err, setErr] = useState('');

  useEffect(() => {
    const socket = getSocket();
    let alive = true;

    const makePeer = (id, name, role, initiator) => {
      const pc = new RTCPeerConnection({ iceServers: ICE });
      peers.current.set(id, pc);
      streamRef.current?.getTracks().forEach((t) => pc.addTrack(t, streamRef.current));
      pc.onicecandidate = (e) => e.candidate && socket.emit('rtc:signal', { to: id, data: { candidate: e.candidate } });
      pc.ontrack = (e) => setRemotes((r) => [...r.filter((x) => x.id !== id), { id, name, role, stream: e.streams[0] }]);
      pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) drop(id); };
      if (initiator) {
        pc.createOffer().then((o) => pc.setLocalDescription(o)).then(() => socket.emit('rtc:signal', { to: id, data: { sdp: pc.localDescription } }));
      }
      return pc;
    };
    const drop = (id) => { peers.current.get(id)?.close(); peers.current.delete(id); setRemotes((r) => r.filter((x) => x.id !== id)); };

    const onPeer = ({ id, name, role }) => makePeer(id, name, role, true);
    const onSignal = async ({ from, name, role, data }) => {
      const pc = peers.current.get(from) || makePeer(from, name, role, false);
      if (data.sdp) {
        await pc.setRemoteDescription(data.sdp);
        if (data.sdp.type === 'offer') {
          await pc.setLocalDescription(await pc.createAnswer());
          socket.emit('rtc:signal', { to: from, data: { sdp: pc.localDescription } });
        }
      } else if (data.candidate) {
        try { await pc.addIceCandidate(data.candidate); } catch { /* late candidate */ }
      }
    };
    const onBye = ({ id }) => drop(id);

    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: user.role === 'support' ? 'environment' : 'user' }, audio: true });
        if (!alive) return stream.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        if (localRef.current) localRef.current.srcObject = stream;
      } catch {
        setErr('Camera or microphone is blocked. You can still watch; allow access in the browser to be seen.');
      }
      socket.on('rtc:peer', onPeer);
      socket.on('rtc:signal', onSignal);
      socket.on('rtc:bye', onBye);
      socket.emit('rtc:join', room);
    })();

    return () => {
      alive = false;
      socket.emit('rtc:leave', room);
      socket.off('rtc:peer', onPeer); socket.off('rtc:signal', onSignal); socket.off('rtc:bye', onBye);
      peers.current.forEach((pc) => pc.close());
      peers.current.clear();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [room]); // eslint-disable-line

  const toggle = (kind) => {
    const tracks = kind === 'audio' ? streamRef.current?.getAudioTracks() : streamRef.current?.getVideoTracks();
    tracks?.forEach((t) => { t.enabled = !t.enabled; });
    kind === 'audio' ? setMic((m) => !m) : setCam((c) => !c);
  };

  const snapshot = (video) => {
    const c = document.createElement('canvas');
    c.width = video.videoWidth; c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0);
    c.toBlob((b) => b && onSnapshot?.(b), 'image/jpeg', 0.9);
  };

  return (
    <Modal title={title} wide onClose={onClose}>
      <div className="stack">
        {err && <div className="note">{err}</div>}
        <div className="video-grid">
          <div className="video-tile"><video ref={localRef} autoPlay playsInline muted /><span>You · {ROLE_LABEL[user.role]}</span></div>
          {remotes.map((r) => <RemoteVideo key={r.id} r={r} onSnapshot={onSnapshot ? snapshot : null} />)}
        </div>
        {remotes.length === 0 && <p className="muted" style={{ margin: 0 }}>Waiting for others to join. The buyer opens this from their order page; the supplier and inspector from the inspection.</p>}
        <div className="row" style={{ justifyContent: 'center' }}>
          <button className="icon-btn" onClick={() => toggle('audio')} aria-label={mic ? 'Mute' : 'Unmute'}>{mic ? <Mic /> : <MicOff />}</button>
          <button className="icon-btn" onClick={() => toggle('video')} aria-label={cam ? 'Turn camera off' : 'Turn camera on'}>{cam ? <Video /> : <VideoOff />}</button>
          <button className="btn btn-danger" onClick={onClose}><PhoneOff /> Leave</button>
        </div>
      </div>
    </Modal>
  );
}

function RemoteVideo({ r, onSnapshot }) {
  const ref = useRef(null);
  useEffect(() => { if (ref.current) ref.current.srcObject = r.stream; }, [r.stream]);
  return (
    <div className="video-tile">
      <video ref={ref} autoPlay playsInline />
      <span>{r.name} · {ROLE_LABEL[r.role]}</span>
      {onSnapshot && <button className="btn btn-sm" style={{ position: 'absolute', right: 10, top: 10 }} onClick={() => onSnapshot(ref.current)}><Camera /> Save photo</button>}
    </div>
  );
}

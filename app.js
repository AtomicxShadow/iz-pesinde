import {mapsKey} from './config.js';
import {places, makeRounds, measure} from './places.js';

const $ = id => document.getElementById(id);
const show = (id, visible) => { $(id).hidden = !visible; };
let notice, countdown, onlinePromise, online, unwatch, code, room, game;
let mapsPromise, leafletPromise, session, sequence = 0;
const noticeText = message => {
  $('status').textContent = message;
  clearTimeout(notice);
  notice = setTimeout(() => { $('status').textContent = ''; }, 6500);
};
const run = action => async event => {
  event?.preventDefault();
  try { await action(); }
  catch (error) { noticeText(error.message || 'İşlem tamamlanamadı.'); }
};
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error('Harita yüklenemedi. Bağlantını kontrol et.'));
    document.head.append(script);
  });
}
function maps() {
  if (!mapsPromise) {
    const params = new URLSearchParams({key: mapsKey, language: 'tr', loading: 'async', callback: '__mapsReady'});
    mapsPromise = new Promise((resolve, reject) => {
      window.__mapsReady = () => resolve(window.google.maps);
      window.gm_authFailure = () => {
        const message = 'Google Maps yapılandırmasını ve alan adı izinlerini kontrol et.';
        noticeText(message);
        reject(new Error(message));
      };
      loadScript('https://maps.googleapis.com/maps/api/js?' + params).catch(reject);
    }).catch(error => { mapsPromise = null; throw error; });
  }
  return mapsPromise;
}
function leaflet() {
  if (!leafletPromise) {
    const base = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/';
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = base + 'leaflet.css';
    document.head.append(css);
    leafletPromise = loadScript(base + 'leaflet.js').then(() => window.L)
      .catch(error => { css.remove(); leafletPromise = null; throw error; });
  }
  return leafletPromise;
}
function settings() {
  const data = new FormData($('setup'));
  return {region: data.get('region'), count: +data.get('count'), seconds: +data.get('seconds'), movement: data.get('movement')};
}
function stage(name) {
  for (const id of ['home', 'game', 'lobby']) show(id, name === id);
}
function clearRound() {
  clearInterval(countdown);
  session?.disposeMap?.();
  session?.disposeScene?.();
  session = null;
  sequence++;
}
function home() {
  clearRound();
  unwatch?.();
  unwatch = code = room = game = null;
  stage('home');
}
async function login() {
  onlinePromise ||= import('./online.js').then(module => module.connect())
    .catch(error => { onlinePromise = null; throw error; });
  online = await onlinePromise;
  const user = await online.login();
  $('login').textContent = user.displayName ? user.displayName + ' · Çıkış' : 'Çıkış yap';
}
const actualPoint = index => {
  const [, , lat, lng] = places[game.rounds[index]];
  return {lat, lng};
};
function buildGuessMap(api, demo, turn) {
  const el = $('map');
  let marker;
  const putMarker = point => {
    if (demo) {
      if (marker) marker.setLatLng(point);
      else marker = api.circleMarker(point, {color: '#18220c', fillColor: '#d9fa74', fillOpacity: 1, radius: 8}).addTo(map);
    } else {
      if (!marker) marker = new api.Marker({map, position: point, title: 'Tahminin'});
      else marker.setPosition(point);
    }
  };
  const choose = point => {
    if (session !== turn || turn.sent) return;
    turn.point = point;
    $('submit').disabled = false;
    putMarker(point);
  };
  const map = demo
    ? api.map(el, {worldCopyJump: true, minZoom: 2}).setView([20, 0], 2)
    : new api.Map(el, {
      zoom: 2, center: {lat: 20, lng: 0}, mapTypeId: api.MapTypeId.HYBRID,
      mapTypeControl: true,
      mapTypeControlOptions: {mapTypeIds: [api.MapTypeId.ROADMAP, api.MapTypeId.HYBRID, api.MapTypeId.TERRAIN]},
      streetViewControl: false, fullscreenControl: false, clickableIcons: false,
      gestureHandling: 'greedy', minZoom: 2,
    });
  if (turn.point) putMarker(turn.point);
  if (demo) {
    api.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 19,
    }).addTo(map);
    map.on('click', event => {
      const {lat, lng} = event.latlng.wrap();
      choose({lat, lng});
    });
    turn.disposeMap = () => map.remove();
    turn.resizeMap = () => map.invalidateSize();
    turn.reveal = point => {
      if (turn.point) api.polyline([turn.point, point], {color: '#d9fa74', dashArray: '6 6'}).addTo(map);
      api.circleMarker(point, {color: '#ff7043', fillOpacity: 1}).addTo(map);
      map.fitBounds(api.latLngBounds(turn.point ? [point, turn.point] : [point]), {maxZoom: 9, padding: [24, 24]});
    };
  } else {
    const click = map.addListener('click', event => choose(event.latLng.toJSON()));
    turn.disposeMap = () => { click.remove(); api.event.clearInstanceListeners(map); };
    turn.reveal = point => {
      new api.Marker({map, position: point, label: '✓', title: 'Gerçek konum'});
      if (turn.point) new api.Polyline({map, path: [turn.point, point], geodesic: true, strokeColor: '#d9fa74', strokeWeight: 3});
      if (turn.point) map.fitBounds(new api.LatLngBounds().extend(point).extend(turn.point), 32);
      else { map.setCenter(point); map.setZoom(9); }
    };
  }
}
function setMapOpen(open) {
  show('guess', open);
  $('mapToggle').textContent = open ? 'Haritayı kapat' : 'Haritayı aç';
  $('mapToggle').setAttribute('aria-expanded', String(open));
}
function revealMap(turn) {
  if (turn.mapRevealed || $('guess').hidden || !turn.reveal) return;
  turn.reveal(actualPoint(turn.index));
  turn.mapRevealed = true;
}
async function toggleMap() {
  const turn = session;
  if (!turn) return;
  if (!$('guess').hidden) {
    setMapOpen(false);
    return;
  }
  setMapOpen(true);
  if (!turn.disposeMap) {
    let api;
    let demo = !mapsKey;
    if (!demo) {
      try { api = await maps(); }
      catch { demo = true; }
    }
    if (demo) api = await leaflet();
    if (session !== turn || $('guess').hidden) return;
    if (!turn.disposeMap) buildGuessMap(api, demo, turn);
  }
  turn.resizeMap?.();
  if (turn.revealed) revealMap(turn);
}
async function initializeView(turn, index, generation) {
  const point = actualPoint(index);
  const scene = $('scene');
  if (!mapsKey) {
    scene.innerHTML = '<span>İpucu denemesi · Street View için Google Maps yapılandırması gerekiyor.</span>';
    showHint(false);
    return;
  }
  let api;
  try { api = await maps(); }
  catch (error) {
    if (generation !== sequence) return;
    scene.innerHTML = '<span>Street View şu anda yüklenemiyor.</span>';
    showHint(false);
    throw error;
  }
  if (generation !== sequence) return;
  const service = new api.StreetViewService();
  let data;
  try {
    ({data} = await service.getPanorama({location: point, radius: 1000, source: api.StreetViewSource.OUTDOOR}));
  } catch {
    if (generation === sequence) {
      scene.innerHTML = '<span>Bu konum için panorama yüklenemedi. İpucuyla devam edebilirsin.</span>';
      showHint(false);
    }
    return;
  }
  if (generation !== sequence) return;
  const movement = game.settings.movement;
  const panorama = new api.StreetViewPanorama(scene, {
    pano: data.location.pano, pov: {heading: data.tiles?.centerHeading || 0, pitch: 0},
    addressControl: false, showRoadLabels: false, fullscreenControl: false,
    linksControl: movement === 'move', clickToGo: movement === 'move',
    panControl: movement !== 'locked', zoomControl: movement !== 'locked',
    scrollwheel: movement !== 'locked', disableDoubleClickZoom: movement === 'locked',
    motionTracking: false, motionTrackingControl: false,
  });
  if (movement === 'locked') scene.style.pointerEvents = 'none';
  turn.disposeScene = () => {
    panorama.setVisible(false);
    api.event.clearInstanceListeners(panorama);
    scene.style.pointerEvents = '';
  };
}
function showHint(penalize) {
  if (!session || session.sent) return;
  session.hinted ||= penalize;
  $('clue').textContent = places[game.rounds[session.index]][4];
  show('clue', true);
}
function openRound(index, started = Date.now(), previousGuess) {
  clearRound();
  stage('game');
  const turn = session = {index, point: previousGuess && !previousGuess.skip ? previousGuess : null,
    hinted: previousGuess?.hinted || false, sent: !!previousGuess};
  const generation = sequence;
  $('scene').replaceChildren();
  $('map').replaceChildren();
  setMapOpen(false);
  $('round').textContent = `Tur ${index + 1} / ${game.rounds.length}`;
  $('submit').textContent = turn.sent ? 'Tahmin gönderildi' : 'Tahmini gönder';
  $('submit').disabled = true;
  $('mapInstruction').textContent = turn.sent ? 'Diğer oyuncular bekleniyor.' : 'Tahmin etmek için haritaya dokun.';
  $('hint').disabled = turn.sent;
  show('result', false);
  show('clue', false);
  const tick = () => {
    const seconds = game.settings.seconds;
    const elapsed = (code ? online.now() : Date.now()) - started;
    const remaining = Math.max(0, Math.ceil(seconds - elapsed / 1000));
    $('clock').textContent = seconds ? `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}` : 'Süresiz';
    if (seconds && !remaining && !turn.sent && !turn.timeoutAttempted) {
      turn.timeoutAttempted = true;
      run(() => submit(true))();
    }
    if (seconds && !remaining && code) maybeReveal();
  };
  countdown = setInterval(tick, 250);
  tick();
  initializeView(turn, index, generation).catch(error => {
    if (session === turn) noticeText(error.message);
  });
}
function points(guess, index) {
  const result = measure(guess?.skip ? null : guess, actualPoint(index));
  if (guess?.hinted) result.score = Math.floor(result.score * .8);
  return result;
}
function results(guess, finishing = false) {
  const index = session.index;
  clearInterval(countdown);
  session.sent = true;
  $('submit').disabled = true;
  $('hint').disabled = true;
  session.revealed = true;
  $('mapInstruction').textContent = 'Tahminin ve gerçek konum';
  revealMap(session);
  const {km, score} = points(guess, index);
  $('resultTitle').textContent = finishing ? 'Oyun bitti' : places[game.rounds[index]][0];
  $('resultText').textContent = km === null ? 'Bu turda tahmin yok.' : `${Math.round(km).toLocaleString('tr-TR')} km uzakta · ${score.toLocaleString('tr-TR')} puan`;
  const lines = code ? Object.entries(room.players).map(([uid, name]) => [
    name, game.rounds.slice(0, index + 1).reduce((sum, _, i) => sum + points(room.guesses?.[i]?.[uid], i).score, 0),
  ]) : [['Toplam', game.total]];
  const list = $('rank');
  list.replaceChildren();
  lines.sort((a, b) => b[1] - a[1]).forEach(([name, total]) => {
    const li = document.createElement('li');
    li.textContent = `${name} · ${total.toLocaleString('tr-TR')} puan`;
    list.append(li);
  });
  show('next', !finishing && (!code || room.host === online.user.uid));
  $('next').textContent = index + 1 === game.rounds.length ? 'Sonuçları gör' : 'Sonraki tur';
  show('exitResult', finishing);
  show('result', true);
}
async function submit(timedOut = false) {
  const turn = session;
  if (!turn || turn.sent || (!timedOut && !turn.point)) return;
  turn.sent = true;
  $('submit').disabled = true;
  $('hint').disabled = true;
  try {
    if (code) {
      $('submit').textContent = 'Tahmin gönderildi';
      $('mapInstruction').textContent = 'Diğer oyuncular bekleniyor.';
      await online.guess(code, turn.index, turn.point, turn.hinted);
      maybeReveal();
    } else {
      const guess = {...(turn.point || {skip: true}), hinted: turn.hinted};
      turn.guess = guess;
      game.total += points(guess, turn.index).score;
      results(guess);
    }
  } catch (error) {
    if (session === turn) {
      turn.sent = false;
      $('submit').textContent = 'Tahmini gönder';
      $('mapInstruction').textContent = 'Tahmin etmek için haritaya dokun.';
      $('submit').disabled = !turn.point;
      $('hint').disabled = false;
    }
    throw error;
  }
}
let updating = false;
async function maybeReveal() {
  if (!room || room.host !== online.user.uid || room.state.phase !== 'playing' || updating) return;
  const {index, started} = room.state;
  const all = Object.keys(room.players).every(uid => room.guesses?.[index]?.[uid]);
  const expired = room.settings.seconds && online.now() > started + room.settings.seconds * 1000 + 1200;
  if (!all && !expired) return;
  updating = true;
  try { await online.phase(code, 'result', index); }
  catch (error) { noticeText(error.message); }
  finally { updating = false; }
}
function watchRoom(value) {
  room = value;
  if (!room) { home(); noticeText('Oda bulunamadı.'); return; }
  game = room;
  const {phase, index, started} = room.state;
  const uid = online.user.uid;
  if (phase === 'lobby') {
    stage('lobby');
    $('roomCode').textContent = 'Oda kodu · ' + code;
    $('players').replaceChildren(...Object.values(room.players).map(name => {
      const item = document.createElement('li');
      item.textContent = name;
      return item;
    }));
    show('startRoom', room.host === uid);
  } else {
    const guess = room.guesses?.[index]?.[uid];
    if (session?.index !== index) openRound(index, started, guess || (phase !== 'playing' ? {skip: true} : null));
    if (phase === 'playing') maybeReveal();
    else results(guess, phase === 'finished');
  }
}
function enter(roomCode) {
  code = roomCode;
  unwatch = online.watch(code, watchRoom, error => { home(); noticeText(error.message); });
}
$('setup').addEventListener('submit', run(() => {
  const options = settings();
  game = {settings: options, rounds: makeRounds(options.region, options.count), total: 0};
  openRound(0);
}));
$('login').onclick = run(async () => {
  if (online?.user) {
    home();
    await online.logout();
    $('login').textContent = 'Google ile giriş';
  } else await login();
});
$('create').onclick = run(async () => {
  await login();
  const options = settings();
  enter(await online.create(options, makeRounds(options.region, options.count)));
});
const joinDialog = $('joinDialog');
const roomCodePattern = /^[A-F0-9]{8}$/;
function showJoin(prefill = '') {
  $('joinCode').value = prefill;
  $('joinError').textContent = '';
  joinDialog.showModal();
}
$('join').onclick = () => showJoin();
$('joinCancel').onclick = () => joinDialog.close();
$('joinForm').addEventListener('submit', async event => {
  event.preventDefault();
  const value = $('joinCode').value.trim().toUpperCase();
  if (!roomCodePattern.test(value)) {
    $('joinError').textContent = 'Oda kodu 8 karakter olmalı.';
    return;
  }
  $('joinError').textContent = '';
  $('joinSubmit').disabled = true;
  try {
    await login();
    await online.join(value);
    joinDialog.close();
    enter(value);
  } catch (error) {
    $('joinError').textContent = error.message;
  } finally {
    $('joinSubmit').disabled = false;
  }
});
$('shareRoom').onclick = run(async () => {
  const url = new URL(location.href);
  url.searchParams.set('oda', code);
  if (navigator.share) {
    try { await navigator.share({title: 'İz Peşinde', text: 'Odaya katıl · ' + code, url: url.href}); }
    catch (error) { if (error.name !== 'AbortError') throw error; }
  } else {
    await navigator.clipboard.writeText(url.href);
    noticeText('Davet bağlantısı kopyalandı.');
  }
});
const invitedRoom = new URLSearchParams(location.search).get('oda')?.toUpperCase();
if (roomCodePattern.test(invitedRoom || '')) showJoin(invitedRoom);
$('startRoom').onclick = run(() => online.phase(code, 'playing', 0));
$('next').onclick = run(() => {
  const last = session.index + 1 === game.rounds.length;
  if (code) return online.phase(code, last ? 'finished' : 'playing', last ? session.index : session.index + 1);
  if (last) results(session.guess, true);
  else openRound(session.index + 1);
});
$('submit').onclick = run(() => submit());
$('hint').onclick = () => showHint(true);
$('mapToggle').onclick = run(toggleMap);
$('game').addEventListener('keydown', event => {
  if (event.key !== 'Escape' || $('guess').hidden) return;
  setMapOpen(false);
  $('mapToggle').focus();
});
document.querySelectorAll('[data-home]').forEach(button => { button.onclick = home; });

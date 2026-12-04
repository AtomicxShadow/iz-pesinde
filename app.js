import {defaults, preferences, savePreferences, t, formatNumber} from './settings.js';
import {mapsKey} from './config.js';
import {places, englishClues, makeRounds, measure} from './places.js';

const $ = id => document.getElementById(id);
const show = (id, visible) => { $(id).hidden = !visible; };
let notice, countdown, onlinePromise, online, unwatch, code, room, game;
let selectedMode = 'solo';
let profile = null, unwatchMatch, unwatchProfile;
let mapsPromise, leafletPromise, session, sequence = 0;
const noticeText = message => {
  $('status').textContent = message;
  clearTimeout(notice);
  notice = setTimeout(() => { $('status').textContent = ''; }, 6500);
};
const run = action => async event => {
  event?.preventDefault();
  try { await action(); }
  catch (error) { noticeText(error.message || t('error')); }
};
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error(t('mapError')));
    document.head.append(script);
  });
}
function maps() {
  if (!mapsPromise) {
    const params = new URLSearchParams({key: mapsKey, language: preferences.language, loading: 'async', callback: '__mapsReady'});
    mapsPromise = new Promise((resolve, reject) => {
      window.__mapsReady = () => resolve(window.google.maps);
      window.gm_authFailure = () => {
        const message = t('mapsAuth');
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
  return {region: data.get('region'), count: +data.get('count'), seconds: +data.get('seconds'), movement: data.get('movement'), mode: selectedMode};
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
  if (unwatchMatch) online?.leaveRankedQueue?.().catch(() => {});
  unwatchMatch?.();
  unwatchMatch = null;
  show('cancelQueue', false);
  unwatch = code = room = game = null;
  stage('home');
  show('setup', false);
  show('modeMenu', true);
}
const MODE_INFO = {
  solo: {label: 'Tek Oyunculu', min: 1, max: 1},
  ranked: {label: 'Ranked Duel', min: 2, max: 2},
  unranked: {label: 'Unranked Match', min: 2, max: 2},
  team2: {label: '2v2 Match', min: 4, max: 4},
  team3: {label: '3v3 Match', min: 6, max: 6},
  party: {label: 'Arkadaş Odası', min: 2, max: 8},
};

// Team assignment is derived from sorted player IDs so every client sees
// the same balanced teams, even if Firebase returns object keys differently.
function teamAssignments(players) {
  const ids = Object.keys(players || {}).sort((a, b) => a.localeCompare(b));
  const teams = {};
  ids.forEach((uid, index) => { teams[uid] = index % 2 === 0 ? 'A' : 'B'; });
  return teams;
}
function renderAccount() {
  const user = online?.user;
  const name = user?.displayName || 'Misafir';
  $('profileName').textContent = name;
  const elo = Number.isFinite(profile?.elo) ? profile.elo : 1000;
  const record = profile ? ' · '+(profile.wins||0)+'G/'+(profile.losses||0)+'M' : ' · Yeni oyuncu';
  $('profileStats').textContent = user ? elo+' ELO'+record : 'Giriş yap';
  $('profileAvatar').textContent = (name.trim()[0] || 'İ').toLocaleUpperCase('tr-TR');
  $('login').setAttribute('aria-label', user ? name + ' · Çıkış yap' : 'Google ile giriş');
}
async function login() {
  onlinePromise ||= import('./online.js').then(module => module.connect())
    .catch(error => { onlinePromise = null; throw error; });
  online = await onlinePromise;
  const user = await online.login();
  unwatchProfile?.();
  profile = null;
  unwatchProfile = online.watchProfile(value => { profile = value; renderAccount(); },
    error => noticeText(error.message));
  renderAccount();
  return user;
}
const actualPoint = index => {
  const [, , lat, lng] = places[game.rounds[index]];
  return {lat, lng};
};
function buildGuessMap(api, demo, turn) {
  const el = $('map');
  const pinUrl = new URL('./assets/guess-pin.svg', import.meta.url).href;
  const pinWidth = 28;
  const pinHeight = 40;
  const icon = demo
    ? api.icon({iconUrl: pinUrl, iconSize: [pinWidth, pinHeight], iconAnchor: [pinWidth / 2, pinHeight]})
    : {url: pinUrl, scaledSize: new api.Size(pinWidth, pinHeight), anchor: new api.Point(pinWidth / 2, pinHeight)};
  let marker;
  const putMarker = point => {
    if (demo) {
      if (marker) marker.setLatLng(point);
      else marker = api.marker(point, {icon, title: t('yourGuess'), interactive: false}).addTo(map);
    } else {
      if (marker) marker.setPosition(point);
      else marker = new api.Marker({map, position: point, icon, title: t('yourGuess'), clickable: false});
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
      zoom: 2, center: {lat: 20, lng: 0}, mapTypeId: preferences.mapType,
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
      api.circleMarker(point, {color: '#115e59', fillColor: '#5eead4', fillOpacity: 1}).addTo(map);
      map.fitBounds(api.latLngBounds(turn.point ? [point, turn.point] : [point]), {maxZoom: 9, padding: [24, 24]});
    };
  } else {
    const click = map.addListener('click', event => choose(event.latLng.toJSON()));
    turn.setMapType = type => map.setMapTypeId(type);
    turn.disposeMap = () => { click.remove(); api.event.clearInstanceListeners(map); };
    turn.reveal = point => {
      new api.Marker({
        map, position: point, title: t('actual'),
        icon: {path: api.SymbolPath.CIRCLE, scale: 7, strokeColor: '#115e59', strokeWeight: 2,
          fillColor: '#5eead4', fillOpacity: 1},
      });
      if (turn.point) new api.Polyline({map, path: [turn.point, point], geodesic: true, strokeColor: '#d9fa74', strokeWeight: 3});
      if (turn.point) map.fitBounds(new api.LatLngBounds().extend(point).extend(turn.point), 32);
      else { map.setCenter(point); map.setZoom(9); }
    };
  }
}
function setMapOpen(open) {
  show('guess', open);
  $('mapToggleLabel').textContent = open ? t('mapClose') : t('mapOpen');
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
function showSceneMessage(scene, key) {
  const message = document.createElement('span');
  message.dataset.i18n = key;
  message.textContent = t(key);
  scene.replaceChildren(message);
}
function clueText(index) {
  const place = game.rounds[index];
  return preferences.language === 'en' ? englishClues[place] : places[place][4];
}
async function initializeView(turn, index, generation) {
  const point = actualPoint(index);
  const scene = $('scene');
  if (!mapsKey) {
    showSceneMessage(scene, 'demo');
    showHint(false);
    return;
  }
  let api;
  try { api = await maps(); }
  catch (error) {
    if (generation !== sequence) return;
    showSceneMessage(scene, 'streetError');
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
      showSceneMessage(scene, 'panoError');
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
  $('clue').textContent = clueText(session.index);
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
  updateScoreboard(index);
  $('submit').textContent = turn.sent ? t('sent') : t('submit');
  $('submit').disabled = true;
  $('mapInstruction').textContent = turn.sent ? t('waiting') : t('pick');
  $('hint').disabled = turn.sent;
  show('result', false);
  show('clue', false);
  const tick = () => {
    const seconds = game.settings.seconds;
    const elapsed = (code ? online.now() : Date.now()) - started;
    const remaining = Math.max(0, Math.ceil(seconds - elapsed / 1000));
    $('clock').textContent = seconds ? `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}` : t('unlimited');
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
function updateScoreboard(index) {
  const region = game.settings.region === 'all' ? 'world' : game.settings.region;
  $('gameRegion').textContent = t(region);
  $('round').textContent = t('round', {current: index + 1, total: game.rounds.length});
  const score = code ? game.rounds.slice(0, index + (session.revealed ? 1 : 0))
    .reduce((sum, _, i) => sum + points(room.guesses?.[i]?.[online.user.uid], i).score, 0) : game.total;
  $('gameScore').textContent = t('score', {score: formatNumber(score)});
}
let audio;
function playGuessSound() {
  if (!preferences.effectsVolume || !window.AudioContext) return;
  try {
    audio ||= new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    const now = audio.currentTime;
    tone.frequency.setValueAtTime(440, now);
    tone.frequency.exponentialRampToValueAtTime(660, now + .13);
    gain.gain.setValueAtTime(preferences.effectsVolume / 900, now);
    gain.gain.exponentialRampToValueAtTime(.001, now + .16);
    tone.connect(gain);
    gain.connect(audio.destination);
    tone.start(now);
    tone.stop(now + .16);
  } catch {} // Audio availability does not affect guessing.
}
function results(guess, finishing = false) {
  const index = session.index;
  clearInterval(countdown);
  session.sent = true;
  $('submit').disabled = true;
  $('hint').disabled = true;
  session.revealed = true;
  session.lastResult = {guess, finishing};
  $('mapInstruction').textContent = t('comparison');
  revealMap(session);
  updateScoreboard(index);
  const {km, score} = points(guess, index);
  $('resultTitle').textContent = finishing ? t('finish') : places[game.rounds[index]][0];
  $('resultText').textContent = km === null ? t('skipped') : t('distance', {distance: formatNumber(Math.round(preferences.units === 'mi' ? km / 1.609344 : km)), unit: preferences.units, score: formatNumber(score)});
  const list = $('rank');
  list.replaceChildren();
  if (code && (game.settings.mode === 'team2' || game.settings.mode === 'team3')) {
    const assignment = teamAssignments(room.players);
    const teamTotals = {A: 0, B: 0};
    const members = {A: [], B: []};
    for (const [uid, name] of Object.entries(room.players)) {
      const total = game.rounds.slice(0, index + 1)
        .reduce((sum, _, i) => sum + points(room.guesses?.[i]?.[uid], i).score, 0);
      const teamId = assignment[uid] || 'A';
      teamTotals[teamId] += total;
      members[teamId].push({name, total});
    }
    const winner = teamTotals.A === teamTotals.B ? 'Berabere' : teamTotals.A > teamTotals.B ? 'Takım A önde' : 'Takım B önde';
    const summary = document.createElement('li');
    summary.className = 'team-score-summary';
    summary.textContent = `${winner} · A: ${formatNumber(teamTotals.A)} — B: ${formatNumber(teamTotals.B)}`;
    list.append(summary);
    for (const teamId of ['A', 'B']) {
      const heading = document.createElement('li');
      heading.className = teamId === 'A' ? 'team-a' : 'team-b';
      heading.textContent = `Takım ${teamId} · ${formatNumber(teamTotals[teamId])} puan`;
      list.append(heading);
      members[teamId].sort((a, b) => b.total - a.total).forEach(member => {
        const li = document.createElement('li');
        li.textContent = `  ${member.name} · ${t('score', {score: formatNumber(member.total)})}`;
        list.append(li);
      });
    }
  } else {
    const lines = code ? Object.entries(room.players).map(([uid, name]) => [
      name, game.rounds.slice(0, index + 1).reduce((sum, _, i) => sum + points(room.guesses?.[i]?.[uid], i).score, 0),
    ]) : [[t('total'), game.total]];
    lines.sort((a, b) => b[1] - a[1]).forEach(([name, total]) => {
      const li = document.createElement('li');
      li.textContent = `${name} · ${t('score', {score: formatNumber(total)})}`;
      list.append(li);
    });
  }
  show('next', !finishing && (!code || room.host === online.user.uid));
  $('next').textContent = index + 1 === game.rounds.length ? t('final') : t('next');
  show('exitResult', finishing);
  show('result', true);
}
async function submit(timedOut = false) {
  const turn = session;
  if (!turn || turn.sent || (!timedOut && !turn.point)) return;
  if (!timedOut) playGuessSound();
  turn.sent = true;
  $('submit').disabled = true;
  $('hint').disabled = true;
  try {
    if (code) {
      $('submit').textContent = t('sent');
      $('mapInstruction').textContent = t('waiting');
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
      $('submit').textContent = t('submit');
      $('mapInstruction').textContent = t('pick');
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
  if (!room) { home(); noticeText(t('roomMissing')); return; }
  game = room;
  const {phase, index, started} = room.state;
  const uid = online.user.uid;
  if (phase === 'lobby') {
    stage('lobby');
    const mode = room.settings?.mode || 'party';
    const info = MODE_INFO[mode] || MODE_INFO.party;
    const entries = Object.entries(room.players || {});
    $('lobbyTitle').textContent = info.label;
    $('roomCode').textContent = t('roomCode') + ' · ' + code;
    $('lobbyMode').textContent = info.label + ' · ' + room.settings.count + ' tur';
    $('lobbyCount').textContent = entries.length + '/' + info.max;
    const readyPlayers = room.ready || {};
    const readyCount = entries.filter(([playerId]) => readyPlayers[playerId] === true).length;
    const teams = mode === 'team2' || mode === 'team3';
    const assignment = teams ? teamAssignments(room.players) : {};
    entries.sort(([a], [b]) => a.localeCompare(b));
    $('lobbyTeamHint').textContent = teams
      ? 'Takımlar otomatik ve dengeli kurulur; maç boyunca değişmez.'
      : 'Oda sahibi yeterli oyuncu olduğunda başlatabilir.';
    $('players').replaceChildren(...entries.map(([playerId, name]) => {
      const item = document.createElement('li');
      const nameLabel = document.createElement('span');
      nameLabel.textContent = name;
      item.append(nameLabel);
      const ready = document.createElement('span');
      ready.className = 'player-ready ' + (readyPlayers[playerId] === true ? 'is-ready' : 'is-waiting');
      ready.textContent = readyPlayers[playerId] === true ? 'HAZIR' : 'BEKLİYOR';
      item.append(ready);
      if (teams) {
        const teamId = assignment[playerId];
        item.className = teamId === 'B' ? 'team-b' : 'team-a';
        const team = document.createElement('span');
        team.className = 'player-team';
        team.textContent = teamId === 'B' ? 'Takım B' : 'Takım A';
        item.append(team);
      }
      return item;
    }));
    const full = entries.length >= info.max;
    const enoughPlayers = mode === 'party' ? entries.length >= info.min : full;
    const allReady = enoughPlayers && readyCount === entries.length;
    $('readySummary').textContent = `${readyCount}/${entries.length} oyuncu hazır`;
    const mineReady = readyPlayers[uid] === true;
    $('readyToggle').textContent = mineReady ? 'Hazırım ✓ · Geri al' : 'Hazırım';
    $('readyToggle').setAttribute('aria-pressed', String(mineReady));
    $('startRoom').disabled = !allReady;
    $('startRoom').textContent = allReady ? t('start') : (enoughPlayers ? 'Herkesin hazır olması bekleniyor' : info.min + ' oyuncu bekleniyor');
    show('readyToggle', true);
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
    unwatchProfile?.();
    unwatchProfile = null;
    profile = null;
    await online.logout();
    renderAccount();
  } else await login();
});
$('create').onclick = run(async () => {
  await login();
  const options = settings();
  if (selectedMode === 'ranked') {
    $('create').disabled = true;
    $('create').textContent = 'Eşleşme aranıyor…';
    try {
      const result = await online.findRankedMatch(options);
      if (result.status === 'matched' && result.roomCode) {
        enter(result.roomCode);
      } else {
        noticeText('Eşleşme aranıyor. Rakip bulunduğunda otomatik katılacaksın.');
        show('cancelQueue', true);
        unwatchMatch?.();
        unwatchMatch = online.watchMatch(match => {
          if (!match?.roomCode) return;
          unwatchMatch?.();
          unwatchMatch = null;
          show('cancelQueue', false);
          enter(match.roomCode);
        }, error => noticeText(error.message));
      }
    } finally {
      $('create').disabled = false;
      $('create').textContent = 'Eşleşme ara';
    }
    return;
  }
  enter(await online.create(options, makeRounds(options.region, options.count)));
});
$('cancelQueue').onclick = run(async () => {
  unwatchMatch?.();
  unwatchMatch = null;
  await online.leaveRankedQueue();
  show('cancelQueue', false);
  $('create').textContent = 'Eşleşme ara';
  noticeText('Eşleşme araması iptal edildi.');
});
const joinDialog = $('joinDialog');
const roomCodePattern = /^[A-F0-9]{8}$/;
function showJoin(prefill = '') {
  $('joinCode').value = prefill;
  $('joinError').textContent = '';
  joinDialog.showModal();
}
$('joinCancel').onclick = () => joinDialog.close();
$('joinForm').addEventListener('submit', async event => {
  event.preventDefault();
  const value = $('joinCode').value.trim().toUpperCase();
  if (!roomCodePattern.test(value)) {
    $('joinError').textContent = t('codeError');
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
    try { await navigator.share({title: 'İz Peşinde', text: t('join') + ' · ' + code, url: url.href}); }
    catch (error) { if (error.name !== 'AbortError') throw error; }
  } else {
    await navigator.clipboard.writeText(url.href);
    noticeText(t('copied'));
  }
});
const invitedRoom = new URLSearchParams(location.search).get('oda')?.toUpperCase();
if (roomCodePattern.test(invitedRoom || '')) showJoin(invitedRoom);
$('readyToggle').onclick = run(() => online.ready(code, room?.ready?.[online.user.uid] !== true));
$('startRoom').onclick = run(() => {
  const entries = Object.keys(room?.players || {});
  const ready = room?.ready || {};
  if (entries.length < (MODE_INFO[room?.settings?.mode]?.min || 2) || !entries.every(uid => ready[uid] === true)) {
    throw new Error('Maçı başlatmak için tüm oyuncular hazır olmalı.');
  }
  return online.phase(code, 'playing', 0);
});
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

const settingsDialog = $('settingsDialog');
const preferenceForm = $('preferences');
const mapInstruction = $('mapInstruction');

function applyPreferences() {
  const root = document.documentElement;
  root.lang = preferences.language;
  root.dataset.theme = preferences.theme;
  root.dataset.accent = preferences.accent;
  root.style.setProperty('--custom-accent', preferences.customColor);
  const channels = preferences.customColor.slice(1).match(/../g).map(channel => {
    const value = parseInt(channel, 16) / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  const luminance = channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
  root.style.setProperty('--custom-accent-ink', luminance > .179 ? '#000' : '#fff');
  show('customColorRow', preferences.accent === 'custom');
  root.dataset.reducedMotion = preferences.reducedMotion;
  for (const element of document.querySelectorAll('[data-i18n]')) {
    element.textContent = t(element.dataset.i18n);
  }
  for (const element of document.querySelectorAll('[data-i18n-aria]')) {
    element.setAttribute('aria-label', t(element.dataset.i18nAria));
  }
  renderAccount();
  if (room) $('roomCode').textContent = t('roomCode') + ' · ' + code;
  if (!session) return;
  setMapOpen(!$('guess').hidden);
  updateScoreboard(session.index);
  if (!game.settings.seconds) $('clock').textContent = t('unlimited');
  if (!$('clue').hidden) $('clue').textContent = clueText(session.index);
  $('submit').textContent = t(session.sent ? 'sent' : 'submit');
  mapInstruction.textContent = t(session.sent ? 'waiting' : 'pick');
  if (session.lastResult) results(session.lastResult.guess, session.lastResult.finishing);
}

function fillPreferences() {
  for (const [name, value] of Object.entries(preferences)) {
    const field = preferenceForm.elements.namedItem(name);
    if (field.type === 'checkbox') field.checked = value;
    else field.value = value;
  }
  $('effectsValue').value = preferences.effectsVolume + '%';
}
$('settingsOpen').onclick = () => {
  fillPreferences();
  settingsDialog.showModal();
};
$('effectsVolume').addEventListener('input', event => { $('effectsValue').value = event.target.value + '%'; });
$('customColor').addEventListener('input', event => {
  savePreferences({...preferences, accent: 'custom', customColor: event.target.value});
  applyPreferences();
});
preferenceForm.addEventListener('submit', event => event.preventDefault());
preferenceForm.addEventListener('change', () => {
  const values = Object.fromEntries(new FormData(preferenceForm));
  const previousMap = preferences.mapType;
  savePreferences({...values, reducedMotion: preferenceForm.elements.reducedMotion.checked});
  applyPreferences();
  if (preferences.mapType !== previousMap) session?.setMapType?.(preferences.mapType);
});
$('settingsReset').onclick = () => {
  savePreferences(defaults);
  fillPreferences();
  applyPreferences();
  session?.setMapType?.(preferences.mapType);
};
$('settingsDone').onclick = () => settingsDialog.close();
applyPreferences();

$('soloMenu').onclick = () => openSetup('solo');
$('rankedMenu').onclick = () => openSetup('ranked');
$('unrankedMenu').onclick = () => openSetup('unranked');
$('team2Menu').onclick = () => openSetup('team2');
$('team3Menu').onclick = () => openSetup('team3');
$('createMenu').onclick = () => openSetup('party');
$('dailyMenu').onclick = () => openSetup('solo');
$('joinMenu').onclick = () => showJoin();
$('backModes').onclick = () => {
  if (unwatchMatch) {
    unwatchMatch();
    unwatchMatch = null;
    online?.leaveRankedQueue?.().catch(() => {});
    show('cancelQueue', false);
  }
  show('setup', false);
  show('modeMenu', true);
  $('soloMenu').focus();
  selectedMode = 'solo';
};
function openSetup(mode) {
  selectedMode = MODE_INFO[mode] ? mode : 'solo';
  const multiplayer = selectedMode !== 'solo';
  show('modeMenu', false);
  show('setup', true);
  show('soloStart', !multiplayer);
  show('create', multiplayer);
  show('cancelQueue', false);
  $('create').textContent = selectedMode === 'ranked' ? 'Eşleşme ara' : selectedMode === 'party' ? 'Oda oluştur' : MODE_INFO[selectedMode].label + ' odası oluştur';
  $('setupTitle').textContent = MODE_INFO[selectedMode].label;
  $('selectedModeSummary').textContent = multiplayer
    ? MODE_INFO[selectedMode].min + ' oyunculu oda · Davet koduyla katılım'
    : 'Bölgeyi, tur sayısını ve süreyi seç.';
  if (selectedMode !== 'ranked') $('create').textContent = selectedMode === 'party' ? 'Oda oluştur' : MODE_INFO[selectedMode].label + ' odası oluştur';
  $('setup').querySelector('select').focus();
}

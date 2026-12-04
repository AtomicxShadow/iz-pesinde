import {t} from './settings.js';
import {firebaseConfig} from './config.js';

export async function connect() {
  if (!firebaseConfig?.databaseURL) throw new Error(t('firebaseMissing'));
  const root = 'https://www.gstatic.com/firebasejs/11.10.0';
  const [{initializeApp}, authApi, dbApi, functionsApi] = await Promise.all([
    import(root + '/firebase-app.js'),
    import(root + '/firebase-auth.js'),
    import(root + '/firebase-database.js'),
    import(root + '/firebase-functions.js'),
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = authApi.getAuth(app);
  const db = dbApi.getDatabase(app);
  const functions = functionsApi.getFunctions(app, 'europe-west1');
  const call = name => functionsApi.httpsCallable(functions, name);
  const {ref, get, set, onValue, serverTimestamp} = dbApi;
  let offset = 0;
  onValue(ref(db, '.info/serverTimeOffset'), value => { offset = value.val() || 0; });
  await auth.authStateReady();
  return {
    get user() { return auth.currentUser; },
    now: () => Date.now() + offset,
    async login() {
      if (!auth.currentUser) await authApi.signInWithPopup(auth, new authApi.GoogleAuthProvider());
      return auth.currentUser;
    },
    logout: () => authApi.signOut(auth),
    async findRankedMatch(settings) {
      const response = await call('joinRankedQueue')({
        region: settings.region, count: settings.count,
        seconds: settings.seconds, movement: settings.movement,
      });
      return response.data;
    },
    leaveRankedQueue: async () => (await call('leaveRankedQueue')()).data,
    watchMatch(callback, fail) {
      if (!auth.currentUser) throw new Error('Önce giriş yapmalısın.');
      return onValue(ref(db, 'matchmaking/matches/' + auth.currentUser.uid), snap => callback(snap.val()), fail);
    },
    watchProfile(callback, fail) {
      if (!auth.currentUser) return () => {};
      return onValue(ref(db, 'profiles/' + auth.currentUser.uid), snap => callback(snap.val()), fail);
    },
    async create(settings, rounds) {
      const bytes = crypto.getRandomValues(new Uint8Array(4));
      const code = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('').toUpperCase();
      const {uid, displayName} = auth.currentUser;
      await set(ref(db, 'rooms/' + code), {
        host: uid, settings, rounds, state: {phase: 'lobby', index: 0},
        players: {[uid]: (displayName || t('player')).slice(0, 80)},
      });
      return code;
    },
    async join(code) {
      const {uid, displayName} = auth.currentUser;
      const room = (await get(ref(db, 'rooms/' + code))).val();
      if (!room) throw new Error(t('roomMissing'));
      if (room.players?.[uid]) return;
      if (room.state.phase !== 'lobby') throw new Error(t('roomStarted'));
      const limits = {ranked: 2, unranked: 2, team2: 4, team3: 6, party: 8};
      const limit = limits[room.settings?.mode] || 8;
      if (Object.keys(room.players || {}).length >= limit) throw new Error('Oda dolu.');
      await set(ref(db, 'rooms/' + code + '/players/' + uid), (displayName || t('player')).slice(0, 80));
    },
    ready: (code, value) => set(ref(db, 'rooms/' + code + '/ready/' + auth.currentUser.uid), value ? true : null),
    watch: (code, callback, fail) => onValue(ref(db, 'rooms/' + code), snap => callback(snap.val()), fail),
    phase: (code, phase, index) => set(ref(db, 'rooms/' + code + '/state'), {
      phase, index, started: serverTimestamp(),
    }),
    guess: (code, index, point, hinted) => set(ref(db, 'rooms/' + code + '/guesses/' + index + '/' + auth.currentUser.uid), {
      ...(point || {skip: true}), hinted,
    }),
  };
}

const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {onValueWritten} = require("firebase-functions/v2/database");
const admin = require("firebase-admin");

admin.initializeApp({databaseURL:"https://iz-pesinde-default-rtdb.firebaseio.com"});
const db = admin.database();
const REGION = "europe-west1";
const START_ELO = 1000;
const K_FACTOR = 32;
const QUEUE_TTL_MS = 90_000;

const LOCATIONS = [
  [41.0086,28.9779],[38.4189,27.1287],[39.9208,32.8541],[36.8841,30.7046],
  [39.7767,30.5206],[40.1834,29.0643],[41.005,39.7269],[37.8728,32.5045],
  [48.8584,2.2945],[41.8902,12.4922],[41.4036,2.1744],[52.3729,4.8937],
  [51.5007,-0.1246],[38.7139,-9.1401],[50.0865,14.4114],[52.5163,13.3777],
  [35.6595,139.7005],[40.758,-73.9855],[-33.8571,151.2145],[-34.6037,-58.3816],
  [1.2834,103.8607],[43.6426,-79.3871],
];

function roundsFor(region, count) {
  const pool = LOCATIONS.map((_, i) => i).filter(i =>
    region === "all" || (region === "turkey" ? i < 8 : region === "europe" ? i >= 8 && i < 16 : true)
  );
  for (let i=pool.length-1;i>0;i--) {
    const j=Math.floor(Math.random()*(i+1)); [pool[i],pool[j]]=[pool[j],pool[i]];
  }
  return pool.slice(0,count);
}
function scoreGuess(guess, index) {
  if (!guess || guess.skip || typeof guess.lat !== "number" || typeof guess.lng !== "number") return 0;
  const [lat,lng] = LOCATIONS[index];
  const rad=Math.PI/180, dLat=(lat-guess.lat)*rad, dLng=(lng-guess.lng)*rad;
  const a=Math.sin(dLat/2)**2 + Math.cos(guess.lat*rad)*Math.cos(lat*rad)*Math.sin(dLng/2)**2;
  let score=Math.round(5000*Math.exp(-(12742*Math.asin(Math.sqrt(Math.min(1,a))))/1800));
  if (guess.hinted) score=Math.floor(score*.8);
  return score;
}
function totalScore(room, uid) {
  return (room.rounds || []).reduce((sum, round, index) =>
    sum + scoreGuess(room.guesses?.[index]?.[uid], round), 0);
}
function expected(a,b) { return 1/(1+Math.pow(10,(b-a)/400)); }

exports.joinRankedQueue = onCall({region:REGION}, async request => {
  if (!request.auth) throw new HttpsError("unauthenticated","Google hesabıyla giriş yapmalısın.");
  const uid=request.auth.uid;
  const name=String(request.auth.token.name || request.auth.token.email || "Oyuncu").slice(0,80);
  const input=request.data || {};
  const region=["all","europe","turkey"].includes(input.region) ? input.region : "all";
  const count=[3,5,8].includes(Number(input.count)) ? Number(input.count) : 5;
  const seconds=[0,60,120].includes(Number(input.seconds)) ? Number(input.seconds) : 120;
  const movement=["move","pan","locked"].includes(input.movement) ? input.movement : "move";
  await db.ref("matchmaking/matches/"+uid).remove();
  const profile=(await db.ref("profiles/"+uid).get()).val() || {};
  const elo=Number.isFinite(profile.elo) ? profile.elo : START_ELO;
  const stateRef=db.ref("matchmaking/queueState");
  const code=Array.from({length:8},()=> "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random()*32)]).join("");
  const now=Date.now();
  let pairedWith=null;
  let selectedRoom=null;

  const tx=await stateRef.transaction(state=>{
    pairedWith=null;
    selectedRoom=null;
    state=state || {players:{},pending:{}};
    state.players=state.players || {};
    state.pending=state.pending || {};
    for (const [key,value] of Object.entries(state.players)) {
      if (!value || now-Number(value.joinedAt || 0)>QUEUE_TTL_MS) delete state.players[key];
    }
    const opponent=Object.values(state.players)
      .filter(p=>p.uid!==uid && p.region===region)
      .sort((a,b)=>Math.abs(a.elo-elo)-Math.abs(b.elo-elo))[0];
    if (opponent) {
      pairedWith=opponent;
      delete state.players[opponent.uid];
      delete state.players[uid];
      selectedRoom=code;
      state.pending[code]={hostUid:uid,players:[uid,opponent.uid],createdAt:now};
    } else {
      state.players[uid]={uid,name,elo,region,count,seconds,movement,joinedAt:now};
    }
    return state;
  },undefined,false);
  if (!tx.committed) throw new HttpsError("aborted","Eşleştirme kuyruğu güncellenemedi.");

  if (!pairedWith) return {status:"waiting",elo};
  const players={
    [uid]:name,
    [pairedWith.uid]:pairedWith.name
  };
  const rounds=roundsFor(region,count);
  try {
    await db.ref("rooms/"+selectedRoom).set({
      host:uid,
      settings:{region,count,seconds,movement,mode:"ranked"},
      rounds,
      state:{phase:"lobby",index:0},
      players
    });
    const match={roomCode:selectedRoom,mode:"ranked",createdAt:admin.database.ServerValue.TIMESTAMP};
    await Promise.all([
      db.ref("matchmaking/matches/"+uid).set(match),
      db.ref("matchmaking/matches/"+pairedWith.uid).set(match),
      db.ref("matchmaking/queueState/pending/"+selectedRoom).remove()
    ]);
    return {status:"matched",roomCode:selectedRoom,elo};
  } catch (error) {
    await db.ref("matchmaking/queueState/pending/"+selectedRoom).remove();
    throw new HttpsError("internal","Maç odası oluşturulamadı: "+error.message);
  }
});

exports.leaveRankedQueue = onCall({region:REGION}, async request => {
  if (!request.auth) throw new HttpsError("unauthenticated","Giriş yapmalısın.");
  await db.ref("matchmaking/queueState/players/"+request.auth.uid).remove();
  return {status:"left"};
});

exports.finalizeRankedMatch = onValueWritten({ref:"/rooms/{roomCode}/state",region:REGION}, async event => {
  const before=event.data.before.val();
  const after=event.data.after.val();
  if (!after || after.phase!=="finished" || before?.phase==="finished") return;
  const roomSnap=await db.ref("rooms/"+event.params.roomCode).get();
  const room=roomSnap.val();
  if (!room || room.settings?.mode!=="ranked") return;
  const ids=Object.keys(room.players || {});
  if (ids.length!==2) return;
  const resultRef=db.ref("matchResults/"+event.params.roomCode);
  const claim=await resultRef.transaction(value=>value || {status:"processing",at:Date.now()},undefined,false);
  if (!claim.committed || claim.snapshot.val()?.status!=="processing") return;

  const scores=ids.map(uid=>totalScore(room,uid));
  const actual=scores[0]===scores[1] ? 0.5 : scores[0]>scores[1] ? 1 : 0;
  const profiles={};
  for (const uid of ids) profiles[uid]=(await db.ref("profiles/"+uid).get()).val() || {elo:START_ELO,wins:0,losses:0,draws:0,matches:0};
  const old=ids.map(uid=>Number(profiles[uid].elo) || START_ELO);
  const delta=Math.round(K_FACTOR*(actual-expected(old[0],old[1])));
  const changes=[delta,-delta];
  const updates={};
  ids.forEach((uid,i)=>{
    const won=(i===0 ? actual===1 : actual===0);
    const lost=(i===0 ? actual===0 : actual===1);
    updates["profiles/"+uid]={
      ...profiles[uid],elo:Math.max(100,old[i]+changes[i]),
      wins:(profiles[uid].wins||0)+(won?1:0),
      losses:(profiles[uid].losses||0)+(lost?1:0),
      draws:(profiles[uid].draws||0)+(actual===0.5?1:0),
      matches:(profiles[uid].matches||0)+1,
      lastMatchAt:admin.database.ServerValue.TIMESTAMP
    };
  });
  await db.ref().update(updates);
  await resultRef.set({status:"complete",scores:{[ids[0]]:scores[0],[ids[1]]:scores[1]},changes:{[ids[0]]:changes[0],[ids[1]]:changes[1]},finishedAt:admin.database.ServerValue.TIMESTAMP});
});

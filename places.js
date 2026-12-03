// Curated starting areas. Street View resolves the closest available panorama.
export const places = [
  ['İstanbul', 'turkey', 41.0086, 28.9779, 'Boğaz, bu şehri iki kıtaya yayıyor.'],
  ['İzmir', 'turkey', 38.4189, 27.1287, 'Ege kıyısındaki bu şehirde bir saat kulesi ara.'],
  ['Ankara', 'turkey', 39.9208, 32.8541, 'Bu şehir Türkiye’nin başkenti.'],
  ['Antalya', 'turkey', 36.8841, 30.7046, 'Akdeniz kıyısında, tarihi bir limanın yakınındasın.'],
  ['Eskişehir', 'turkey', 39.7767, 30.5206, 'Porsuk Çayı bu şehirden geçiyor.'],
  ['Bursa', 'turkey', 40.1834, 29.0643, 'Uludağ bu şehrin hemen güneyinde.'],
  ['Trabzon', 'turkey', 41.005, 39.7269, 'Karadeniz kıyısında, Türkiye’nin kuzeydoğusundasın.'],
  ['Konya', 'turkey', 37.8728, 32.5045, 'Şehir, İç Anadolu ovasında ve Mevlânâ ile tanınıyor.'],
  ['Paris', 'europe', 48.8584, 2.2945, 'Seine Nehri bu başkentten geçiyor.'],
  ['Roma', 'europe', 41.8902, 12.4922, 'İmparatorluk döneminden kalma anıtlara dikkat et.'],
  ['Barselona', 'europe', 41.4036, 2.1744, 'Katalanca tabelalar görebilirsin.'],
  ['Amsterdam', 'europe', 52.3729, 4.8937, 'Bisikletlere ve dar kanal evlerine bak.'],
  ['Londra', 'europe', 51.5007, -0.1246, 'Trafik soldan akıyor ve Thames yakında.'],
  ['Lizbon', 'europe', 38.7139, -9.1401, 'Yokuşları çıkan sarı tramvayları ara.'],
  ['Prag', 'europe', 50.0865, 14.4114, 'Vltava Nehri şehrin içinden geçiyor.'],
  ['Berlin', 'europe', 52.5163, 13.3777, 'Bu başkentte bir zamanlar şehri bölen bir duvar vardı.'],
  ['Tokyo', 'world', 35.6595, 139.7005, 'Şibuya çevresinde bir yaya kavşağı ara.'],
  ['New York', 'world', 40.758, -73.9855, 'Büyük ışıklı reklam ekranlarıyla ünlü bir meydan.'],
  ['Sidney', 'world', -33.8571, 151.2145, 'Liman, yelkenleri andıran bir binayla tanınıyor.'],
  ['Buenos Aires', 'world', -34.6037, -58.3816, 'Bu başkentin geniş caddesinde bir dikilitaş ara.'],
  ['Singapur', 'world', 1.2834, 103.8607, 'Güneydoğu Asya’da bir şehir devleti.'],
  ['Toronto', 'world', 43.6426, -79.3871, 'Ontario Gölü kıyısındasın.'],
];
export function makeRounds(region, count) {
  const pool = places.map((place, index) => ({place, index}))
    .filter(({place}) => region === 'all' || place[1] === region);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count).map(({index}) => index);
}
export function measure(from, to) {
  if (!from) return {km: null, score: 0};
  const radians = Math.PI / 180;
  const dLat = (to.lat - from.lat) * radians;
  const dLng = (to.lng - from.lng) * radians;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(from.lat * radians) * Math.cos(to.lat * radians) * Math.sin(dLng / 2) ** 2;
  const km = 12742 * Math.asin(Math.sqrt(Math.min(1, a)));
  return {km, score: Math.round(5000 * Math.exp(-km / 1800))};
}

export const englishClues = [
  'The Bosphorus splits this city between two continents.',
  'Look for a clock tower in this city on the Aegean coast.',
  'This city is the capital of Türkiye.',
  'You are near a historic harbor on the Mediterranean.',
  'The Porsuk River flows through this city.',
  'Mount Uludağ rises just south of this city.',
  'You are on the Black Sea coast in northeastern Türkiye.',
  'This city on the central Anatolian plain is associated with Rumi.',
  'The Seine flows through this capital.',
  'Look for monuments that date to the Roman Empire.',
  'You may notice signs written in Catalan.',
  'Look for bicycles and narrow canal houses.',
  'Traffic drives on the left and the Thames is nearby.',
  'Look for yellow trams that climb steep hills.',
  'The Vltava River flows through this capital.',
  'A wall once divided this capital.',
  'Look for a busy pedestrian crossing near Shibuya.',
  'This square is famous for its bright billboards.',
  'The harbor is known for a building that looks like sails.',
  'Look for an obelisk on a broad avenue in this capital.',
  'This is a city-state in Southeast Asia.',
  'You are on the shore of Lake Ontario.',
];

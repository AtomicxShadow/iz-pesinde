# İz Peşinde

Telefonda tarayıcıdan oynanan bir konum tahmin oyunu. Bölgeyi, tur sayısını, süreyi ve gezinme kurallarını seç. Tek başına oyna veya Google hesabınla giriş yapıp arkadaşlarına oda kodu gönder.

## Yerel deneme

```sh
python3 -m http.server 8080
```

Tarayıcıda http://localhost:8080 adresini aç. Ayarsız sürüm, ipuçları ve OpenStreetMap tahmin haritasıyla tek oyunculu oynanır. Harita için internet bağlantısı gerekir.

## Google Maps ve Firebase

1. Google Cloud projesinde faturalandırmayı ve **Maps JavaScript API** hizmetini etkinleştir. Tarayıcı anahtarını kullanacağın alan adlarıyla ve ilgili API ile sınırla. Anahtarı `config.js` içindeki `mapsKey` alanına gir.
2. Firebase'de bir web uygulaması ve Realtime Database oluştur. Authentication bölümünde Google sağlayıcısını etkinleştir ve sitenin alan adını yetkili alan adlarına ekle. Yerel giriş için gerekiyorsa `localhost` alan adını da ekle.
3. Firebase'in web yapılandırma nesnesini, Realtime Database'in tam `databaseURL` değeriyle birlikte `config.js` dosyasına yaz. Bu dosyaya hizmet hesabı anahtarı veya sunucu parolası koyma.
4. Firebase CLI ile `firebase deploy --only database,hosting --project PROJE_KIMLIGI` çalıştır veya kuralları Firebase konsolundan yayımlayıp web dosyalarını kendi statik sunucunda barındır.
5. İki farklı Google hesabıyla aynı odaya gir. Oda sahibi oyunu başlatır. Herkes gönderdiğinde veya süre dolduğunda sonuçlar açılır; oda sahibi sonraki tura geçer.

Oyuncudan ücret alınmaz. Google Maps ve Firebase kullanımı proje sahibinin kotalarına ve faturalandırmasına tabidir.

## Oyun kuralları

Mesafe büyüdükçe puan düşer. Tur başına en fazla 5.000 puan alınır. İsteğe bağlı ipucu turun puanını %20 düşürür. Street View ayarsızsa veya panorama bulunamazsa ipucu otomatik görünür ve ceza uygulanmaz.

Arkadaş odaları ev sahibinin oturumuyla ilerler. Oyuncular aynı oda koduyla yeniden katılabilir. Konum kataloğu ve puanlama tarayıcıya dağıtıldığı için bu sürüm arkadaşlar arası oyun içindir. Herkese açık rekabetçi eşleştirme ve hile önleme altyapısı içermez.

## Çok oyunculu modlar

- **Ranked Duel:** İki oyunculu ELO eşleştirmesi. ELO güncellemesi için Cloud Functions dağıtımı gerekir.
- **Unranked:** İki oyunculu, ELO'suz maç.
- **2v2 ve 3v3:** Sırasıyla 4 ve 6 oyuncu tamamlandığında oda sahibi maçı başlatabilir. Takımlar oyuncu kimliklerinden deterministik biçimde dengeli oluşturulur; böylece herkes aynı takım dağılımını görür. Lobi ekranında A/B takım etiketleri, oyuncu hazır durumları ve hazır sayacı görünür. Her oyuncu kendi hazır durumunu değiştirebilir; oda sahibi ancak gerekli oyuncu sayısı tamamlandığında ve herkes hazır olduğunda maçı başlatabilir. Bu koşul Realtime Database kurallarıyla da denetlenir. Sonuç ekranı oyuncu puanlarının yanında takım toplamlarını ve önde olan takımı gösterir.
- **Arkadaş odası:** 2–8 oyuncu, davet kodu ve bağlantı paylaşımı.

Takım modlarında oda sahibinin maçı başlatabilmesi için takım modu kapasitesinin dolması ve tüm oyuncuların hazır olması gerekir. Gerçek zamanlı çevrimiçi özellikler Firebase Authentication ve Realtime Database kurulumuna bağlıdır.

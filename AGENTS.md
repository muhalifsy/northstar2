# Northstar Portfolio — Proje Kuralları

## Canlı Yayın
- Canlı site: https://northstar2.suleymannet.workers.dev
- `main` dalına yapılan `push`, Cloudflare Workers Builds üzerinden otomatik canlı yayın (deploy) tetikler; yarım iş `main`'e gönderilmez.
- İş bitince veya yayın (deploy) sonrası yerleşik tarayıcı önizlemesi (browser) açılmaz; kullanıcı siteyi kendi tarayıcısından kontrol eder.

## Cloudflare D1 Ücretsiz Kota (5M satır okuma/gün)
- D1 byte değil okunan satır sayısını sayar. Günlük mum verileri sayfa yüklemesinde `market_candles`'tan satır satır değil, yıllık paketlenmiş `market_candle_years` tablosundan okunur; tüm mum yazmaları `saveMarketCandles` üzerinden geçer; "en son değer" sorgularında sınırsız `IN (...)` yerine seri başına `LIMIT 1` kullanılır.
- Yerel testlerde ön yüz canlı API'ye bağlanmaz.

## Veri Güvenliği ve İş Kuralları
- GitHub deposu herkese açıktır ve `.assetsignore` dışındaki dosyalar herkese servis edilir. Portföy satırları, nakit akışı, kullanıcı adları veya veritabanı yedekleri asla proje klasörüne konmaz; yedekler proje dışına (ör. `C:\claude\northstar yedek`) alınır.
- USD/TRY kuru (`TCMB_USD_TRY`) eksik günlerde en fazla 5 gün öncesinden ödünç alınabilir; daha eski kur sessizce yerine konmaz.
- Gün sınırı (`TODAY_ISO`) UTC değil `Europe/Istanbul` saatine göredir.

## Ön Yüz ve Tasarım
- Masaüstü tasarımı piksel düzeyinde korunur; telefon/mobil kuralları sadece `mobile.css` içine yazılır.
- Hiçbir modül `app.js`'den `import` yapamaz (`app.js?v=...` çift yükleme hatasına yol açar); ortak kabuk fonksiyonları `js/shell.js` içinde tutulur.
- Günlük grafik satır hesaplaması (`js/daily-rows.js`) değiştiğinde D1 önbelleğinin yenilenmesi için `DAILY_ROWS_VERSION` artırılır.

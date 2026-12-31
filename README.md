# PDF Studio Portable

Kurulum, sunucu ve internet gerektirmeyen, **tek HTML dosyasından** oluşan PDF ve OCR aracı. Belgeler yalnız tarayıcınızın belleğinde işlenir; uygulama dışarıya ağ isteği yapmaz.

## İndir ve kullan

1. [PDF_Studio_Portable.html](PDF_Studio_Portable.html) sayfasını açın.
2. Sağ üstteki **Download raw file** (aşağı ok) düğmesine basın.
3. İnen dosyaya çift tıklayın.

## Tarayıcıda çalıştır

<https://bemiroglu.github.io/PDF-Studio-Portable/>

Bu adres yalnız depo sahibi GitHub Pages yayınını açık tuttuğu sürece çalışır. Kapalıysa dosyayı indirip kullanın.

## Neler yapar

- PDF ve görsel açma; birleştirme, bölme, sıralama, döndürme, kırpma, ölçekleme, N-up
- Metin, şekil, görsel imza, filigran, sayfa numarası, Bates numarası ekleme
- PDF → PNG/JPEG/TXT, sıkıştırma, metadata, form doldurma, ek dosyalar, yer imleri
- Türkçe ve İngilizce OCR, aranabilir PDF
- Parolalı PDF açma, AES-256 parola koyma, raster tabanlı güvenli redaksiyon

## Sınırlar

- Test edilen ortam yalnız Linux üzerinde Chromium'dur (40 otomatik test, 29 Aralık 2026). Firefox, Safari, Edge, markalı Chrome, Windows ve macOS **test edilmemiştir**.
- Belge karşılaştırma, OCR otomatik yön algılama, mevcut PDF metnini düzenleme, Office dönüşümü ve dijital imzalama yoktur. Yer imleri tek düzeylidir.
- İngilizce arayüz yalnız menüleri ve temel düğmeleri kapsar.
- Güvenli redaksiyon bütün sayfaları görüntüye çevirir. Kırpma ve kaplama sansür **değildir**.
- `.psproj` proje dosyası kaynak belgelerin tamamını şifresiz saklar.

Gereken tarayıcı özellikleri: WebAssembly SIMD, Web Worker, DecompressionStream, WebCrypto.

## Bağımlılıklar

Bütün kütüphaneler, yazı tipi ve OCR dil verileri HTML dosyasının içindedir; çalışırken başka dosya gerekmez. Sürümler ve lisanslar: [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

Paketlerin asıl arşivleri (npm `.tgz`), yeniden derleme için yedek olarak [Releases](../../releases) bölümünde tutulabilir. Bunlar depo geçmişine eklenmez.

## Depo düzeni

| Yol | İçerik |
|---|---|
| `PDF_Studio_Portable.html` | Uygulamanın kendisi |
| `index.html` | Çalıştır / indir giriş sayfası |
| `src/` | Kaynak kod ve derleme betiği |
| `test/` | Kabul testleri |
| `package.json`, `package-lock.json` | Sabit sürümlü bağımlılıklar |

## Yeniden derleme

Node.js 22 ile:

```sh
npm ci
cd src && node build.mjs
```

İnternetsiz kurulum için Releases bölümündeki `bagimliliklar-v1.0.0.zip` dosyasını depo kökünde `vendor/` klasörüne açın:

```sh
for f in vendor/*.tgz; do npm cache add "$f"; done
npm ci --offline --omit=dev
npm run build
```

esbuild ikilisi yedekte yalnız Linux x64, Windows x64 ve macOS arm64 için vardır; komutlar Linux x64 üzerinde denendi. Derleme tarihi dosyaya yazıldığı için yeni çıktı bayt düzeyinde aynı olmaz.

## Testler

Gerekenler: Python 3, `playwright` (Chromium ile), `pypdf`, `reportlab`, `Pillow`, `qpdf`, `poppler-utils`, `tesseract`.

```sh
python3 test/fx.py && python3 test/fx2.py
python3 test/t.py && python3 test/t_extra.py
```

## Lisans

Bu projenin kendi koduna henüz açık kaynak lisansı eklenmemiştir; tüm hakları depo sahibine aittir. Üçüncü taraf bileşenler kendi lisanslarına tabidir.

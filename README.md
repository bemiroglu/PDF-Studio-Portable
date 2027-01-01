# PDF Studio Portable

**Tek bir HTML dosyasından** oluşan PDF ve OCR aracı. Kurulum, sunucu, hesap ve internet gerektirmez. Belgeler yalnız tarayıcınızda işlenir; uygulama onları hiçbir yere göndermez.

*English: a single-file, offline PDF toolkit with Turkish/English OCR. The interface is mainly Turkish. MIT licensed.*

**[Tarayıcıda çalıştır](https://bemiroglu.github.io/PDF-Studio-Portable/)** (depo sahibi yayını açık tuttuğu sürece) · **[Dosyayı indir](PDF_Studio_Portable.html)** (açılan sayfada sağ üstteki *Download raw file* düğmesi, yaklaşık 15 MB)

## Nasıl kullanılır

1. `PDF_Studio_Portable.html` dosyasını indirin.
2. Güncel bir masaüstü tarayıcıda çift tıklayarak açın.
3. PDF veya görsellerinizi pencereye sürükleyin.
4. İşiniz bitince **PDF dışa aktar** düğmesine basın. Özgün dosyanız değişmez.

Kısayollar ve ayrıntılar uygulamanın **Yardım** menüsündedir.

## Neler yapar

| Alan | İşlevler |
|---|---|
| Sayfalar | Birleştirme, bölme, sıralama, döndürme, silme, kırpma, ölçekleme, N-up |
| Ekleme | Metin, şekil, görsel imza, filigran, sayfa ve Bates numarası |
| Dönüştürme | Görsel → PDF, PDF → PNG/JPEG/TXT, sıkıştırma |
| OCR | Türkçe ve İngilizce, aranabilir PDF, TXT/TSV/hOCR |
| Belge | Metadata, form doldurma, ek dosyalar, tek düzeyli yer imleri |
| Güvenlik | Parolalı PDF açma, AES-256 parola koyma, güvenli redaksiyon |

## Bilmeniz gereken sınırlar

- Otomatik testler yalnız Linux üzerinde Chromium'da yapıldı (40 test). Firefox, Safari, Edge, markalı Chrome, Windows ve macOS test sonuçları yoktur.
- Belge karşılaştırma, OCR'de otomatik yön algılama, mevcut PDF metnini düzenleme, Office dönüşümü ve dijital imzalama yoktur.
- İngilizce arayüz yalnız menüleri ve temel düğmeleri kapsar.
- Güvenli redaksiyon bütün sayfaları görüntüye çevirir. Kırpma ve üstünü kapatma sansür **değildir**.
- Farklı belgeleri birleştirince form alanları, yer imleri ve ekler korunmayabilir.
- `.psproj` proje dosyası kaynak belgelerin tamamını şifresiz saklar.

Gereken tarayıcı özellikleri: WebAssembly SIMD, Web Worker, DecompressionStream, WebCrypto.

## Proje durumu

Sürüm 1.0.0 tamamlanmış haliyle paylaşılmaktadır. **Düzenli bakım, hata düzeltme veya destek planlanmamaktadır.** Geliştirmek isterseniz depoyu forklayın.

## Lisans ve kaynak gösterme

Bu projenin kodu [MIT lisanslıdır](LICENSE): ücretsiz ve sınırsız kullanabilir, değiştirebilir, forklayabilir, dağıtabilir ve ticari amaçla kullanabilirsiniz. **Tek koşul**, kopyalarda telif satırı ile lisans metninin korunmasıdır. Yazılım hiçbir garanti verilmeden sunulur.

Yayın, ders veya başka bir çalışmada yararlanırsanız ayrıca kaynak göstermeniz rica olunur (GitHub'daki *Cite this repository* düğmesi veya aşağıdaki satır):

> bemiroglu. (2027). *PDF Studio Portable* (Sürüm 1.0.0) [Bilgisayar yazılımı]. https://github.com/bemiroglu/PDF-Studio-Portable

HTML dosyasının içindeki kütüphaneler, yazı tipi ve OCR dil verileri **kendi lisanslarına** tabidir: [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

## Geliştiriciler için

| Yol | İçerik |
|---|---|
| `PDF_Studio_Portable.html` | Uygulamanın kendisi |
| `index.html` | Çalıştır / indir giriş sayfası |
| `src/` | Kaynak kod ve derleme betiği |
| `test/` | Kabul testleri |
| `package.json`, `package-lock.json` | Sabit sürümlü bağımlılıklar |

### Derleme

Node.js 22 ile, depo kökünde:

```sh
npm ci
npm run build
```

Derleme tarihi dosyaya yazıldığı için çıktı bayt düzeyinde aynı olmaz.

Releases bölümünde `bagimliliklar-v1.0.0.zip` yedeği yayımlanmışsa, npm kayıt sunucusu olmadan da kurulabilir. Zip'i `vendor/` klasörüne açın:

```sh
for f in vendor/*.tgz; do npm cache add "$f"; done
npm ci --offline --omit=dev
npm run build
```

Yedekteki esbuild ikilisi yalnız Linux x64, Windows x64 ve macOS arm64 içindir; adımlar Linux x64 üzerinde denendi.

### Testler

Python 3, `playwright` (Chromium ile), `pypdf`, `reportlab`, `Pillow`, `qpdf`, `poppler-utils` ve `tesseract` gerekir. Önce `npm ci` çalıştırın.

```sh
python3 test/fx.py && python3 test/fx2.py
python3 test/t.py && python3 test/t_extra.py
```

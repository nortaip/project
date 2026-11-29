# Ellit — serverdə Docker ilə quraşdırma (SSH)

Bir serverdə hər şey: **PostgreSQL 16 + Redis + Python API + dövri işlər +
veb sayt + avtomatik HTTPS (Caddy / Let's Encrypt)**. Supabase lazım deyil.

```
İnternet ─► Caddy :443 ─┬─► ellit.az       → veb sayt (React build)
            (HTTPS)     └─► api.ellit.az   → api (FastAPI, 2 worker) ─┬─► db (PostgreSQL)
                                             worker (dövri işlər) ────┴─► redis
```

Baza və Redis portları xaricə **açılmır** — yalnız daxili Docker şəbəkəsindədir.

## Tələblər

- Ubuntu 22.04/24.04 server, minimum 2 GB RAM (build üçün; 1 GB-dırsa swap əlavə edin), 20 GB disk
- DNS: `ellit.az`, `www.ellit.az` (istəyə görə) və `api.ellit.az` → serverin IP-si (A qeydi)
- Açıq portlar: 22 (SSH), 80, 443

## 1. Serverə qoşulun və Docker quraşdırın

```bash
ssh root@SERVER_IP

curl -fsSL https://get.docker.com | sh          # Docker + compose plugin
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable

# RAM 2 GB-dan azdırsa (build zamanı lazım olur):
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

## 2. Kodu gətirin

> Əmrləri **blok-blok** icra edin və hər blokdan sonra xəta olub-olmadığına baxın.
> Bir addım alınmasa, növbətiləri başqa qovluqda işləyib orada faylları
> dəyişə bilər (məs. serverdəki başqa tətbiqin `.env`-ini).

Repo private olduğu üçün serverə **yalnız oxuma** hüquqlu deploy açarı lazımdır.

**2a.** Açarı yaradın və SSH ayarını yazın:

```bash
cd ~
ssh-keygen -t ed25519 -f ~/.ssh/ellit_deploy -N ''
cat >> ~/.ssh/config <<'CFG'
Host github-ellit
  HostName github.com
  User git
  IdentityFile ~/.ssh/ellit_deploy
  IdentitiesOnly yes
CFG
chmod 600 ~/.ssh/config
cat ~/.ssh/ellit_deploy.pub
```

**2b.** Ekrana çıxan `ssh-ed25519 …` sətrini kopyalayın: GitHub →
`nortaip/project` → **Settings → Deploy keys → Add deploy key** → yapışdırın,
"Allow write access" **işarələməyin** → Add key.

**2c.** Yoxlayın və klonlayın:

```bash
ssh -T github-ellit        # "Hi nortaip/project! You've successfully authenticated…" (ilk dəfə "yes" yazın)
git clone -b claude/cool-planck-80kldx github-ellit:nortaip/project.git ~/project \
  && cd ~/project/deploy && pwd     # /root/project/deploy çıxmalıdır
```

## 3. Ayarlar (.env)

```bash
# "&&": qovluq yoxdursa heç nə icra olunmur — başqa yerdə .env yaradılmasın
cd ~/project/deploy && cp -n .env.example .env && chmod 600 .env   # -n: mövcud .env-in üzərinə YAZMIR
# Güclü sirlər yaradın və .env-ə yazın:
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" .env
sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$(openssl rand -hex 32)/" .env
nano .env     # domenlər, SMTP, Google/Apple, Epoint açarlarını doldurun
```

Redaktorsuz (tövsiyə olunur — xüsusi simvollu parollar düzgün yazılır):

```bash
./set-env.sh SMTP_PASSWORD          # dəyər gizli soruşulur
./set-env.sh SMTP_HOST smtp.gmail.com
./set-env.sh --show                 # hansı ayarlar dolu/boş (sirlər göstərilmir)
```

Firebase push: mobil tətbiq iki ayrı Firebase layihəsindədir — Android
(`ellit-d79fa`) və iOS (`ellit-ios`). Hər layihədən service-account JSON-u
(Firebase Console → Project settings → Service accounts → Generate new private key)
`deploy/secrets/firebase.json` (Android) və `deploy/secrets/firebase-ios.json` (iOS)
kimi qoyun, `chmod 644`, sonra `docker compose up -d api worker`.

> Sirlər yalnız serverdəki bu `.env`-də saxlanır — git-ə, çata, e-poçta yazmayın.

## Cloudflare Tunnel ilə (port açmadan) — domen Cloudflare-dədirsə tövsiyə olunur

Serverdə heç bir port açılmır, DNS A qeydi lazım deyil, HTTPS-i Cloudflare edir;
serverdəki digər saytlara (80/443-ü tutan proxy-lərə) toxunulmur.

1. Cloudflare → **Zero Trust → Networks → Tunnels → Create a tunnel →
   Cloudflared**, ad: `ellit`. "Install connector" ekranındakı əmrdə
   `--token` sözündən sonrakı uzun sətri kopyalayın (bu **sirdir** — yalnız
   serverdəki `.env`-ə yazın).
2. **Public hostname** əlavə edin: Subdomain `api`, Domain `ellit.az`,
   Service **HTTP**, URL `web:80`. DNS qeydini Cloudflare özü yaradır
   (əl ilə yaradılmış `api` A qeydi varsa, əvvəlcə onu silin).
3. Serverdə `deploy/.env`:

   ```ini
   COMPOSE_FILE=docker-compose.yml:docker-compose.tunnel.yml
   CLOUDFLARE_TUNNEL_TOKEN=<token>
   WEB_SITE="http://ellit.az, http://www.ellit.az"
   API_SITE=http://api.ellit.az
   TRUSTED_PROXIES=private_ranges
   CLIENT_IP_HEADER=Cf-Connecting-Ip
   ```

4. `docker compose up -d --build` → `docker compose logs --tail 20 cloudflared`
   ("Registered tunnel connection") → `curl https://api.ellit.az/health`.

Keçid günü eyni tunelə ikinci public hostname əlavə olunur: `ellit.az` → HTTP
→ `web:80` (və `www`). Mövcud `ellit.az` A qeydləri əvvəlcə silinməlidir.

İstifadəçinin həqiqi IP-si (sorğu limiti üçün) Cloudflare-in `Cf-Connecting-Ip`
başlığından götürülür; saxta `X-Forwarded-For` nəzərə alınmır.

## Serverdə artıq başqa sayt varsa (80/443 tutulub)

Əvvəlcə yoxlayın: `ss -ltnp | grep -E ':(80|443) '` və `docker ps`.

### a) 80/443-ü başqa Docker konteyneri (Caddy/nginx) tutursa — tövsiyə olunan

Ellit portları host-a açmır, qarşıdakı proxy ilə ortaq `edge` şəbəkəsinə qoşulur:

```bash
docker network create edge
docker network connect edge <qarşı-proxy-konteyneri>      # məs. uberfrontbot-caddy-1
```

`deploy/.env`-də (`.env.example`-də hazırdır):

```ini
COMPOSE_FILE=docker-compose.yml:docker-compose.edge.yml
WEB_SITE=http://ellit.az
API_SITE=http://api.ellit.az
TRUSTED_PROXIES=private_ranges
```

Qarşı proxy-nin Caddyfile-ına (HTTPS-i o edir):

```caddyfile
ellit.az, www.ellit.az, api.ellit.az {
	reverse_proxy ellit-web:80
}
```

və onu yenidən yükləyin (`docker exec <konteyner> caddy reload --config /etc/caddy/Caddyfile`).
`docker network connect` konteyner yenidən yaradılanda itir — qalıcı olsun deyə
həmin layihənin compose faylında `edge` şəbəkəsini `external: true` kimi əlavə edin.

### b) Host-da nginx işləyirsə

`deploy/nginx-existing-proxy.conf`-u nginx-ə
əlavə edin (faylın başında əmrlər var), `deploy/.env`-də `WEB_SITE`,
`API_SITE`, `HTTP_BIND`, `HTTPS_BIND`, `TRUSTED_PROXIES` sətrlərini açın
(`.env.example`-də hazırdır). Ellit konteyneri yalnız `127.0.0.1:8088`-də
dinləyir, HTTPS-i mövcud nginx + certbot edir.

## 4. Build və işə salma

```bash
docker compose up -d --build        # ilk dəfə ~4–6 dəqiqə
docker compose ps                   # api/db/redis "healthy", web/worker "Up"
docker compose logs -f api          # Ctrl+C ilə çıxın
curl https://api.ellit.az/health    # {"status":"ok","env":"production"}
```

İlk başlanğıcda API bazanı özü qurur (`alembic upgrade head`: sxem, trigger-lər,
icazə qaydaları). Caddy HTTPS sertifikatını avtomatik alır (DNS serverə
yönəlməyibsə sertifikat alınmır — `docker compose logs web` baxın).

## 5. Supabase-dən data və faylların köçürülməsi

Əvvəlcə **sınaq** (heç nə yazmır):

```bash
# Supabase → Project Settings → Database → Connection string (Session pooler)
export SOURCE_DB_URL='postgresql://postgres.<ref>:<parol>@<host>:5432/postgres'
docker compose run --rm -e SOURCE_DB_URL api python scripts/migrate_data.py --dry-run
```

Sonra köçürmə (idempotentdir — təkrar işə salmaq təhlükəsizdir):

```bash
docker compose run --rm -e SOURCE_DB_URL api python scripts/migrate_data.py
docker compose run --rm -e SOURCE_DB_URL api python scripts/migrate_data.py --verify

# Fayllar (Supabase → Settings → API → service_role açarı)
export SUPABASE_URL='https://<ref>.supabase.co' SUPABASE_SERVICE_KEY='<service_role>'
docker compose run --rm -e SOURCE_DB_URL -e SUPABASE_URL -e SUPABASE_SERVICE_KEY \
  api python scripts/migrate_storage.py
docker compose run --rm -e SUPABASE_URL api \
  python scripts/migrate_storage.py --rewrite-urls https://api.ellit.az
unset SOURCE_DB_URL SUPABASE_SERVICE_KEY
```

Pul yoxlaması (Supabase SQL editorunda da eyni sorğunu işlədib tutuşdurun):

```bash
docker compose exec db psql -U ellit -d ellit -c \
  "select sum(balance), sum(bonus_balance) from profiles"
```

Keçid gününün tam ardıcıllığı: `backend/docs/CUTOVER.md`.

## Keçid (cutover) — `ellit.az` yeni serverə

**Əvvəlcədən (.env):** `EPOINT_PUBLIC_KEY`/`EPOINT_PRIVATE_KEY` — **veb** Epoint
hesabının açarları; `GOOGLE_OAUTH_CLIENT_ID/SECRET` (Google Console-da redirect:
`https://api.ellit.az/auth/v1/callback`); Apple (aşağıda); `SMTP_*`; Firebase JSON.
`docker compose up -d --build api web` ilə tətbiq edin.

**Apple ilə veb girişi:** Apple Developer → Identifiers → **Services IDs** →
veb üçün olan Services ID → Sign in with Apple → Configure: **Domains** siyahısına
`api.ellit.az`, **Return URLs** siyahısına `https://api.ellit.az/auth/v1/callback`
əlavə edin (köhnə Supabase ünvanı qala bilər). Sonra `.env`:

```bash
./set-env.sh APPLE_SERVICE_ID       # Services ID (məs. az.ellit.web)
./set-env.sh APPLE_TEAM_ID          # Team ID (10 simvol, hesabın sağ yuxarısında)
./set-env.sh APPLE_KEY_ID           # Keys → Sign in with Apple açarının Key ID-si
# .p8 açar faylı (bir dəfə endirilir): scp AuthKey_XXXX.p8 root@SERVER:~/project/deploy/secrets/apple.p8
chmod 644 secrets/apple.p8
./set-env.sh APPLE_PRIVATE_KEY_PATH /run/secrets/ellit/apple.p8
docker compose up -d api
```

`.p8` faylı yoxdursa: Supabase → Authentication → Providers → Apple-dakı hazır
**Secret Key (for OAuth)** JWT-ni `./set-env.sh APPLE_CLIENT_SECRET` ilə yazın
(ən çox 6 ay işləyir — `.p8` ilə isə backend onu özü yeniləyir).

> `.env`-də `AÇAR=   # şərh` yazmayın: docker compose bunu boş yox, `# şərh`
> dəyəri kimi oxuyur. Boşaltmaq üçün: `./set-env.sh --clear AÇAR`.

**1. Son köçürmə** — yeni bazanı sıfırlayır, Supabase-in son vəziyyətini
köçürür, faylları yeniləyir, say və pul cəmlərini tutuşdurur, worker-i başladır
(fərq olsa dayanır). Supabase-ə yazmır:

```bash
cd ~/project/deploy && git pull && docker compose build api web
# SOURCE_DB_URL (bölmə 5-dəki parol bloku), sonra:
read -s -p "service_role açarı: " SUPABASE_SERVICE_KEY && echo && export SUPABASE_SERVICE_KEY
export SUPABASE_URL=https://fvvxtnjfjtqrhpecsvpd.supabase.co
./cutover.sh            # "BAŞLA" yazın; sonda "CƏMLƏR EYNİDİR ✓" və "KEÇİD HAZIRDIR ✓"
unset SOURCE_DB_URL SUPABASE_SERVICE_KEY
```

**2. Cloudflare DNS → tunel:**
1. **DNS → Records**-da `ellit.az` və `www` qeydlərinin **ekran görüntüsünü
   çəkin** (geri dönüş üçün), sonra onları silin.
2. **Zero Trust → Networks → Tunnels → ellit → Public hostnames**: iki ünvan
   əlavə edin — `ellit.az` → `http://web:80` və `www.ellit.az` → `http://web:80`.
3. `.env`-də: `WEB_SITE="http://ellit.az, http://www.ellit.az"`, sonra
   `docker compose up -d web`.

**3. Epoint (veb hesabı):** ödəniş nəticəsi (callback) ünvanını
`https://api.ellit.az/functions/v1/payment-webhook` edin. Mobil Epoint
hesabına toxunmayın — mobil tətbiq yenilənənə qədər Supabase ilə işləyir.

**4. Yoxlama:** `https://ellit.az` açılır, köhnə hesabla giriş, sifarişlər,
balans; kiçik məbləğlə balans artırma (callback gəlir, balans artır).

**Geri dönüş:** Cloudflare-də tunelin `ellit.az`/`www` ünvanlarını silin və
ekran görüntüsündəki köhnə DNS qeydlərini bərpa edin; Epoint veb callback-ini
köhnə ünvana qaytarın.

> **Diqqət (veb yeni bazada, mobil Supabase-də):** bu müddətdə iki baza ayrı
> yaşayır — vebdə yaradılan sifarişləri, qeydiyyatları, balans dəyişikliklərini
> köhnə mobil tətbiq görmür və əksinə. Mobil yeniləmə nə qədər tez çıxsa, fərq
> o qədər az olar; mobil keçəndə Supabase-dəki yeni data ayrıca birləşdirilməlidir.

## Müvəqqəti geri: veb yenidən Supabase-də (mobil yenilənənə qədər)

Mobil yeniləmə çıxmayıbsa iki baza ayrılır. Onda saytı yenidən Supabase-ə
qoşub yeni serverin bazasını dayandırmaq olar. `ellit.az` yenə bu serverdən
(Caddy) verilir, sadəcə sayt Supabase-lə danışır:

```bash
cd ~/project && git pull && cd deploy
./set-env.sh WEB_API_URL https://fvvxtnjfjtqrhpecsvpd.supabase.co
./set-env.sh WEB_SUPABASE_ANON_KEY '<Supabase anon açarı>'   # açıq açardır
docker compose build web api && docker compose up -d --no-deps web
docker compose stop api worker      # yeni bazaya yazı tamam dayanır
```

Keçid müddətində yeni bazada yaranmış data (vebdə qeydiyyat, sifariş, mesaj…)
itməsin deyə fərqə baxın (heç nə yazmır):

```bash
# 1-ci sətri tək yapışdırın, parolu yazın; sonra qalanını
read -s -p "Supabase DB parolu: " PGPW; echo
export SOURCE_DB_URL="postgresql://postgres.fvvxtnjfjtqrhpecsvpd:$(PGPW="$PGPW" python3 -c 'import os,urllib.parse as u;print(u.quote(os.environ["PGPW"],safe=""))')@aws-0-eu-central-1.pooler.supabase.com:5432/postgres"; unset PGPW
docker compose run --rm --no-deps -e SOURCE_DB_URL api python scripts/delta_report.py --ids
unset SOURCE_DB_URL
```

> **Diqqət:** hesabatda "yalnız yeni bazada" görünən data Supabase-ə
> köçürülməyibsə `./cutover.sh` İŞLƏTMƏYİN — o, yeni bazanı silib Supabase-dən
> yenidən qurur və həmin data itir.

Epoint veb hesabının nəticə linkini əvvəlki dəyərə qaytarın. Yenidən keçid
(mobil yeniləmə çıxandan sonra): `.env`-dən `WEB_API_URL` və
`WEB_SUPABASE_ANON_KEY`-i `./set-env.sh --clear` ilə boşaldın, `./cutover.sh`
(baza Supabase-in son vəziyyəti ilə yenidən qurulur), sonra
`docker compose build web && docker compose up -d`.

## Keçid dövrü: veb Supabase-də, yeni mobil versiya serverdə

Mağaza yeni mobil versiyanı təsdiqləyənə qədər veb (`WEB_API_URL` dolu) və köhnə
mobil Supabase-də qalır; serverdə `api` + `worker` işləyir (`web` toxunulmur).
(Tarixi qeyd: keçid dövründə worker Supabase-dəki yeni datanı bu bazaya
köçürürdü; bu avtomatik sinxron artıq söndürülüb.) Əmrləri bir-bir işlədin.

**1. Kod + miqrasiyalar**
```bash
cd ~/project && git pull && cd deploy
./set-env.sh --show | grep -E "JWT_SECRET|WEB_API_URL"   # JWT ≥ 32 simvol, WEB_API_URL dolu
# JWT 32-dən qısadırsa (production-da api açılmaz):
#   ./set-env.sh JWT_SECRET "$(openssl rand -hex 32)"
docker compose build api worker
docker compose up -d api                       # miqrasiyalar avtomatik
docker compose logs --tail=30 api              # "Application startup complete"
```

**2. Supabase datası (bir dəfə) + avtomatik köçürmə**
```bash
read -s -p "Supabase DB parolu: " PGPW; echo  # bu sətri TƏK yapışdırın
export SOURCE_DB_URL="postgresql://postgres.fvvxtnjfjtqrhpecsvpd:$(PGPW="$PGPW" python3 -c 'import os,urllib.parse as u;print(u.quote(os.environ["PGPW"],safe=""))')@aws-0-eu-central-1.pooler.supabase.com:5432/postgres"; unset PGPW
docker compose run --rm --no-deps -e SOURCE_DB_URL api python scripts/sync_from_supabase.py
./set-env.sh SUPABASE_SYNC_DB_URL "$SOURCE_DB_URL"
./set-env.sh SUPABASE_SYNC_MINUTES 5
unset SOURCE_DB_URL
```

**3. Kartla ödəniş (Epoint)** — panelində bir callback ünvanı var. Onu
`https://api.ellit.az/functions/v1/payment-webhook` edin; server Supabase-də
yaranmış ödənişlərin (id < 100000) callback-ini imzanı yoxlayıb Supabase-ə ötürür:
```bash
./set-env.sh PAYMENT_WEBHOOK_FORWARD_URL https://fvvxtnjfjtqrhpecsvpd.supabase.co/functions/v1/payment-webhook
```

**4. Push bildirişləri** — Firebase Console → Project settings → Service
accounts → "Generate new private key": `ellit-d79fa` (Android) və `ellit-ios`
(iOS). Kompüterdən serverə:
`scp firebase-android.json root@SERVER:~/project/deploy/secrets/firebase.json`,
`scp firebase-ios.json root@SERVER:~/project/deploy/secrets/firebase-ios.json`.
```bash
./set-env.sh FIREBASE_CREDENTIALS_PATH /run/secrets/ellit/firebase.json
./set-env.sh FIREBASE_IOS_CREDENTIALS_PATH /run/secrets/ellit/firebase-ios.json
```
iOS üçün `ellit-ios` layihəsində Cloud Messaging → APNs Authentication Key (.p8)
yüklənməlidir.

**5. Parol bərpası — WhatsApp** (öz bot servisimiz, `wa.asdev.fun`).
Telefonla qeydiyyatlı hesablara kod WhatsApp ilə gedir (+ tətbiq bildirişi;
e-poçtu olanlara SMTP qurulubsa e-poçt da).
1. Bot panelində (`https://wa.asdev.fun/panel`) "+ Yeni sessiya" → ad: Ellit →
   Ellit-in WhatsApp nömrəsi ilə QR-u skan edin → göstərilən tokeni (`wa_…`,
   yalnız bir dəfə göstərilir) kopyalayın.
2. Həmin sessiyanın ayarlarında reklam (promo) mesajını söndürün ki, kodun
   arxasınca reklam getməsin.
3. Serverdə:
```bash
./set-env.sh WHATSAPP_API_URL https://wa.asdev.fun
./set-env.sh WHATSAPP_TOKEN                    # gizli soruşur — tokeni yapışdırın
docker compose up -d api worker
```
Yoxlama: tətbiqdə "Parolu unutdum" → telefon nömrəsi → kod WhatsApp-a gəlməlidir.
Gəlməsə: `docker compose logs api | grep WhatsApp` — "rədd etdi: http 409" = bot
sessiyası qoşulu deyil (paneldə QR skan edin), "http 401" = token səhvdir, "http 429" =
botun saatlıq limiti (paneldə sessiyanın "insan rejimi" limitləri).

**6. Hamısını başlat və yoxla**
```bash
docker compose up -d api worker
docker compose ps                              # api, worker: Up
curl -s https://api.ellit.az/health            # {"status":"ok",...}
docker compose logs --tail=50 worker | grep -E "supabase_sync|push"
```

Yeni tətbiqdə yaranan data Supabase-ə qayıtmır — tətbiq təsdiqlənən gün vebi də
keçirin (aşağıdakı bölmə: `--clear WEB_API_URL`, `web` yenidən qurulur) və
`./set-env.sh --clear PAYMENT_WEBHOOK_FORWARD_URL`.

## Veb + mobil yeni serverə (Supabase-dəki yeniliklər itmədən)

Keçiddən sonra hər iki bazada data yaranıbsa `./cutover.sh` İŞLƏTMƏYİN (yeni
bazanı silir). Əvəzinə Supabase-dəki yeniliklər yeni bazaya **əlavə olunur**:

```bash
cd ~/project && git pull && cd deploy
./set-env.sh --clear WEB_API_URL && ./set-env.sh --clear WEB_SUPABASE_ANON_KEY
docker compose build api web
# SOURCE_DB_URL (parol bloku yuxarıda), SUPABASE_URL, SUPABASE_SERVICE_KEY
docker compose run --rm --no-deps -e SOURCE_DB_URL api python scripts/sync_from_supabase.py --dry-run
docker compose run --rm --no-deps -e SOURCE_DB_URL api python scripts/sync_from_supabase.py
docker compose run --rm --no-deps -e SOURCE_DB_URL -e SUPABASE_URL -e SUPABASE_SERVICE_KEY api python scripts/migrate_storage.py
docker compose run --rm --no-deps -e SUPABASE_URL api python scripts/migrate_storage.py --rewrite-urls https://api.ellit.az
docker compose up -d
```

Avtomatik sinxron (worker) söndürülüb: Supabase istifadədən çıxarılıb, köhnə
mobil versiyadan trafik yoxdur. Yuxarıdakı skriptlər yalnız əl ilə, bir dəfəlik
köçürmə üçün qalır. `.env`-dəki köhnə açarları silin:
`./set-env.sh --clear SUPABASE_SYNC_DB_URL` (eyni qayda ilə `SUPABASE_URL`,
`SUPABASE_SERVICE_KEY`).

## 6. Mobil tətbiq

`ellit_booking/lib/.env`-də `API_URL=https://api.ellit.az` var (versiya 2.1.1+23) —
yeni build mağazalara. Push bildirişləri üçün Firebase service account JSON-u
`deploy/secrets/firebase.json` kimi qoyun.
Google Console-da redirect: `https://api.ellit.az/auth/v1/callback`.

## Gündəlik işlər

| Nə | Əmr |
|---|---|
| Yeniləmə (yeni kod) | `~/project/deploy/remote-deploy.sh` (və ya GitHub Actions — aşağıda) |
| Loglar | `docker compose logs -f api` / `worker` / `web` |
| Yenidən başlatma | `docker compose restart api worker` |
| Baza konsolu | `docker compose exec db psql -U ellit -d ellit` |
| Backup (əl ilə) | `./backup.sh` |
| Backup (gündəlik) | `crontab -e` → `17 3 * * * /root/project/deploy/backup.sh >> /var/log/ellit-backup.log 2>&1` |
| Backup-dan bərpa | `docker compose exec -T db pg_restore -U ellit -d ellit --clean --if-exists < backups/TARIX/ellit.dump` |

Kompüterinizdən bazaya baxmaq (port xaricə açılmadan, SSH tuneli ilə):
`docker-compose.yml`-də `db` altındakı `ports: ["127.0.0.1:5432:5432"]` sətrini
açın, `docker compose up -d db`, sonra kompüterdə
`ssh -L 5432:127.0.0.1:5432 root@SERVER_IP` → DBeaver/pgAdmin `localhost:5432`.

## Avtomatik yeniləmə (GitHub Actions)

`.github/workflows/deploy.yml` serverə SSH ilə qoşulub `deploy/remote-deploy.sh`-i
işə salır (git pull → build → up → api sağlamlıq yoxlaması → sayt/API yoxlaması).
`claude/cool-planck-80kldx` budağına son commit mesajında `[deploy]` olan push
gələndə işləyir; adi push-lar serveri yeniləmir.

Bir dəfəlik qurulma — serverdə (əmrləri bir-bir):

```
cd ~/project && git pull
mkdir -p ~/.ssh && chmod 700 ~/.ssh
ssh-keygen -t ed25519 -N "" -C github-deploy -f ~/.ssh/ellit_deploy
echo "command=\"$HOME/project/deploy/remote-deploy.sh\",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty $(cat ~/.ssh/ellit_deploy.pub)" >> ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys
cat ~/.ssh/ellit_deploy
```

Son əmrin çıxışını (`-----BEGIN` … `END …-----` daxil) GitHub → repo →
Settings → Secrets and variables → Actions → **New repository secret** ilə
`DEPLOY_SSH_KEY` adı ilə saxlayın, sonra serverdə `rm ~/.ssh/ellit_deploy`
(xüsusi açar serverdə lazım deyil). Daha iki secret: `DEPLOY_HOST` (server IP-si)
və `DEPLOY_USER` (`whoami` çıxışı). SSH portu 22 deyilsə — `DEPLOY_PORT`.

Bu açar yalnız yeniləmə skriptini işlədə bilər (shell açmır). Ləğv etmək üçün
`~/.ssh/authorized_keys`-dən `github-deploy` sətrini silin. Serverdə firewall
SSH-ı müəyyən IP-lərə məhdudlaşdırırsa, GitHub Actions qoşula bilməz.

## Baza ayrı serverdədirsə (SSH tuneli)

`db` servisini silin və `.env`-də:

```ini
DATABASE_URL=postgresql+asyncpg://ellit:<parol>@127.0.0.1:5432/ellit   # baza serverindən görünən ünvan
SSH_HOST=db.ellit.az
SSH_USER=ellit
SSH_KEY_PATH=/run/secrets/ellit/db_tunnel_key       # açarı deploy/secrets/ altına qoyun
SSH_HOST_FINGERPRINT=SHA256:…                        # docker compose run --rm api python -m app.db.tunnel --fingerprint
```

`docker-compose.yml`-də `api` və `worker` üçün `DATABASE_URL` sətrini silin
(`.env`-dəki istifadə olunsun). Yoxlama: `docker compose run --rm api python -m app.db.tunnel`.

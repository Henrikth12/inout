# Udgivelser

**Upload altid den nyeste zip.** Filnavnet er `inout-<version>.zip`, og samme
versionsnummer står i `package.json`, i `/health` og i bunden af appen — så du
altid kan se hvilken udgivelse der kører.

| Version | Dato | Hvad er ændret | Sådan deployer du |
| --- | --- | --- | --- |
| **1.0.11** | 17. dec. 2026 | **Anonymisering og branding.** Organisationsnavn, afdelingsnavn, accentfarve og logo er nu indstillinger i admin (logo-upload: PNG/JPEG/WebP/GIF, maks. 1 MB). Ressourcer, Kalender og Beskeder kan slås fra i backend — modulet forsvinder fra menuen, og dets ruter svarer 403. "Jeg kan ikke finde min e-mail" er fjernet helt, og `/api/directory` findes ikke længere. | `inout-1.0.11.zip` → udpak **i application root**. |
| **1.0.10** | 17. dec. 2026 | Appen logger hvilke opsætningsvariabler den ser, diagnose.sh bruger den Node-version appen kører med (cPanel-venv) og springer datamappen over, når den ligger uden for | `inout-1.0.10.zip` → udpak **i application root**. |
| **1.0.9** | 17. dec. 2026 | Rettet diagnose.sh (syntaxfejl i glob-listen), /health fortæller om data ligger uden for document root, admin viser status for mail og data | `inout-1.0.9.zip` → udpak **i application root**. |
| **1.0.8** | 17. dec. 2026 | Træk-og-slip i organisationstræet (cyklus-tjek), besked på login-siden, stilling pr. medarbejder, 20 faste statusfarver med automatisk kontrasttekst, nulstilling af adgangskode med 6-cifret kode på mail | `inout-1.0.8.zip` → udpak **i application root**. |
| **1.0.7** | 17. dec. 2026 | Rettet .htaccess: reglerne fanger nu stien både med og uden skråsteg (de fangede intet før). Avatarer flyttet til INOUT_DATA_DIR, så de ikke ligger i document root. Nyt: scripts/check-htaccess-rules.mjs | `inout-1.0.7.zip` → udpak **i application root**. |
| **1.0.6** | 17. dec. 2026 | Rettet deploy-instruktion: dokumentroden skal være application root — flyttes den, svarer alt 404. Data/.htaccess blokerer data-mappen, og .htaccess har fået et ekstra lag (mod_authz_core). Diagnosen viser nu vhost-konfigurationen. | `inout-1.0.6.zip` → udpak **i application root**. |
| **1.0.5** | 17. dec. 2026 | Standardstatus pr. medarbejder (Skift+F12 sætter den) og 10 genvejspladser pr. bruger samt standard for hele appen | `inout-1.0.5.zip` → udpak **i application root**. |
| **1.0.4** | 17. dec. 2026 | Admin-konto oprettes automatisk via INOUT_ADMIN_EMAIL, beskyttet af en engangskode (INOUT_ADMIN_CODE) | `inout-1.0.4.zip` → udpak **i application root**. |
| **1.0.3** | 17. dec. 2026 | **Sikkerhed: data kan ligge uden for document root.** På delt hosting er application root ofte også document root, og webserveren serverer da filer direkte — kildekode og database var hentbare. Sæt `INOUT_DATA_DIR` til en mappe uden for (fx `/home/<brugernavn>/inout-data/`), så ligger database, WAL og session-nøgle uden for webserverens rækkevidde. Appen advarer i loggen, hvis data/ ligger i application root. | `inout-1.0.3.zip` → udpak **i application root**. |
| **1.0.2** | 17. dec. 2026 | **Rettet: appen kan indlæses med require() igen.** LiteSpeed indlæser appen fra CommonJS (lsnode.js), og Node kan ikke require()'e en ESM-graf med top-level await — det gav ERR_REQUIRE_ASYNC_MODULE og dermed "Service Unavailable". Den ene top-level await i server.js er nu en synkron læsning, så der ikke må være top-level await nogen steder i modulgrafen. Nyt: scripts/check-lsnode.cjs indlæser appen præcis som LiteSpeed gør, så fejlen kan fanges inden upload. | `inout-1.0.2.zip` → udpak **i application root**. |
| **1.0.1** | 17. dec. 2026 | Zip'en er **flad** (ingen `inout/`-mappe oveni, så `inout/inout/` er umuligt). Bind-fallback: en forkert HOST giver ikke længere 503. COOKIE_SECURE læses med begge stavemåder. `data/` følger med som tom mappe. Versionsnummer i bunden af appen. Tydelig fejl hvis `data/` ikke kan skrives i. | `inout-1.0.1.zip` → udpak **i application root**. |
| 1.0.0 | 16. dec 2026 | Første webhost-udgivelse: ZIP/CSV, lyst/dark tema, status-popup, besked-indikator, `/health`, `.htaccess`, `DEPLOY.md`. | Udgået — brug den nyeste. |

## Sådan ved du, at den nye version kører

1. `/health` skal svare `"version":"1.0.7"`.
2. `startedAt` og `pid` skal have ændret sig siden sidste gang.
3. Versionsnummeret står i bunden af appen: `v1.0.7`.

Er versionen stadig den gamle, er restartet ikke gået igennem: rør `restart.txt`
igen og hent `/health` på ny.

## Hvis du får "Service Unavailable"

Kør diagnosen og send filen:

```bash
cd /home/<brugernavn>/inout.example.com
bash scripts/diagnose.sh
```

Resultatet lander i `~/inout-diagnose.txt` — hent det i cPanel File Manager.

## Filer og mapper

```
inout-1.0.7.zip          ← denne skal uploades (flad struktur)
inout-guide/             ← den visuelle guide
releases/                ← tidligere udgivelser
```

Zip'ens indhold (fladt, sådan som det lander i application root):

```
server.js  db.js  csv.js  auth.js  shortcuts.js  branding.js  mailer.js
status-colors.js  package.json
.htaccess  README.md  DEPLOY.md  RELEASES.md
public/   (index.html, app.js, modules.js, styles.css, img/, .htaccess)
scripts/  (test, seed, ad-sync, check-webhost.mjs, diagnose.sh …)
data/     (tom mappe — appen opretter filerne her)
```

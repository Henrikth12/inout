# Udsendelse til en delt webhost (cPanel + LiteSpeed)

In/Out er en **Node.js-app** med indbygget SQLite — ikke en PHP-app. Derfor skal
den køre som en Node-applikation i cPanel, og der skal ikke installeres noget
via npm (appen har nul afhængigheder).

---

## Forudsætninger

| Ting | Krav |
| --- | --- |
| Node.js i cPanel | **Setup Node.js App** skal findes under *Software* |
| Node-version | **22.13 eller nyere** — helst 24 LTS |
| Hvorfor | `node:sqlite` (databasen) kræver Node 22.13+; først der er modulet uden `--experimental-sqlite`-flag |
| PHP | Irrelevant for denne app |

**Node.js 22.13 eller nyere** er kravet — alt ældre kender ikke `node:sqlite`.
Samme version er testet lokalt mod den fulde selftest.

Er der ingen *Setup Node.js App* i cPanel, eller tilbyder den kun Node 16/18,
kan appen **ikke** køre på den delte hosting. Så skal `inout.example.com`
pege på en lille VPS i stedet (se nederst).

---

## Første gang — sæt appen op

### 1. Opret subdomænet

**cPanel → Domains → Subdomains**

- Subdomain: `inout`
- Domain: `example.com`
- Document Root: den mappe, appen skal ligge i — fx
  `public_html/inout.example.com`

> **De to mapper er ikke det samme.** Application root (der hvor filerne
> ligger) er `/home/<dit-brugernavn>/inout.example.com/`, mens
> subdomænets document root er `public_html/inout.example.com`.
> **Lad document root være tom** — Passenger kobler de to sammen via
> *Application URL*. Sætter du document root til `public/`, serverer
> webserveren statiske filer selv, og API-kaldene går aldrig til Node.

### 2. Sæt Node.js-appen op

**cPanel → Software → Setup Node.js App → Create Application**

| Felt | Værdi |
| --- | --- |
| Node.js version | 22.13+ |
| Application mode | Production |
| Application root | `inout.example.com` → `/home/<dit-brugernavn>/inout.example.com/` |
| Application startup file | `server.js` |
| Application URL | `inout.example.com` |

Klik **Create**, og tilføj så domænet under *Application URL* — ellers ved
Passenger ikke, at trafikken skal gå til Node.

> **Tryk ikke på "Run JS Script".** Den starter `server.js` som en
> selvstændig baggrundsproces uden om Passenger — appen kører så uden for
> domænet, og processen holder låsen, så du får "Can't acquire lock for app".
> Appen startes i stedet via **Start App** / **Restart App**.
>
> "Run NPM Install" er heller ikke nødvendig: appen har nul afhængigheder
> (`"dependencies": {}`), så der er intet at installere.

### 3. Sæt miljøvariabler

Samme sted, under **Environment variables**. `PORT` sættes af cPanel selv —
**lad den stå som den er**.

| Variabel | Værdi | Hvorfor |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Passenger videresender fra localhost |
| `COOKIE_SECURE` | `1` | Gør session-cookien `Secure`, når der er HTTPS |
| `INOUT_DATA_DIR` | `/home/<brugernavn>/inout-data` | Læg databasen uden for document root — se *Vigtigt: data må ikke ligge i document root* |
| `INOUT_ADMIN_EMAIL` | `admin@example.com` | Opretter din konto som administrator, når appen starter |
| `INOUT_ADMIN_CODE` | en kode, du selv vælger | Skal indtastes, når adgangskoden sættes for første gang |
| `INOUT_SQLITE_JOURNAL` | `DELETE` | **Kun** hvis WAL fejler på dit filsystem — se *Fældfæld* |

> **Sæt `INOUT_ADMIN_EMAIL` og `INOUT_ADMIN_CODE` begge.** Kontoen oprettes
> uden adgangskode, så uden koden kunne en fremmed, der gætter mailadressen,
> overtage den og komme ind som administrator. Koden bruges kun én gang —
> når adgangskoden sættes.

#### Mail til nulstilling af adgangskode (valgfrit, men anbefalet)

Uden mail kan en medarbejder, der har glemt sin adgangskode, **kun** få hjælp af en
administrator. Med mail får hver medarbejder en 6-cifret kode og kan selv lave en ny
adgangskode. Sæt disse variabler, hvis du vil have det:

| Variabel | Værdi | Hvorfor |
| --- | --- | --- |
| `INOUT_MAIL_FROM` | `no-reply@example.com` | Afsenderadressen på mailen |
| `INOUT_APP_URL` | `https://inout.example.com` | Linket i mailen skal pege på den offentlige adresse |
| `INOUT_SMTP_HOST` | `mail.example.com` | Din mailserver |
| `INOUT_SMTP_PORT` | `587` | `587` (STARTTLS) eller `465` (TLS direkte) |
| `INOUT_SMTP_USER` | din mailadresse | Bruger navn på mailkontoen |
| `INOUT_SMTP_PASSWORD` | adgangskoden på mailkontoen | **Hemmelighed — den må stå i cPanel, ikke i koden** |

Er `INOUT_MAIL_FROM` ikke sat, sender appen ingen mail — og **Admin → Adgang**
viser, at nulstilling via mail ikke er sat op endnu.

Bruger du Microsoft 365, kan mailen i stedet sendes via Graph med
`INOUT_MAIL_TRANSPORT=graph` plus `AD_TENANT_ID`, `AD_CLIENT_ID` og
`AD_CLIENT_SECRET` (appen skal have tilladelsen `Mail.Send`).

### 4. Upload appen

Pakken er den nyeste `inout-<version>.zip`. Den er bygget **flad** — der ligger
ingen mappe oveni, så filerne lander præcis der, hvor du udpakker den.

1. Tag en backup først, hvis mappen allerede har noget i sig.
2. **cPanel → File Manager** → gå til *application root*, altså
   `/home/<brugernavn>/inout.example.com/`.
3. **Upload** zip'en, og **Extract** den **samme sted**. Resultatet skal være:

   ```
   /home/<brugernavn>/inout.example.com/server.js
   /home/<brugernavn>/inout.example.com/package.json
   /home/<brugernavn>/inout.example.com/public/
   ```

   Kommer der en mappe `inout/` oveni, er den udpakket et niveau for højt —
   så finder Passenger ikke startup-filen, og du får "Service Unavailable".
4. Slet zip'en bagefter, så den ikke ligger og fylder.

Pakken **indeholder ikke** `data/inout.db` — den skal oprettes på serveren, og
`session.key` skal være ny, så gamle sessioner ikke virker. Mappen `data/`
følger med som en tom mappe, så appen har noget at skrive i.

### 5. Giv `data/` skrive-rettigheder

Appen opretter `data/` selv, hvis mappen kan skrives i. Men i cPanel File
Manager:

1. Højreklik på `data` → **Permissions**
2. Sæt til **755** (eller 775, hvis 755 ikke er nok)

Samme for `data/avatars`, når den findes — der lander uploadede avatarer.

### 6. Lad de to .htaccess-filer være i fred

Pakken indeholder to filer, der gør forskellige ting:

| Fil | Hvor den ligger | Hvad den gør |
| --- | --- | --- |
| `.htaccess` | application root | Blokerer `data/`, `scripts/` og kildekoderne (`server.js`, `db.js`, `csv.js`, `auth.js`, `shortcuts.js`, `branding.js`, `mailer.js`, `status-colors.js`) med 403, og sætter sikkerhedsheadere |
| `public/.htaccess` | under `public/` | **Kun til den lokale Laragon-maskine.** Den videresender til Node på port 8090, og reglen er betinget af værtsnavnet, så den er død kode på `inout.example.com` |

Begge skal blive liggende, som de er. Den øverste er dit sikkerhedsnet, hvis
webserveren en gang begynder at servere filer direkte.

### 7. Start appen og verificér

Tryk **Restart** i Node.js-appen (eller opret `restart.txt`, se nedenfor), og
åbn så:

```
https://inout.example.com/health
```

Du skal se noget som dette:

```json
{"ok":true,"service":"inout","version":"1.0.0","startedAt":"2026-12-16T...","pid":1234,"node":"v24.x.x"}
```

**`startedAt` og `pid` er dit bevis.** De skifter, hver gang appen genstarter,
så du kan altid se, om den nye version faktisk kører.

### 8. Sådan kommer du ind

Din konto oprettes automatisk, når appen starter, hvis `INOUT_ADMIN_EMAIL` er
sat. Den oprettes **uden adgangskode** — du sætter den selv, første gang du
logger ind.

1. Åbn `https://inout.example.com`
2. Skriv `admin@example.com`
3. **Opsættelseskode** — den du satte som `INOUT_ADMIN_CODE` i cPanel.
   (Hvis du ikke satte nogen, står den i loggen og i filen
   `data/setup-kode.txt`.)
4. **Din egen adgangskode** — mindst 8 tegn, som kun du kender.

Bagefter er du logget ind som administrator og kan importere medarbejderne.

> **Opsættelseskoden bruges én gang.** Så snart adgangskoden er sat, er
> koden slettet — både fra databasen og fra `data/setup-kode.txt`. Hvis du
> glemmer den adgangskode, kan du nulstille den igen fra admin-siden.
>
> **Log ind igen efter en genstart?** Nej. Sessionen er knyttet til
> `session.key` i `data/`, og den følger med, når du bare genstarter appen.
> Først når du skifter `INOUT_DATA_DIR` eller sletter `data/`, skal alle
> logge ind på ny.

---

## Opdatering af en app, der allerede kører

1. **Upload** den nye zip i File Manager → extract med *overskriv*, **samme sted**
   som sidst (application root). Zip'en er flad, så filerne lander rigtigt.
2. **Rør `restart.txt`** i application root. På LiteSpeed genstarterer appen,
   når denne fil ændres:

   ```
   touch restart.txt
   ```

   (I cPanel File Manager: højreklik → *Create New File* → navnet `restart.txt`.
   Rør filen igen for at genstarte en gang til.)

3. **Verificér** med `/health`. Giver den gamle `startedAt`, er restartet ikke
   gået igennem endnu — rør `restart.txt` igen og vent et par sekunder.

> **Aktiveringen er udskudt.** LiteSpeed/Passenger svarer ikke tilbage om,
> hvornår restartet er gennemført, og der er ingen API, der bekræfter det.
> Derfor er `/health` det eneste pålidelige signal: `startedAt` og `pid` skal
> ændre sig, før du går ud fra, at den nye version kører.
>
> **Genstarten sker først ved det næste request.** Den første side, du henter
> efter at have rørt `restart.txt`, er altså ikke nødvendigvis den nye
> version. Gør sådan:
>
> 1. Hent `https://inout.example.com/health` — noter `startedAt` og `pid`.
> 2. Rør `restart.txt` (opret den, eller ret den og gem — ændringen i
>    filens tidspunkt er det, der tæller).
> 3. Vent 5-10 sekunder, og hent `/health` igen.
> 4. Er `startedAt`/`pid` ændret, kører den nye version. Er de uændrede,
>    rør `restart.txt` igen og gentag.

---

## Vigtigt: data må ikke ligge i document root

På delt hosting er **application root ofte også document root**, og så serverer
webserveren filer direkte fra den mappe — uden om Node. Det betyder, at
`server.js`, `db.js` og **databasen** kan hentes med en almindelig URL:

```
https://inout.example.com/data/inout.db   → hele databasen
https://inout.example.com/server.js        → hele kildekoden
```

`.htaccess` i application root dækker ikke dette på LiteSpeed, fordi
webserveren finder filen og serverer den, før appen nås.

**Derfor skal data ligge uden for document root.** Opret mappen i File Manager
(755) og sæt miljøvariablen:

| Variabel | Værdi |
| --- | --- |
| `INOUT_DATA_DIR` | `/home/<brugernavn>/inout-data` |

Så ligger `inout.db`, WAL-filerne og `session.key` uden for webserverens
rækkevidde. Appen skriver en advarsel i loggen, hvis data/ ligger i
application root.

**Kildekoden kan kun beskyttes ved at ændre document root:** sæt subdomænets
document root til den tomme mappe `public_html/inout.example.com` i stedet
for application root. Så har webserveren ingen filer at servere, og alt går
gennom Passenger → Node.

> **PAS PÅ — flyt ikke dokumentroden.** Det er præcis, hvad der sker, hvis man
> følger ovenstående: LiteSpeed binder Node-appen til den mappe, der er valgt
> som dokumentroot. Flyttes den til den tomme `public_html/inout.example.com`,
> **svarer alt 404** — også `/health`. Dokumentroden skal være application root
> (`/home/<brugernavn>/inout.example.com`). Det er ikke en vane, man kan
> ændre, uden at appen dør; det er et krav fra opsætningen.

Kontrollér altid bagefter:

```bash
curl -sI https://inout.example.com/data/inout.db | head -1
curl -s  https://inout.example.com/server.js | head -c 60
```

Først skal svaret **404** (eller i hvert fald ikke database-indhold), og det
andet skal **ikke** være kildekode.

---

## Vigtig regel for koden: ingen top-level await

**LiteSpeed indlæser appen med `require()` fra CommonJS** — filen
`/usr/local/lsws/fcgi-bin/lsnode.js` gør `require('/…/server.js')`. Node kan
ikke `require()`'e en ESM-graf, der bruger **top-level await**, og så dør appen
med:

```
Error [ERR_REQUIRE_ASYNC_MODULE]: require() cannot be used on an ESM graph with top-level await.
```

…og webserveren svarer "Service Unavailable" uden at sige hvorfor.

Derfor må **ingen** fil i modulgrafen (`server.js`, `db.js`, `csv.js`,
`auth.js`, `scripts/ad-sync.js`) have top-level `await`. Brug `await` inde i
`async`-funktioner — det er der hele resten af koden gør.

Tjek det altid inden du uploader:

```bash
node scripts/check-lsnode.cjs
```

Scriptet indlæser appen præcis som LiteSpeed gør det og svarer på `/health`.
`PASS` = appen kan starte på webhosten.

---

## Fældfæld

**Siden viser "502 Bad Gateway"**
Appen kører ikke. Tjek Node.js-appen i cPanel, og se loggen
(*Setup Node.js App →* applikationens log). En typisk årsag er, at
`data/` ikke kan skrives i — serveren kan så ikke oprette databasen eller
`session.key`.

**Siden viser en mappeoversigt eller kildekoden**
Passenger videresender ikke trafikken. Tjek at domænet er føjet til under
*Application URL*, og at `server.js` står som *Application startup file*.

**Login-siden vises, men intet virker (API-kaldene fejler med 404)**
Document Root er sat til `public/` i stedet for application root. Ret
*Document Root* under *Domains → Subdomains*, så den peger på den mappe, hvor
`server.js` ligger. Alternativt kan du slette `public/.htaccess` — men så
skal webserveren stadig have application root, ellers fanges API-kaldene
aldrig af Node.

**"Cannot find module 'node:sqlite'"**
Node-versionen er for gammel. Opgrader til 22.13+ i cPanel.

**"SQLITE_CANTOPEN" eller "disk I/O error"**
WAL-tilstanden kan ikke bruges på dit filsystem. Sæt
`INOUT_SQLITE_JOURNAL=DELETE` i miljøvariablerne og genstart.

**Session-cookien accepteres ikke**
`COOKIE_SECURE` skal være `1`, når domænet bruger HTTPS. Uden den mangler
`Secure`, og nogle browsere afviser cookien.

**Alle brugere låses efter 5 forkerte forsøg**
Fejltællingen tæller pr. IP-adresse. Bag proxyen læses den rigtige adresse i
`X-Forwarded-For` — hvis den ikke virker, skal proxyen sætte den.

---

## "Can't acquire lock for app: inout.example.com"

Det betyder, at en baggrundsproces holder appens lås. Skyldes næsten altid, at
der er klikket på **Run JS Script** eller **Run NPM Install** — især *Run JS
Script*, som starter `server.js` som en selvstændig baggrundsproces, som
cPanel ikke kan stoppe fra brugerfladen.

**Løsningen:**

1. cPanel → *Setup Node.js App* → tilbage til app-listen → **Stop App**, hvis
   den kører. Vent ca. 10 sekunder.
2. Slet den forældede låsefil. I cPanel **File Manager**:
   - slå "Vis skjulte filer" til i File Managers tandhjuls-menu
   - gå til `~/nodevenv/inout.example.com/`
   - slet filen `.lock` (kun filen — ikke mappen)

   Har du adgang til *Terminal* i cPanel:

   ```bash
   rm -f ~/nodevenv/inout.example.com/.lock
   ps -u $(whoami) | grep node
   kill -15 <pid>
   ```
3. Åbn appen igen → **SAVE** → og sæt miljøvariablerne.

> **Tryk ikke på "Run JS Script" til denne app.** Den skal køre under
> Passenger via **Start App** / **Restart App**. Og "Run NPM Install" er
> unødvendig — appen har nul afhængigheder.

## Siden svarer 404

En 404 på forsiden kommer **aldrig fra appen**: den svarer 200 med forsiden for
alle ukendte stier. En 404 betyder derfor, at webserveren ikke har sendt
requesten videre til Node. Gå den her igennem i rækkefølge:

1. **Står appen som "Running" i app-listen?** Hvis den står "Stopped", eller du
   ikke kan starte den, er låsen stadig låst — se afsnittet ovenfor.
2. **Ligger filerne i application root?** Application root er
   `inout.example.com` → altså `/home/<dit-brugernavn>/inout.example.com/`.
   Der SKAL ligge `server.js`, `package.json` og `public/`. En tom mappe giver
   404, fordi Passenger intet har at starte.
3. **Peger subdomænets document root på application root?** Du oprettede
   subdomænet *før* appen, så document root står sandsynligvis på
   `public_html/inout.example.com` — en anden mappe end application
   root. Ret det under *Domains → Subdomains → Edit Document Root*, eller
   upload filerne til den mappe, document root peger på.
4. **Er domænet føjet til under *Application URL*?** Uden det ved Passenger
   ikke, at trafikken skal gå til Node.
5. **Tjek loggen.** Under *Setup Node.js App* → appen → *Logs* (eller
   `~/inout.example.com/passenger.log`). En `Cannot find module
   'node:sqlite'` betyder for gammel Node; `SQLITE_CANTOPEN` betyder, at
   `data/` ikke kan skrives i.

## Siden siger "Service Unavailable"

Det er LiteSpeed/Passengers svar — **aldrig vores app**. Der er kun to
muligheder:

1. **Appen er stoppet** i cPanel. Gå tilbage til app-listen og tryk
   **Start App**. Kan du ikke starte den, er låsen stadig låst.
2. **Appen dø ved opstart.** Passenger fanger den og svarer 503. Så ligger
   den sande fejl i loggen — og den er nødvendig, ellers gætter man.

**Sådan læser du loggen:**

- cPanel → *Setup Node.js App* → din app → **View Logs**, eller
- cPanel File Manager → application root → `stderr.log` / `stdout.log` /
  `passenger.log`, eller
- Terminal:

  ```bash
  tail -50 ~/inout.example.com/stderr.log
  ```

**Fejltællingen i loggen:**

| Hvad der står i loggen | Betydning | Handling |
| --- | --- | --- |
| `Kan ikke åbne databasen …` | `data/` kan ikke skrives i | Sørg for at `data/` findes og har 755; eller sæt `INOUT_DB` til en skrivbar sti |
| `SQLITE_CANTOPEN` / `disk I/O error` | Filsystemet klarer ikke WAL | Sæt `INOUT_SQLITE_JOURNAL=DELETE` (ny kode falder ellers automatisk tilbage til DELETE) |
| `Cannot find module 'node:sqlite'` | Node er for gammel | Opgrader til 22.13+ |
| `ENOENT … package.json` | `server.js` ligger et niveau for dybt, eller filerne mangler | Tjek at `server.js` og `package.json` ligger i roden af application root |
| `EADDRNOTAVAIL` / `EADDRINUSE` | `HOST` eller `PORT` er forkert | Sæt `HOST=127.0.0.1`, og lad `PORT` være cPanels egen |

**Den afgørende test** — start appen i terminalen og se den dø i realtid:

```bash
cd ~/inout.example.com
node --version
node server.js
```

Går den i gang, står der `In/Out kører på http://127.0.0.1:…`. Crashes den, får
du den præcise fejltekst. **Stop den igen med Ctrl+C** — en app, der kører i
terminalen, holder låsen, og så får du "Can't acquire lock for app" igen.

Tjek også, hvilken journal-tilstand dit filsysteme klarer:

```bash
node scripts/check-journal.mjs
```

## Data og backup

**Alt indhold ligger i `data/`:**

- `inout.db` — hele databasen (medarbejdere, statusser, beskeder, kalender)
- `inout.db-wal`, `inout.db-shm` — SQLite's WAL-filer
- `session.key` — nøglen, der signerer session-cookierne
- `avatars/` — uploadede profilbilleder

**Backup:** cPanel → *Backup* → filer i den mappe. SQLite skal kopieres
konsistent: stop appen (rør `restart.txt` og vent på nedlukning) eller brug
SQLite's egen backup. Kopierer du filen under et kørende app, kan den være
halvskrevet.

**`session.key` skal sikkerhedskopieres.** Uden den kan ingen sessioner
gendannes, og alle skal logge ind på ny.

---

## Medarbejdere ind på serveren

Brug **Admin → Import / eksport** i appen:

1. *Hent skabelon* giver en tom CSV med kolonnerne
   Navn, Mailadresse, Stilling, Afdeling, Team, Rolle og Aktiv.
2. Afdelingen skrives som **hele stien**, fx
   `Organisation › Afdeling` — så hele
   organisationstræet følger med, og importen genskaber det.
3. *Importér CSV* opretter medarbejdere, afdelinger og teams. Kendte
   mailadresser opdateres i stedet for at blive oprettet forfra.

Nye medarbejdere får intet adgangskode — de sætter deres eget, første gang de
logger ind.

---

## Hvis din hosting ikke kan køre Node

Kør appen på en lille VPS (Node 24) og peg subdomænet derhen med en A-record
i DNS. Appens kode er den samme; kun værten er en anden. Nginx (eller Caddy)
står foran og videresender til Node, og SQLite-filerne ligger i appens
`data/` som sædvanlig.

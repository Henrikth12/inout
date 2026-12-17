# In/Out — tjek ind og ud

In/Out er en webapp til at tjekke ind og ud. Medarbejdere logger ind med deres
mailadresse, trykker på **F12** og appen registrerer dem som inde eller ude.
Teams kan se status på hinanden — også på andre teams i organisationen.

Appen er lavet til at kunne bruges af **enhver organisation**: navn, logo og
accentfarve er indstillinger i admin, ikke noget der er baget ind i koden. Se
[Branding og moduler](#branding-og-moduler).

## Moduler

Menuen til venstre danner oversigten over modulerne:

| Modul | Indhold |
| --- | --- |
| **Mit board** | Dit eget overblik: teamets statusser, din egen status, teamkassen og den seneste aktivitet |
| **Status board** | Hele organisationen i én liste — se afsnittet [Status boardet](#status-boardet) |
| **Min status** | Sæt din status, hvornår du er tilbage, og en bemærkning til kollegerne |
| **Teams** | Organisationen som træ: afdelinger, teams og medarbejdere |
| **Ressourcer** | Bestil lokaler og udstyr — en ressource kan kun bestilles én ad gang |
| **Kalender** | Dine egne begivenheder eller hele teamets |
| **Beskeder** | Send en besked til en kollega direkte fra boardet |
| **Rapporter** | Tids- og fremmærerapport (administratorer) |
| **Admin** | Statusser, afdelinger, teams, adgang, Active Directory, medarbejdere, tastaturgenveje og CSV-import/eksport |
| **Hjælp** | Kort vejledning til de enkelte moduler |

**Ressourcer, Kalender og Beskeder kan slås fra** under **Admin → Moduler**. Et
slået-fra modul forsvinder fra menuen, og serveren svarer 403 på dets ruter —
data røres ikke, de er bare ikke tilgængelige. Se
[Branding og moduler](#branding-og-moduler).

## Branding og moduler

Alt, der handler om hvordan appen ser ud, ligger i **Admin → Branding & moduler**
— der er ingen organisationsnavne eller logoer baget ind i koden.

### Branding

| Felt | Hvad det gør |
| --- | --- |
| **Organisationsnavn** | Vises i topbaren og i bunden af siden |
| **Afdelingsnavn** | Vises under appnavnet på login-siden og i topbaren |
| **Accentfarve** | Knapper, links, rammer og de lysende effekter. Farven laves lysere og mørkere af appen, så begge temaer har den rette kontrast |
| **Logo** | Vises i topbaren og på login-siden |

Logoet uploades som en fil i admin. Der accepteres **PNG, JPEG, WebP og GIF** op
til 1 MB. SVG afvises bevidst: et billede med indlejret script kan køre kode i
browseren, når det åbnes direkte. Filen tjekkes på sin signatur, ikke på sin
endelse — en tekstfil med endelsen `.png` gemmes ikke.

Uden logo vises appens eget mærke (`public/img/inout-mark.svg`).

### Moduler

**Ressourcer, Kalender og Beskeder** kan slås til og fra i backend. Er et modul
slået fra:

- forsvinder det fra menuen,
- svarer serveren **403** på alle ruter til det — også hvis nogen kalder API'et
  direkte,
- og står du i modulet, mens det slås fra, hopper du tilbage til Mit board.

Ingen data slettes, når et modul slås fra. Det kan slås til igen med ét klik.

## Status boardet

Status boardet er det samme overblik som i videoen: **hver person er en række**,
og kolonnerne viser status, navn, stilling, tilbage-tidspunkt, bemærkning,
mulighed for at skrive eller sende besked, og hvornår status sidst blev opdateret.

- **Tre visninger.** *People* viser ansigt, navn og stilling, *List* er den
  kompakte række pr. person, og *Card* lægger visitkort ud fra venstre mod
  højre. Visningen vælges oppe til højre og huskes i browseren.
- **Kolonner.** Knappen "Kolonner" vælger, hvad der vises: stilling,
  tilbage-tidspunkt, bemærkning, fulde bemærkninger, send mail, send besked og
  sidst opdateret.
- **Filtre.** Søg på navn, mail eller stilling, og filtrér på område, team eller
  status.
- **Tilbage-tidspunkt.** En kollega kan angive, hvornår de forventes tilbage.
  Går tiden, bliver tidspunktet rødt — som i videoen.
- **Stilling.** Hver medarbejder har en stilling, som administratoren sætter
  under **Admin → Medarbejdere** (eller direkte i kollegas profil på boardet).
- **Klik på statusknappen.** I alle tre visninger åbner et klik på statusmærket
  en pop-up, hvor du kan sætte en ny status, vælge om personen er inde eller ude,
  angive et nyt tilbage-tidspunkt (med genvejsknapper: 15 min – 3 timer og "I morgen
  kl. 8") og skrive en bemærkning. Din egen status kan altid ændres; andres kræver,
  at du er administrator. Når du gemmer, opdateres boardet, dit eget board og
  holdets oversigt med det samme.
- **Besked-indikator.** Har en kollega sendt dig en ulæst besked, vender papirflyet
  om og farves, og der kommer en guld prik på knappen. Det vises i alle tre
  visninger — People, List og Card — og i menuen ved "Beskeder". Klikker du på
  papirflyet, åbnes indbakken, og beskeden markeres som læst.

## Lys og mørkt tema

Knappen i topbaren (sol og måne) skifter mellem **mørkt** og **lyst** tema.
Valget gemmes i browseren og huskes, næste gang appen åbnes. Temaet er bygget
op om CSS-variabler i `public/styles.css`, så alle farver — baggrunde, paneler,
tekst, statusfarver og de lysende effekter — følger temaet.

## CSV: import, eksport og skabelon

Under **Admin → Import / eksport** ligger tre knapper:

| Knap | Funktion |
| --- | --- |
| **Hent skabelon** | En tom CSV med overskrifterne og to eksempler |
| **Eksportér medarbejdere** | Hele medarbejderlisten som CSV |
| **Importér CSV** | Læser en CSV-fil ind i appen |

Kolonnerne er **Navn, Mailadresse, Stilling, Afdeling, Team, Rolle og Aktiv** —
samme rækkefølge i skabelon og eksport.

- **Afdelingen er hele stien**, fx `Organisation › Afdeling`.
  Dermed følger **alle dele af organisationstræet** med, og importen kan genskabe
  det samme træ, også underafdelinger.
- **Teamet** er navnet på et team i den angivne afdeling. Et team uden afdeling
  afvises med en besked om hvilken række der mangler afdeling.
- **Rollen** kan være *Medarbejder* eller *Administrator*. **Aktiv** er *Ja* eller
  *Nej* — inaktive medarbejdere følger med i eksporten, men vises ikke i appen.
- **Importen matcher på mailadressen.** En kendt mailadresse opdateres, en ny
  oprettes. Nye medarbejdere får intet adgangskode — de sætter deres eget, første
  gang de logger ind.
- **Manglende afdelinger og teams oprettes automatisk** ud fra stien.
- Skilletegnet findes automatisk, så både dansk Excel (semikolon) og almindelige
  CSV-filer (komma) kan læses. Har CSV'en ikke en overskriftsrække med Navn og
  Mailadresse, afvises importen med en klar besked.


## Kom i gang

### Via Laragon (anbefalet)

1. Start `Start-InOut.cmd` i `C:\laragon\www\inout` (eller start Node-serveren manuelt).
2. Appen ligger på **http://inout.test/** — forudsat at `inout.test` er i Windows-hostsfilen:

   ```
   127.0.0.1      inout.test                #laragon magic!
   ```

   Laragon tilføjer linjen automatisk, når appen ligger i `C:\laragon\www` og Laragon
   kører som administrator. Ellers: kør `scripts\add-hosts.ps1` som administrator
   (højreklik -> "Kør med PowerShell som administrator"), eller ånhæld linjen i
   `C:\Windows\System32\drivers\etc\hosts` manuelt.
3. Uden hosts-linje kan appen stadig åbnes direkte på **http://127.0.0.1:8090**.

### Uden Laragon

```powershell
cd C:\laragon\www\inout
node server.js
```

Ingen npm-afhængigheder — kun Node's indbyggede moduler. Kræver Node 22.5 eller nyere
(`node:sqlite`).

## Første login

Der er **ingen færdige adgangskoder** i systemet. Den første medarbejder, der logger ind
med sin mailadresse, bliver ombedt om at vælge sin egen adgangskode — og bliver
automatisk administrator.

Login går i **to trin**: først skriver du din mailadresse og trykker "Fortsæt", så
kommer der et felt til adgangskoden. Dermed skriver du dit kodeord **præcis én
gang** — og når det først er sat, bliver du aldrig bedt om at sætte det igen.
Knap "Vis" viser tegnene, hvis du vil kontrollere, hvad du skrev.

Sådan kommer nye kolleger ind:

1. Administratoren opretter medarbejderen under **Admin → Medarbejdere** med mailadresse,
   navn og team — eller importerer hele listen på én gang fra en CSV-fil
   (se [CSV: import, eksport og skabelon](#csv-import-eksport-og-skabelon)).
2. Medarbejderen logger ind med sin mailadresse og sætter sin egen adgangskode.
3. Har medarbejderen glemt koden: **Nyt kodeord** i admin sætter koden tilbage til
   "ikke sat", så medarbejderen kan vælge en ny — eller medarbejderen nulstiller den
   selv med en 6-cifret kode på mail (se næste afsnit).

## Glemt adgangskoden

På login-siden står der **"Glemt din adgangskode?"**. Vejen er tre trin:

1. **Send mig en kode.** Skriv din mailadresse — du får en **6-cifret kode** på mail
   sammen med et link direkte til siden med kodefeltet.
2. **Kontrollér koden.** Skriv de 6 tal, og appen fører dig videre.
3. **Lav en ny adgangskode.** Vælg en ny kode, og du er logget ind med det samme.

Sikkerheden håndteres af appen, ikke af brugeren:

- Koden **gælder kun 15 minutter** og **kan indtastes 5 gange**.
- Koden ligger **aldrig i klartekst i databasen** — den gemmes som en hash med salt.
- Der må højst sendes **tre koder i timen** pr. mailadresse, så appen ikke kan bruges
  til at sende uvedende mail.
- Svaret på "Send mig en kode" er **det samme**, uanset om mailadressen findes — så
  svaret afslører ikke, hvem der er oprettet.

**Mailen skal være sat op**, ellers kommer koden aldrig. Under **Admin → Adgang**
står der, om det er klar, og hvilke variabler der mangler. Se
[Miljøvariabler](#miljøvariabler).

Til lokal test kan du køre `node scripts/mock-smtp.js` — den skriver mailen ud på
skærmen i stedet for at sende den.

## Tastaturgenveje og standardstatus

- **F12** tjekker ind og ud. F2 virker også, fordi nogle browsere bruger F12
  til udviklerværktøjet.
- **Skift+F12** sætter din **standardstatus** — den status, du som regel har,
  fx *I møde* eller *Frokost*. Er du tjekket ud, tjekker genvejen dig også ind
  med den status, så den virker både i og ude.
- **Standardstatus** sættes under **Mine oplysninger → Standardstatus**. Den er
  din egen — kollega har hver deres.
- **10 genvejspladser.** Under **Mine oplysninger → Tastatur** binder du op til
  10 tastekombinationer. En genvej kan gøre tre ting: tjekke ind/ud, sætte din
  standardstatus eller sætte en bestemt status (fx *Frokost* på F5). Klik på
  tast-feltet og tryk den kombination, du vil bruge; Esc annullerer. Bogstaver
  skal bruges sammen med Ctrl, Alt eller Shift, så genvejen aldrig forstyrrer,
  når du skriver i felterne.
- **Standarden for alle.** Administratoren sætter genvejerne for hele appen
  under **Admin → Tastatur**. En medarbejder kan altid overskrive dem med sine
  egne — og "Brug standarden igen" fører tilbage til fællessættet.
- Samme tast må ikke bruges i to pladser — det ville være umuligt at finde ud af,
  hvilken af dem der virkede.

## Hvor er jeg oprettet?

- **Din egen mailadresse står i topbaren** og i "Du"-kortet på Mit board, så den altid er
  synlig, når du er logget ind.
- **Der er intet opslag på login-siden.** Appen afslører aldrig listen over
  medarbejdere på en åben login-side — heller ikke for administratorer. Er du
  kommet ind på en ny adresse, beder du en administrator om at oprette dig.
- **Administrator kan rette en mailadresse** direkte i medarbejderrækken
  (Admin → Medarbejdere → "Skift mailadresse"). Dubletter afvises.

## Admin

- **Medarbejdere.** Hver medarbejder er et kort, der foldes ud til en formular:
  navn, mailadresse, stilling, afdeling, team, rolle og om kontoen er aktiv. Vælger du en
  afdeling, følger teamlisten med, og gemmer du et team, flytter afdelingen sig
  automatisk med til teamets afdeling. Der er søgefelt på navn, mailadresse og stilling.
- **Afdelinger og teams som træ.** Træet folder ud og ind: et område viser sine teams
  og underafdelinger, et team viser sine medarbejdere. I en foldet ud afdeling kan du
  tilføje teams og underafdelinger direkte — stien står over formularen, så du hele
  tiden kan se, hvor det nye havner. Lederen sættes med "Leder".
- **Træk-og-slip i træet.** Du kan trække en afdeling eller et team hen på en anden
  afdeling for at flytte det: en afdeling bliver en underafdeling, et team flytter ind i
  afdelingen. Slipper du en afdeling i feltet "Slip her for at gøre den til en
  hovedafdeling", bliver den en hovedafdeling. En afdeling kan ikke flyttes under sit
  eget barn — serveren afviser det med "En afdeling kan ikke flyttes under et af sine
  egne børn."
- **Statusser.** Tilføj, farve, skjul og slet — maks. 20 aktive. Farven vælges blandt
  **20 faste mørke farver** (Blå, Dyb blå, Indigo … Zink), så teksten på statusknappen
  aldrig forsvinder. Retter du en gammel status, hvor farven er lys, sætter appen
  automatisk sort tekst i stedet for hvid.
- **Stilling.** Under hvert medarbejderkort står stillingsbetegnelsen, og den kan
  rettes i samme formular. Stillingen følger med overalt — på status boardet, i
  holdlisten og i CSV-eksporten.
- **Adgang.** Administratoren kan skrive en **besked på login-siden**. Beskeden vises
  over login-feltet for alle, også for dem der ikke er logget ind, og hentes
  automatisk, hver gang login-siden vises.

## Active Directory (AD)

Appen kan hente medarbejdere direkte fra organisationens Active Directory. Synkroniseringen
bruger **Microsoft Graph** (REST/JSON) — ingen npm-afhængigheder, intet LDAP-bibliotek.

### 1. Opret en app i Entra ID (Azure AD)

1. I **Microsoft Entra admin center** -> **Applications** -> **New registration**.
2. Navn: `InOut AD Sync`. Vælg **Accounts in this organizational directory only**.
3. Tilføj **Client credentials** under *Certificates & secrets* og noter værdien.
   Det er den eneste gang, secretten vises.
4. Under **API permissions** -> **Add a permission** -> **Microsoft Graph** ->
   **Application permissions** -> **User.Read.All** (og **Group.Read.All**, hvis du vil
   bruge grupper til at mappe teams).

### 2. Sæt miljøvariablerne på maskinen

```powershell
$env:AD_TENANT_ID   = 'tenant-id'
$env:AD_CLIENT_ID   = 'application-client-id'
$env:AD_CLIENT_SECRET = 'værdi fra Entra'
```

Sæt dem permanent for den bruger, der kører appen:

```powershell
[Environment]::SetEnvironmentVariable('AD_TENANT_ID', 'tenant-id', 'User')
[Environment]::SetEnvironmentVariable('AD_CLIENT_ID', 'client-id', 'User')
[Environment]::SetEnvironmentVariable('AD_CLIENT_SECRET', 'secret', 'User')
```

Variabel for længere og med vilje:

| Variabel | Betydning |
| --- | --- |
| `AD_DOMAIN` | Domænet hentes fra, fx `example.com`. Udelades bruges domænet fra Azure-svaret. |
| `AD_TEAM_MAP` | JSON med AD-gruppe -> team-id, fx `{"Team Drift": 33}`. |
| `AD_DEFAULT_TEAM_ID` | Team for medarbejdere uden gruppe. |
| `AD_DEFAULT_DEPARTMENT_ID` | Afdeling for medarbejdere uden team. |
| `AD_TEAM_OVERRIDE` | `1` = AD'en flytter medarbejdere, ellers bevares den manuelle placering. |

### 3. Kør synkroniseringen

```powershell
node scripts/ad-sync.js          # henter brugere og opdaterer dem i appen
```

Eller fra **Admin -> Active Directory** -> **Synkronisér nu**. Kortet viser altid status:
er AD ikke konfigureret, står der hvilke variabler der mangler.

Synkroniseringen:

- henter alle brugere fra Graph (i sider på 100),
- mapper dem til teams via `AD_TEAM_MAP` (eller `AD_DEFAULT_TEAM_ID`),
- opretter medarbejdere der mangler, og opdaterer navn og mailadresse,
- **deaktiverer** — sletter ikke — medarbejdere, der ikke længere findes i AD,
- gemmer tidspunktet for sidste synkronisering i `settings` (`ad_last_sync`).

En eksisterende medarbejder beholder sin adgangskode, sin rolle og sin valgte avatar.

## Funktioner

- **E-mail login.** Adgangskoderne er hashet med scrypt og et tilfældigt salt.
- **Cookie med mailadressen.** Session-cookien `inout_session` er HttpOnly og
  SameSite=Lax. Den indeholder mailadressen signeret med HMAC-SHA256 og en
  serverside-hemmelighed (`data/session.key`), så den ikke kan redigeres. Cookie'en
  udløber efter 12 timer.
- **F12 skifter status.** Tasten virker både på tastaturet (F12) og på knappen på
  skærmen, som er formet som en tast. Den virker uanset hvor du har klikket — også
  mens du skriver i bemærkningen. Er du inde, trykker du igen for at tjekke ud.
  Bemærk: nogle browsere bruger F12 til udviklerværktøjet — derfor virker F2 også,
  og knappen kan stadig klikkes.
- **Teamets status samlet.** Øverst på Mit board ligger et overblik over hele dit
  teams statusser: en samlet streg med farverne, en linje pr. status med antal, og
  navnene på de kolleger, der har den status. "Mit team" er samlet i de samme
  grupper, så du kan se på ét sted, hvem der er hvor.
- **Mit board i tre kolonner.** Teamets status fylder den største kolonne, din egen
  status står midt i, og holdets kasse og den seneste aktivitet ligger til højre.
  Hele boardet er derfor under halvdelen af den højde, det havde før.
- **Teamkasse.** Holdet vises som en væg af avatarer — billeder, emoji eller
  initialer på en farve. Hver medarbejder vælger selv sit udseende.
- **Din egen profil på ét klik.** Klik på dit navn i topbaren, så åbnes "Mine
  oplysninger": navn, mailadresse, avatar (billede, emoji eller farve) og skift
  adgangskode. Avataren vises også i topbaren og i teamkassen.
- **Organisations-træ der kan bære 1600 medarbejdere.** Træet leverer kun
  tællinger — medarbejdrene hentes først, når du folder en afdeling eller et team
  ud, og vises som avatarvæg. I admin kan du søge i hele medarbejderlisten, som
  vises 50 ad gangen med "Vis flere".
- **Op til 20 statusser.** Administratoren kan oprette, farve, skjule og slette
  statusser. Når der er 20 aktive, kan der ikke oprettes flere.
- **Bemærkning.** En kort tekst pr. tjek ind/ud, som vises for dit team.
- **Organisations-træ.** Afdelinger kan have underafdelinger, og teams hænger under
  afdelingerne. Træet er frit: du opbygger det i admin, og `npm run seed` giver en
  eksempelorganisation med **seks hovedområder**, underafdelinger og teams som
  udgangspunkt. Hver afdeling og hvert team har en leder, som kan sættes og
  rettes i admin.
- **Tværs-team-status.** Alle teams i organisationen kan se status på hinanden. Eget
  team er markeret med "Dit team", og oversigten kan filtreres til mit team eller et
  enkelt område.
- **Sperre efter 5 forkerte forsøg.** Kontoen låses i 15 minutter.
- **Seneste aktivitet.** Mit board viser de seneste 8 hændelser i dit team.
- **Lys og mørkt tema.** En knap i topbaren skifter mellem de to temaer, og
  valget huskes i browseren. Alle farver følger temaet via CSS-variabler.
- **CSV-import og -eksport.** Hele medarbejderlisten kan eksporteres som CSV med
  hele afdelingsstien, og importeres igen — se [CSV: import, eksport og
  skabelon](#csv-import-eksport-og-skabelon).
- **Status for kollega.** Administratorer kan sætte status, tilbage-tidspunkt og
  bemærkning for en kollega direkte fra boardet.
- **Besked-indikator på boardet.** Ulæste beskeder fra en kollega markeres i alle
  tre visninger med et omvendt og farvet papirfly.

## Kommandoer

```powershell
node server.js              # start appen (port 8090)
node scripts/seed.js        # seed en eksempelorganisation: 6 områder, 17 teams, 12 demokonti, 16 statusser
node scripts/org.js         # udskriv organisationen som træ — til at holde op mod diagrammet
node scripts/ad-sync.js     # hent medarbejdere fra Active Directory (kræver AD_* variabler)
node scripts/test.js        # selvtest af login, cookie, check in/out, tværs-team-synkronisering, admin
node scripts/selftest.js    # samme selvtest i en isoleret database på port 8091 — rører ikke data
node scripts/check-mail-flow.mjs  # test af nulstillingsvejen — bruger en lokal mock-SMTP-server
node scripts/mock-smtp.js    # lokal mock-SMTP: skriver mailen ud på skærmen i stedet for at sende den
node scripts/cleanup.js     # fjern testdata og nulstil alle adgangskoder
node scripts/handover.js    # nulstil hele appen til levering (også beskeder, begivenheder og bestillinger)
node scripts/reset.js       # slet databasefilerne
```

Selvtesten forventer, at appen kører på `http://127.0.0.1:8090` (kan sættes med
`BASE=http://127.0.0.1:8090`). `scripts/selftest.js` behøver ingen kørende app: den
seed'er sin egen database i en midlertidig fil, starter sin egen server på port 8091,
kører testen og sletter databasen bagefter.

`scripts/check-mail-flow.mjs` tester nulstillingsvejen fra ende til ende: den starter
en lille SMTP-server på maskinen, beder om en kode, læser den i mailen og prøver den
— forkert kode, rigtig kode, ny adgangskode, gammel adgangskode og kodelængde.

## Data

SQLite i `data/inout.db` (WAL-tilstand). Tabeller:

| Tabel | Indhold |
| --- | --- |
| `departments` | Afdelinger med `parent_id` (underafdeling), `leader` og `sort_order` |
| `teams` | Teams under en afdeling, med `leader` og `sort_order` |
| `members` | Medarbejdere med mailadresse, rolle, team, adgangskode-hash, `avatar`, `avatar_color`, `job_title` og `ad_object_id` |
| `statuses` | Statusser (maks. 20 aktive) |
| `entries` | Log over alle check in/out med tidspunkt, status, bemærkning og `return_at` |
| `messages` | Beskeder mellem kolleger med afsender, modtager og læst-markering |
| `events` | Kalenderbegivenheder med titel, sted, start og slut |
| `resources` | Bestillelige ressourcer (lokaler og udstyr) |
| `bookings` | Bestillinger på ressourcer med tidsrum |
| `settings` | Indstillinger, fx. login-besked, branding, modulvalg og `ad_last_sync` |
| `password_resets` | Nulstillingskoder: token, hash af koden, salt, antal forsøg og udløb |

Nuværende tilstand udledes af den seneste entry pr. medarbejder, så historikken kan
ikke tabes ved en fejl.

## API

| Metode | Sti | Beskrivelse |
| --- | --- | --- |
| GET | `/api/session` | Session og medarbejder |
| GET | `/api/branding` | Branding: organisationsnavn, afdelingsnavn, accentfarve, logo-URL og hvilke moduler der er slået til (offentlig) |
| GET | `/api/branding/logo` | Det uploadede logo (offentlig) |
| GET | `/api/login-notice` | Beskeden fra administrator til login-siden (offentlig — kræver ikke login) |
| POST | `/api/login` | Login i to trin: mailadresse (svarer med "indtast dit kodeord"), så adgangskoden |
| POST | `/api/password` | Sæt adgangskode — kun muligt, når kontoen endnu ikke har et |
| POST | `/api/password-reset/request` | Bed om en 6-cifret kode på mail (svarer altid det samme) |
| POST | `/api/password-reset/verify` | Kontrollér koden — giver adgang til at lave en ny adgangskode |
| POST | `/api/password-reset/complete` | Sæt den nye adgangskode |
| POST | `/api/logout` | Log ud |
| GET | `/api/me` | Min status, statusser, mit team og mine genveje |
| PATCH | `/api/me` | Ret navn, mailadresse og standardstatus |
| POST | `/api/me/avatar` | Vælg udseende: billede, emoji eller farve |
| POST | `/api/me/password` | Skift adgangskode (kræver den nuværende) |
| GET | `/api/shortcuts` | De 10 genvejspladser, der gælder for mig, plus appens standard |
| PUT | `/api/me/shortcuts` | Gem mine egne genveje |
| DELETE | `/api/me/shortcuts` | Gå tilbage til appens standardgenveje |
| PUT | `/api/admin/shortcuts` | Sæt standarden for hele appen (administrator) |
| GET | `/api/statuses` | Aktive statusser |
| GET | `/api/teams` | Organisationen som træ: afdelinger, teams, medarbejdere og status |
| GET | `/api/members` | Medlemmerne i ét hold: `?team=`, `?department=` eller `?loose=1` |
| POST | `/api/checkin` | Tjek ind/ud (`action: "in" \| "out"`) |
| POST | `/api/state` | Skift status eller bemærkning |
| POST | `/api/state/:id` | Sæt status for en kollega (kræver administrator, medmindre det er ens egen) |
| GET | `/api/admin/ad-status` | Status på Active Directory-opsætningen |
| POST | `/api/admin/ad-sync` | Kør synkroniseringen med Active Directory |
| GET | `/api/status-board` | Hele organisationen med status, tilbage-tidspunkt, stilling og ulæste beskeder |
| GET | `/api/messages` | Min indbakke og sendte beskeder |
| POST | `/api/messages` | Send en besked til en kollega |
| POST | `/api/messages/read-from` | Marker alle ulæste beskeder fra én afsender som læst |
| GET | `/api/events` | Begivenheder i et tidsrum (min kalender eller teamets) |
| POST | `/api/events` | Opret en begivenhed |
| GET | `/api/resources` | Ressourcer med bestillinger i et tidsrum |
| POST | `/api/resources/:id/book` | Bestil en ressource |
| GET | `/api/reports/attendance` | Tids- og fremmærerapport (administrator) |
| GET | `/api/admin/members.csv` | Eksport af hele medarbejderlisten som CSV (administrator) |
| GET | `/api/admin/members-template.csv` | Tom CSV-skabelon med eksempler (administrator) |
| POST | `/api/admin/import` | Importer en CSV-fil med medarbejdere, afdelinger og teams (administrator) |
| GET/POST/PATCH/DELETE | `/api/admin/...` | Afdelinger, teams, medarbejdere, statusser og indstillinger |
| PATCH | `/api/admin/branding` | Sæt organisationsnavn, afdelingsnavn og accentfarve (administrator) |
| POST | `/api/admin/branding/logo` | Upload et logo (administrator) |
| DELETE | `/api/admin/branding/logo` | Fjern logoet igen (administrator) |
| PATCH | `/api/admin/modules` | Slå Kalender, Ressourcer og/eller Beskeder til og fra (administrator) |

## Drift på en rigtig server

### Miljøvariabler

| Variabel | Standard | Beskrivelse |
| --- | --- | --- |
| `PORT` | `8090` | Porten serveren lytter på. cPanel sætter den selv for Node.js-apps |
| `HOST` | `127.0.0.1` | Interface. `127.0.0.1` er korrekt bag en proxy |
| `INOUT_DB` | `data/inout.db` | Stien til databasen |
| `INOUT_DATA_DIR` | `data/` | Læg data uden for application root, hvis application root også er document root |
| `COOKIE_SECURE` | — | `1` gør session-cookien `Secure`. Sæt den, når der bruges HTTPS |
| `INOUT_ADMIN_EMAIL` | — | Opretter kontoen som administrator ved opstart, fx `admin@example.com` |
| `INOUT_ADMIN_CODE` | — | Engangskoden, der skal indtastes, når den første adgangskode sættes. Uden den genererer appen en og skriver den til loggen og `data/setup-kode.txt` |
| `INOUT_SQLITE_JOURNAL` | `WAL` | Sæt `DELETE`, hvis WAL fejler på serverens filsystem |
| `INOUT_APP_URL` | — | Det offentlige adresse, linket i nulstillingsmailen skal pege på, fx `https://inout.example.com` |
| `INOUT_MAIL_TRANSPORT` | automatisk | `smtp` eller `graph`. Uden den vælges SMTP, hvis SMTP-værdierne findes, ellers Graph |
| `INOUT_MAIL_FROM` | — | Afsenderadresse, fx `no-reply@example.com` (påkrævet for mail) |
| `INOUT_SMTP_HOST` | — | Mailserver, fx `mail.example.com` |
| `INOUT_SMTP_PORT` | `587` | `587` (STARTTLS) eller `465` (TLS direkte) |
| `INOUT_SMTP_SECURE` | — | `1` = krypteret direkte (bruges sammen med port 465) |
| `INOUT_SMTP_USER` | — | Bruger navn på mailkontoen |
| `INOUT_SMTP_PASSWORD` | — | Adgangskode til mailkontoen |
| `AD_TENANT_ID` | — | Graph: tenant-id, hvis mailen sendes via Microsoft Graph |
| `AD_CLIENT_ID` | — | Graph: client-id |
| `AD_CLIENT_SECRET` | — | Graph: secret |

### Sundhedstjek

`GET /health` svarer med version, starttidspunkt og proces-id:

```json
{"ok":true,"service":"inout","version":"1.0.11","startedAt":"2026-12-17T16:29:18.000Z","pid":8123,"node":"v24.0.0","dataOutsideRoot":true}
```

`startedAt` og `pid` skifter, hver gang appen genstarter. Det er den eneste
pålidelige måde at bekræfte et restart på, når webserveren ikke melder det
tilbage.

`dataOutsideRoot` fortæller, om databasen ligger **uden for** application root.
Det skal være `true` på en delt webhost, hvor application root også er
document root — ellers kan databasefilen hentes direkte fra webserveren.

### Vigtige punkter

- Kør appen bag HTTPS og sæt `COOKIE_SECURE=1`. Session-cookien skal have
  `Secure`, når der bruges HTTPS.
- `data/session.key` skal have samme rettigheder som brugeren, der kører appen, og
  må ikke ligge i en offentlig mappe.
- Sørg for en backup af `data/inout.db` — den indeholder den fulde historik.
- `.htaccess` i appens rod blokerer direkte adgang til kildekoderne og `data/`.

**Sådan sætter du appen op på en delt webhost (cPanel/LiteSpeed):** se
[DEPLOY.md](DEPLOY.md).

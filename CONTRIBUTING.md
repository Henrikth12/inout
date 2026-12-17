# Bidrag til In/Out

Tak for at du vil hjælpe. Appen er skrevet, så **enhver organisation** kan bruge
den — så en bidrag skal altid kunne gøre den mere generel, ikke mere bundet til
én arbejdsplads.

## Før du begynder

- **Ingen npm-afhængigheder.** Appen bruger kun Node's indbyggede moduler. Det er
  ikke en præference — det er, der gør, at appen kan deployes uden `npm install`
  på en delt webhost.
- **Ingen top-level await nogen steder i modulgrafen.** LiteSpeed indlæser appen
  med `require()`, og Node kan ikke require()'e en ESM-graf med top-level await.
  `scripts/check-lsnode.cjs` fanger det, hvis du kommer til at bryde reglen.
- **Ingen persondata i koden.** Seed-data, eksempler og dokumentation skal
  aldrig indeholde rigtige navne eller mailadresser. Brug `example.com` — det
  domæne er reserveret til eksempler og modtager aldrig post.

## Sådan arbejder du lokalt

```bash
git clone https://github.com/Henrikth12/inout.git
cd inout
npm run seed        # eksempelorganisation med 12 demokonti
npm start           # http://127.0.0.1:8090
```

Den første medarbejder, der logger ind, bliver administrator.

## Før du sender en pull request

```bash
node --check server.js          # og alle andre ændrede js-filer
node scripts/selftest.js       # selve appen skal være kørende på :8090
node scripts/check-lsnode.cjs  # LiteSpeed-kompatibilitet
node scripts/check-htaccess-rules.mjs
bash scripts/diagnose.sh       # kun hvis du rører opsætningen
```

Er der ændret i CSS, så tjek begge temaer — mørk og lys. Er der ændret i
branding, så tjek at accentfarven stadig har ordentlig kontrast i begge.

## Skriv på dansk

Rættelser i den danske tekst skal være naturligt dansk — ikke en ordret
oversættelse. Skriv som en dansker ville skrive det.

## Commit-beskeder

Beskriv **hvad** ændringen gør og **hvorfor**. Er det en fejlrettelse, skriv
gerne "Retter …". Versionnummeret og `RELEASES.md` opdateres i en samlet
udgivelse, ikke i hvert commit.

## Sikkerhed

Finder du et sikkerhedshul, så skriv det direkte til maintaineren i stedet for
at åbne et offentligt issue. Det gælder især autentificering, sessionshåndtering
og upload af filer.

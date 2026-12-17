#!/bin/bash
# In/Out — samler en diagnose i én fil, du kan sende.
# Kør:  bash scripts/diagnose.sh
# Lægger resultatet i inout-diagnose.txt i hjemmemappen.

set -u
# Uden nullglob bliver en glob, der ikke matcher, til et bogstaveligt filnavn.
shopt -s nullglob

# Gå til application root: ét niveau op fra scripts/, medmindre vi allerede er der.
cd "$(dirname "$0")/.." || exit 1

OUT="${HOME}/inout-diagnose.txt"
# Sæt til din egen adresse, hvis du vil have diagnosen testet mod webhosten.
APP_URL="${INOUT_APP_URL:-https://inout.example.com}"

# Find den Node-version appen faktisk kører med. Systemets "node" på en
# delt webhost kan være gamel (fx v16, som ikke kender node:sqlite) — appen
# kører derimod i cPanel's egen venv.
NODE_BIN="$(command -v node 2>/dev/null || echo node)"
for candidate in "$HOME"/nodevenv/*/22/bin/node; do
  if [ -x "$candidate" ]; then NODE_BIN="$candidate"; break; fi
done

{
  echo "=== dato ==="
  date
  echo
  echo "=== hvor vi er ==="
  pwd
  echo
  echo "=== den kørende app på webhosten ==="
  echo "(dataOutsideRoot: true = databasen ligger uden for document root — det er det, vi vil have)"
  echo -n "HTTP-status: "
  curl -s -o /tmp/inout-health.$$ -w '%{http_code}\n' --max-time 15 "${APP_URL}/health" 2>&1
  echo "svar:"
  head -c 600 /tmp/inout-health.$$ 2>/dev/null
  echo
  rm -f /tmp/inout-health.$$
  echo
  echo "(404 = webserveren har ikke koblet appen på. Genstart appen i cPanel.)"
  echo
  echo
  echo "=== hvilke variabler er sat i denne shell? ==="
  echo "(cPanel sætter dem, når appen starter — sammenlign med loggen nedenfor)"
  for v in INOUT_ADMIN_EMAIL INOUT_ADMIN_CODE COOKIE_SECURE INOUT_DATA_DIR \
           INOUT_MAIL_FROM INOUT_MAIL_TRANSPORT INOUT_APP_URL \
           INOUT_SMTP_HOST INOUT_SMTP_PORT INOUT_SMTP_USER INOUT_SMTP_PASSWORD; do
    val="${!v}"
    if [ -z "$val" ]; then
      echo "  $v = TOM"
    else
      # Værdien skrives aldrig ud — kun om den er sat.
      echo "  $v = sat"
    fi
  done
  echo
  echo "=== nodevenv og lock-filer ==="
  echo "(en gammel .lock kan få lsnode til at give op — så dør appen med 404)"
  for d in "$HOME"/nodevenv/*/; do
    [ -d "$d" ] || continue
    echo "--- $d ---"
    ls -la "$d" 2>&1 | head -12
  done
  echo
  echo "=== appens egen opsætning (fra loggen) ==="
  echo "(det fortæller, hvilke variabler appen faktisk ser — aldrig passwords)"
  grep -hE "^\[inout\] (Data-mappe|Opsætning|Admin-konto|Opsættelseskode)" stderr.log 2>/dev/null | tail -8
  echo
  echo "=== hvornår blev logfilerne sidst rørt? ==="
  ls -la --time-style=long-iso stderr.log stdout.log passenger.log 2>&1
  echo "(er tidsstemplet ældre end filerne i application root, er appen ikke startet siden upload)"
  echo
  echo "=== indhold af application root ==="
  ls -la
  echo
  echo "=== data-mappen (skal kunne skrives i) ==="
  if [ -d data ]; then
    ls -ld data 2>&1
    ls -la data 2>&1
    echo "skrivetest:"; ( touch data/.write-test && echo "OK - kan skrive" && rm -f data/.write-test ) 2>&1
  else
    echo "Der er ingen data/-mappe i application root."
    echo "Det er forventet, når INOUT_DATA_DIR er sat — se dataOutsideRoot ovenfor."
    echo "Den faktiske mappe står i loggen under 'Data-mappe:'."
  fi
  echo
  echo "=== node-version ==="
  echo "systemets node: $(command -v node 2>/dev/null || echo 'ikke fundet')"
  "$NODE_BIN" --version 2>&1 | sed 's/^/appens node  : /'
  echo
  echo "=== hvordan er appen koblet på? (vhost-konfiguration) ==="
  for d in /usr/local/lsws/conf/vhosts/*/; do
    if grep -rlis "inout" "$d" 2>/dev/null | head -1 >/dev/null; then
      echo "--- $d ---"
      ls -la "$d" 2>&1
      for f in "$d"*.conf "$d"*.conf/*; do
        [ -f "$f" ] || continue
        echo "--- $f ---"
        grep -iE "documentroot|passenger|proxy|rewrite|allowoverride|context|extconf" "$f" 2>&1 | head -40
      done
    fi
  done
  echo
  echo "=== AllowOverride i hele vhost-konfigurationen ==="
  grep -riE "allowoverride" /usr/local/lsws/conf/vhosts/ 2>&1 | head -20
  echo
  echo "=== er .htaccess lagt i application root? ==="
  ls -la .htaccess 2>&1
  echo
  echo "=== indlæser appen som LiteSpeed gør (require fra CommonJS) ==="
  "$NODE_BIN" scripts/check-lsnode.cjs 2>&1
  echo
  echo "=== starter appen i 15 sekunder ==="
  echo "(bruger en midlertidig database og en fri port, så den rigtige database ikke røres)"
  DIAG_DB="/tmp/inout-diag-$$.db"
  PORT=8099 INOUT_DB="$DIAG_DB" timeout 15 "$NODE_BIN" server.js 2>&1
  echo "exit=$?"
  rm -f "$DIAG_DB" "$DIAG_DB-wal" "$DIAG_DB-shm"
  echo
  echo "=== passengerens logfiler ==="
  for f in stderr.log stdout.log passenger.log; do
    echo "--- $f ---"
    tail -40 "$f" 2>&1
  done
} > "$OUT" 2>&1

echo "Diagnosen er skrevet til $OUT"
echo "Hent den i cPanel File Manager og send den med."

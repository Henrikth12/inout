// En lille SMTP-server, der bare skriver mailen ud på skærmen.
//
// Den er kun til lokal test: start den i et separat vindue, og kør appen med
//   INOUT_SMTP_HOST=127.0.0.1
//   INOUT_SMTP_PORT=8180
//   INOUT_SMTP_USER=test
//   INOUT_SMTP_PASSWORD=test
//   INOUT_MAIL_FROM=no-reply@example.com
//
// Så kan du nulstille din adgangskode i appen og se den 6-cifrede kode her.
//
// Kør:  node scripts/mock-smtp.js
import net from 'node:net';

const port = Number(process.env.MOCK_SMTP_PORT || 8180);

const server = net.createServer((socket) => {
  let buffer = '';
  let inData = false;
  let data = '';
  let authStep = 0;

  console.log('── Forbindelse modtaget ──');
  socket.write('220 mock.local ESMTP\r\n');
  socket.on('error', () => {});
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let idx;
    while ((idx = buffer.indexOf('\r\n')) >= 0) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);

      if (inData) {
        if (line === '.') {
          inData = false;
          console.log('\n── Mail modtaget ──');
          console.log(data.trim());
          console.log('────────────────────────\n');
          data = '';
          socket.write('250 OK queued\r\n');
        } else {
          data += `${line}\n`;
        }
        continue;
      }

      const upper = line.toUpperCase();
      if (upper.startsWith('EHLO')) socket.write('250-mock.local\r\n250 AUTH LOGIN PLAIN\r\n');
      else if (upper.startsWith('HELO')) socket.write('250 mock.local\r\n');
      else if (upper.startsWith('AUTH LOGIN')) {
        authStep = 1;
        socket.write('334 VXNlcm5hbWU6\r\n');
      } else if (authStep === 1) {
        authStep = 2;
        socket.write('334 UGFzc3dvcmQ6\r\n');
      } else if (authStep === 2) {
        authStep = 0;
        socket.write('235 Authentication successful\r\n');
      } else if (upper.startsWith('DATA')) {
        inData = true;
        socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
      } else if (upper.startsWith('QUIT')) {
        socket.write('221 Bye\r\n');
        socket.end();
      } else socket.write('250 OK\r\n');
    }
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Mock-SMTP lytter på 127.0.0.1:${port}. Ctrl+C for at stoppe.`);
});

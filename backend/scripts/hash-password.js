// Usage: npm run hash-password
//
// Asks for the password without showing it, then prints its hash for
// BOARD_ACCOUNTS. The password is deliberately NOT taken from the command
// line: anything typed there is saved in the shell's history file and is
// visible to other programs on the machine while the command runs.
//
// For scripts, pipe it in instead:  printf '%s' "$PASSWORD" | npm run -s hash-password
const { hashSync } = require('bcryptjs');

const MIN_LENGTH = 8;

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** Read one line from the keyboard without echoing what is typed. */
function askHidden(question) {
  return new Promise((resolve) => {
    const { stdin, stderr } = process;
    stderr.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let typed = '';
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          stderr.write('\n');
          return resolve(typed);
        }
        if (ch === '\u0003') {
          // Ctrl+C
          stdin.setRawMode(false);
          stderr.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') typed = typed.slice(0, -1);
        else if (ch >= ' ') typed += ch;
      }
    };
    stdin.on('data', onData);
  });
}

/** Read the password from piped input (first line). */
function readPiped() {
  return new Promise((resolve) => {
    let all = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (all += c));
    process.stdin.on('end', () => resolve(all.split(/\r?\n/)[0]));
  });
}

(async () => {
  if (process.argv.length > 2) {
    fail(
      'Do not put the password on the command line: it would be saved in your shell history.\n' +
        'Run "npm run hash-password" and type it when asked.',
    );
  }
  let password;
  if (process.stdin.isTTY) {
    password = await askHidden('Password (hidden): ');
    if (password.length >= MIN_LENGTH) {
      const again = await askHidden('Type it again: ');
      if (again !== password) fail('The two passwords are different. Nothing was created.');
    }
  } else {
    password = await readPiped();
  }
  if (password.length < MIN_LENGTH) {
    fail(`The password must be at least ${MIN_LENGTH} characters.`);
  }
  console.log(hashSync(password, 10));
})();

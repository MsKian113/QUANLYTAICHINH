const fs = require('fs');

const html = fs.readFileSync('public/index.html', 'utf8');
const scriptRegex = /<script(?![^>]*src=)(?![^>]*type=["']application\/json["'])[^>]*>([\s\S]*?)<\/script>/gi;

let match;
let count = 0;
let errors = 0;

while ((match = scriptRegex.exec(html)) !== null) {
  count++;
  const code = match[1];
  try {
    new Function(code);
  } catch (err) {
    console.error(`Script block #${count} Error:`, err.message);
    errors++;
  }
}

console.log(`Checked ${count} script blocks. Total syntax errors: ${errors}`);
if (errors > 0) process.exit(1);

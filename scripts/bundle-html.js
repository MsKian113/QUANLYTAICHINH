const fs = require('fs');
const path = require('path');

function bundleHtml() {
  const srcDir = path.join(__dirname, '../src');
  const outDir = path.join(__dirname, '../public');
  
  let index = fs.readFileSync(path.join(srcDir, 'Index.html'), 'utf8');
  const includes = ['Tab1', 'Tab2', 'Tab3', 'Tab4', 'Tab5', 'Tab7', 'Tab8'];
  
  includes.forEach(tab => {
    const tabFile = path.join(srcDir, tab + '.html');
    if (fs.existsSync(tabFile)) {
      const content = fs.readFileSync(tabFile, 'utf8');
      const regex = new RegExp('<\\?\\!=\\s*include\\([\'"]' + tab + '[\'"]\\);?\\s*\\?>', 'g');
      index = index.replace(regex, () => content);
    }
  });

  index = index.replace(/<\?!\=\s*initialDataJson\s*\?>/g, 'null');
  
  const gasBridgeShim = `
  <script>
  // Vercel / Standalone Gas Bridge Shim
  (function() {
    if (typeof window.google === 'undefined' || !window.google.script) {
      function createGasRunner(successCb, failureCb) {
        return new Proxy({}, {
          get(target, prop) {
            if (prop === 'withSuccessHandler') {
              return function(fn) { return createGasRunner(fn, failureCb); };
            }
            if (prop === 'withFailureHandler') {
              return function(fn) { return createGasRunner(successCb, fn); };
            }
            if (prop === 'withUserObject') {
              return function() { return createGasRunner(successCb, failureCb); };
            }
            return async function(...args) {
              try {
                const token = localStorage.getItem('FIN_SESSION_TOKEN') || '';
                const res = await fetch('/api/gas', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'Authorization': token ? ('Bearer ' + token) : ''
                  },
                  body: JSON.stringify({ action: prop, args })
                });
                const data = await res.json();
                if (typeof successCb === 'function') {
                  successCb(data);
                }
                return data;
              } catch (err) {
                console.error('GAS Shim Error [' + prop + ']:', err);
                if (typeof failureCb === 'function') {
                  failureCb(err);
                }
              }
            };
          }
        });
      }

      window.google = window.google || {};
      window.google.script = window.google.script || {};
      window.google.script.run = createGasRunner(null, console.error);
    }
  })();
  </script>
  `;

  if (index.includes('</head>')) {
    index = index.replace('</head>', gasBridgeShim + '\n</head>');
  } else {
    index = gasBridgeShim + index;
  }

  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const outPath = path.join(outDir, 'index.html');
  fs.writeFileSync(outPath, index, 'utf8');
  const sizeMb = (fs.statSync(outPath).size / (1024 * 1024)).toFixed(2);
  console.log(`✅ Bundled successfully: ${outPath} (${sizeMb} MB)`);
}

if (require.main === module) {
  bundleHtml();
}

module.exports = { bundleHtml };
